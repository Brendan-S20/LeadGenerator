import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { loadProspect as loadProspectFromStore, saveProspect as saveProspectToStore, type ProspectRecord } from "@/app/_lib/sites/store";
import { ownerEnteredRows, ownerEnteredStoreFor, type OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { planTierFor } from "@/app/_lib/sites/plan-tier";
import { pageCapsForTier, type TierId } from "@/lib/billing/tier-caps";
import { composeTownPages } from "@/lib/pipeline/town-pages";
import type { PackId } from "@/lib/industry/packs";
import type { BusinessFacts, TownEvidence } from "@/lib/schemas/site";
import { TOWN_EVIDENCE_MIN, townSlug, usableTownEvidence } from "@/lib/seo/town-evidence";
import { cleanLine, ownerPackOf } from "./owner-address";
import { defaultTownPhotoTables, usableTownPhoto, type TownPhotoTables } from "./town-photo";
import { heldMediaIds } from "@/app/_lib/takedown/holds";
import {
  TOWN_ATTEST_LINE,
  TOWN_LABELS,
  TOWN_MAX,
  TOWN_NOT_OFFERED_LINE,
  TOWN_PHOTO_REFUSED_LINE,
  TOWN_UNAVAILABLE_LINE,
  type TownFormState,
  type TownValues,
} from "./town-evidence-copy";

/**
 * Issue #487: the town page step. Framework free: the server action reads the
 * session and the form and calls `saveTownEvidence`; the page reads
 * `ownerTownView`.
 *
 * Paid plans only. The towns offered are the first N of the confirmed service
 * area, in the owner's order, N from the plan's town page cap. An entry is
 * saved to the facts only if it would make a page that passes the copy gate,
 * with one typed audit row written BEFORE the facts.
 */

export type OwnerTownView =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "shown";
      /** The plan's town page cap. */
      readonly cap: number;
      readonly towns: ReadonlyArray<{
        readonly town: string;
        readonly entry: TownEvidence | null;
        /** Set when an entry is saved but would not become a page, and why (a later entry may repeat its words). */
        readonly notPrinted?: string;
      }>;
    };

function offeredTowns(facts: BusinessFacts, tier: TierId | undefined): string[] {
  const seen = new Set<string>();
  return facts.serviceArea.slice(0, pageCapsForTier(tier).townPages).filter((town) => {
    const slug = townSlug(town);
    return slug !== "" && !seen.has(slug) && seen.add(slug) !== undefined;
  });
}

const entryFor = (facts: BusinessFacts, town: string) => (facts.townEvidence ?? []).find((e) => townSlug(e.town) === townSlug(town)) ?? null;

export function ownerTownView(
  facts: BusinessFacts | null | undefined,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  pack?: PackId | null,
): OwnerTownView {
  const paid = subscription.state === "active" || subscription.state === "past_due";
  if (!facts || facts.sample === true || !paid || !subscription.tier) return { kind: "hidden" };
  return {
    kind: "shown",
    cap: pageCapsForTier(subscription.tier).townPages,
    towns: offeredTowns(facts, subscription.tier).map((town) => {
      const entry = entryFor(facts, town);
      // Saving checks one town alone, so a later entry can leave an earlier one unprintable. Say so instead of "Saved".
      const left = entry && pack ? composeTownPages(facts, subscription.tier, pack).leftOut.find((l) => townSlug(l.town) === townSlug(town)) : undefined;
      return { town, entry, ...(left ? { notPrinted: left.why } : {}) };
    }),
  };
}

export interface TownEvidenceDeps {
  readonly loadProspect?: (slug: string) => Promise<ProspectRecord | null>;
  readonly saveProspect?: (record: ProspectRecord) => Promise<void>;
  readonly loadPack?: (slug: string) => Promise<PackId | null>;
  readonly loadTier?: (slug: string) => Promise<TierId | undefined>;
  readonly store?: OwnerEnteredStore | null;
  readonly now?: () => Date;
  /** Issue #487: the photo tables and holds a picked town photo is checked against. */
  readonly photoTables?: () => TownPhotoTables;
  readonly held?: (slug: string) => Promise<ReadonlySet<string>>;
}

export interface TownEvidenceInput {
  readonly town: unknown;
  readonly job?: unknown;
  readonly detail?: unknown;
  readonly review?: unknown;
  readonly author?: unknown;
  readonly rating?: unknown;
  /** A media id from the owner's approved photos, or empty for none. */
  readonly photo?: unknown;
  readonly attested?: boolean;
  /** The signed-in owner's account id, from the session. */
  readonly accountId: string;
}

const unavailable: TownFormState = { kind: "error", message: TOWN_UNAVAILABLE_LINE };

async function context(slug: string, input: TownEvidenceInput, deps: TownEvidenceDeps) {
  refuseSampleTenant(slug, "claim");
  if (typeof input.accountId !== "string" || input.accountId.trim() === "") return null;
  try {
    const prospect = await (deps.loadProspect ?? ((s: string) => loadProspectFromStore(s)))(slug);
    if (!prospect) return null;
    refuseSampleTenant(slug, "claim", prospect.facts);
    const tier = await (deps.loadTier ?? planTierFor)(slug);
    const pack = await (deps.loadPack ?? ownerPackOf)(slug);
    return { prospect, tier, pack };
  } catch {
    return null;
  }
}

