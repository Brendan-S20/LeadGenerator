import type { SitePhotoHoldsTable, TakedownRequestsTable } from "@/lib/providers/db";
import { holdsStore, requestsStore } from "@/app/_lib/takedown/holds";

/**
 * Issue #257, behind the ops fence (ADR-0017): Remove for good's last step.
 * It reads the cross-tenant request queue, so it lives here, and only the
 * ops withdraws (`photo-write.ts`, `stock-write.ts`) call it.
 */

export interface RemovedHoldResult {
  /** An open hold on the id was released as `removed`. */
  readonly released: boolean;
  /** Open photo requests naming the id that were closed as `photo_removed`. */
  readonly requestsClosed: number;
}

/**
 * Remove for good's last step (issue #257), run by the existing owner and
 * stock withdraws after the photo is off: the open hold on the id is
 * released as `removed`, and every open photo request that named the id
 * (held or waiting past the cap) is closed as `photo_removed`. Never throws:
 * the withdraw is already recorded; a miss leaves the task open in the Work
 * queue, where Restore or Decline can still close it.
 */
export async function closeRemovedHold(
  slug: string,
  mediaId: string,
  actor: string,
  at: Date,
  stores: { readonly holds?: () => SitePhotoHoldsTable; readonly requests?: () => TakedownRequestsTable } = {},
): Promise<RemovedHoldResult> {
  let released = false;
  let requestsClosed = 0;
  try {
    released = (await (stores.holds ?? holdsStore)().release(slug, mediaId, { outcome: "removed", releasedBy: actor, at })) !== null;
  } catch {
    // Left open; the Work queue still shows it.
  }
  try {
    const requests = (stores.requests ?? requestsStore)();
    const open = (await requests.listForOps()).filter((r) => r.slug === slug && r.scope === "photo" && r.mediaId === mediaId && r.resolvedAt === null);
    for (const r of open) if (await requests.resolveOne(slug, r.id, { resolution: "photo_removed", resolvedBy: actor, at })) requestsClosed += 1;
  } catch {
    // As above.
  }
  return { released, requestsClosed };
}
