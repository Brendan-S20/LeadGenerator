import { createHash } from "node:crypto";
import { z } from "zod";
import { TIER_PAGE_CAPS } from "@/lib/billing/tier-caps";
import { BusinessFacts, ClaimsContract, SitePage, SitePlan, withoutRoutingFacts, type ProofFeed } from "@/lib/schemas/site";
import { StockImageRef } from "@/lib/schemas/stock";
import { THEME_IDS } from "@/lib/design/themes";
import type { PresentationRecord } from "@/lib/design/variation";
import type { SlotKind } from "@/lib/photos/slots";
import type { OwnerPhotoMap, OwnerPhotoRender } from "@/lib/photos/owner";

/**
 * The stored generation inputs of a served site. ADR-0019 decision 6 (the
 * re-dress is "a new version from the served version's stored pages and
 * pinned presentation"), sprint 2026-09-25-s.
 *
 * WHY THIS EXISTS. Before this sprint a stored site was its rendered HTML and
 * nothing else: the files store kept `pages.json` and `generation.json`, and
 * the postgres store wrote `sites.plan_json` as `{}` and every
 * `site_pages.sections` as `[]`. A site stored that way cannot be rebuilt
 * without asking a model to write it again, which the promote must never do.
 * So a generation now stores what it rendered from: the plan, the written
 * pages, the placed stock, the pinned presentation, the canonical URL and the
 * surface, plus digests of the facts and proof it was rendered against. Those
 * two are digests on purpose: the facts and the proof already live on the
 * prospect record, and a second copy here is a second place a stale or
 * third-party value could sit. The promote re-reads the record and refuses
 * when either digest differs, because a rebuild against changed facts would
 * change more than the photos.
 *
 * `ownerPhotos` is the owner photo map this version was rendered with: for a
 * first generation, what DRESS drew from the approved map it was offered
 * (only for a claimed tenant whose photos-up email can be sent, docs/03
 * INV-14, "Ruling 2026-09-28, a first generation places approved owner
 * photos"), else empty; for a promote, the approved map; for a regenerate,
 * the served photos it carried forward. It is the record of what a version
 * shows, and it is how a re-run of approve knows there is nothing new to put
 * up.
 *
 * A site generated before this change has no stored inputs. The promote says
 * so and refuses; regenerating it (an operator act) stores them.
 */

export const SITE_INPUTS_SCHEMA = 1 as const;

const SLOT_KINDS = ["hero", "job_before", "job_after", "crew", "person", "interior", "exterior", "product"] as const;
// Exactly `SlotKind`, both ways, or this stops compiling.
type _Missing = Exclude<SlotKind, (typeof SLOT_KINDS)[number]>;
type _Extra = Exclude<(typeof SLOT_KINDS)[number], SlotKind>;
const _slotKindsExact: [_Missing, _Extra] extends [never, never] ? true : false = true;
void _slotKindsExact;

// Every width optional, as `OwnerVariantSet` types it: the renderer's own
// check (`ownerPhotoProblem`) refuses a set without its 640 and draws the plate.
const OwnerVariantSetSchema = z
  .object({ "640": z.string().min(1).optional(), "1280": z.string().min(1).optional(), "1920": z.string().min(1).optional() })
  .strict();

