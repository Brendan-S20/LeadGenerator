import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { randomUUID } from "node:crypto";
import type { Finding } from "@/lib/pipeline/qa";
import type { RenderedGateContext } from "@/lib/pipeline/qa-rendered";
import { slotsFor, type PhotoSlot, type SlotKind } from "@/lib/photos/slots";
import { OWNER_VARIANT_FORMATS, ownerMediaPath, type OwnerPhotoMap, type OwnerPhotoRender, type OwnerVariantSet } from "@/lib/photos/owner";
import type { OwnerImage, PlacedImage } from "@/lib/photos/stock";
import { ownerVariantPath, ownerVariantWidths } from "@/lib/providers/storage/paths";
import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
import type { PackId } from "@/lib/industry/packs";
import { heroFloorProblem, OWNER_FLOORS, OWNER_POSITIONS, pairFloorProblem } from "@/lib/design/owner-positions";
import { factsDigest, ownerMapOf, proofDigest, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import { renderFromInputs, type RenderContext } from "@/app/_lib/sites/render";
import { gateServedBytes } from "@/app/_lib/sites/served-gate";
import type {
  GenerationRecord,
  PromoteFailureRecord,
  PromoteInput,
  PromoteResult,
  ProspectRecord,
  ServedSite,
} from "@/app/_lib/sites/store";
import { composePhotosUpEmail, type PhotoEmailSender } from "./email";
import { SITE_PHOTOS_PROMOTE_ACTION, type ReviewTables, type SitePhotoActionRow } from "./review-tables";
import type { OwnerMediaRow, PhotoTables } from "./tables";

/**
 * The promote: approved owner photos onto the served site. ADR-0019 decision
 * 6 (the one sanctioned replacement of a served site, amending ADR-0017
 * adapter decision 1), decision 7 (the renderer places, from a fixed map);
 * INV-1's amendment 2026-09-25 (one action_log row on the site_photos grant);
 * INV-2 (notified_at, stamped when the email is handed to the provider); the
 * INV-14 ruling's slice B condition (no promote without that email). The CLI
 * runs it after approve, and after withdraw (slice B review condition B4) so
 * a takedown finishes in the same run. A first generation that placed
 * approved photos runs it right after its write (`src/app/_lib/sites/
 * first-generation-photos.ts`, docs/03 INV-14, "Ruling 2026-09-28, a first
 * generation places approved owner photos", GP4), and offers its photo
 * source only through this module's step 1b and step 2 (`photoEmailPreflight`,
 * `liveOwnerRows`), never a copy.
 *
 * NO MODEL CALL. The new version is the served version's stored inputs
 * (`src/app/_lib/sites/inputs.ts`) rendered again with the approved photo
 * map: the same plan, the same written pages, the same stock, the same pinned
 * presentation, against the same facts and proof (checked by digest, so a
 * rebuild never changes more than the photos). This module imports no model
 * provider, no prompt and no pipeline stage that calls one; the test pins
 * the import closure and runs a promote under a model provider that fails
 * the test if it is touched.
 *
 * THE ORDER, and what each failure leaves behind.
 *   1. Read the served site, then finish first (docs/03 INV-14, "Ruling
 *      2026-09-27, the promote's unfinished earlier ledger", and its CF4):
 *      while the served version's own `ownerChange` has ids no action_log
 *      row naming that version carries (`ownerLedgerMissing`), write exactly
 *      those, grouped by grant, at the version's `generation.finishedAt`.
 *      This runs before every refusal below, because writing a row needs
 *      neither facts nor a sender: a promote that refused first (facts
 *      edited, no sender) could never finish the ledger, and U2 bars a hand
 *      write. A row that cannot be told yet stays unnotified, where INV-2's
 *      alert sees it. If the ledger read or a write throws, the run refuses
 *      `owner_ledger_pending` before any render or swap, because swapping in
 *      another version would leave those rows naming a version that is no
 *      longer the one CF2 reads.
 *   1c. (Run with step 1, before the preflight.) The owner gallery's
 *      takedowns (G1, issue #133; `PromoteDeps.gallery`): a gallery photo
 *      the owner asked down (withdrawn, or its grant revoked) is off the site
 *      from the next request, since the gallery is drawn per request, so its
 *      row and its partner's are written here on the same terms as a served
 *      removal, on the served ref, and a read or write that throws refuses
 *      `owner_ledger_pending`. A refusal after the preflight still sends the
 *      email for rows this step wrote, and every email counts the gallery's
 *      drawn photos as on the site.
 *   1b. Preflight, nothing else written: an email can be sent
 *      (`photoEmailPreflight`: sender wired, a watched reply-to, an account
 *      address, a site link), a site is served, it has stored inputs, and
 *      they were rendered against the facts and proof on record now. Any
 *      miss is a named refusal; the approval stands. Otherwise the run goes
 *      on, and step 7's one email covers both changes.
 *   2. The map (`liveOwnerRows`, then `buildOwnerMap`): approved rows only,
 *      their grants unrevoked, their 640 WebP variant readable, placed in
 *      pack order by slot kind, a before and after only as a pair of the
 *      same job. What is already served keeps
 *      its place. A served photo whose variant cannot be read refuses the
 *      run (`variants_unreadable`, ruling B1); a new one just waits.
 *   3. Render every page, and see which photos the renderer drew (it may
 *      place fewer than the map offers: a kind with no position waits). If
 *      that is exactly what the served version shows, there is nothing to
 *      put up; step 7 still runs, so a re-run finishes a notice that failed.
 *      A served photo leaves only when withdrawn or its grant revoked
 *      (ruling B1), or as the other half of the served pair whose half was
 *      (docs/03 INV-14, "Ruling 2026-09-27, half a before/after pair
 *      withdrawn": `removalCause`, shared with the regenerate); any other
 *      removal refuses (`unrequested_removal`). Such a partner stays
 *      approved, its grant and bytes untouched; the ledger row on its own
 *      grant names it in `pairPartners`, and the email adds the approved
 *      pair line while the partner is still approved and not served.
 *   4. The full QA gate, the same four calls `generateSite` makes plus the
 *      owner image rule (every `/_media` image resolves to a placed stock
 *      photo or an approved owner photo of this tenant, with its recorded
 *      alt, and no owner photo becomes a share image). A fail records the
 *      failure beside the site, never as the site's generation failure, and
 *      the served site is untouched.
 *   5. The swap, compare and set on the served ref. `stale` means another
 *      promote won; nothing of this one is served.
 *   6. One action_log row per site_photos grant among the photos put up or
 *      taken down (one row when they share a grant, the usual case), class
 *      site_photos, payload naming the media ids and the new version.
 *   7. The photos-up email to the account address, then `notified_at` on
 *      every row it covers. Its counts are by id against the served map at
 *      send time (`pendingChange`), so a photo put up and then withdrawn
 *      before any send reaches him is told as off, never as up and off.
 *      A send that fails leaves the rows unnotified for
 *      INV-2's alert, and a re-run of approve or withdraw sends it and stamps them.
 */

export interface PromoteSites {
  readServed(slug: string): Promise<ServedSite | null>;
  promote(slug: string, args: PromoteInput): Promise<PromoteResult>;
  recordFailure(slug: string, failure: PromoteFailureRecord): Promise<void>;
}

/**
 * Keeping a live site up through a media swap (ADR-0034): the public host
 * serves only the version the last `publish` row names, so a swap on a live
 * site is gated as a publish BEFORE it happens and named right after it.
 * `livePublishSwap` (`src/app/_lib/publish/media-republish.ts`) is the one
 * implementation, injected so this module's closure reaches no publish code.
 */
export interface LiveSwapPublish {
  /** The version the live site's last publish row names, or null when the site is not live. */
  liveRef(slug: string): Promise<string | null>;
  /** The publish gate over the candidate as it would publish. */
  check(
    slug: string,
    candidate: { readonly inputs: StoredSiteInputs; readonly channel: GenerationRecord["channel"] },
    record: ProspectRecord,
    ownerTables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">,
  ): Promise<{ readonly passed: boolean; readonly rules: readonly string[] }>;
  /** The publish row for the swapped-in version. Never throws. */
  publish(slug: string, ref: string): Promise<void>;
}

export interface LiveSwapGate {
  /** Publishes the swapped-in version; null when the swap is not to be published. */
  readonly publish: ((ref: string) => Promise<void>) | null;
  /** The publish gate's blockers, when the site is live and the candidate may not publish. */
  readonly refused: readonly Finding[];
}

/**
 * Run before the swap. Only a site serving the very version being replaced is
 * published again: one already past its publish row holds a version nobody
 * gated or reviewed. A check that cannot run refuses.
 */
export async function gateLiveSwap(
  port: LiveSwapPublish | undefined,
  slug: string,
  replaces: string,
  candidate: Parameters<LiveSwapPublish["check"]>[1],
  record: ProspectRecord,
  ownerTables: Parameters<LiveSwapPublish["check"]>[3],
): Promise<LiveSwapGate> {
  const refusal = (rules: readonly string[]): LiveSwapGate => ({
    publish: null,
    refused: (rules.length > 0 ? rules : ["qa_blocked"]).map((rule) => ({ severity: "blocker", rule, where: "publish gate", detail: rule })),
  });
  if (!port) return { publish: null, refused: [] };
  try {
    if ((await port.liveRef(slug)) !== replaces) return { publish: null, refused: [] };
    const gate = await port.check(slug, candidate, record, ownerTables);
    return gate.passed ? { publish: (ref) => port.publish(slug, ref), refused: [] } : refusal(gate.rules);
  } catch {
    return refusal(["publish_check_failed"]);
  }
}

export interface PromoteDeps {
  /** Wired by `promoteDepsFor`. Omitted, the swap writes no publish row. */
  readonly livePublish?: LiveSwapPublish;
  readonly tables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">;
  readonly review: ReviewTables;
  readonly bytes: Pick<ProviderOwnerBytesStore, "read">;
  readonly sites: PromoteSites;
  readonly prospect: (slug: string) => Promise<ProspectRecord | null>;
  /** The claimed account's address, or null when the tenant has none. */
  readonly recipient: (slug: string) => Promise<string | null>;
  /** Where the email sends the owner to see his site. Throws when no link can be made. */
  readonly siteLink: (slug: string) => Promise<string>;
  /** Null when no transactional sender carries the photos-up template. */
  readonly email: PhotoEmailSender | null;
  /** The watched inbox (U2), or null when none is configured. */
  readonly replyTo: string | null;
  /**
   * The owner gallery's takedown reads (G1, issue #133;
   * `src/app/_lib/owner-gallery/takedown.ts`): the gallery photos an ask took
   * off the site that no action_log row carries yet, and the ids the gallery
   * draws now. Wired in production by `promoteDepsFor`. Omitted (a test of the
   * served path alone), the promote reads no gallery. Functions, never an
   * import, so this module's closure stays as `closure.test.ts` pins it.
   */
  readonly gallery?: PromoteGalleryReads;
  /** The tenant's stock media rows, for the rendered gate's credit check. Omitted, credits are checked against the placement alone. */
  readonly stockMedia?: (slug: string) => Promise<RenderedGateContext["media"]>;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** What the promote reads of the owner gallery. See `PromoteDeps.gallery`. */
export interface PromoteGalleryReads {
  /** The gallery photos taken down by an ask and not yet logged; `served` is every owner photo id the served version carries. */
  takedowns(
    slug: string,
    served: ReadonlySet<string>,
    logged: readonly SitePhotoActionRow[],
  ): Promise<{ readonly removed: readonly string[]; readonly pairPartners: readonly PairPartnerRemoval[] }>;
  /** The owner photo ids the gallery draws on this tenant's pages now. */
  showing(slug: string): Promise<ReadonlySet<string>>;
}

export type PromoteRefusal =
  | "no_email_sender"
  | "no_reply_to"
  | "no_recipient"
  | "no_site_link"
  | "no_served_site"
  | "no_inputs"
  | "inputs_changed"
  /** A photo on the served site has a variant that cannot be read now. Ruling B1: nothing is written. */
  | "variants_unreadable"
  /** A photo on the served site would leave it without being withdrawn or its grant revoked. Ruling B1. */
  | "unrequested_removal"
  /**
   * A photo on the served site is under the size floor of the position it
   * held (ADR-0019 decision 7, docs/05 section 7), so a rebuild would drop
   * it. Ruling B1 still holds: nothing is written, and the operator is told
   * which photo and which floor, rather than a silent drop.
   */
  | "owner_photo_below_floor"
  /**
   * The served version's own owner-photo change is missing action_log rows,
   * and writing them threw (step 1). Nothing was rendered or swapped; a
   * re-run finishes them once the ledger answers. INV-1.
   */
  | "owner_ledger_pending";

export interface NotifyResult {
  readonly rows: number;
  readonly notified: boolean;
  /** Set when the send failed; the rows stay unnotified for INV-2's alert. */
  readonly error?: string;
}

export type PromoteOutcome =
  | {
      readonly kind: "refused";
      readonly reason: PromoteRefusal;
      readonly detail: string;
      /** Set only when this run wrote gallery takedown rows (step 1c) and then refused: their email was still sent. */
      readonly notify?: NotifyResult;
    }
  | {
      readonly kind: "promoted";
      readonly ref: string;
      readonly added: readonly string[];
      readonly removed: readonly string[];
      readonly skipped: readonly SkippedPhoto[];
      readonly notify: NotifyResult;
    }
  | { readonly kind: "unchanged"; readonly placed: readonly string[]; readonly skipped: readonly SkippedPhoto[]; readonly notify: NotifyResult }
  | { readonly kind: "qa_failed"; readonly findings: readonly Finding[]; readonly mediaIds: readonly string[]; readonly notify?: NotifyResult }
  | { readonly kind: "stale" };

export interface SkippedPhoto {
  readonly mediaId: string;
  readonly why: "grant_revoked" | "variants_missing" | "not_in_pack";
}

// ------------------------------------------------------------ the map

/** Variant paths on our origin for a master of this width: `/_media/<id>/<w>.<fmt>`, both formats, the same widths. */
export function ownerRenderOf(row: OwnerMediaRow, kind: SlotKind): OwnerPhotoRender {
  const widths = ownerVariantWidths(row.width);
  const set = (format: (typeof OWNER_VARIANT_FORMATS)[number]): OwnerVariantSet =>
    Object.fromEntries(widths.map((w) => [w, ownerMediaPath(row.id, w, format)])) as OwnerVariantSet;
  return { mediaId: row.id, slot: kind, variants: { avif: set("avif"), webp: set("webp") }, width: row.width, height: row.height, alt: row.altText };
}

/**
 * At most one photo per slot kind, in pack order (ADR-0019 decision 7: "few:
 * positions fill in pack order"). Within a slot, the earliest approved. A
 * before and after enter only together and only from one job's pair of
 * slots, because half a pair is not proof and a before from one job beside an
 * after from another is a false claim.
 */
export function buildOwnerMap(pack: PackId, usable: readonly OwnerMediaRow[], served: ReadonlySet<string> = new Set()): OwnerPhotoMap {
  const slots = slotsFor(pack);
  const kindOf = new Map(slots.map((s) => [s.id, s.kind]));
  const heroKinds = new Set<SlotKind>(OWNER_POSITIONS[pack].hero);
  // A row the floors would refuse at its position never hides one they pass
  // (docs/05 section 7): a half under the pair floor, or a hero-kind photo
  // under the hero floor, sorts after one that passes.
  const underFloor = (row: OwnerMediaRow): boolean => {
    const kind = kindOf.get(row.slot);
    if (kind === "job_before" || kind === "job_after") return Math.max(row.width, row.height) < OWNER_FLOORS.pair.minLongEdge;
    return kind !== undefined && heroKinds.has(kind) && heroFloorProblem(row) !== null;
  };
  const bySlot = new Map<string, OwnerMediaRow>();
  // What is already on the site keeps its place (ruling B1: a served photo
  // leaves only when the owner asked), then a photo the floors pass, then
  // the earliest approved.
  const ordered = [...usable].sort(
    (a, b) =>
      Number(served.has(b.id)) - Number(served.has(a.id)) ||
      Number(underFloor(a)) - Number(underFloor(b)) ||
      (a.reviewedAt ?? "").localeCompare(b.reviewedAt ?? "") ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
  for (const row of ordered) if (!bySlot.has(row.slot)) bySlot.set(row.slot, row);

  const map: Partial<Record<SlotKind, OwnerPhotoRender>> = {};
  const single = slots.filter((s) => s.kind !== "job_before" && s.kind !== "job_after");
  for (const pass of [true, false]) {
    for (const slot of single) {
      const row = bySlot.get(slot.id);
      if (row && !map[slot.kind] && served.has(row.id) === pass) map[slot.kind] = ownerRenderOf(row, slot.kind);
    }
  }
  const pairs = slots
    .filter((s: PhotoSlot) => s.kind === "job_before")
    .map((before) => {
      const after = slots.find((s) => s.id === before.pairsWith && s.kind === "job_after");
      return { b: bySlot.get(before.id), a: after ? bySlot.get(after.id) : undefined };
    })
    .filter((p): p is { b: OwnerMediaRow; a: OwnerMediaRow } => p.b !== undefined && p.a !== undefined)
    // A pair the renderer would refuse (docs/05 section 7) never hides one it draws.
    .filter((p) => pairFloorProblem(p.b, p.a) === null);
  const pair = pairs.find((p) => served.has(p.b.id) && served.has(p.a.id)) ?? pairs[0];
  if (pair) {
    map.job_before = ownerRenderOf(pair.b, "job_before");
    map.job_after = ownerRenderOf(pair.a, "job_after");
  }
  return map;
}

// ------------------------------------------------------ what was drawn

const MEDIA_REF = /\/_media\/([0-9a-z-]{1,64})\//g;

/** Every media id a page draws, from `/_media/<id>/` in its markup. */
export function mediaIdsIn(pages: Record<string, string>): Set<string> {
  const out = new Set<string>();
  for (const html of Object.values(pages)) for (const m of html.matchAll(MEDIA_REF)) out.add(m[1] as string);
  return out;
}

function onlyPlaced(map: OwnerPhotoMap, placed: ReadonlySet<string>): OwnerPhotoMap {
  const out: Partial<Record<SlotKind, OwnerPhotoRender>> = {};
  for (const [kind, photo] of Object.entries(map) as [SlotKind, OwnerPhotoRender][]) if (placed.has(photo.mediaId)) out[kind] = photo;
  return out;
}

/** The media ids a map carries. */
export const idsOf = (map: OwnerPhotoMap): Set<string> => new Set(Object.values(map).map((p) => (p as OwnerPhotoRender).mediaId));

/**
 * Step 3's first half: render every page with the offered map and keep only
 * the photos the renderer drew (it may place fewer than the map offers: a
 * kind with no position waits). Pure. Shared with the regenerate's
 * carry-forward (ADR-0023 decision 7).
 */
export function placedOwnerMap(inputs: StoredSiteInputs, ctx: RenderContext, offered: OwnerPhotoMap): OwnerPhotoMap {
  const offeredIds = idsOf(offered);
  const drawn = new Set([...mediaIdsIn(renderFromInputs({ ...inputs, ownerPhotos: offered }, ctx))].filter((id) => offeredIds.has(id)));
  return onlyPlaced(offered, drawn);
}

/**
 * Step 2's storage probe: the photo's 640 WebP variant reads back now. A
 * read that throws is a read that failed. Shared with the regenerate's
 * carry-forward, which refuses `variants_unreadable` on a served photo that
 * fails it (ruling B1), exactly as the promote does.
 */
export async function ownerVariantReadable(row: OwnerMediaRow, bytes: Pick<ProviderOwnerBytesStore, "read">): Promise<boolean> {
  const probe = ownerVariantPath(row.storagePath, 640, "webp");
  try {
    return probe !== null && (await bytes.read({ tenantId: row.tenantId, path: probe })) !== null;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ the gate

export interface OwnerGated {
  readonly passed: boolean;
  readonly qa: GenerationRecord["qa"];
}

export interface OwnerGateInput {
  /** The inputs the pages were rendered from, owner map included. */
  readonly inputs: StoredSiteInputs;
  /** Every document, exactly as it would be served. */
  readonly pages: Record<string, string>;
  readonly record: ProspectRecord;
  /** The owner photos placed, as the renderer drew them. */
  readonly map: OwnerPhotoMap;
  /** The media rows behind `map`, for each photo's slot id. */
  readonly rows: ReadonlyMap<string, OwnerMediaRow>;
  /** The tenant's stock media rows, for the credit check. Omitted, credits are checked against the placement alone. */
  readonly media?: RenderedGateContext["media"];
  /** As `ServedGateInput.landingPaths`. */
  readonly landingPaths?: ReadonlySet<string>;
}

/**
 * The promote's gate: exactly `gateServedBytes` (the one gate a swap passes,
 * shared with the regenerate, ADR-0023 decision 2) with the owner photos
 * placed beside the stock and the approved map handed to the rendered gate,
 * which holds the owner image rule (ADR-0019 decision 6: every `/_media`
 * reference resolves to placed stock or a photo in this map, at its own
 * kind's position, with its recorded alt and an approved variant, and no
 * owner photo is a share image or structured data). Pure. Exported so the
 * regenerate's carry-forward (ADR-0023 decision 7) gates a candidate carrying
 * owner photos with the same rules.
 */
export function gateOwnerPhotos(input: OwnerGateInput): OwnerGated {
  const { inputs, pages, record, map, rows } = input;
  const owners: OwnerImage[] = (Object.entries(map) as [SlotKind, OwnerPhotoRender][]).map(([kind, photo]) => ({
    source: "owner",
    slotKind: kind,
    slotId: rows.get(photo.mediaId)?.slot ?? kind,
    mediaId: photo.mediaId,
    alt: photo.alt,
  }));
  const placed: PlacedImage[] = [...inputs.stock, ...owners];
  return gateServedBytes({
    inputs,
    pages,
    facts: record.facts,
    ...(record.proof ? { proof: record.proof } : {}),
    placed,
    ownerPhotos: map,
    ...(input.media ? { media: input.media } : {}),
    ...(input.landingPaths ? { landingPaths: input.landingPaths } : {}),
  });
}

// ------------------------------------------------------ ledger and email

/**
 * Why a served photo would drop from a re-dress because of the size floors
 * (ADR-0019 decision 7, `src/lib/design/owner-positions.ts`), or null: a
 * half of the served pair against the pair floor with its partner, a
 * hero-kind photo against the hero floor. The kind comes from the served map;
 * the size from the live media row when one is given (the row is the record,
 * the map copied it), else from the map. Ruling B1 turns a non-null answer
 * into the named refusal `owner_photo_below_floor`, so the operator sees the
 * floor rather than a silent drop. Shared with the regenerate's carry-forward.
 */
export function servedFloorProblem(
  pack: PackId,
  served: OwnerPhotoMap,
  id: string,
  live: ReadonlyMap<string, Pick<OwnerMediaRow, "width" | "height">> = new Map(),
): string | null {
  const sizeOf = (photo: OwnerPhotoRender) => live.get(photo.mediaId) ?? photo;
  const entry = (Object.entries(served) as [SlotKind, OwnerPhotoRender][]).find(([, p]) => p.mediaId === id);
  if (!entry) return null;
  const [kind, photo] = entry;
  if (kind === "job_before" || kind === "job_after") {
    const before = served.job_before;
    const after = served.job_after;
    return before && after ? pairFloorProblem(sizeOf(before), sizeOf(after)) : null;
  }
  if ((OWNER_POSITIONS[pack].hero as readonly SlotKind[]).includes(kind)) return heroFloorProblem(sizeOf(photo));
  return null;
}

/**
 * Ruling B1's test for one photo leaving the served site: the owner asked,
 * which today means its row is withdrawn or its grant is missing or revoked.
 * Shared with the regenerate's carry-forward, which applies the same rule.
 */
export async function removalAsked(slug: string, id: string, tables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">): Promise<boolean> {
  const row = await tables.ownerMedia.getById(slug, id);
  const grant = row ? await tables.sitePhotoGrants.getById(slug, row.consentGrantId) : null;
  return row !== null && (row.reviewStatus === "withdrawn" || !grant || grant.revokedAt !== null);
}

/** The other half of the served before and after pair, or null when `id` is not a half of it. */
export function servedPairPartner(served: OwnerPhotoMap, id: string): string | null {
  const before = served.job_before?.mediaId;
  const after = served.job_after?.mediaId;
  if (!before || !after || before === after) return null;
  if (id === before) return after;
  if (id === after) return before;
  return null;
}

/**
 * docs/03 INV-14, "Ruling 2026-09-27, half a before/after pair withdrawn",
 * item 1: the id of the asked half when `id` is the other half of the served
 * pair and that half is itself asked on B1's terms (withdrawn, or its grant
 * missing or revoked), else null. Narrow by construction: only the served
 * pair's other half, and only when its own half is asked; a floor miss or an
 * unrequested drop of the half never reaches it.
 */
export async function pairPartnerAsked(
  slug: string,
  id: string,
  served: OwnerPhotoMap,
  tables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">,
): Promise<string | null> {
  const half = servedPairPartner(served, id);
  return half !== null && (await removalAsked(slug, half, tables)) ? half : null;
}

/** Why a served photo may leave the site without refusal (ruling B1, and the half-pair ruling's one exemption). */
export type RemovalCause = { readonly kind: "asked" } | { readonly kind: "pair_partner"; readonly because: string };

/**
 * The one shared B1 check, used by the promote's B1 loop and the
 * regenerate's carry-forward so the two never diverge: `asked` when the
 * owner asked for this photo to come down, `pair_partner` when it is the
 * other half of the served pair whose half he asked for, null otherwise
 * (the caller refuses).
 */
export async function removalCause(
  slug: string,
  id: string,
  served: OwnerPhotoMap,
  tables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">,
): Promise<RemovalCause | null> {
  if (await removalAsked(slug, id, tables)) return { kind: "asked" };
  const because = await pairPartnerAsked(slug, id, served, tables);
  return because ? { kind: "pair_partner", because } : null;
}

/** One pair partner removal as the ledger records it: the partner id and the asked half that caused it. */
export interface PairPartnerRemoval {
  readonly removed: string;
  readonly because: string;
}

/** The pair partner removals among `causes`, sorted by partner id. */
export function pairPartnersOf(causes: ReadonlyMap<string, RemovalCause>): PairPartnerRemoval[] {
  return [...causes.entries()]
    .filter((e): e is [string, Extract<RemovalCause, { kind: "pair_partner" }>] => e[1].kind === "pair_partner")
    .map(([removed, cause]) => ({ removed, because: cause.because }))
    .sort((a, b) => a.removed.localeCompare(b.removed));
}

/** A photo that comes off with a withdraw because it is the other half of the served pair (the half-pair ruling, item 5). */
export interface WithdrawPartner {
  /** The partner that comes off and stays approved. */
  readonly partner: string;
  /** The half being withdrawn. */
  readonly because: string;
  /** The partner's own half of the pair. */
  readonly partnerHalf: "before" | "after";
}

/**
 * What an operator is told before a withdraw of `ids` (the half-pair ruling,
 * item 5): for each id that is a half of the served pair, the other half,
 * when it is not itself being withdrawn and is not already asked down. Read
 * only. Empty when nothing is served or no id is a pair half.
 */
export async function withdrawPairPartners(
  slug: string,
  ids: readonly string[],
  deps: { readonly tables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">; readonly readServed: (slug: string) => Promise<ServedSite | null> },
): Promise<WithdrawPartner[]> {
  const served = await deps.readServed(slug);
  if (!served?.inputs) return [];
  const map = ownerMapOf(served.inputs);
  const asking = new Set(ids);
  const out: WithdrawPartner[] = [];
  for (const id of [...asking].sort()) {
    const partner = servedPairPartner(map, id);
    if (!partner || asking.has(partner) || (await removalAsked(slug, partner, deps.tables))) continue;
    out.push({ partner, because: id, partnerHalf: map.job_after?.mediaId === partner ? "after" : "before" });
  }
  return out;
}

/** The operator line for one withdraw partner, for `photo-link --withdraw` and the /ops/uploads withdraw confirm. Operator-only text. */
export function withdrawPartnerLine(p: WithdrawPartner): string {
  const other = p.partnerHalf === "after" ? "before" : "after";
  return `Its ${p.partnerHalf} photo, ${p.partner}, is the other half of the before and after pair on the site, so it comes off the site too. It stays approved: its grant and stored copy are kept, and it can go back up beside a new ${other} photo of that job.`;
}

/** A version's owner-photo change, as the ledger writes it. `pairPartners` names each removed partner of an asked half (the half-pair ruling, item 3). */
export interface OwnerChange {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly pairPartners?: readonly PairPartnerRemoval[];
}

async function writeActions(slug: string, ref: string, change: OwnerChange, deps: PromoteDeps, at: string): Promise<SitePhotoActionRow[]> {
  // Grouped by the grant each photo was sent under (never rewritten, the
  // INV-14 ruling's rule 3): one row when they share a grant, the usual case.
  // A pair partner's removal lands on the partner's own grant, like any
  // removed id, and that row also says why (`pairPartners`).
  const byGrant = new Map<string, { added: string[]; removed: string[]; pairPartners: PairPartnerRemoval[] }>();
  const partnerOf = new Map((change.pairPartners ?? []).map((p) => [p.removed, p]));
  const put = async (id: string, side: "added" | "removed") => {
    // Any status: a photo taken down is withdrawn by now, and its row still names its grant.
    const row = await deps.tables.ownerMedia.getById(slug, id);
    if (!row) throw new Error(`Owner photo ${id} has no media row, so no action_log row can name its grant (INV-1).`);
    const entry = byGrant.get(row.consentGrantId) ?? { added: [], removed: [], pairPartners: [] };
    entry[side].push(id);
    const partner = side === "removed" ? partnerOf.get(id) : undefined;
    if (partner) entry.pairPartners.push({ removed: partner.removed, because: partner.because });
    byGrant.set(row.consentGrantId, entry);
  };
  for (const id of change.added) await put(id, "added");
  for (const id of change.removed) await put(id, "removed");
  const rows: SitePhotoActionRow[] = [];
  for (const [grant, ids] of [...byGrant.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    rows.push(
      await deps.review.siteActions.insert(slug, {
        id: (deps.newId ?? randomUUID)(),
        consentGrantId: grant,
        action: SITE_PHOTOS_PROMOTE_ACTION,
        target: `site:${ref}`,
        payload: {
          siteRef: ref,
          added: ids.added,
          removed: ids.removed,
          ...(ids.pairPartners.length > 0 ? { pairPartners: ids.pairPartners } : {}),
        },
        performedAt: at,
      }),
    );
  }
  return rows;
}

const refOfRow = (row: SitePhotoActionRow) => (row.payload as { siteRef?: unknown } | null)?.siteRef;

const idList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/**
 * The ids of the version `ref`'s owner-photo change that no action_log row
 * carries yet: an added id is logged only by a row whose `payload.siteRef`
 * is `ref` and whose `added` names it, a removed id likewise on `removed`.
 * Per photo, never per ref (docs/03 INV-14, ruling 2026-09-27 item 2): a
 * two-grant promote whose second row failed has one row naming the ref, and
 * the second grant's photos are still missing.
 */
export function ownerLedgerMissing(
  ref: string,
  change: StoredSiteInputs["ownerChange"],
  rows: readonly SitePhotoActionRow[],
): { added: string[]; removed: string[] } {
  if (!change) return { added: [], removed: [] };
  const added = new Set<string>();
  const removed = new Set<string>();
  for (const row of rows) {
    if (refOfRow(row) !== ref) continue;
    const p = (row.payload ?? {}) as { added?: unknown; removed?: unknown };
    for (const id of idList(p.added)) added.add(id);
    for (const id of idList(p.removed)) removed.add(id);
  }
  return { added: change.added.filter((id) => !added.has(id)), removed: change.removed.filter((id) => !removed.has(id)) };
}

/**
 * True while the version `ref` put a photo up or took one down and some of
 * those ids are on no action_log row naming it (`ownerLedgerMissing`): the
 * swap landed and a ledger write did not. The promote finishes them first
 * (step 1); the regenerate refuses before spending while this holds; CF2's
 * needs-attention group lists it. One function for all three (INV-1).
 */
export function ownerLedgerUnfinished(
  ref: string,
  change: StoredSiteInputs["ownerChange"],
  rows: readonly SitePhotoActionRow[],
): boolean {
  const missing = ownerLedgerMissing(ref, change, rows);
  return missing.added.length > 0 || missing.removed.length > 0;
}

/**
 * Step 1: write the rows the served version's change is missing, only the
 * missing ids, grouped by grant, performed at the version's own
 * `generation.finishedAt` so INV-2's 36 hours run from when the customer's
 * site changed, never from this write (ruling 2026-09-27 item 3). Throws
 * when the ledger read or a write throws; the caller refuses.
 */
async function finishServedLedger(slug: string, served: ServedSite, deps: PromoteDeps, now: () => Date): Promise<void> {
  const change = served.inputs?.ownerChange;
  if (!change || (change.added.length === 0 && change.removed.length === 0)) return;
  const missing = ownerLedgerMissing(served.ref, change, await deps.review.siteActions.listBySlug(slug));
  if (missing.added.length === 0 && missing.removed.length === 0) return;
  const pairPartners = (change.pairPartners ?? []).filter((p) => missing.removed.includes(p.removed));
  await writeActions(slug, served.ref, { ...missing, pairPartners }, deps, served.generation.finishedAt || now().toISOString());
}

/**
 * What the email may say, counted by id against what is served now, never by
 * summing the pending rows' payloads. Rows pile up when a send fails, and a
 * later promote may undo an earlier one: photo X put up (send failed), then X
 * withdrawn. Summed, that reads "1 up, 1 off" while X is on no page. By id:
 * an added id counts only while the served map still carries it, a removed id
 * only while the map does not. Exported for its test.
 */
export function pendingChange(pending: readonly SitePhotoActionRow[], servedNow: ReadonlySet<string>): { added: number; removed: number } {
  const added = new Set<string>();
  const removed = new Set<string>();
  for (const row of pending) {
    const p = (row.payload ?? {}) as { added?: unknown; removed?: unknown };
    for (const id of idList(p.added)) if (servedNow.has(id)) added.add(id);
    for (const id of idList(p.removed)) if (!servedNow.has(id)) removed.add(id);
  }
  return { added: added.size, removed: removed.size };
}

const pairPartnerList = (value: unknown): PairPartnerRemoval[] =>
  Array.isArray(value)
    ? value.filter(
        (v): v is PairPartnerRemoval =>
          typeof v === "object" && v !== null && typeof (v as PairPartnerRemoval).removed === "string" && typeof (v as PairPartnerRemoval).because === "string",
      )
    : [];

/**
 * The half-pair ruling, item 4: which pair line the email carries, decided at
 * send time from a live read. A pending row's `pairPartners` entry counts only
 * while its partner is still approved, its grant unrevoked, and it is not on
 * the served site now; a partner since withdrawn, revoked or put back up
 * drops the line, because "We kept ... can go back up" would be false or
 * stale. "before" when the asked half was the before (the partner is the
 * after), "after" when it was the after. At most one line (one pair is served
 * in v1): the latest row's entry. Null when none holds, or when the served
 * pack cannot say which half the partner is.
 */
export async function pairLineHalf(
  slug: string,
  pending: readonly SitePhotoActionRow[],
  servedNow: ReadonlySet<string>,
  pack: PackId | null,
  tables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">,
): Promise<"before" | "after" | null> {
  if (!pack) return null;
  const kindOf = new Map(slotsFor(pack).map((s) => [s.id, s.kind]));
  const latestFirst = [...pending].sort((a, b) => b.performedAt.localeCompare(a.performedAt) || b.id.localeCompare(a.id));
  for (const row of latestFirst) {
    for (const entry of pairPartnerList((row.payload as { pairPartners?: unknown } | null)?.pairPartners)) {
      if (servedNow.has(entry.removed)) continue;
      const partner = await tables.ownerMedia.getById(slug, entry.removed);
      if (!partner || partner.reviewStatus !== "approved") continue;
      const grant = await tables.sitePhotoGrants.getById(slug, partner.consentGrantId);
      if (!grant || grant.revokedAt !== null) continue;
      const kind = kindOf.get(partner.slot);
      if (kind === "job_after") return "before";
      if (kind === "job_before") return "after";
    }
  }
  return null;
}

/**
 * One photos-up email for every promote row of the tenant still unnotified
 * (this promote's, and any a failed send left behind), then `notified_at` on
 * each. The counts come from `pendingChange` against the served map read at
 * send time. Never throws for a failed send: the rows stay unnotified for
 * INV-2's 36-hour alert, and a re-run of approve or withdraw sends it.
 */
async function notify(
  slug: string,
  rows: readonly SitePhotoActionRow[],
  ready: { to: string; replyTo: string; siteUrl: string; businessName: string; email: PhotoEmailSender },
  deps: PromoteDeps,
  servedIds: ReadonlySet<string>,
): Promise<NotifyResult> {
  const pending = rows.filter((r) => r.notifiedAt === null && r.action === SITE_PHOTOS_PROMOTE_ACTION);
  if (pending.length === 0) return { rows: 0, notified: true };
  // What the owner sees when he opens the link: the served version now. The
  // map this run knows it served stands in only if the read finds none.
  const current = await deps.sites.readServed(slug);
  const servedMapNow = current?.inputs ? idsOf(ownerMapOf(current.inputs)) : servedIds;
  // G1: a photo the owner's gallery draws is on the site too, so it is never
  // told as off. A failed gallery read counts the served map alone: the
  // gallery serve path also draws nothing when its reads fail.
  const servedNow = new Set([...servedMapNow, ...(await galleryShowing(slug, deps))]);
  const { added, removed } = pendingChange(pending, servedNow);
  if (added === 0 && removed === 0) {
    // Not reachable by the promote's own writes: every pending row put a photo
    // up or took one down. Nothing true can be said, so nothing is sent and
    // the rows stay unnotified for INV-2's alert to reach the operator.
    return { rows: pending.length, notified: false, error: "no_true_change" };
  }
  // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
  refuseSampleTenant(slug, "transactional_email");
  try {
    // The pair line needs both halves counted off (the composer refuses it
    // with fewer than 2 removed); the counts still tell the truth by id.
    const pairHalf = removed >= 2 ? await pairLineHalf(slug, pending, servedNow, current?.inputs?.plan.pack ?? null, deps.tables) : null;
    await ready.email.send(
      composePhotosUpEmail({ to: ready.to, replyTo: ready.replyTo, businessName: ready.businessName, siteUrl: ready.siteUrl, added, removed, pairHalf }),
    );
  } catch (err) {
    return { rows: pending.length, notified: false, error: err instanceof Error ? err.name : "send failed" };
  }
  const at = (deps.now ?? (() => new Date()))().toISOString();
  for (const row of pending) await deps.review.siteActions.markNotified(slug, row.id, at);
  return { rows: pending.length, notified: true };
}

async function galleryShowing(slug: string, deps: PromoteDeps): Promise<ReadonlySet<string>> {
  if (!deps.gallery) return new Set();
  try {
    return await deps.gallery.showing(slug);
  } catch {
    return new Set();
  }
}

/**
 * Step 1c (G1, issue #133): the owner gallery photos an ask took off the
 * site that no action_log row carries yet, written with the same
 * `writeActions` a served removal uses, on the served version's ref, at now
 * (the gallery stopped drawing them on the request after the ask, and this is
 * the first run that can see it). Returns how many rows it wrote. Throws when
 * a read or a write throws; the caller refuses `owner_ledger_pending`.
 */
async function finishGalleryLedger(slug: string, served: ServedSite, deps: PromoteDeps, now: () => Date): Promise<number> {
  if (!deps.gallery) return 0;
  const servedIds = new Set([...mediaIdsIn(served.pages), ...(served.inputs ? idsOf(ownerMapOf(served.inputs)) : [])]);
  const found = await deps.gallery.takedowns(slug, servedIds, await deps.review.siteActions.listBySlug(slug));
  if (found.removed.length === 0) return 0;
  const rows = await writeActions(slug, served.ref, { added: [], removed: found.removed, pairPartners: found.pairPartners }, deps, now().toISOString());
  return rows.length;
}

/** What `finishOwnerChange` did. `ledger` is "failed" when a row write threw; the version's `ownerChange` lets a promote re-run write them. */
export interface OwnerChangeFinish {
  readonly ledger: "written" | "failed";
  readonly notify: NotifyResult;
}

/**
 * Steps 6 and 7 for a version another act swapped in: the regenerate's
 * carry-forward (ADR-0023 decision 7), when a photo the owner asked to take
 * down (withdrawn, or its grant revoked) leaves the site in the swap. The
 * same ledger rows and the same email a promote writes for that removal, so
 * a takedown is logged on its grant (INV-1) and told (INV-14 B5) whichever
 * act carried it out. Never throws: a failed row write leaves the version's
 * `ownerChange` for a promote re-run to finish, and a failed send leaves the
 * rows unnotified for INV-2's alert.
 */
export async function finishOwnerChange(
  slug: string,
  ref: string,
  change: OwnerChange,
  /** The owner photos the swapped-in version shows, for the email's counts if the served read finds none. */
  placed: ReadonlySet<string>,
  businessName: string,
  deps: PromoteDeps,
): Promise<OwnerChangeFinish> {
  const at = (deps.now ?? (() => new Date()))().toISOString();
  try {
    await writeActions(slug, ref, change, deps, at);
  } catch (err) {
    return { ledger: "failed", notify: { rows: 0, notified: false, error: err instanceof Error ? err.name : "ledger write failed" } };
  }
  try {
    if (!deps.email || !deps.replyTo) return { ledger: "written", notify: { rows: 0, notified: false, error: "no_email_sender" } };
    const to = await deps.recipient(slug);
    if (!to) return { ledger: "written", notify: { rows: 0, notified: false, error: "no_recipient" } };
    const siteUrl = await deps.siteLink(slug);
    const ready = { to, replyTo: deps.replyTo, siteUrl, businessName, email: deps.email };
    return { ledger: "written", notify: await notify(slug, await deps.review.siteActions.listBySlug(slug), ready, deps, placed) };
  } catch (err) {
    return { ledger: "written", notify: { rows: 0, notified: false, error: err instanceof Error ? err.name : "notify failed" } };
  }
}

// ------------------------------------------- step 1b and step 2, shared

/** Step 1b's four misses: no photo goes up when the photos-up email cannot be sent. */
export type PhotoEmailMiss = "no_email_sender" | "no_reply_to" | "no_recipient" | "no_site_link";

/** Everything the photos-up email needs, once step 1b passes. */
export interface PhotoEmailReady {
  readonly to: string;
  readonly replyTo: string;
  readonly siteUrl: string;
  readonly email: PhotoEmailSender;
}

export type PhotoEmailPreflight =
  | { readonly ok: true; readonly ready: PhotoEmailReady }
  | { readonly ok: false; readonly reason: PhotoEmailMiss; readonly detail: string };

/**
 * Step 1b, the email preflight, read only: a transactional sender, a watched
 * reply-to, the account address and a site link. The one copy, used by the
 * promote and by a first generation before it offers a photo source (docs/03
 * INV-14, "Ruling 2026-09-28, a first generation places approved owner
 * photos", GP2): a photo goes up only when the email that tells the owner can
 * be sent. A throw from the recipient read propagates, as it always has in
 * the promote; the generation's caller turns any throw into "no photos".
 */
export async function photoEmailPreflight(
  slug: string,
  deps: Pick<PromoteDeps, "email" | "replyTo" | "recipient" | "siteLink">,
): Promise<PhotoEmailPreflight> {
  if (!deps.email) return { ok: false, reason: "no_email_sender", detail: "No transactional sender carries the photos-up email; no photo goes up without it." };
  if (!deps.replyTo) return { ok: false, reason: "no_reply_to", detail: "NORTHLIGHT_REPLY_TO is not a watched inbox address; the takedown channel would not exist." };
  const to = await deps.recipient(slug);
  if (!to) return { ok: false, reason: "no_recipient", detail: "The tenant has no account address to tell." };
  let siteUrl: string;
  try {
    siteUrl = await deps.siteLink(slug);
  } catch {
    return { ok: false, reason: "no_site_link", detail: "No link to the site can be made (the preview secret is not set)." };
  }
  return { ok: true, ready: { to, replyTo: deps.replyTo, siteUrl, email: deps.email } };
}

/** Step 2's live rows, or the served photo whose variant cannot be read now (ruling B1 refuses the run). */
export type LiveOwnerRows =
  | { readonly kind: "rows"; readonly usable: readonly OwnerMediaRow[]; readonly skipped: readonly SkippedPhoto[] }
  | { readonly kind: "served_unreadable"; readonly mediaId: string };

/**
 * Step 2's reads, over LIVE rows and never a stored map: approved rows, their
 * grants unrevoked, their 640 WebP variant readable. With a pack, a row whose
 * slot is not the pack's is skipped `not_in_pack`; with none (a first
 * generation, whose pack is PLAN's output), `buildOwnerMap` places only the
 * pack's slots later. A served photo whose variant cannot be read stops the
 * read (ruling B1), unless it is the partner of a half the owner asked down.
 * The one builder, used by the promote and by a first generation's photo
 * source (GP3).
 */
export async function liveOwnerRows(
  slug: string,
  deps: Pick<PromoteDeps, "tables" | "review" | "bytes">,
  scope: { readonly pack: PackId | null; readonly served?: OwnerPhotoMap },
): Promise<LiveOwnerRows> {
  const servedMap = scope.served ?? {};
  const servedIds = idsOf(servedMap);
  const approved = await deps.review.ownerReview.listByStatus(slug, "approved");
  const packSlots = scope.pack ? new Set(slotsFor(scope.pack).map((s) => s.id)) : null;
  const usable: OwnerMediaRow[] = [];
  const skipped: SkippedPhoto[] = [];
  for (const row of approved) {
    if (packSlots && !packSlots.has(row.slot)) {
      skipped.push({ mediaId: row.id, why: "not_in_pack" });
      continue;
    }
    const grant = await deps.tables.sitePhotoGrants.getById(slug, row.consentGrantId);
    if (!grant || grant.revokedAt !== null) {
      skipped.push({ mediaId: row.id, why: "grant_revoked" });
      continue;
    }
    if (!(await ownerVariantReadable(row, deps.bytes))) {
      // Ruling B1: a photo already on the served site is never taken down by
      // a storage failure. A new photo may wait; a served one stops the run,
      // unless it is the partner of a half the owner asked down: it is
      // leaving anyway, and a storage failure never blocks a takedown he
      // asked for (the half-pair ruling, item 1).
      if (servedIds.has(row.id) && !(await pairPartnerAsked(slug, row.id, servedMap, deps.tables))) {
        return { kind: "served_unreadable", mediaId: row.id };
      }
      skipped.push({ mediaId: row.id, why: "variants_missing" });
      continue;
    }
    usable.push(row);
  }
  return { kind: "rows", usable, skipped };
}

// ------------------------------------------------------------ the promote

export async function promoteOwnerPhotos(slug: string, deps: PromoteDeps): Promise<PromoteOutcome> {
  const now = deps.now ?? (() => new Date());
  const refuse = (reason: PromoteRefusal, detail: string): PromoteOutcome => ({ kind: "refused", reason, detail });

  // 1. The served site, and its own missing ledger rows before any refusal
  // (CF4): a row needs neither facts nor a sender.
  const served = await deps.sites.readServed(slug);
  let galleryRows = 0;
  if (served) {
    try {
      await finishServedLedger(slug, served, deps, now);
    } catch (err) {
      return refuse(
        "owner_ledger_pending",
        `The live version (${served.ref}) changed owner photos and its action_log rows could not be written (${err instanceof Error ? err.name : "write failed"}); nothing was rendered or swapped. Re-run the same command when the ledger answers.`,
      );
    }
    // 1c. The owner gallery's takedowns (G1): a gallery photo is off the site
    // from the request after the ask, so its row is owed whatever the rest of
    // this run does.
    try {
      galleryRows = await finishGalleryLedger(slug, served, deps, now);
    } catch (err) {
      return refuse(
        "owner_ledger_pending",
        `A photo the owner's gallery showed was taken down and its action_log row could not be read or written (${err instanceof Error ? err.name : "write failed"}); nothing was rendered or swapped. Re-run the same command when the ledger answers.`,
      );
    }
  }

  // 1b. Preflight. Nothing else is written above the swap except a failure record.
  const email = await photoEmailPreflight(slug, deps);
  if (!email.ok) return refuse(email.reason, email.detail);
  const { to, siteUrl } = email.ready;

  // G1: a refusal past the preflight still tells the owner about a gallery
  // takedown this run logged. The photo is already off the site (the gallery
  // is drawn per request), so the email is true whether or not the served
  // version can be rebuilt; without this it would wait for INV-2's alert.
  let knownRecord: ProspectRecord | null | undefined;
  const tellGallery = async (): Promise<NotifyResult | undefined> => {
    if (galleryRows === 0 || !served) return undefined;
    const rec = knownRecord === undefined ? await deps.prospect(slug) : knownRecord;
    if (!rec) return { rows: 0, notified: false, error: "no_business_name" };
    const servedIds = served.inputs ? idsOf(ownerMapOf(served.inputs)) : new Set<string>();
    return notify(slug, await deps.review.siteActions.listBySlug(slug), { ...email.ready, businessName: rec.facts.displayName }, deps, servedIds);
  };
  const refuseTold = async (reason: PromoteRefusal, detail: string): Promise<PromoteOutcome> => {
    const told = await tellGallery();
    return told ? { kind: "refused", reason, detail, notify: told } : refuse(reason, detail);
  };

  if (!served) return refuse("no_served_site", "Nothing is served yet. The approval stands; the next generation starts from it.");
  const inputs = served.inputs;
  if (!inputs) return refuseTold("no_inputs", "The served site was stored before its inputs were, so it cannot be rebuilt without a model. Regenerate it first.");
  const record = await deps.prospect(slug);
  knownRecord = record;
  if (!record || factsDigest(record.facts) !== inputs.factsSha256 || proofDigest(record.proof) !== inputs.proofSha256 || (record.seed ?? slug) !== inputs.seed) {
    return refuseTold("inputs_changed", "The facts, proof or seed on record changed since the served site was generated; a rebuild would change more than photos.");
  }
  const businessName = record.facts.displayName;
  const ready = { ...email.ready, businessName };

  // 2. The map, from approved rows whose grant and variants hold.
  const servedMap = ownerMapOf(inputs);
  const servedIds = idsOf(servedMap);
  const live = await liveOwnerRows(slug, deps, { pack: inputs.plan.pack, served: servedMap });
  if (live.kind === "served_unreadable") {
    return refuseTold(
      "variants_unreadable",
      `A photo on the served site (${live.mediaId}) cannot be read from storage now; the served site was not changed. Re-run the same command when storage answers.`,
    );
  }
  const { usable, skipped } = live;
  const offered = buildOwnerMap(inputs.plan.pack, usable, servedIds);
  const rowsById = new Map(usable.map((r) => [r.id, r]));

  // 3. Render, and keep only what the renderer drew.
  const ctx = { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) };
  const offeredIds = idsOf(offered);
  const map = placedOwnerMap(inputs, ctx, offered);
  const nextIds = idsOf(map);
  const added = [...nextIds].filter((id) => !servedIds.has(id)).sort();
  const removed = [...servedIds].filter((id) => !nextIds.has(id)).sort();

  // Ruling B1: a served photo leaves only when the owner asked, which today
  // means it was withdrawn or its grant was revoked, or when it is the other
  // half of the served pair whose half he asked down (the half-pair ruling,
  // item 1: half a pair never renders). Anything else taking it off (a
  // renderer change, a map change, a floor miss) refuses, writing nothing, so
  // the removal email never tells him about a removal he did not cause.
  const causes = new Map<string, RemovalCause>();
  for (const id of removed) {
    const cause = await removalCause(slug, id, servedMap, deps.tables);
    if (cause) causes.set(id, cause);
    else {
      const floor = servedFloorProblem(inputs.plan.pack, servedMap, id, rowsById);
      if (floor) {
        return refuseTold(
          "owner_photo_below_floor",
          `A photo on the served site (${id}) is under the size floor of its position (${floor}), so a rebuild would drop it; the served site was not changed.`,
        );
      }
      return refuseTold("unrequested_removal", `A photo on the served site (${id}) would come down without the owner asking; the served site was not changed.`);
    }
  }

  if (added.length === 0 && removed.length === 0) {
    // Nothing new to put up. Step 1 already finished this version's ledger
    // rows (at its own finishedAt); what is left is its email.
    const notifyResult = await notify(slug, await deps.review.siteActions.listBySlug(slug), ready, deps, nextIds);
    return { kind: "unchanged", placed: [...nextIds].sort(), skipped, notify: notifyResult };
  }

  const pairPartners = pairPartnersOf(causes);
  const nextInputs: StoredSiteInputs = {
    ...inputs,
    ownerPhotos: map,
    ownerChange: { added, removed, ...(pairPartners.length > 0 ? { pairPartners } : {}) },
  };
  const started = Date.now();
  const pages = renderFromInputs(nextInputs, ctx);
  const drawnAgain = new Set([...mediaIdsIn(pages)].filter((id) => offeredIds.has(id)));

  // 4. The full gate over exactly what would be served.
  const media = deps.stockMedia ? await deps.stockMedia(slug) : undefined;
  const gated = gateOwnerPhotos({ inputs: nextInputs, pages, record, map, rows: rowsById, ...(media ? { media } : {}) });
  const sameDraw = drawnAgain.size === nextIds.size && [...nextIds].every((id) => drawnAgain.has(id));
  const mediaIds = [...nextIds].sort();
  const recordBlocked = async (findings: readonly Finding[]) => {
    const count = findings.filter((f) => f.severity === "blocker").length;
    await deps.sites.recordFailure(slug, {
      error: `Owner photo promote failed the QA gate: ${count} blocker${count === 1 ? "" : "s"}.`,
      at: now().toISOString(),
      findings: [...findings],
      mediaIds,
    });
  };
  const failed = async (findings: readonly Finding[]): Promise<PromoteOutcome> => {
    await recordBlocked(findings);
    const told = await tellGallery();
    return { kind: "qa_failed", findings: findings.filter((f) => f.severity === "blocker"), mediaIds, ...(told ? { notify: told } : {}) };
  };
  if (!gated.passed || !sameDraw) {
    const findings: Finding[] = sameDraw
      ? gated.qa.findings
      : [...gated.qa.findings, { severity: "blocker", rule: "ADR-0019 render-unstable", where: "owner photos", detail: "The renderer drew a different set of photos from the same map twice." }];
    return failed(findings);
  }

  // 4b. On a live site the publish gate runs too. A version it refuses is not
  // swapped in, unless a photo is coming off: that one never keeps serving, so
  // the swap happens unpublished and the host answers the retry page.
  const onLive = await gateLiveSwap(deps.livePublish, slug, served.ref, { inputs: nextInputs, channel: "promote" }, record, deps.tables);
  if (onLive.refused.length > 0 && removed.length === 0) return failed(onLive.refused);

  // 5. The swap.
  const finishedAt = now();
  const result = await deps.sites.promote(slug, {
    replaces: served.ref,
    site: {
      pages,
      inputs: nextInputs,
      generation: {
        channel: "promote",
        costUsd: 0,
        ms: Date.now() - started,
        startedAt: new Date(started).toISOString(),
        finishedAt: finishedAt.toISOString(),
        qa: gated.qa,
      },
    },
  });
  if (result.outcome === "stale") return { kind: "stale" };
  if (onLive.refused.length > 0) await recordBlocked(onLive.refused);
  await onLive.publish?.(result.ref);

  // 6 and 7. The ledger, then the notice.
  await writeActions(slug, result.ref, { added, removed, pairPartners }, deps, finishedAt.toISOString());
  const notifyResult = await notify(slug, await deps.review.siteActions.listBySlug(slug), ready, deps, nextIds);
  return { kind: "promoted", ref: result.ref, added, removed, skipped, notify: notifyResult };
}
