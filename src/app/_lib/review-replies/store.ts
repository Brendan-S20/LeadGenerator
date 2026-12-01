import type { ReplyStatus, ReviewReply } from "@/lib/reviews/reply-state";
import type { DraftSource } from "@/lib/reviews/drafter";
import { ANONYMOUS_REVIEWER } from "@/lib/providers/gbp";
import type { CachedReview } from "@/app/_lib/gbp/store";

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
  /** Replaces the row for (tenant, review). Refuses a row from another tenant. */
  save(row: ReviewReplyRow): Promise<void>;
  list(tenantSlug: string): Promise<ReviewReplyRow[]>;
}

export function memoryReviewRepliesStore(): ReviewRepliesStore {
  const rows = new Map<string, ReviewReplyRow>();
  const key = (slug: string, reviewId: string) => `${slug}\u0000${reviewId}`;
  return {
    async insertIfAbsent(row) {
      // review_replies.review_id is the primary key: one reply per review.
      for (const r of rows.values()) if (r.reviewId === row.reviewId) return false;
      rows.set(key(row.tenantSlug, row.reviewId), row);
      return true;
    },
    async get(slug, reviewId) {
      return rows.get(key(slug, reviewId)) ?? null;
    },
    async save(row) {
      const k = key(row.tenantSlug, row.reviewId);
      if (!rows.has(k)) throw new Error("no such reply for this tenant");
      rows.set(k, row);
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
export function replyOf(row: ReviewReplyRow, review: Pick<CachedReview, "author"> | null): ReviewReply {
  return {
    reviewId: row.reviewId,
    tenantId: row.tenantSlug,
    status: row.status,
    text: row.text,
    reviewerDisplayName: reviewerNameOf(review),
    ownerEdited: row.ownerEdited,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    approvedTextHash: row.approvedTextHash,
    publishedAt: row.publishedAt,
    actionLogId: row.actionLogId,
  };
}

/** The state machine's reply written back onto its row. The reviewer's name is dropped, never stored. */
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
    updatedAt: now.toISOString(),
  };
}
