import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { PairPartnerRemoval } from "@/app/_lib/photos/promote";
import { SITE_PHOTOS_PROMOTE_ACTION, type SitePhotoActionRow } from "@/app/_lib/photos/review-tables";
import { checkGalleryCaption } from "@/lib/pipeline/gallery-caption";
import type { PackId } from "@/lib/industry/packs";
import type { OwnerGalleryPairRow, OwnerGalleryTable, OwnerMediaRow } from "@/lib/providers/db/types";
import type { BusinessFacts } from "@/lib/schemas/site";
import { isGalleryId } from "@/lib/providers/db/owner-gallery";
import { halfOf, ownerGalleryAvailable, packTakesPairs, usableHalf, type GalleryHalf, type GalleryPhotoTables } from "./store";

/**
 * G1, the compliance review of #66 (finding 1), issue #133: a photo that
 * shows only through the owner's gallery (`owner_gallery_pairs`) and is then
 * withdrawn or loses its grant writes its `site_photos` action_log row and is
 * told in the B5 removal email, with the pair line for its partner, the same
 * way a served photo is (INV-1, INV-2, INV-14 B5 and the half-pair ruling of
 * 2026-09-27).
 *
 * The gallery is drawn per request (`./serve.ts`, ADR-0040), so no stored
 * version changes when one of its photos is withdrawn: the pair is simply
 * left out of the next response. Nothing in the promote's own diff of the
 * served map sees that. This module is the read that does. The promote calls
 * it at step 1, beside the served version's own unfinished ledger, through
 * `PromoteDeps.gallery` (so the promote's import closure stays as it is), and
 * writes what it returns with the same `writeActions` a served removal uses:
 * the same class, action, target, payload shape and grant grouping.
 *
 * WHAT COUNTS AS TAKEN DOWN. A pair in the owner's list that would still draw
 * on every rule the serve path reads (the plan carries the gallery, the pack
 * takes pairs, the caption passes against the record) except that one or both
 * of its halves were asked down on ruling B1's terms: the row withdrawn, or
 * its grant missing or revoked. Each asked half is removed as asked. A half
 * that is still usable beside an asked half came off with it (half a pair
 * never draws) and is removed as a pair partner of the asked half, which
 * stays approved, its grant and bytes untouched. A pair that would not draw
 * for any other reason (plan lapsed, caption the record no longer supports,
 * a half rejected) was not on the site, so nothing is written for it.
 *
 * NOT DOUBLE COUNTED. An id the served version carries is the promote's own
 * (its map diff and `removalCause` log it), so it is left out here. An id
 * already on a `site_photos.promote` row's `removed` list performed at or
 * after the pair was made has been logged for this pair, so a re-run of a
 * withdraw, or any later promote, writes nothing twice. The read is stateless
 * on purpose: a run that threw after the withdraw and before the ledger write
 * is finished by the next promote, the way CF4 finishes a served version.
 *
 * NO GRANT REVOKE ACT exists in the product yet. Grant loss is read here the
 * way `removalAsked` reads it, so the act that revokes a grant only needs to
 * run the promote after it, as a withdraw does.
 */

export interface GalleryLedgerReads {
  readonly store: Pick<OwnerGalleryTable, "list">;
  readonly tables: Pick<GalleryPhotoTables, "ownerMedia" | "sitePhotoGrants">;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  /** The record the serve path reads: confirmed facts and the prospect's pack. */
  readonly record: (slug: string) => Promise<{ facts: BusinessFacts; packId?: PackId } | null>;
  readonly now?: () => Date;
}

/** What a gallery takedown adds to the ledger: removed ids, and why each partner came off. */
export interface GalleryTakedown {
  readonly removed: readonly string[];
  readonly pairPartners: readonly PairPartnerRemoval[];
}

type HalfState = { readonly kind: "usable" } | { readonly kind: "asked" } | { readonly kind: "off" };

/**
 * One half of a stored pair, read now: usable (it would draw), asked (it was
 * a valid half of this pair and the owner asked it down: withdrawn, or its
 * grant missing or revoked), or off for some other reason.
 */
