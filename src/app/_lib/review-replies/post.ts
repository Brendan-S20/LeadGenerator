import { ConsentError, ConsentRecordError } from "@/lib/consent";
import { publishApprovedReply } from "@/lib/reviews/publish";
import { ReplyStateError } from "@/lib/reviews/reply-state";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { consentStoreOf } from "@/app/_lib/gbp/sync";
import type { CachedReview, GbpConnection, GbpStore } from "@/app/_lib/gbp/store";
import type { ReplyAttempt } from "./attempts";
import { REVIEW_REPLIES_LIVE } from "./flag";
import type { OwnerReplyDeps } from "./owner";
import { definitelyNotWritten, isOurs, queuePosted, resolveAttempt, wordsHash, type RecoveryContext } from "./recovery";
import { approvalOutdated, claimOf, isClaimed, releasedOf, replyOf, rowOf, withdrawnOf, type ReviewRepliesStore, type ReviewReplyRow } from "./store";
import { livePoster, type ReviewReplyGbp } from "./wiring";

/**
 * Issue #69: the one path that writes a reply to Google, and the sweep of the
 * attempts it left open. Every rule of who may post is in `./owner.ts`.
 */

export const CLAIM_HOLD_MS = 10 * 60_000;

export const publishOf = (deps: OwnerReplyDeps) => deps.publishEnabled ?? (GBP_ENABLED && REVIEW_REPLIES_LIVE);
export const nowOf = (deps: OwnerReplyDeps) => (deps.now ?? (() => new Date()))();
export const alertOf = (deps: OwnerReplyDeps) => deps.alert ?? ((l: Record<string, string>) => console.error(JSON.stringify(l)));
export const isPosting = (row: ReviewReplyRow, now: Date) => isClaimed(row) && now.getTime() - Date.parse(row.updatedAt) < CLAIM_HOLD_MS;

/** The poster for a post: the test's, or the manager account's once both flags are on. */
export function posterOf(deps: OwnerReplyDeps): ReviewReplyGbp | null {
  if (!publishOf(deps)) return null;
  if (deps.gbp !== undefined) return deps.gbp;
  try {
    return livePoster();
  } catch {
    return null;
  }
}

export async function liveConnections(gbpStore: GbpStore, slug: string): Promise<GbpConnection[]> {
  return (await gbpStore.connections(slug)).filter((c) => !c.revokedAt);
}

/** The cached reviews of the tenant's live connections, by review id. */
export async function cachedReviews(gbpStore: GbpStore, slug: string): Promise<Map<string, CachedReview>> {
  const out = new Map<string, CachedReview>();
  for (const c of await liveConnections(gbpStore, slug)) for (const r of await gbpStore.reviews(c.id)) out.set(r.id, r);
  return out;
}

export function recoveryOf(gbpStore: GbpStore, replies: ReviewRepliesStore, deps: OwnerReplyDeps): RecoveryContext {
  return { gbpStore, replies, gbp: posterOf(deps), now: nowOf(deps), deps, alert: alertOf(deps) };
}

/**
 * Posts one approved row as the caller read it. "stale": that version is no
 * longer the current free approval (edited, skipped, posted, retried, or
 * claimed by another caller), so nothing was posted. "review_changed": the
 * review is no longer what the owner approved against, so the approval is
 * cleared and nothing posts. The review is checked twice: the cached copy, read
 * here and not from a run's earlier list, then that one review read from Google,
 * so an edit or a reply made since the last sync is seen. A read that fails
 * posts nothing and writes nothing, so a retry can run it again. The read comes
 * before the claim: a run cut off while Google answers leaves no claim behind,
 * and the claim's conditional write still lets only one of two runs post.
 *
 * If an attempt is open and Google now shows the approved words, that post
 * landed and its answer was lost. That is recorded as posted (log row and
 * notice, dated at the attempt) and Google is not written to again.
 */
