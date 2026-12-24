/**
 * Test support for review replies (issue #69). No application file imports
 * it. Every review is built in code, never read from a committed fixture
 * (INV-21, INV-22).
 *
 * The connection comes from #160's manager model end to end: the owner says
 * they sent the invitation and the poller accepts and checks it, so the
 * connection's `ref.accountId` is CustomerReady's manager account and no
 * owner token exists anywhere. `gbp` is the fake Business Information
 * adapter the manager model calls Google with.
 */
import { memoryGbpStore, type CachedReview, type GbpConnection, type GbpStore } from "@/app/_lib/gbp/store";
import { connectedManager, MANAGER_ACCOUNT, REF, SLUG } from "@/app/_lib/gbp/testing";
import type { FakeGbp } from "@/lib/providers/gbp";
import { memoryReviewRepliesStore, type ReviewRepliesStore } from "./store";

export { MANAGER_ACCOUNT, REF, SLUG };
export const OWNER = "acct-owner-1";
export const ACCOUNT_URL = "https://customerready.test/account#replies";
export const NOW = new Date("2026-11-10T15:00:00Z");
/** Before every fixture review: only reviews posted after the reply grant are drafted. */
export const REPLIES_GRANTED_AT = new Date("2026-11-01T00:00:00Z");
export const COMMAND = { state: "active", tier: "command" } as const;

export async function connected(opts: { grantReviews?: boolean; failLogAction?: () => boolean } = {}): Promise<{
  gbpStore: GbpStore;
  replies: ReviewRepliesStore;
  connection: GbpConnection;
  gbp: FakeGbp;
}> {
  const gbpStore = memoryGbpStore({ failLogAction: opts.failLogAction });
  const replies = memoryReviewRepliesStore();
  const { connection, gbp } = await connectedManager({ store: gbpStore, now: NOW });
  const held: CachedReview[] = [
    { id: `${SLUG}-r1`, author: "Dana Kowalski", rating: 5, comment: "Fixed our water heater the same day.", createdAt: new Date("2026-11-08T15:00:00Z"), connectionId: connection.id, fetchedAt: NOW },
    { id: `${SLUG}-r2`, author: "A Google user", rating: 1, comment: "Late by an hour.", createdAt: new Date("2026-11-07T15:00:00Z"), connectionId: connection.id, fetchedAt: NOW },
    { id: `${SLUG}-r3`, author: "Lee", rating: 4, comment: "", createdAt: new Date("2026-11-06T15:00:00Z"), connectionId: connection.id, fetchedAt: NOW, ownerReply: "Thanks, Lee." },
  ];
  await gbpStore.replaceReviews(connection.id, held);
  // Google holds the same reviews the cache does, until a test says otherwise.
  gbp.setReviews(connection.ref, { reviews: held });
  if (opts.grantReviews !== false) {
    await gbpStore.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: OWNER, grantedAt: REPLIES_GRANTED_AT, method: "portal_toggle", evidence: "test" });
  }
  return { gbpStore, replies, connection, gbp };
}
