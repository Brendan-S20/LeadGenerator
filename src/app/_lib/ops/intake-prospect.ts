import { randomUUID } from "node:crypto";
import { BusinessFacts, ProofFeed } from "@/lib/schemas/site";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { packForTrade, townName } from "@/app/_lib/intake/schema";
import type { StoredIntake } from "@/app/_lib/intake/store";
import type { PackId } from "@/lib/industry/packs";
import { isPackId } from "@/app/_lib/photos/link";
import { loadProspect, loadProspectVertical, saveProspect, saveProspectVertical, type ProspectRecord } from "@/app/_lib/sites/store";
import { previewLinkDeps, type PreviewLinkDeps } from "@/app/_lib/media/preview-link-cli";
import { PreviewSlug } from "@/app/_lib/preview-token";
import { intakeReaderFor, type TradeIntakeReader } from "./intake";

/**
 * Issue #56: a /start request becomes a prospect from the console, the way
 * `scripts/import-prospect.ts` makes one from a facts file. The typed facts
 * go in as the tenant's preview facts, unconfirmed: nothing reaches
 * `business_facts` without the confirm step (ADR-0003, INV-9), and the owner
 * confirms the facts before any plan (L10-kk2).
 *
 * What is copied: the business name (as legal and display name), the phone,
 * whether it takes texts, the main city and state, the other towns, the
 * services, the license number and the street (#484). Not copied, because no fact field holds
 * it truthfully: the hours line (free text, not day by day), emergency calls,
 * the current website and the note. The ops intake page still shows them.
 *
 * The record carries an empty proof feed: the requester supplied no reviews,
 * so a reviews section can only fail the QA gate on its own content, never
 * on a missing feed (INV-22).
 *
 * Issue #221: the record also carries the industry pack, `tenants.vertical`,
 * from the request's trade through the one trade-to-pack map
 * (`packForTrade`, `INTAKE_TRADES`). A trade that maps to no pack refuses
 * with `no_pack` and writes nothing: a tenant without a pack cannot get a
 * photo link, and the operator is told why rather than finding out later. A
 * second click on a request whose prospect has no pack yet records it.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IntakeProspectDeps {
  readonly reader: TradeIntakeReader;
  readonly load: (slug: string) => Promise<ProspectRecord | null>;
  readonly save: (record: ProspectRecord) => Promise<void>;
  /** The recorded pack (`tenants.vertical`), or null. */
  readonly vertical: (slug: string) => Promise<string | null>;
  /** Records the pack on an existing prospect and nothing else. */
  readonly setVertical: (slug: string, pack: PackId) => Promise<void>;
  readonly newId: () => string;
}

export function defaultIntakeProspectDeps(): IntakeProspectDeps {
  return {
    reader: intakeReaderFor(),
    load: (slug) => loadProspect(slug),
    save: (record) => saveProspect(record),
    vertical: (slug) => loadProspectVertical(slug),
    setVertical: (slug, pack) => saveProspectVertical(slug, pack),
    newId: randomUUID,
  };
}

export type CreateProspectOutcome =
  | { readonly kind: "created"; readonly slug: string; readonly pack: string }
  /** `packRecorded`: this click wrote the pack onto a prospect that had none (issue #221). */
  | { readonly kind: "existing"; readonly slug: string; readonly pack: string; readonly packRecorded: boolean }
  | { readonly kind: "refused"; readonly reason: "no_request" | "unreadable" | "no_slug" | "no_pack" };

function formatPhone(digits: string): string {
  return /^\d{10}$/.test(digits) ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : digits;
}

function digitsOf(phone: string | undefined): string {
  return (phone ?? "").replace(/\D/g, "").replace(/^1(\d{10})$/, "$1");
}

