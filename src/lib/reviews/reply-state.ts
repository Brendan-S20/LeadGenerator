import { createHash } from "node:crypto";
import type { TierId } from "@/lib/providers/billing/tiers";
import { checkDraft, type DraftContext, type DraftViolation } from "./draft-rules";

/**
 * The draft and approve state machine for owner replies to Google reviews.
 * Issue #69.
 *
 * Statuses match `review_replies.status` in 0001 (`drafted`, `approved`,
 * `published`, `rejected`), so no migration is needed for the state itself.
 *
 *   drafted  --edit-->     drafted   (text rechecked, any approval cleared)
 *   drafted  --approve-->  approved  (owner only, text must pass the rules)
 *   approved --edit-->     drafted   (an edit after approval needs a new approval)
 *   drafted  --skip-->     rejected
 *   approved --skip-->     rejected
 *   approved --publish-->  published (only the exact text the owner approved)
 *   rejected, published:   terminal
 *
 * The one rule that matters: nothing posts without the owner's approval of
 * the exact text that posts, for the review as the owner saw it. Approval
 * stores a hash of the approved text and the review's rating and words
 * (`reviewVersionOf`), and `assertPublishable` refuses when either changed. No
 * path auto-approves: there is no system actor that may approve, and the
 * transition functions are pure, so the only way to `approved` is an owner
 * action passed in by the /account route.
 *
 * Command only. Growth and Foundation tenants never get a draft.
 */

export type ReplyStatus = "drafted" | "approved" | "published" | "rejected";

export const REPLY_TIERS: readonly TierId[] = ["command"];

export function tierGetsReplyDrafts(tier: TierId | null | undefined): boolean {
  return tier != null && REPLY_TIERS.includes(tier);
}

/** Who performed a transition. Only `owner` may approve or edit. */
export type ReplyActor = { kind: "owner"; userId: string } | { kind: "system" };

export interface ReviewForReply {
  readonly reviewId: string;
  readonly tenantId: string;
  /** The reviewer's name as Google shows it. */
  readonly reviewerDisplayName: string | null;
}

export interface ReviewReply {
  readonly reviewId: string;
  readonly tenantId: string;
  readonly status: ReplyStatus;
  readonly text: string;
  readonly reviewerDisplayName: string | null;
  /** `reviewVersionOf` the review as it is now. Not stored; an approval is hashed with it. */
  readonly reviewVersion?: string;
  /** True once the owner has changed the model's draft. */
  readonly ownerEdited: boolean;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  /** `hashReplyText` of what the owner approved. Publishing refuses on mismatch. */
  readonly approvedTextHash: string | null;
  readonly publishedAt: string | null;
  readonly actionLogId: string | null;
}

export type ReplyErrorCode =
  | "tier_not_eligible"
  | "invalid_transition"
  | "not_owner"
  | "draft_rules"
  | "not_approved"
  | "approval_stale";

export class ReplyStateError extends Error {
  constructor(
    readonly code: ReplyErrorCode,
    message: string,
    readonly violations: readonly DraftViolation[] = [],
  ) {
    super(message);
    this.name = "ReplyStateError";
  }
}

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

/** What the reviewer said: a different rating or different words is a different review. */
export function reviewVersionOf(review: { readonly rating: number; readonly comment: string }): string {
  return sha256(JSON.stringify([review.rating, review.comment.trim()]));
}

export function hashReplyText(text: string, reviewVersion?: string): string {
  return sha256(reviewVersion === undefined ? text.trim() : JSON.stringify([text.trim(), reviewVersion]));
}

function ctxOf(reply: Pick<ReviewReply, "reviewerDisplayName">): DraftContext {
  return { reviewerDisplayName: reply.reviewerDisplayName };
}

function requireOwner(actor: ReplyActor, what: string): string {
  if (actor.kind !== "owner") throw new ReplyStateError("not_owner", `Only the owner may ${what} a reply.`);
  return actor.userId;
}

function requireStatus(reply: ReviewReply, allowed: readonly ReplyStatus[], what: string): void {
  if (!allowed.includes(reply.status)) {
    throw new ReplyStateError("invalid_transition", `Cannot ${what} a reply that is ${reply.status}.`);
  }
}

