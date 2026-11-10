import { withConsent, type ConsentStore } from "@/lib/consent";
import type { GbpLocationRef, GbpProvider } from "@/lib/providers/types";
import { assertPublishable, markPublished, type ReviewReply } from "./reply-state";

/** The location a reply posts to: the adapter's own ref (account and location ids). */
export type ReplyLocationRef = GbpLocationRef;

/**
 * The one provider call this step makes, taken from the Business Profile
 * adapter's interface (#147, ADR-0005). The live adapter (`httpGbpProvider`)
 * and the fake (`fakeGbpProvider`) both fit without a cast.
 */
export type ReviewReplyPoster = Pick<GbpProvider, "replyToReview">;

/**
 * Posts an owner-approved reply to Google. Issue #69.
 *
 * Order matters and is tested:
 * 1. `assertPublishable` refuses anything the owner has not approved, or whose
 *    text changed after approval. No Google call, no consent lookup.
 * 2. `withConsent` refuses without a live `reviews` grant (INV-1) and writes
 *    the `action_log` row that drives the 48-hour change notice (INV-2,
 *    Terms section 3).
 * 3. Only then does the reply move to `published`.
 *
 * The provider is passed in. Tests pass a fake; nothing here reaches Google.
 * The caller (`src/app/_lib/review-replies/owner.ts`) only builds a live
 * adapter when both `GBP_ENABLED` and `REVIEW_REPLIES_LIVE` are true.
 */
export async function publishApprovedReply(args: {
  reply: ReviewReply;
  ref: ReplyLocationRef;
  gbp: ReviewReplyPoster;
  consent: ConsentStore;
  now: Date;
}): Promise<ReviewReply> {
  const { reply, ref, gbp, consent, now } = args;
  assertPublishable(reply);

  let actionLogId: string | null = null;
  const recording: ConsentStore = {
    liveGrant: (tenantId, cls) => consent.liveGrant(tenantId, cls),
    recordAction: async (row) => {
      const out = await consent.recordAction(row);
      actionLogId = out.actionLogId;
      return out;
    },
  };

  await withConsent(
    recording,
    { tenantId: reply.tenantId, class: "reviews", action: "replyToReview", target: reply.reviewId },
    (grant) => gbp.replyToReview({ ref, reviewId: reply.reviewId, body: reply.text, consentGrantId: grant.id }),
  );

  if (actionLogId === null) throw new Error("replyToReview posted but no action_log row was recorded.");
  return markPublished(reply, actionLogId, now);
}
