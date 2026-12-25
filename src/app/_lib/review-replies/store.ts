import { hashReplyText, reviewVersionOf, type ReplyStatus, type ReviewReply } from "@/lib/reviews/reply-state";
import { REPLY_MAX_CHARS, REPLY_MIN_CHARS } from "@/lib/reviews/draft-rules";
import type { DraftSource } from "@/lib/reviews/drafter";
import { ANONYMOUS_REVIEWER } from "@/lib/providers/gbp";
import type { CachedReview } from "@/app/_lib/gbp/store";
import { memoryReplyAttemptStore, type ReplyAttemptStore } from "./attempts";

/**
 * Storage for owner replies to Google reviews (issue #69), shaped on
 * `review_replies` (0001) plus draft migration 0053.
 *
 * What a row holds. Our draft, its status, who approved which exact text and
 * when, and the `action_log` row of the post. It never holds the reviewer's
 * name or the review's text: those are Business Profile Content and are read
 * from the `reviews` cache at display time (INV-6). In postgres the row
 * cascades away with its review at the 29-day purge; the memory store drops a
 * row from every read once its review is gone, the same effect.
 *
 * Two implementations: the in-memory one here, and
 * `postgresReviewRepliesStore` (`store-postgres.ts`), which needs 0053. 0053
 * waits for Brendan's approval and is not applied. `wiring.ts` picks one.
 */

