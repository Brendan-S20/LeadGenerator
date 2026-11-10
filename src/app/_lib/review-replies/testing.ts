/**
 * Test support for review replies (issue #69). No application file imports
 * it. Every review is built in code, never read from a committed fixture
 * (INV-21, INV-22).
 */
import { memoryGbpStore, type GbpConnection, type GbpStore } from "@/app/_lib/gbp/store";
import { REF, SLUG } from "@/app/_lib/gbp/testing";
import { memoryReviewRepliesStore, type ReviewRepliesStore } from "./store";

export { REF, SLUG };
export const OWNER = "acct-owner-1";
export const ACCOUNT_URL = "https://customerready.test/account#replies";
export const NOW = new Date("2026-11-10T15:00:00Z");
export const COMMAND = { state: "active", tier: "command" } as const;

export async function connected(opts: { grantReviews?: boolean; failLogAction?: () => boolean; slug?: string } = {}): Promise<{
  gbpStore: GbpStore;
  replies: ReviewRepliesStore;
  connection: GbpConnection;
}> {
  const slug = opts.slug ?? SLUG;
  const gbpStore = memoryGbpStore({ failLogAction: opts.failLogAction });
  const replies = memoryReviewRepliesStore();
  const connection = await gbpStore.saveConnection({
    tenantSlug: slug,
    ref: slug === SLUG ? REF : { accountId: "555", locationId: "666" },
    refreshTokenEnc: Buffer.from("not-a-real-token"),
    scope: "https://www.googleapis.com/auth/business.manage",
    grantedAt: NOW,
  });
  await gbpStore.replaceReviews(connection.id, [
    { id: `${slug}-r1`, author: "Dana Kowalski", rating: 5, comment: "Fixed our water heater the same day.", createdAt: new Date("2026-11-08T15:00:00Z"), connectionId: connection.id, fetchedAt: NOW },
    { id: `${slug}-r2`, author: "A Google user", rating: 1, comment: "Late by an hour.", createdAt: new Date("2026-11-07T15:00:00Z"), connectionId: connection.id, fetchedAt: NOW },
    { id: `${slug}-r3`, author: "Lee", rating: 4, comment: "", createdAt: new Date("2026-11-06T15:00:00Z"), connectionId: connection.id, fetchedAt: NOW, ownerReply: "Thanks, Lee." },
  ]);
  if (opts.grantReviews !== false) {
    await gbpStore.grant({ tenantSlug: slug, class: "reviews", grantedBy: OWNER, grantedAt: NOW, method: "portal_toggle", evidence: "test" });
  }
  return { gbpStore, replies, connection };
}