async function halfState(slug: string, mediaId: string, half: GalleryHalf, pack: PackId, tables: GalleryLedgerReads["tables"]): Promise<HalfState> {
  if (await usableHalf(slug, mediaId, half, pack, tables)) return { kind: "usable" };
  if (!isGalleryId(mediaId)) return { kind: "off" };
  const row: OwnerMediaRow | null = await tables.ownerMedia.getById(slug, mediaId);
  if (!row || row.slug !== slug || row.license !== "owner_upload" || halfOf(pack, row.slot) !== half) return { kind: "off" };
  if (row.reviewStatus === "withdrawn") return { kind: "asked" };
  if (row.reviewStatus !== "approved") return { kind: "off" };
  const grant = await tables.sitePhotoGrants.getById(slug, row.consentGrantId);
  return !grant || grant.revokedAt !== null ? { kind: "asked" } : { kind: "off" };
}

/** The pairs whose plan, pack and caption rules hold now, with the pack. Empty when the gallery does not draw at all. */
async function candidatePairs(slug: string, reads: GalleryLedgerReads): Promise<{ pack: PackId; pairs: OwnerGalleryPairRow[] } | null> {
  const rows = await reads.store.list(slug);
  if (rows.length === 0) return null;
  if (!ownerGalleryAvailable(await reads.subscription(slug))) return null;
  const record = await reads.record(slug);
  if (!record?.packId || !packTakesPairs(record.packId)) return null;
  const now = (reads.now ?? (() => new Date()))();
  const pack = record.packId;
  return { pack, pairs: rows.filter((row) => checkGalleryCaption(row.caption, record.facts, pack, now).ok) };
}

/** The ids `logged` already names as removed at or after `since`. */
function removedSince(logged: readonly SitePhotoActionRow[], since: string): Set<string> {
  const out = new Set<string>();
  for (const row of logged) {
    if (row.action !== SITE_PHOTOS_PROMOTE_ACTION || row.performedAt < since) continue;
    const removed = (row.payload as { removed?: unknown } | null)?.removed;
    if (Array.isArray(removed)) for (const id of removed) if (typeof id === "string") out.add(id);
  }
  return out;
}

/**
 * The gallery photos taken down by an ask and not yet on the ledger, sorted,
 * with each pair partner's cause. `served` is every owner photo id the served
 * version carries (the promote's to log); `logged` is the tenant's action_log
 * rows of class site_photos. Read only.
 */
export async function galleryTakedowns(
  slug: string,
  served: ReadonlySet<string>,
  logged: readonly SitePhotoActionRow[],
  reads: GalleryLedgerReads,
): Promise<GalleryTakedown> {
  const found = await candidatePairs(slug, reads);
  if (!found) return { removed: [], pairPartners: [] };
  const removed = new Set<string>();
  const partners = new Map<string, string>();
  for (const pair of found.pairs) {
    const before = await halfState(slug, pair.beforeMediaId, "job_before", found.pack, reads.tables);
    const after = await halfState(slug, pair.afterMediaId, "job_after", found.pack, reads.tables);
    if (before.kind === "off" || after.kind === "off") continue;
    if (before.kind !== "asked" && after.kind !== "asked") continue;
    const already = removedSince(logged, pair.createdAt);
    const halves: [string, HalfState, string][] = [
      [pair.beforeMediaId, before, pair.afterMediaId],
      [pair.afterMediaId, after, pair.beforeMediaId],
    ];
    for (const [id, state, other] of halves) {
      if (served.has(id) || already.has(id)) continue;
      removed.add(id);
      if (state.kind === "usable") partners.set(id, other);
    }
  }
  return {
    removed: [...removed].sort(),
    pairPartners: [...partners.entries()].map(([id, because]) => ({ removed: id, because })).sort((a, b) => a.removed.localeCompare(b.removed)),
  };
}

/**
 * The owner photo ids the gallery draws on this tenant's pages right now, on
 * the serve path's own rules. The removal email counts against this as well
 * as the served map, so a photo the gallery still shows is never told as off.
 */
export async function galleryShowingIds(slug: string, reads: GalleryLedgerReads): Promise<Set<string>> {
  const found = await candidatePairs(slug, reads);
  const out = new Set<string>();
  if (!found) return out;
  for (const pair of found.pairs) {
    const before = await usableHalf(slug, pair.beforeMediaId, "job_before", found.pack, reads.tables);
    const after = before ? await usableHalf(slug, pair.afterMediaId, "job_after", found.pack, reads.tables) : null;
    if (before && after) {
      out.add(before.id);
      out.add(after.id);
    }
  }
  return out;
}
