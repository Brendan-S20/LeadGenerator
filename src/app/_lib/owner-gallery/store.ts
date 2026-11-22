import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { checkGalleryCaption, type CaptionReason } from "@/lib/pipeline/gallery-caption";
import { pairFloorProblem } from "@/lib/design/owner-positions";
import { slotsFor, type SlotKind } from "@/lib/photos/slots";
import type { PackId } from "@/lib/industry/packs";
import type { BusinessFacts } from "@/lib/schemas/site";
import { isDbError } from "@/lib/providers/db/errors";
import type { OwnerGalleryPairRow, OwnerGalleryTable, OwnerMediaReviewTable, OwnerMediaRow, OwnerMediaTable, SitePhotoGrantsTable } from "@/lib/providers/db/types";
import { isGalleryId, OWNER_GALLERY_CAPTION_MAX, OWNER_GALLERY_MAX_PAIRS } from "@/lib/providers/db/owner-gallery";
import { memoryOwnerGallery } from "./memory";

/**
 * Issue #66: the owner's before and after gallery. Growth and Command only,
 * on an active or past-due plan (a past-due site still serves, 0035), as the
 * offer banner (ADR-0037). Foundation keeps today's one pair block, which the
 * operator's promote places; nothing here touches it.
 *
 * WHAT A PAIR MAY HOLD. Two of this tenant's own photos, each approved by the
 * operator's review (ADR-0019 decision 6), each under a consent grant that is
 * not revoked, the first sent for one of the pack's before slots and the
 * second for one of its after slots, together meeting the pair floor (both
 * halves large enough and the same orientation, docs/05 section 7). A photo
 * sits in one pair at most. The owner pairs them, so the owner, not the
 * product, says these two photos are the same job; the caption is the
 * owner's own words and passes `checkGalleryCaption` (no claim the confirmed
 * record does not carry, INV-9).
 *
 * The same rules are read again on every serve (`./serve.ts`): a photo
 * withdrawn, a grant revoked, a caption a later fact edit made unsupported,
 * or a plan that no longer carries the gallery takes the pair off the site on
 * the next request, with nothing to regenerate.
 *
 * REAL OWNERS. A real owner's photos arrive only through the photo link,
 * which may be minted for one only while U2, U7 and G1 hold
 * (`REAL_OWNER_LINK_CONDITIONS`). U2 and U7 hold on the delivered link email
 * with a watched reply-to posted on issue #66. This module does not mint,
 * send or change that gate; `photoLinkOn` reads it, so /account says whether
 * the link is on.
 */

const BACKEND = selectDataBackend();

export function ownerGalleryStore(): OwnerGalleryTable {
  return BACKEND === "postgres" ? storeDb().ownerGallery : memoryOwnerGallery();
}

export function ownerGalleryAvailable(subscription: Pick<SubscriptionRecord, "state" | "tier">): boolean {
  return (
    (subscription.state === "active" || subscription.state === "past_due") &&
    (subscription.tier === "growth" || subscription.tier === "command")
  );
}

/** The photo reads a pair needs: the row, its grant, and the tenant's approved photos. */
export interface GalleryPhotoTables {
  readonly ownerMedia: Pick<OwnerMediaTable, "getById">;
  readonly sitePhotoGrants: Pick<SitePhotoGrantsTable, "getById">;
  readonly ownerReview: Pick<OwnerMediaReviewTable, "listByStatus">;
}

export type GalleryHalf = Extract<SlotKind, "job_before" | "job_after">;

/** The half a photo was sent for, from the pack's own slots, or null when it was sent for anything else. */
export function halfOf(pack: PackId, slotId: string): GalleryHalf | null {
  const kind = slotsFor(pack).find((s) => s.id === slotId)?.kind;
  return kind === "job_before" || kind === "job_after" ? kind : null;
}

/** True when the pack asks for before and after photos at all. */
export function packTakesPairs(pack: PackId): boolean {
  const kinds = new Set(slotsFor(pack).map((s) => s.kind));
  return kinds.has("job_before") && kinds.has("job_after");
}

/**
 * The row, when it may be one half of a pair on this tenant's site: this
 * tenant's owner upload, approved, sent for `half`, under a live grant. Null
 * otherwise, never a reason: a refusal says only that the photo is not
 * available.
 */