export async function postOne(
  row: ReviewReplyRow,
  gbpStore: GbpStore,
  replies: ReviewRepliesStore,
  gbp: ReviewReplyGbp,
  deps: OwnerReplyDeps,
): Promise<"posted" | "already_replied" | "stale" | "review_changed" | "failed"> {
  if (isClaimed(row)) return "stale";
  const now = nowOf(deps);
  const review = (await cachedReviews(gbpStore, row.tenantSlug)).get(row.reviewId);
  if (!review) return "stale";
  let attempt: ReplyAttempt | null;
  try {
    attempt = await replies.attempts.get(row.tenantSlug, row.reviewId);
  } catch {
    return "failed";
  }
  const closeAttempt = async () => {
    try {
      await replies.attempts.close(row.tenantSlug, row.reviewId);
      return true;
    } catch {
      alertOf(deps)({ event: "review_reply.attempt_not_closed", tenant: row.tenantSlug, review: row.reviewId });
      return false;
    }
  };
  /** Clears an approval that no longer fits the review. Null: it still fits. */
  const retire = async (seen: Pick<CachedReview, "rating" | "comment" | "ownerReply">) => {
    // A post is a PUT that replaces any reply on Google. The owner agreed to add
    // a reply, never to replace one: a reply already on Google retires ours.
    const replaces = Boolean(seen.ownerReply?.trim());
    if (!replaces && !approvalOutdated(row, seen)) return null;
    // An open attempt is settled first: the caller read Google and our words are not there.
    if (attempt && !(await closeAttempt())) return "failed";
    if (replaces) {
      const retired = await replies.swap(row, { ...row, status: "rejected", approvedBy: null, approvedAt: null, approvedTextHash: null, updatedAt: now.toISOString() });
      return retired ? "already_replied" : "stale";
    }
    return (await replies.swap(row, withdrawnOf(row, now))) ? "review_changed" : "stale";
  };
  // A cached copy of our own reply is not the last word: Google's current answer decides below.
  const cachedOurs = isOurs(review.ownerReply, attempt);
  // With an attempt open, nothing is retired before Google is read.
  const retiredByCache = attempt ? null : await retire(review);
  if (retiredByCache) return retiredByCache;
  const connection = (await liveConnections(gbpStore, row.tenantSlug)).find((c) => c.id === row.connectionId);
  if (!connection) return "failed";
  let current;
  try {
    current = await gbp.getReview(connection.ref, row.reviewId);
  } catch {
    return "failed";
  }
  const landed = isOurs(current.ownerReply, attempt);
  // Our reply was on Google and is gone: it was removed there, so it is never posted again.
  const retiredByGoogle = landed
    ? null
    : ((await retire(cachedOurs && !current.ownerReply ? { ...current, ownerReply: review.ownerReply } : current)) ?? (attempt && !cachedOurs ? await retire(review) : null));
  if (retiredByGoogle) return retiredByGoogle;
  // The claim: only the caller whose conditional write lands calls the poster.
  const claim = claimOf(row, now);
  try {
    if (!(await replies.swap(row, claim))) return "stale";
  } catch {
    return "failed";
  }
  const ids = { tenant: row.tenantSlug, review: row.reviewId };
  /** Writes the outcome over our claim. False leaves the row claimed or as someone later wrote it. */
  const settle = async (next: ReviewReplyRow) => {
    try {
      return await replies.swap(claim, next);
    } catch {
      return false;
    }
  };
  // A recovered post is dated when it was sent: the 48-hour notice clock runs from then (INV-2).
  const at = landed ? new Date(attempt!.attemptedAt) : now;
  let published: ReviewReplyRow;
  try {
    const reply = await publishApprovedReply({
      reply: replyOf(claim, review),
      ref: connection.ref,
      // A disconnect can land at any point up to the post, and a second location
      // keeps the grant live, so the connection is read in the write step itself.
      gbp: {
        replyToReview: async (args) => {
          if (landed) return;
          if ((await gbpStore.liveConnectionForLocation(connection.ref.locationId))?.id !== connection.id) throw new Error("disconnected before the post");
          // Recorded before the call: with no record (or no table for it) nothing is sent.
          const opened = await replies.attempts.open({ reviewId: row.reviewId, tenantSlug: row.tenantSlug, connectionId: connection.id, textHash: wordsHash(row.text), attemptedAt: now.toISOString() });
          try {
            await gbp.replyToReview(args);
          } catch (error) {
            // A refusal says nothing about an earlier try whose answer was lost.
            if (opened && definitelyNotWritten(error)) await closeAttempt();
            throw error;
          }
        },
      },
      consent: consentStoreOf(gbpStore, () => at),
      now: at,
    });
    published = rowOf(claim, reply, at);
  } catch (error) {
    // Found on Google already: a brief store error is given back and retried, since no write is at stake.
    const cannotLog = landed && (error instanceof ConsentError || error instanceof ReplyStateError);
    // Found on Google, only the log write failed: given back with its attempt, and retried.
    if (landed && error instanceof ConsentRecordError) alertOf(deps)({ event: "review_reply.unlogged_post_retry", ...ids, grant: error.consentGrantId });
    if (cannotLog || (!landed && error instanceof ConsentRecordError)) {
      // The reply is on Google but its action_log row is not, so no notice
      // will go (INV-2). Never post it again: mark it published with no log
      // row, and tell the operator. Identifiers only. A reply found already on
      // Google ends here too when it can never be logged (consent since turned
      // off, or the review edited since).
      alertOf(deps)({ event: "review_reply.unrecorded_post", ...ids, ...(error instanceof ConsentRecordError ? { grant: error.consentGrantId } : {}) });
      if (await settle({ ...claim, status: "published", publishedAt: at.toISOString(), actionLogId: null, updatedAt: now.toISOString() })) await closeAttempt();
      else alertOf(deps)({ event: "review_reply.post_not_saved", ...ids });
      await queuePosted(deps, row.tenantSlug, row.reviewId, at);
      return "posted";
    }
    if (!(await settle(releasedOf(row)))) alertOf(deps)({ event: "review_reply.claim_not_released", ...ids });
    return "failed";
  }
  // The post happened. If the row cannot say so, it keeps the claim, so the retry never posts it again.
  if (!(await settle(published))) alertOf(deps)({ event: "review_reply.post_not_saved", ...ids, actionLog: published.actionLogId ?? "" });
  // The log row holds it now, so the attempt is done.
  await closeAttempt();
  await queuePosted(deps, row.tenantSlug, row.reviewId, at);
  return "posted";
}

