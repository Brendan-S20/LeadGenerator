import { GBP_CONNECT_CLASSES, type GbpConnectClass } from "./consent";
import type { GbpStore } from "./store";
import { forgetDriftItems, type DriftItemStore } from "./drift";
import { appDriftItemStoreOrNull } from "./drift-items";
import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import type { ReviewRepliesStore } from "@/app/_lib/review-replies/store";
import { replyWiring } from "@/app/_lib/review-replies/wiring";
import { removeAfterSiteReviewsOff } from "@/app/_lib/review-replies/withdraw";

/**
 * Turns off one of the two connect permissions (issue #64) without
 * disconnecting: it revokes that class's grant and nothing else. No plan check,
 * so an owner on any plan can take a permission back, and no call to Google.
 *
 * What the revoke stops: `profile_info`, every later profile write
 * (`sync.ts` and `withConsent` read the live grant); `site_reviews`, the review
 * sync (`sync.ts`) and the reviews on the site (`live-proof.ts`).
 *
 * Turning `profile_info` off also deletes the drift items, whose `seen` is
 * Google-derived (INV-6, `drift.ts`). The grant is already revoked, so a delete
 * that fails is logged and still reported as off; the nightly purge removes them.
 *
 * Turning `site_reviews` off also deletes, at once, the cached reviews that no
 * remaining permission covers (#69, `review-replies/withdraw.ts`).
 */

export type PermissionOffOutcome = "off" | "unavailable";

export const isConnectClass = (value: string): value is GbpConnectClass => (GBP_CONNECT_CLASSES as readonly string[]).includes(value);

/** `slug` is the signed-in session's tenant. `permission` is untrusted form input. */
export async function turnOffPermission(
  slug: string,
  permission: string,
  deps: { /** Ignored: a permission can be withdrawn with Google off. */ enabled?: boolean; store: GbpStore | null; purgeTag?: (tag: string) => Promise<void>; now?: () => Date; replies?: ReviewRepliesStore; items?: DriftItemStore | null },
): Promise<PermissionOffOutcome> {
  if (!isConnectClass(permission) || !deps.store) return "unavailable";
  await deps.store.revokeGrants(slug, [permission], deps.now?.() ?? new Date());
  if (permission === "profile_info") {
    try {
      await forgetDriftItems(deps.items === undefined ? appDriftItemStoreOrNull() : deps.items, slug);
    } catch {
      console.error(JSON.stringify({ event: "gbp.drift.delete_failed", tenant: slug }));
    }
  }
  if (permission === "site_reviews") {
    await removeAfterSiteReviewsOff(slug, { gbpStore: deps.store, replies: deps.replies ?? replyWiring().replies });
    // Published pages are cached at the edge. A failed purge is logged and never undoes the turn-off.
    await purgeTenantCache(slug, deps.purgeTag);
  }
  return "off";
}