/** Audit row first, then the facts, so no owner statement lands without one. */
async function write(slug: string, prospect: ProspectRecord, entries: TownEvidence[], accountId: string, deps: TownEvidenceDeps): Promise<boolean> {
  const store = "store" in deps ? (deps.store ?? null) : ownerEnteredStoreFor();
  if (!store) return false;
  const now = (deps.now ?? (() => new Date()))();
  const { townEvidence: _old, ...facts } = prospect.facts;
  try {
    await store.insert(slug, ownerEnteredRows({ townEvidence: JSON.stringify(entries) }, { actor: accountId, wording: TOWN_ATTEST_LINE, now }));
    await (deps.saveProspect ?? ((r: ProspectRecord) => saveProspectToStore(r)))({
      ...prospect,
      facts: entries.length > 0 ? { ...facts, townEvidence: entries } : facts,
    });
    return true;
  } catch {
    return false;
  }
}

const FIELD_MIN = { job: TOWN_EVIDENCE_MIN.job, detail: TOWN_EVIDENCE_MIN.detail, review: TOWN_EVIDENCE_MIN.review, author: 2 } as const;

export async function saveTownEvidence(slug: string, input: TownEvidenceInput, deps: TownEvidenceDeps = {}): Promise<TownFormState> {
  const values: TownValues = {
    job: cleanLine(input.job),
    detail: cleanLine(input.detail),
    review: cleanLine(input.review),
    author: cleanLine(input.author),
    rating: cleanLine(input.rating),
    photo: cleanLine(input.photo),
  };
  const refuse = (message: string, field?: keyof TownValues | "attest"): TownFormState => ({ kind: "error", message, values, ...(field ? { field } : {}) });

  const ctx = await context(slug, input, deps);
  if (!ctx || !ctx.pack) return refuse(TOWN_UNAVAILABLE_LINE);
  const { prospect, tier, pack } = ctx;
  const town = tier ? offeredTowns(prospect.facts, tier).find((t) => townSlug(t) === townSlug(cleanLine(input.town))) : undefined;
  if (!town) return refuse(TOWN_NOT_OFFERED_LINE);

  for (const field of ["job", "detail", "review", "author"] as const) {
    const max = TOWN_MAX[field === "review" ? "review" : field];
    if (values[field].length < FIELD_MIN[field]) return refuse(`${TOWN_LABELS[field]}: add a little more. At least ${FIELD_MIN[field]} characters.`, field);
    if (values[field].length > max) return refuse(`${TOWN_LABELS[field]}: keep it under ${max} characters.`, field);
  }
  const rating = Number(values.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return refuse("Pick the star rating the customer gave.", "rating");
  if (input.attested !== true) return refuse("Tick the box to say these words are real.", "attest");

  // Issue #487: a picked photo must be this tenant's own approved upload, under a live grant, not held. Checked again at serve.
  let photoAlt = "";
  if (values.photo !== "") {
    try {
      const held = await (deps.held ?? heldMediaIds)(slug);
      const row = held.has(values.photo) ? null : await usableTownPhoto(slug, values.photo, (deps.photoTables ?? defaultTownPhotoTables)());
      if (!row) return refuse(TOWN_PHOTO_REFUSED_LINE, "photo");
      photoAlt = row.altText.trim().slice(0, 300);
    } catch {
      return refuse(TOWN_UNAVAILABLE_LINE);
    }
  }

  const entry: TownEvidence = {
    town,
    job: values.job,
    detail: values.detail,
    review: { author: values.author, body: values.review, rating },
    ...(values.photo !== "" ? { photo: { mediaId: values.photo, ...(photoAlt ? { alt: photoAlt } : {}) } } : {}),
  };
  const others = (prospect.facts.townEvidence ?? []).filter((e) => townSlug(e.town) !== townSlug(town));
  const position = (e: TownEvidence) => prospect.facts.serviceArea.findIndex((t) => townSlug(t) === townSlug(e.town));
  const entries = [...others, entry].sort((a, b) => position(a) - position(b));
  const candidate: BusinessFacts = { ...prospect.facts, townEvidence: entries };

  if (!usableTownEvidence(candidate, town)) {
    return refuse("These words match another town's entry. Each town needs its own job, detail and review.");
  }
  const built = composeTownPages(candidate, tier, pack);
  if (!built.pages.some((p) => p.path.endsWith(`/${townSlug(town)}`))) {
    const left = built.leftOut.find((l) => l.town === town);
    return refuse(
      left?.finding?.rule === "copy reading-grade"
        ? "Use shorter sentences and plainer words, then save again."
        : `We can't print this as written. ${left?.why ?? ""}`.trim(),
    );
  }

  return (await write(slug, prospect, entries, input.accountId, deps)) ? { kind: "saved" } : refuse(TOWN_UNAVAILABLE_LINE);
}

export async function removeTownEvidence(slug: string, input: TownEvidenceInput, deps: TownEvidenceDeps = {}): Promise<TownFormState> {
  const ctx = await context(slug, input, deps);
  if (!ctx) return unavailable;
  const current = ctx.prospect.facts.townEvidence ?? [];
  const entries = current.filter((e) => townSlug(e.town) !== townSlug(cleanLine(input.town)));
  if (entries.length === current.length) return { kind: "removed" };
  return (await write(slug, ctx.prospect, entries, input.accountId, deps)) ? { kind: "removed" } : unavailable;
}