export interface ReviewReplyRow {
  readonly reviewId: string;
  readonly tenantSlug: string;
  readonly connectionId: string;
  readonly status: ReplyStatus;
  readonly text: string;
  readonly source: DraftSource;
  readonly ownerEdited: boolean;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly approvedTextHash: string | null;
  readonly publishedAt: string | null;
  readonly actionLogId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ReviewRepliesStore {
  /** Inserts a new draft unless a row for this review exists. Returns whether it inserted. */
  insertIfAbsent(row: ReviewReplyRow): Promise<boolean>;
  get(tenantSlug: string, reviewId: string): Promise<ReviewReplyRow | null>;
  /**
   * Compare-and-swap, the only update. Writes `next` over the row for
   * `expected`'s (tenant, review) only while that row still has `expected`'s
   * status, `updatedAt` and approved text hash. False, and nothing written,
   * when it changed, is gone, or belongs to another tenant.
   */
  swap(expected: ReviewReplyRow, next: ReviewReplyRow): Promise<boolean>;
  list(tenantSlug: string): Promise<ReviewReplyRow[]>;
  /** The durable record of each call to Google (`./attempts.ts`). */
  readonly attempts: ReplyAttemptStore;
}

/**
 * Whether the table can hold this text: 0053's `review_replies_draft_length`
 * (`length(btrim(draft)) between 2 and 1000`: `btrim` strips spaces only and
 * `length` counts code points), and no NUL or lone surrogate, which postgres
 * text refuses.
 */
export function storableReplyText(text: string): boolean {
  const length = [...text.replace(/^ +| +$/g, "")].length;
  return length >= REPLY_MIN_CHARS && length <= REPLY_MAX_CHARS && !text.includes("\u0000") && !/\p{Surrogate}/u.test(text);
}

/*
 * The posting claim. 0053 has no column for it, so `updatedAt` carries it on
 * an approved row: at or before `approvedAt` the approval is free to post,
 * after `approvedAt` one caller holds it. Approval writes the two equal.
 * Releasing a failed post moves the version 1 ms further back, so a caller
 * still holding the version from before that attempt cannot claim it.
 */

export function isClaimed(row: ReviewReplyRow): boolean {
  return row.status === "approved" && row.approvedAt !== null && Date.parse(row.updatedAt) > Date.parse(row.approvedAt);
}

/** The free approved row as one caller's claim. */
export function claimOf(free: ReviewReplyRow, now: Date): ReviewReplyRow {
  return { ...free, updatedAt: new Date(Math.max(now.getTime(), Date.parse(free.approvedAt!) + 1)).toISOString() };
}

/** The claim given back after a post that did not happen. */
export function releasedOf(free: ReviewReplyRow): ReviewReplyRow {
  return { ...free, updatedAt: new Date(Date.parse(free.updatedAt) - 1).toISOString() };
}

export function memoryReviewRepliesStore(): ReviewRepliesStore {
  const rows = new Map<string, ReviewReplyRow>();
  const key = (slug: string, reviewId: string) => `${slug}\u0000${reviewId}`;
  const check = (row: ReviewReplyRow) => {
    if (!storableReplyText(row.text)) throw new Error('violates check constraint "review_replies_draft_length"');
  };
  return {
    attempts: memoryReplyAttemptStore(),
    async insertIfAbsent(row) {
      check(row);
      // review_replies.review_id is the primary key: one reply per review.
      for (const r of rows.values()) if (r.reviewId === row.reviewId) return false;
      rows.set(key(row.tenantSlug, row.reviewId), row);
      return true;
    },
    async get(slug, reviewId) {
      return rows.get(key(slug, reviewId)) ?? null;
    },
    async swap(expected, next) {
      const k = key(expected.tenantSlug, expected.reviewId);
      const current = rows.get(k);
      if (!current || current.status !== expected.status || current.updatedAt !== expected.updatedAt || current.approvedTextHash !== expected.approvedTextHash) return false;
      check(next);
      rows.set(k, { ...next, tenantSlug: expected.tenantSlug, reviewId: expected.reviewId });
      return true;
    },
    async list(slug) {
      return [...rows.values()].filter((r) => r.tenantSlug === slug);
    },
  };
}

/** The display name the draft rules may use, or null for Google's anonymous reviewer. */
export function reviewerNameOf(review: Pick<CachedReview, "author"> | null | undefined): string | null {
  if (!review) return null;
  const name = review.author.trim();
  return name.length === 0 || name === ANONYMOUS_REVIEWER ? null : name;
}

/** A stored row as the state machine's reply, with the reviewer's name read from the cached review. */
export function replyOf(row: ReviewReplyRow, review: Pick<CachedReview, "author" | "rating" | "comment"> | null): ReviewReply {
  return {
    reviewId: row.reviewId,
    tenantId: row.tenantSlug,
    status: row.status,
    text: row.text,
    reviewerDisplayName: reviewerNameOf(review),
    ...(review ? { reviewVersion: reviewVersionOf(review) } : {}),
    ownerEdited: row.ownerEdited,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    approvedTextHash: row.approvedTextHash,
    publishedAt: row.publishedAt,
    actionLogId: row.actionLogId,
  };
}

/**
 * The state machine's reply written back onto its row. The reviewer's name is
 * dropped, never stored. An approval's `updatedAt` equals its `approvedAt`
 * (the free state above); any other write gets a version after the last one.
 */
export function rowOf(prev: ReviewReplyRow, reply: ReviewReply, now: Date): ReviewReplyRow {
  return {
    ...prev,
    status: reply.status,
    text: reply.text,
    ownerEdited: reply.ownerEdited,
    approvedBy: reply.approvedBy,
    approvedAt: reply.approvedAt,
    approvedTextHash: reply.approvedTextHash,
    publishedAt: reply.publishedAt,
    actionLogId: reply.actionLogId,
    updatedAt: reply.status === "approved" ? reply.approvedAt! : new Date(Math.max(now.getTime(), Date.parse(prev.updatedAt) + 1)).toISOString(),
  };
}

/** A free approval that no longer matches: the review (or the text) changed since the owner approved. */
export function approvalOutdated(row: ReviewReplyRow, review: Pick<CachedReview, "rating" | "comment">): boolean {
  return row.status === "approved" && !isClaimed(row) && row.approvedTextHash !== hashReplyText(row.text, reviewVersionOf(review));
}

/** Approved, but not after this grant was given: a turn-off may sit between the two, so it does not carry over. */
export function approvalLapsed(row: ReviewReplyRow, grant: { readonly grantedAt: Date }): boolean {
  if (row.status !== "approved") return false;
  // No time, or one that cannot be read, is not shown to be newer than the grant: lapsed.
  const approvedAt = row.approvedAt === null ? NaN : Date.parse(row.approvedAt);
  return !(approvedAt > grant.grantedAt.getTime());
}

/** The row back as a draft with the approval cleared, so the owner has to look again. */
export function withdrawnOf(row: ReviewReplyRow, now: Date): ReviewReplyRow {
  return {
    ...row,
    status: "drafted",
    approvedBy: null,
    approvedAt: null,
    approvedTextHash: null,
    updatedAt: new Date(Math.max(now.getTime(), Date.parse(row.updatedAt) + 1)).toISOString(),
  };
}
