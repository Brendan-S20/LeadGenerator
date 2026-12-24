/** Test support for the recovery of a reply whose answer was lost (issue #69). No application file imports it. */
import { expect, vi } from "vitest";
import { draftNewReplies } from "./drafts";
import { approveReply, CLAIM_HOLD_MS, postApprovedReplies } from "./owner";
import { ACCOUNT_URL, COMMAND, connected, NOW, OWNER, SLUG } from "./testing";

export const R1 = `${SLUG}-r1`;
/** Past the claim hold, well inside the 24-hour re-check. */
export const LATER = new Date(NOW.getTime() + CLAIM_HOLD_MS + 60_000);
export const act = { reviewId: R1, userId: OWNER };

export async function recoveryEnv(opts: { failLogAction?: () => boolean } = {}) {
  const e = await connected(opts);
  await draftNewReplies(
    { connection: e.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
    { enabled: true, gbpStore: e.gbpStore, replies: e.replies, now: () => NOW },
  );
  const notifyPosted = vi.fn(async (_slug: string, _reviewId: string, _at: Date) => {});
  const alert = vi.fn();
  const clock = { now: NOW };
  const deps = { enabled: true, publishEnabled: true, packOf: async () => "trades_replacement", now: () => clock.now, gbpStore: e.gbpStore, replies: e.replies, gbp: e.gbp, notifyPosted, alert };
  const text = (await e.replies.get(SLUG, R1))!.text;
  const approve = () => approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, deps);
  const retry = () => postApprovedReplies(SLUG, COMMAND, deps);
  const row = async () => (await e.replies.get(SLUG, R1))!;
  const logged = async () => (await e.gbpStore.actions(SLUG)).filter((a) => a.action === "replyToReview");
  /** Google now shows this as the business's reply to the review. */
  const googleShows = async (ownerReply: string, ownerReplyAt: Date | null = clock.now) => {
    const cached = await e.gbpStore.reviews(e.connection.id);
    e.gbp.setReviews(e.connection.ref, { reviews: cached.map((r) => (r.id === R1 ? { ...r, ownerReply, ownerReplyAt: ownerReplyAt ?? undefined } : r)) });
  };
  /** The post lands at Google and its answer is lost. */
  const lost = async () => {
    e.gbp.failNext("unavailable");
    expect(await approve()).toBe("post_failed");
    await googleShows(text);
  };
  return { ...e, deps, clock, text, notifyPosted, alert, approve, retry, row, logged, googleShows, lost };
}
