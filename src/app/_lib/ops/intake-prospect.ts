import { randomUUID } from "node:crypto";
import { BusinessFacts, ProofFeed } from "@/lib/schemas/site";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { tradePack } from "@/app/_lib/intake/schema";
import type { StoredIntake } from "@/app/_lib/intake/store";
import { loadProspect, saveProspect, type ProspectRecord } from "@/app/_lib/sites/store";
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
 * services, and the license number. Not copied, because no fact field holds
 * it truthfully: the hours line (free text, not day by day), emergency calls,
 * the current website and the note. The ops intake page still shows them.
 *
 * The record carries an empty proof feed: the requester supplied no reviews,
 * so a reviews section can only fail the QA gate on its own content, never
 * on a missing feed (INV-22).
 */

export interface IntakeProspectDeps {
  readonly reader: TradeIntakeReader;
  readonly load: (slug: string) => Promise<ProspectRecord | null>;
  readonly save: (record: ProspectRecord) => Promise<void>;
  readonly newId: () => string;
}

export function defaultIntakeProspectDeps(): IntakeProspectDeps {
  return { reader: intakeReaderFor(), load: (slug) => loadProspect(slug), save: (record) => saveProspect(record), newId: randomUUID };
}

export type CreateProspectOutcome =
  | { readonly kind: "created"; readonly slug: string; readonly pack: string }
  | { readonly kind: "existing"; readonly slug: string; readonly pack: string }
  | { readonly kind: "refused"; readonly reason: "no_request" | "unreadable" | "no_slug" };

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
    city: row.city,
    ...(row.state ? { region: row.state } : {}),
    serviceArea: [...row.towns],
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
  const pack = tradePack(row.trade);
  for (const slug of slugCandidates(row.businessName, row.city)) {
    const existing = await deps.load(slug);
    if (existing && sameBusiness(existing, row)) return { kind: "existing", slug, pack };
    if (existing) continue;
    await deps.save({ slug, facts: factsFromIntake(row, deps.newId()), proof: ProofFeed.parse({ reviews: [] }) });
    return { kind: "created", slug, pack };
  }
  return { kind: "refused", reason: "no_slug" };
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