export const OwnerPhotoRenderSchema = z
  .object({
    mediaId: z.string().min(1),
    slot: z.enum(SLOT_KINDS),
    variants: z.object({ avif: OwnerVariantSetSchema, webp: OwnerVariantSetSchema }).strict(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    alt: z.string().min(1),
  })
  .strict();

// The renderer's contract: a photo is keyed by the kind it was asked for.
const OwnerPhotoMapSchema = z
  .record(z.enum(SLOT_KINDS), OwnerPhotoRenderSchema)
  .refine((map) => Object.entries(map).every(([kind, photo]) => photo?.slot === kind), { message: "an owner photo is keyed by its own slot kind" });

const PresentationSchema = z
  .object({ theme: z.enum(THEME_IDS), accent: z.string(), motif: z.string(), rhythm: z.string() })
  .strict();

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const StoredSiteInputs = z
  .object({
    schema: z.literal(SITE_INPUTS_SCHEMA),
    // Issue #487: town pages are added after PLAN, so a stored plan may hold them beyond PLAN's twelve.
    plan: SitePlan.extend({ pages: z.array(SitePlan.shape.pages.element).min(1).max(12 + TIER_PAGE_CAPS.command.townPages) }),
    pages: z.array(SitePage).min(1),
    stock: z.array(StockImageRef),
    presentation: PresentationSchema,
    siteUrl: z.string().url(),
    surface: z.enum(["preview", "publish"]),
    previewBanner: z.boolean(),
    factsSha256: Sha256,
    /**
     * Issue #520: the facts this version was built from (`factsSha256` is
     * their digest). The public host renders the published version with
     * these while the record holds newer facts the owner has not confirmed
     * yet, so a saved change neither takes the site down nor goes public
     * early. Absent on a version stored before #520: such a version serves
     * only while the record's facts still match, as before.
     */
    builtFacts: BusinessFacts.optional(),
    proofSha256: Sha256.nullable(),
    seed: z.string().min(1),
    tier: z.enum(["foundation", "growth", "command"]).optional(),
    ownerPhotos: OwnerPhotoMapSchema,
    /**
     * The claims contract the version's pages were written and gated under
     * (ADR-0026). Absent means 1: every version stored before the contract
     * existed, and every fixture replay of copy recorded under contract 1,
     * parses and behaves exactly as before. Only 2 is written, so a
     * contract 1 version's inputs are byte for byte what they were. A
     * promote, a regenerate's gate and the served-bytes gate re-run the gate
     * at this contract (`claimsContractOf`), never at the caller's.
     */
    claimsContract: ClaimsContract.optional(),
    /**
     * Set on a version that put owner photos up or took them down: a promote
     * (against the version it replaced), a regenerate carrying out a takedown
     * the owner asked for (`removed` only), or a first generation that placed
     * approved photos (`added` only, against nothing served). The action_log
     * rows are written from this, by the promote: a promote whose row write
     * failed after the swap, and a first generation, have them written by the
     * promote that runs next (step 1), exactly.
     */
    ownerChange: z
      .object({
        added: z.array(z.string().min(1)),
        removed: z.array(z.string().min(1)),
        /**
         * Each removed id that left as the other half of the served pair
         * whose half the owner asked down, and that half (docs/03 INV-14,
         * "Ruling 2026-09-27, half a before/after pair withdrawn", item 3).
         * Absent when there is none, so a version written before it parses.
         */
        pairPartners: z
          .array(z.object({ removed: z.string().min(1), because: z.string().min(1) }).strict())
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type StoredSiteInputs = z.infer<typeof StoredSiteInputs>;

/** A stored map, typed as the renderer's. The schema and `OwnerPhotoRender` are held together by `ownerMapOf`'s return type. */
export function ownerMapOf(inputs: Pick<StoredSiteInputs, "ownerPhotos">): OwnerPhotoMap {
  const out: Partial<Record<SlotKind, OwnerPhotoRender>> = {};
  for (const [kind, photo] of Object.entries(inputs.ownerPhotos) as [SlotKind, z.infer<typeof OwnerPhotoRenderSchema>][]) {
    out[kind] = photo;
  }
  return out;
}

/** The contract a stored version was written under; absent is 1 (ADR-0026 migration). */
export function claimsContractOf(inputs: Pick<StoredSiteInputs, "claimsContract">): ClaimsContract {
  return inputs.claimsContract ?? 1;
}

export function presentationOf(inputs: Pick<StoredSiteInputs, "presentation">): PresentationRecord {
  return inputs.presentation;
}

/** JSON with object keys sorted, so a digest does not depend on key order (jsonb reorders keys). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function digestOf(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

/**
 * The digest of the facts as the store parses them, so a digest taken at
 * generation and one taken at promote agree. It leaves out the routing-only
 * keys (`ROUTING_ONLY_FACT_KEYS`, practiceArea; docs/03 ruling kk27 item 4):
 * they route a sale and are on no page, so setting one never puts a served
 * site out of date or costs a regenerate. A record without them digests byte
 * for byte as before. A change to one still voids an owner's confirmation
 * once it is confirmable, through the confirmation's per-fact value digest
 * (`currentConfirmation`), not through this version.
 */
export function factsDigest(facts: BusinessFacts): string {
  return digestOf(withoutRoutingFacts(BusinessFacts.parse(facts)));
}

export function proofDigest(proof: ProofFeed | undefined): string | null {
  return proof === undefined ? null : digestOf(proof);
}

/** Parses a stored value, or null when it is absent or not this schema (a site stored before inputs existed). */
export function parseStoredInputs(raw: unknown): StoredSiteInputs | null {
  if (raw === null || raw === undefined) return null;
  const parsed = StoredSiteInputs.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