/** Lowercase letters, digits and single hyphens, at most 63 characters. Empty when nothing usable is left. */
export function slugPart(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

/** The slugs to try, in order: the name, the name and city, then numbered. Each a valid tenant slug and never a sample's. */
export function slugCandidates(businessName: string, city: string): string[] {
  const base = slugPart(businessName);
  if (base.length < 3) return [];
  const withCity = slugPart(`${businessName} ${city}`);
  const out = [base, withCity, ...Array.from({ length: 8 }, (_, i) => `${slugPart(withCity.slice(0, 60))}-${i + 2}`)];
  return [...new Set(out)].filter((s) => PreviewSlug.safeParse(s).success && !isSampleSlug(s));
}

/** The request's facts, as the preview record holds them. Throws if the schema refuses them. */
export function factsFromIntake(row: StoredIntake, tenantId: string): BusinessFacts {
  return BusinessFacts.parse({
    tenantId,
    legalName: row.businessName,
    displayName: row.businessName,
    phone: formatPhone(row.phone),
    // Issue #484: the street from /start, so INV-11 mi-builder-address holds on the first build.
    ...(row.street?.trim() ? { street: row.street.trim() } : {}),
    city: row.city,
    ...(row.state ? { region: row.state } : {}),
    // Issue #522: "Toledo, OH" is kept on the request for ops; the site's facts hold the town alone.
    serviceArea: [...new Set(row.towns.map(townName))],
    services: row.services.map((name) => ({ name })),
    ...(row.license ? { licenses: [{ kind: "License", number: row.license }] } : {}),
    ...(row.acceptsTexts ? { acceptsTexts: true } : {}),
  });
}

/** The same business, already a prospect: the same name and the same phone. A second click returns it rather than making another. */
function sameBusiness(record: ProspectRecord, row: StoredIntake): boolean {
  return record.facts.displayName === row.businessName && digitsOf(record.facts.phone) === digitsOf(row.phone);
}

export async function findIntake(intakeId: string, reader: TradeIntakeReader): Promise<StoredIntake | null> {
  const rows = await reader.listForOps();
  return rows.find((r) => r.id === intakeId) ?? null;
}

export async function createProspectFromIntake(intakeId: string, deps: IntakeProspectDeps = defaultIntakeProspectDeps()): Promise<CreateProspectOutcome> {
  const row = await findIntake(intakeId, deps.reader);
  if (!row) return { kind: "refused", reason: "no_request" };
  if (row.error) return { kind: "refused", reason: "unreadable" };
  // Issue #221: no pack, no prospect. Checked before any slug is tried, so nothing is written.
  const pack = packForTrade(row.trade);
  if (pack === null) return { kind: "refused", reason: "no_pack" };
  for (const slug of slugCandidates(row.businessName, row.city)) {
    const existing = await deps.load(slug);
    if (existing && sameBusiness(existing, row)) {
      // Made before #221 with no pack: this click records it. A pack already recorded is never changed here.
      const recorded = await deps.vertical(slug);
      if (recorded !== null) return { kind: "existing", slug, pack: recorded, packRecorded: false };
      await deps.setVertical(slug, pack);
      return { kind: "existing", slug, pack, packRecorded: true };
    }
    if (existing) continue;
    // 0069: the request becomes the tenant's `intake_request_id`. Only a postgres
    // request has a uuid id (a files-backend id is a file name, which no FK could hold).
    await deps.save({
      slug,
      facts: factsFromIntake(row, deps.newId()),
      proof: ProofFeed.parse({ reviews: [] }),
      vertical: pack,
      ...(UUID.test(row.id) ? { intakeRequestId: row.id } : {}),
    });
    return { kind: "created", slug, pack };
  }
  return { kind: "refused", reason: "no_slug" };
}

export type SetPackOutcome =
  | { readonly kind: "set"; readonly slug: string; readonly pack: PackId }
  | { readonly kind: "refused"; readonly reason: "invalid_pack" | "no_prospect" | "already_set" };

/**
 * Issue #221: an operator records the pack on an existing prospect whose
 * `tenants.vertical` is null. Only one of our pack ids is accepted, checked
 * before anything is read. A recorded vertical, valid or not, is never
 * overwritten from here: changing a pack re-pins generation and is a larger
 * decision than filling a gap. The route gates the operator and audits.
 */
export async function setProspectPack(slug: string, packInput: string, deps: IntakeProspectDeps = defaultIntakeProspectDeps()): Promise<SetPackOutcome> {
  if (!isPackId(packInput)) return { kind: "refused", reason: "invalid_pack" };
  if ((await deps.load(slug)) === null) return { kind: "refused", reason: "no_prospect" };
  if ((await deps.vertical(slug)) !== null) return { kind: "refused", reason: "already_set" };
  await deps.setVertical(slug, packInput);
  return { kind: "set", slug, pack: packInput };
}

export type PreviewLinkOutcome = { readonly kind: "link"; readonly url: string } | { readonly kind: "refused"; readonly reason: "no_prospect" | "no_secret" };

/** The share link, minted with the one recipe `npm run preview:link` uses (ADR-0008). */
export async function mintOpsPreviewLink(slug: string, deps: PreviewLinkDeps = previewLinkDeps): Promise<PreviewLinkOutcome> {
  if (!(await deps.prospectExists(slug))) return { kind: "refused", reason: "no_prospect" };
  try {
    return { kind: "link", url: await deps.link(slug) };
  } catch {
    return { kind: "refused", reason: "no_secret" };
  }
}
