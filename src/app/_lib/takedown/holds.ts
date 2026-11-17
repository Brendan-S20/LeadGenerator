import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { endOfEtDay } from "@/app/_lib/ops/et-time";
import type { SitePhotoHoldRow, SitePhotoHoldsTable, TakedownRequestsTable } from "@/lib/providers/db";
import { memorySitePhotoHolds, memoryTakedownRequests } from "./memory";

/**
 * Issue #257, Brendan's decision of Nov 17 2026 ("placeholder for now and
 * keep the site up"): a photo named in a take-down request is held, and a
 * held photo serves as a plain placeholder from the next request while ops
 * decides, within the existing 1 business day. The site stays up and
 * indexed.
 *
 *   - An automatic hold is opened only when the request's address resolves
 *     to that tenant's own media id, drawn on its served pages or its
 *     owner gallery (`submitTakedown`). Never on a guess.
 *   - At most `AUTO_HOLDS_PER_SITE_PER_DAY` automatic holds per site per
 *     Eastern calendar day (the zone the deadline counts in, #250). Past the
 *     cap the request is stored with its media id and waits for ops.
 *   - Ops can hold a photo by hand from /ops/media, with a reason, for a
 *     complaint that came by email (request id null).
 *   - A hold ends with Remove for good (the existing owner or stock
 *     withdraw, which call `closeRemovedHold` in
 *     `src/app/_lib/ops/takedown-holds.ts`) or Restore, both from the Work
 *     queue.
 *
 * The placeholder is a plain neutral fill, never a stock photo: INV-29 bound
 * 8 forbids adding or swapping stock on a published site.
 */

export const AUTO_HOLDS_PER_SITE_PER_DAY = 3;

export function holdsStore(): SitePhotoHoldsTable {
  return selectDataBackend() === "postgres" ? storeDb().sitePhotoHolds : memorySitePhotoHolds();
}

/** The take-down requests, as `takedownStore` in `./store.ts` (kept here so this module does not import the form's). */
export function requestsStore(): TakedownRequestsTable {
  return selectDataBackend() === "postgres" ? storeDb().takedownRequests : memoryTakedownRequests();
}

/** The first instant of the Eastern calendar day `now` falls on. */
export function startOfEtDay(now: Date): Date {
  // 30 hours before tonight's Eastern midnight is always inside yesterday (days are 23 to 25 hours).
  return new Date(endOfEtDay(new Date(endOfEtDay(now) - 30 * 60 * 60 * 1000)));
}

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
/** The media id shapes a visitor can copy: a site image (`/_media/<id>/`), an owner thumbnail, or the back office's copy. */
const IN_ADDRESS = new RegExp(`/(?:_media|%5Fmedia|gallery-photo|site-media)/(${UUID})(?:[/?#]|$)`);
const BARE = new RegExp(`^(${UUID})$`);

/** The media id an address names, lower case, or null. Free text and page addresses name none. */
export function mediaIdFromTarget(target: string): string | null {
  const t = target.trim();
  const hit = IN_ADDRESS.exec(t) ?? BARE.exec(t);
  return hit ? (hit[1] as string).toLowerCase() : null;
}

/**
 * The ids held on this tenant right now. Read on every serve, so it never
 * throws: a failed read (or 0067 not yet applied) is no holds, which serves
 * exactly as before #257.
 */
export async function heldMediaIds(slug: string, store: () => SitePhotoHoldsTable = holdsStore): Promise<ReadonlySet<string>> {
  try {
    return new Set((await store().openForTenant(slug)).map((h) => h.mediaId));
  } catch {
    return new Set();
  }
}

export type AutoHoldOutcome = "held" | "already_held" | "cap_reached" | "failed";

/**
 * The automatic hold for a stored photo request. `mediaId` must already be
 * resolved to the tenant's own id. Never throws: the request is on record
 * either way, and a request that is not held waits for ops.
 */
export async function autoHold(slug: string, requestId: string, mediaId: string, at: Date, store: () => SitePhotoHoldsTable = holdsStore): Promise<AutoHoldOutcome> {
  try {
    const table = store();
    if ((await table.openForTenant(slug)).some((h) => h.mediaId === mediaId)) return "already_held";
    if ((await table.automaticSince(slug, startOfEtDay(at))) >= AUTO_HOLDS_PER_SITE_PER_DAY) return "cap_reached";
    await table.hold(slug, { mediaId, requestId, heldBy: `takedown:${requestId}`, at });
    return "held";
  } catch {
    return "failed";
  }
}

/** The open hold on this id, if any, from a list the caller already read. */
export const openHoldOn = (holds: readonly SitePhotoHoldRow[], slug: string, mediaId: string | null): SitePhotoHoldRow | null =>
  mediaId === null ? null : (holds.find((h) => h.slug === slug && h.mediaId === mediaId && h.releasedAt === null) ?? null);