/**
 * Settles the open attempts `postOne` will not reach: the plan or connection
 * changed, the reply or its review is gone, or a claim was never settled.
 * Reads Google, never writes it.
 */
export async function sweepAttempts(slug: string, planAllows: boolean, ctx: RecoveryContext): Promise<{ posted: number; failed: number }> {
  const { gbpStore, replies, now, deps } = ctx;
  let posted = 0;
  let failed = 0;
  const open = await replies.attempts.list(slug);
  if (open.length === 0) return { posted, failed };
  const reviews = await cachedReviews(gbpStore, slug);
  const live = new Set((await liveConnections(gbpStore, slug)).map((c) => c.id));
  for (const attempt of open) {
    // A fresh attempt may still be in flight, or not yet showing on Google.
    if (now.getTime() - Date.parse(attempt.attemptedAt) < CLAIM_HOLD_MS) continue;
    const row = await replies.get(slug, attempt.reviewId);
    if (row && isPosting(row, now)) continue;
    if (planAllows && row?.status === "approved" && !isClaimed(row) && reviews.has(row.reviewId) && live.has(row.connectionId)) continue;
    if (deps.outOfTime?.()) break;
    const outcome = await resolveAttempt(attempt, ctx);
    if (outcome === "recorded") posted += 1;
    else if (outcome === "unresolved") failed += 1;
  }
  return { posted, failed };
}