export async function usableHalf(
  slug: string,
  mediaId: string,
  half: GalleryHalf,
  pack: PackId,
  tables: Pick<GalleryPhotoTables, "ownerMedia" | "sitePhotoGrants">,
): Promise<OwnerMediaRow | null> {
  if (!isGalleryId(mediaId)) return null;
  const row = await tables.ownerMedia.getById(slug, mediaId);
  if (!row || row.slug !== slug || row.license !== "owner_upload" || row.reviewStatus !== "approved") return null;
  if (halfOf(pack, row.slot) !== half) return null;
  const grant = await tables.sitePhotoGrants.getById(slug, row.consentGrantId);
  if (!grant || grant.revokedAt !== null) return null;
  return row;
}

export interface PairablePhoto {
  readonly mediaId: string;
  readonly width: number;
  readonly height: number;
}

/** The approved photos not yet in a pair, by half, oldest first. */
export async function pairablePhotos(
  slug: string,
  pack: PackId,
  pairs: readonly OwnerGalleryPairRow[],
  tables: GalleryPhotoTables,
): Promise<{ befores: PairablePhoto[]; afters: PairablePhoto[] }> {
  const used = new Set(pairs.flatMap((p) => [p.beforeMediaId, p.afterMediaId]));
  const befores: PairablePhoto[] = [];
  const afters: PairablePhoto[] = [];
  for (const row of await tables.ownerReview.listByStatus(slug, "approved")) {
    if (used.has(row.id) || row.license !== "owner_upload") continue;
    const half = halfOf(pack, row.slot);
    if (half === null) continue;
    const grant = await tables.sitePhotoGrants.getById(slug, row.consentGrantId);
    if (!grant || grant.revokedAt !== null) continue;
    (half === "job_before" ? befores : afters).push({ mediaId: row.id, width: row.width, height: row.height });
  }
  return { befores, afters };
}

// ------------------------------------------------------------- the owner's acts

export type GalleryRefusal = "unavailable" | "full" | "photos" | "mismatch" | "taken" | "length" | "claims" | "not_found";

export type GalleryResult = { ok: true } | { ok: false; reason: GalleryRefusal; reasons?: CaptionReason[] };

export interface GalleryContext {
  readonly facts: BusinessFacts;
  readonly packId: PackId | null;
  readonly tables: GalleryPhotoTables;
  readonly store?: OwnerGalleryTable;
  readonly now?: Date;
}

/** A caption as saved: trimmed, one line, within the length, through the claims check. */
function captionProblem(caption: string, ctx: GalleryContext): GalleryResult | null {
  const text = caption.trim();
  if (text.length < 1 || text.length > OWNER_GALLERY_CAPTION_MAX || /[\r\n]/.test(text)) return { ok: false, reason: "length" };
  const check = checkGalleryCaption(text, ctx.facts, ctx.packId ?? undefined, ctx.now ?? new Date());
  return check.ok ? null : { ok: false, reason: "claims", reasons: check.reasons };
}

/** Adds a pair at the end of the gallery after every rule above. Nothing is written on a refusal. */
export async function addOwnerPair(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: { readonly beforeMediaId: string; readonly afterMediaId: string; readonly caption: string; readonly setBy: string },
  ctx: GalleryContext,
): Promise<GalleryResult> {
  if (!ownerGalleryAvailable(subscription) || ctx.packId === null || !packTakesPairs(ctx.packId)) return { ok: false, reason: "unavailable" };
  const store = ctx.store ?? ownerGalleryStore();
  if ((await store.list(slug)).length >= OWNER_GALLERY_MAX_PAIRS) return { ok: false, reason: "full" };
  const before = await usableHalf(slug, input.beforeMediaId, "job_before", ctx.packId, ctx.tables);
  const after = await usableHalf(slug, input.afterMediaId, "job_after", ctx.packId, ctx.tables);
  if (!before || !after) return { ok: false, reason: "photos" };
  if (pairFloorProblem(before, after)) return { ok: false, reason: "mismatch" };
  const refused = captionProblem(input.caption, ctx);
  if (refused) return refused;
  try {
    await store.add(slug, { beforeMediaId: before.id, afterMediaId: after.id, caption: input.caption.trim(), setBy: input.setBy, at: ctx.now ?? new Date() });
  } catch (error) {
    // A photo another save put in a pair first, or the cap reached in between.
    if (isDbError(error) && error.kind === "conflict") return { ok: false, reason: "taken" };
    throw error;
  }
  return { ok: true };
}

