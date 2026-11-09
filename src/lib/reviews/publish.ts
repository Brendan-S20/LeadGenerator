import { withConsent, type ConsentStore } from "@/lib/consent";
import { assertPublishable, markPublished, type ReviewReply } from "./reply-state";

/**
 * The location a reply posts to. Legacy v4.9 replies need the account id as
 * well as the location id. Same shape as `GbpLocationRef` in draft PR #147.
 */
export interface ReplyLocationRef {
  readonly accountId: string;
  readonly locationId: string;
}

/**
 * The one provider call this step makes. Declared here so this file compiles on
 * main and against #147: #147's `GbpProvider.replyToReview` takes exactly these
 * arguments, so its adapter fits without a cast. Once #147 merges this can
 * become `Pick<GbpProvider, "replyToReview">`.
 */
export interface ReviewReplyPoster {
  replyToReview(args: { ref: ReplyLocationRef; reviewId: string; body: string; consentGrantId: string }): Promise<void>;
}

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
 * The live GBP adapter is in draft PR #147 (issue #64).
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
