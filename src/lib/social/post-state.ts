import { createHash } from "node:crypto";
import { checkPost, type PostCheckContext, type PostViolation, type SocialChannel } from "./post-rules";
import type { PostingModeState } from "./posting-mode";

/**
 * One social post for one channel, and the only ways it moves (issue #180).
 * The review reply pattern (ADR-0047) carried over: a draft, an approval of
 * the exact text and photo stored as a hash, and a publish step that
 * refuses anything else.
 *
 *   drafted    --edit-->        drafted    (any approval cleared)
 *   drafted    --approve-->     approved   (owner; checks must pass)
 *   drafted    --auto-->        approved   (the business chose auto-post; checks must pass)
 *   approved   --edit-->        drafted    (an edit needs a new approval)
 *   approved   --claim-->       publishing (the publishing job)
 *   publishing --published-->   published
 *   publishing --failed-->      failed     (reason kept) or approved (a retry is due)
 *   failed     --retry-->       approved   (owner; the same approval, rechecked)
 *   failed     --edit-->        drafted
 *   drafted, approved, failed --skip--> skipped
 *   published, skipped: terminal
 *
 * Nothing reaches `approved` without either an owner actor or the business's
 * auto-post setting, named by the audit row that turned it on. There is no
 * other system actor. The transitions are pure; the app layer stores them.
 */

export const POST_SOURCES = ["blog", "service", "product", "promo"] as const;
export type PostSource = (typeof POST_SOURCES)[number];