/**
 * A new draft for a synced review. A draft that breaks a rule is still stored
 * as `drafted` so the owner sees it and can fix it, but `violations` is
 * returned and approval stays blocked until the text passes.
 */
export function createDraft(
  review: ReviewForReply,
  text: string,
  tier: TierId | null | undefined,
): { reply: ReviewReply; violations: DraftViolation[] } {
  if (!tierGetsReplyDrafts(tier)) {
    throw new ReplyStateError("tier_not_eligible", "Review reply drafts are a Command feature.");
  }
  const reply: ReviewReply = {
    reviewId: review.reviewId,
    tenantId: review.tenantId,
    status: "drafted",
    text: text.trim(),
    reviewerDisplayName: review.reviewerDisplayName,
    ownerEdited: false,
    approvedBy: null,
    approvedAt: null,
    approvedTextHash: null,
    publishedAt: null,
    actionLogId: null,
  };
  return { reply, violations: checkDraft(reply.text, ctxOf(reply)) };
}

/** The owner changes the text. Any earlier approval is cleared. */
export function editDraft(
  reply: ReviewReply,
  text: string,
  actor: ReplyActor,
): { reply: ReviewReply; violations: DraftViolation[] } {
  requireOwner(actor, "edit");
  requireStatus(reply, ["drafted", "approved"], "edit");
  const next: ReviewReply = {
    ...reply,
    status: "drafted",
    text: text.trim(),
    ownerEdited: true,
    approvedBy: null,
    approvedAt: null,
    approvedTextHash: null,
  };
  return { reply: next, violations: checkDraft(next.text, ctxOf(next)) };
}

/** The owner approves the current text. Refuses if the text breaks a rule. */
export function approveDraft(reply: ReviewReply, actor: ReplyActor, now: Date): ReviewReply {
  const userId = requireOwner(actor, "approve");
  requireStatus(reply, ["drafted"], "approve");
  const violations = checkDraft(reply.text, ctxOf(reply));
  if (violations.length > 0) {
    throw new ReplyStateError(
      "draft_rules",
      `The reply breaks ${violations.length} draft rule(s): ${violations.map((v) => v.rule).join(", ")}.`,
      violations,
    );
  }
  return {
    ...reply,
    status: "approved",
    approvedBy: userId,
    approvedAt: now.toISOString(),
    approvedTextHash: hashReplyText(reply.text, reply.reviewVersion),
  };
}

/** The owner skips the review. Nothing will post. */
export function skipDraft(reply: ReviewReply, actor: ReplyActor): ReviewReply {
  requireOwner(actor, "skip");
  requireStatus(reply, ["drafted", "approved"], "skip");
  return { ...reply, status: "rejected", approvedBy: null, approvedAt: null, approvedTextHash: null };
}

/**
 * The gate the publish step calls before any Google write. Throws unless the
 * reply is approved by an owner, the text still matches what was approved,
 * and the text still passes the rules (a rule added after approval wins).
 */
export function assertPublishable(reply: ReviewReply): void {
  if (reply.status !== "approved") {
    throw new ReplyStateError("not_approved", `Refusing to post a reply that is ${reply.status}. The owner must approve it.`);
  }
  if (!reply.approvedBy || !reply.approvedAt || !reply.approvedTextHash) {
    throw new ReplyStateError("not_approved", "Refusing to post: the reply carries no owner approval.");
  }
  if (hashReplyText(reply.text, reply.reviewVersion) !== reply.approvedTextHash) {
    throw new ReplyStateError("approval_stale", "Refusing to post: the text or the review changed after the owner approved it.");
  }
  const violations = checkDraft(reply.text, ctxOf(reply));
  if (violations.length > 0) {
    throw new ReplyStateError("draft_rules", "Refusing to post: the approved text breaks a draft rule.", violations);
  }
}

/** Records a successful post. Called only after the Google write returned. */
export function markPublished(reply: ReviewReply, actionLogId: string, now: Date): ReviewReply {
  assertPublishable(reply);
  return { ...reply, status: "published", publishedAt: now.toISOString(), actionLogId };
}