export async function captionOwnerPair(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: { readonly id: string; readonly caption: string; readonly setBy: string },
  ctx: GalleryContext,
): Promise<GalleryResult> {
  if (!ownerGalleryAvailable(subscription)) return { ok: false, reason: "unavailable" };
  const refused = captionProblem(input.caption, ctx);
  if (refused) return refused;
  const row = await (ctx.store ?? ownerGalleryStore()).setCaption(slug, input.id, input.caption.trim(), { setBy: input.setBy, at: ctx.now ?? new Date() });
  return row ? { ok: true } : { ok: false, reason: "not_found" };
}

/** Moves one pair a place up or down. At an end, it stays and the result is still ok. */
export async function moveOwnerPair(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  input: { readonly id: string; readonly direction: "up" | "down"; readonly setBy: string },
  ctx: Pick<GalleryContext, "store" | "now">,
): Promise<GalleryResult> {
  if (!ownerGalleryAvailable(subscription)) return { ok: false, reason: "unavailable" };
  const store = ctx.store ?? ownerGalleryStore();
  const ids = (await store.list(slug)).map((p) => p.id);
  const at = ids.indexOf(input.id);
  if (at < 0) return { ok: false, reason: "not_found" };
  const to = input.direction === "up" ? at - 1 : at + 1;
  if (to < 0 || to >= ids.length) return { ok: true };
  [ids[at], ids[to]] = [ids[to]!, ids[at]!];
  return (await store.setOrder(slug, ids, { setBy: input.setBy, at: ctx.now ?? new Date() })) ? { ok: true } : { ok: false, reason: "not_found" };
}

/** Takes a pair off. Allowed on any plan: taking something off a site is always allowed. */
export async function removeOwnerPair(slug: string, id: string, store: OwnerGalleryTable = ownerGalleryStore()): Promise<GalleryResult> {
  if (!(await store.remove(slug, id))) return { ok: false, reason: "not_found" };
  // Issue #283: taking a pair off a published site is never outlived by the edge's copy.
  await purgeTenantCache(slug);
  return { ok: true };
}

// ------------------------------------------------------------- the /account view

/**
 * Whether a pair draws on the site right now, read as the serve path reads it
 * (the compliance review of #66, findings 1 and 3): `photo_off` when either
 * photo is withdrawn, rejected or under a revoked grant (half a pair never
 * draws), `caption` when the confirmed record no longer supports the caption.
 */
export type GalleryPairStatus = "showing" | "photo_off" | "caption";

export interface OwnerGalleryPairView extends OwnerGalleryPairRow {
  readonly status: GalleryPairStatus;
  /** Which halves may still be shown to the owner; an unusable half's thumbnail is the 404. */
  readonly beforeShown: boolean;
  readonly afterShown: boolean;
  readonly reasons?: readonly CaptionReason[];
}

export interface OwnerGalleryView {
  readonly pairs: readonly OwnerGalleryPairView[];
  readonly befores: readonly PairablePhoto[];
  readonly afters: readonly PairablePhoto[];
  readonly max: number;
  /** False while the photo link cannot reach a real owner (U2, U7; #58). */
  readonly photoLinkOn: boolean;
  /** False when the plan no longer carries the gallery but pairs remain, which the owner may still take off. */
  readonly available: boolean;
}

/** What /account shows: null where the plan has no gallery and nothing is left to take off, or the pack asks for no pairs. */
export async function ownerGalleryView(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  packId: PackId | null,
  tables: GalleryPhotoTables,
  store: OwnerGalleryTable = ownerGalleryStore(),
  facts?: BusinessFacts,
  now: Date = new Date(),
): Promise<OwnerGalleryView | null> {
  if (packId === null || !packTakesPairs(packId)) return null;
  const available = ownerGalleryAvailable(subscription);
  const rows = await store.list(slug);
  if (!available && rows.length === 0) return null;
  const pairs: OwnerGalleryPairView[] = [];
  for (const row of rows) {
    const beforeShown = (await usableHalf(slug, row.beforeMediaId, "job_before", packId, tables)) !== null;
    const afterShown = (await usableHalf(slug, row.afterMediaId, "job_after", packId, tables)) !== null;
    const check = facts ? checkGalleryCaption(row.caption, facts, packId, now) : ({ ok: true } as const);
    const status: GalleryPairStatus = !beforeShown || !afterShown ? "photo_off" : check.ok ? "showing" : "caption";
    pairs.push({ ...row, status, beforeShown, afterShown, ...(check.ok ? {} : { reasons: check.reasons }) });
  }
  const { befores, afters } = available ? await pairablePhotos(slug, packId, rows, tables) : { befores: [], afters: [] };
  return { pairs, befores, afters, max: OWNER_GALLERY_MAX_PAIRS, photoLinkOn: realOwnerConditionsMet(), available };
}