export const POST_STATUSES = ["drafted", "approved", "publishing", "published", "failed", "skipped"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

/** Why a post failed, as identifiers. Meta's and Google's own text is never kept. */
export const POST_FAILURES = ["reconnect_needed", "rejected", "unavailable", "rate_limited", "not_connected", "no_consent", "checks", "unrecorded", "uncertain"] as const;
export type PostFailure = (typeof POST_FAILURES)[number];

export type PostActor = { readonly kind: "owner"; readonly userId: string } | { readonly kind: "system" };

export interface SocialPost {
  readonly id: string;
  readonly tenantSlug: string;
  readonly channel: SocialChannel;
  readonly source: PostSource;
  /** The blog post, product or offer id, or the service's name key. */
  readonly sourceId: string;
  /** A promo that changes makes a new draft: the version is its content hash. */
  readonly sourceVersion: string;
  readonly status: PostStatus;
  readonly text: string;
  readonly photoMediaId: string | null;
  /** The page on the business's site the post points to, absolute https, or null. */
  readonly linkUrl: string | null;
  readonly ownerEdited: boolean;
  /** When the owner asked for it to go out; null means at the next run. */
  readonly scheduledFor: Date | null;
  readonly approvalKind: "owner" | "auto" | null;
  /** The owner's account id, or the posting mode audit row id for an auto approval. */
  readonly approvedBy: string | null;
  readonly approvedAt: Date | null;
  readonly approvedHash: string | null;
  readonly attempts: number;
  readonly failure: PostFailure | null;
  readonly failedAt: Date | null;
  readonly externalId: string | null;
  readonly externalUrl: string | null;
  readonly actionLogId: string | null;
  /**
   * The idempotency key of the send in flight or last tried: post, channel
   * and the approved hash. Saved with `sendStartedAt` before the outside
   * call, so a later attempt on the same key knows a send may already have
   * gone out and looks for it first instead of posting twice.
   */
  readonly publishKey: string | null;
  readonly sendStartedAt: Date | null;
  readonly publishedAt: Date | null;
  readonly skippedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type PostErrorCode = "not_owner" | "invalid_transition" | "checks" | "not_approved" | "approval_stale" | "not_auto" | "schedule";

export class PostStateError extends Error {
  constructor(
    readonly code: PostErrorCode,
    message: string,
    readonly violations: readonly PostViolation[] = [],
  ) {
    super(message);
    this.name = "PostStateError";
  }
}

/** sha256 of exactly what posts: the text and the photo. */
export function hashPost(post: Pick<SocialPost, "text" | "photoMediaId">): string {
  return createHash("sha256").update(`${post.text.trim()}\u0000${post.photoMediaId ?? ""}`, "utf8").digest("hex");
}

export function violationsOf(post: Pick<SocialPost, "channel" | "text" | "photoMediaId" | "linkUrl">, ctx: PostCheckContext): PostViolation[] {
  return checkPost({ channel: post.channel, text: post.text, photoMediaId: post.photoMediaId, linkUrl: post.linkUrl }, ctx);
}

function owner(actor: PostActor, what: string): string {
  if (actor.kind !== "owner") throw new PostStateError("not_owner", `Only the owner may ${what} a post.`);
  return actor.userId;
}

function inStatus(post: SocialPost, allowed: readonly PostStatus[], what: string): void {
  if (!allowed.includes(post.status)) throw new PostStateError("invalid_transition", `Cannot ${what} a post that is ${post.status}.`);
}

const CLEARED = { approvalKind: null, approvedBy: null, approvedAt: null, approvedHash: null, scheduledFor: null } as const;

export interface NewPostInput {
  readonly id: string;
  readonly tenantSlug: string;
  readonly channel: SocialChannel;
  readonly source: PostSource;
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly text: string;
  readonly photoMediaId: string | null;
  readonly linkUrl: string | null;
}

export function newDraft(input: NewPostInput, now: Date): SocialPost {
  return {
    ...input,
    text: input.text.trim(),
    status: "drafted",
    ownerEdited: false,
    ...CLEARED,
    attempts: 0,
    failure: null,
    failedAt: null,
    externalId: null,
    externalUrl: null,
    actionLogId: null,
    publishKey: null,
    sendStartedAt: null,
    publishedAt: null,
    skippedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** The owner changes the text or the photo. Any approval is cleared. */
export function editPost(post: SocialPost, change: { text: string; photoMediaId: string | null }, actor: PostActor, now: Date): SocialPost {
  owner(actor, "edit");
  inStatus(post, ["drafted", "approved", "failed"], "edit");
  const text = change.text.trim();
  const changed = text !== post.text || change.photoMediaId !== post.photoMediaId;
  return { ...post, ...CLEARED, status: "drafted", text, photoMediaId: change.photoMediaId, ownerEdited: post.ownerEdited || changed, failure: null, failedAt: null, attempts: 0, updatedAt: now };
}

function checked(post: SocialPost, ctx: PostCheckContext): void {
  const violations = violationsOf(post, ctx);
  if (violations.length > 0) throw new PostStateError("checks", "The post breaks a rule and cannot be approved.", violations);
}

/** The owner approves this exact text and photo, to go out at the next run or at `scheduledFor`. */
export function approvePost(post: SocialPost, actor: PostActor, ctx: PostCheckContext & { readonly now: Date; readonly scheduledFor?: Date | null }): SocialPost {
  const userId = owner(actor, "approve");
  inStatus(post, ["drafted"], "approve");
  const scheduledFor = ctx.scheduledFor ?? null;
  if (scheduledFor && scheduledFor.getTime() <= ctx.now.getTime()) throw new PostStateError("schedule", "A scheduled time must be in the future.");
  checked(post, ctx);
  return { ...post, status: "approved", approvalKind: "owner", approvedBy: userId, approvedAt: ctx.now, approvedHash: hashPost(post), scheduledFor, updatedAt: ctx.now };
}

/**
 * The business chose auto-post: a draft that passes every check is approved
 * by that setting. Refuses while the mode is `approve`, so a business that
 * never switched never posts without the owner.
 */
export function autoApprovePost(post: SocialPost, mode: PostingModeState, ctx: PostCheckContext & { readonly now: Date }): SocialPost {
  if (mode.mode !== "auto" || !mode.changeId) throw new PostStateError("not_auto", "This business approves each post itself.");
  inStatus(post, ["drafted"], "auto-approve");
  checked(post, ctx);
  return { ...post, status: "approved", approvalKind: "auto", approvedBy: mode.changeId, approvedAt: ctx.now, approvedHash: hashPost(post), updatedAt: ctx.now };
}

export function skipPost(post: SocialPost, actor: PostActor, now: Date): SocialPost {
  owner(actor, "skip");
  inStatus(post, ["drafted", "approved", "failed"], "skip");
  return { ...post, ...CLEARED, status: "skipped", skippedAt: now, updatedAt: now };
}

/**
 * Throws unless the post may go out now: approved, the text and photo
 * unchanged since the approval, and still passing every check.
 */
export function assertPublishable(post: SocialPost, ctx: PostCheckContext): void {
  if (post.status !== "approved" && post.status !== "publishing") throw new PostStateError("not_approved", "Refusing to post: nobody approved this post.");
  if (!post.approvalKind || !post.approvedBy || !post.approvedAt || !post.approvedHash) throw new PostStateError("not_approved", "Refusing to post: the approval is incomplete.");
  if (post.approvedHash !== hashPost(post)) throw new PostStateError("approval_stale", "Refusing to post: the post changed after it was approved.");
  checked(post, ctx);
}

/** Due when approved and its scheduled time, if any, has come. */
export function postDue(post: SocialPost, now: Date): boolean {
  return post.status === "approved" && (post.scheduledFor === null || post.scheduledFor.getTime() <= now.getTime());
}

/** One key per post, channel and approved text: a new approval is a new key. */
export function publishKeyOf(post: Pick<SocialPost, "id" | "channel" | "approvedHash">): string {
  return `${post.id}:${post.channel}:${post.approvedHash ?? ""}`;
}

/** True when an earlier attempt on this exact key started a send whose outcome we never learned. */
export function sendMayHaveGone(post: SocialPost): boolean {
  return post.sendStartedAt !== null && post.publishKey === publishKeyOf(post);
}

/** The publishing job takes the post. */
export function claimPost(post: SocialPost, ctx: PostCheckContext & { readonly now: Date }): SocialPost {
  assertPublishable(post, ctx);
  if (post.status !== "approved") throw new PostStateError("invalid_transition", `Cannot claim a post that is ${post.status}.`);
  return { ...post, status: "publishing", attempts: post.attempts + 1, updatedAt: ctx.now };
}

export function markPostPublished(post: SocialPost, out: { externalId: string; externalUrl: string | null; actionLogId: string }, now: Date): SocialPost {
  inStatus(post, ["publishing"], "mark published");
  return { ...post, status: "published", externalId: out.externalId, externalUrl: out.externalUrl, actionLogId: out.actionLogId, publishedAt: now, failure: null, failedAt: null, updatedAt: now };
}

/** A failed attempt. `retryAt` set: back to approved for the job to try again then. Null: failed, shown with its reason. */
export function markPostFailed(post: SocialPost, failure: PostFailure, now: Date, retryAt: Date | null): SocialPost {
  inStatus(post, ["publishing"], "mark failed");
  if (retryAt) return { ...post, status: "approved", scheduledFor: retryAt, failure, failedAt: now, updatedAt: now };
  return { ...post, status: "failed", failure, failedAt: now, updatedAt: now };
}

/** The owner presses retry on a failed post. The approval stands only if nothing changed since. */
export function retryPost(post: SocialPost, actor: PostActor, now: Date): SocialPost {
  owner(actor, "retry");
  inStatus(post, ["failed"], "retry");
  if (!post.approvedHash || post.approvedHash !== hashPost(post)) throw new PostStateError("approval_stale", "The post changed after it was approved. Approve it again.");
  return { ...post, status: "approved", scheduledFor: null, attempts: 0, updatedAt: now };
}
