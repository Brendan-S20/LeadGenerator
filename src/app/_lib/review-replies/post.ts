import { ConsentError, ConsentRecordError } from "@/lib/consent";
import { publishApprovedReply } from "@/lib/reviews/publish";
import { ReplyStateError } from "@/lib/reviews/reply-state";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { consentStoreOf } from "@/app/_lib/gbp/sync";
import type { CachedReview, GbpConnection, GbpStore } from "@/app/_lib/gbp/store";
import type { ReplyAttempt } from "./attempts";
import { REVIEW_REPLIES_LIVE } from "./flag";
import type { OwnerReplyDeps } from "./owner";
import { CLAIM_HOLD_MS, definitelyNotWritten, queuePosted, resolveAttempt, sameWords, wordsHash, type RecoveryContext } from "./recovery";
import { approvalOutdated, claimOf, isClaimed, releasedOf, replyOf, rowOf, withdrawnOf, approvalLapsed, type ReviewRepliesStore, type ReviewReplyRow } from "./store";
import { livePoster, type ReviewReplyGbp } from "./wiring";

/**
 * Issue #69: the one path that writes a reply to Google, and the sweep of the
 * attempts it left open. Every rule of who may post is in `./owner.ts`.
 */

export { CLAIM_HOLD_MS };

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
 * An open attempt is settled first (`./recovery.ts`): a send that landed is
 * recorded and not written again. One not showing yet is sent again only with
 * the same words. Without a live `reviews` grant Google is not called at all.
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
  const slug = row.tenantSlug;
  const review = (await cachedReviews(gbpStore, slug)).get(row.reviewId);
  if (!review) return "stale";
  let attempt: ReplyAttempt | null;
  try {
    // Consent withdrawn: no call to Google, the read included.
    if (!(await gbpStore.activeGrant(slug, "reviews"))) return "failed";
    attempt = await replies.attempts.get(slug, row.reviewId);
    if (attempt) {
      const outcome = await resolveAttempt(attempt, { ...recoveryOf(gbpStore, replies, deps), gbp });
      if (outcome === "recorded") return "posted";
      if (outcome === "held" || outcome === "unresolved") return "failed";
      if (outcome === "cleared") attempt = null;
    }
  } catch {
    return "failed";
  }
  const ids = { tenant: slug, review: row.reviewId };
  const closeAttempt = async () => {
    try {
      await replies.attempts.close(slug, row.reviewId);
    } catch {
      alertOf(deps)({ event: "review_reply.attempt_not_closed", ...ids });
    }
  };
  /** The connection still stands, and so does the grant the approval was given under. */
  async function stillAllowed(on: GbpConnection): Promise<boolean> {
    if ((await gbpStore.liveConnectionForLocation(on.ref.locationId))?.id !== on.id) return false;
    const grant = await gbpStore.activeGrant(slug, "reviews");
    return grant !== null && !approvalLapsed(row, grant);
  }
  /** Clears an approval that no longer fits the review. Null: it still fits. */
  const retire = async (seen: Pick<CachedReview, "rating" | "comment" | "ownerReply">) => {
    // A post is a PUT that replaces any reply on Google. The owner agreed to add
    // a reply, never to replace one: a reply already on Google retires ours.
    const replaces = Boolean(seen.ownerReply?.trim());
    if (!replaces && !approvalOutdated(row, seen)) return null;
    if (replaces) {
      const retired = await replies.swap(row, { ...row, status: "rejected", approvedBy: null, approvedAt: null, approvedTextHash: null, updatedAt: now.toISOString() });
      return retired ? "already_replied" : "stale";
    }
    return (await replies.swap(row, withdrawnOf(row, now))) ? "review_changed" : "stale";
  };
  // A cached copy of our own reply is not the last word: Google's current answer decides below.
  const cachedOurs = sameWords(review.ownerReply, attempt);
  // With an attempt open, nothing is retired before Google is read.
  const retiredByCache = attempt ? null : await retire(review);
  if (retiredByCache) return retiredByCache;
  const connection = (await liveConnections(gbpStore, slug)).find((c) => c.id === row.connectionId);
  if (!connection) return "failed";
  // An approval given before the current reply grant does not carry over a
  // turn-off: it is cleared and the owner approves again. With an attempt open
  // nothing changes until that is settled.
  const grant = await gbpStore.activeGrant(slug, "reviews").catch(() => null);
  if (!grant) return "failed";
  if (approvalLapsed(row, grant)) {
    if (attempt) return "failed";
    return (await replies.swap(row, withdrawnOf(row, now))) ? "review_changed" : "stale";
  }
  let current;
  try {
    // The notice check goes first, so consent is asked with only the request left.
    await gbp.ready?.(slug);
    if (!(await stillAllowed(connection))) return "failed";
    // Asked once more with the token in hand: fetching it takes time.
    current = await (gbp.readNow ?? gbp.getReview)(connection.ref, row.reviewId, { beforeSend: () => stillAllowed(connection) });
  } catch {
    return "failed";
  }
  // Our reply was on Google and is gone: it was removed there, so it is never posted again.
  const retiredByGoogle = (await retire(cachedOurs && !current.ownerReply ? { ...current, ownerReply: review.ownerReply } : current)) ?? (attempt && !cachedOurs ? await retire(review) : null);
  if (retiredByGoogle) return retiredByGoogle;
  // An earlier send of other words may still appear: nothing new goes until it is settled.
  if (attempt && (attempt.textHash !== wordsHash(row.text) || attempt.connectionId !== connection.id)) return "failed";
  // The claim: only the caller whose conditional write lands calls the poster.
  const claim = claimOf(row, now);
  try {
    if (!(await replies.swap(row, claim))) return "stale";
  } catch {
    return "failed";
  }
  /** Writes the outcome over our claim. False leaves the row claimed or as someone later wrote it. */
  const settle = async (next: ReviewReplyRow) => {
    try {
      return await replies.swap(claim, next);
    } catch {
      return false;
    }
  };
  let published: ReviewReplyRow;
  try {
    const reply = await publishApprovedReply({
      reply: replyOf(claim, review),
      ref: connection.ref,
      // A disconnect can land at any point up to the post, and a second location
      // keeps the grant live, so the connection is read in the write step itself.
      gbp: {
        replyToReview: async (args) => {
          if (!(await stillAllowed(connection))) throw new Error("disconnected before the post");
          // The notice must be queueable before anything is recorded or sent.
          await gbp.ready?.(slug);
          // Recorded before the call: with no record (or no table for it) nothing is sent.
          const sentAt = now.toISOString();
          const textHash = wordsHash(row.text);
          const opened = await replies.attempts.open({ reviewId: row.reviewId, tenantSlug: slug, connectionId: connection.id, grantId: args.consentGrantId, textHash, attemptedAt: sentAt, sentAt });
          if (!opened) await replies.attempts.mark(slug, row.reviewId, { sentAt });
          const recorded = await replies.attempts.get(slug, row.reviewId);
          if (recorded?.textHash !== textHash || recorded.connectionId !== connection.id) throw new Error("no record of this send");
          // Checked again with nothing but the call left to do.
          if (!(await stillAllowed(connection))) {
            if (opened) await closeAttempt();
            throw new Error("disconnected before the post");
          }
          // Asked again with the token in hand. Anything but yes means nothing was sent.
          let unsent = false;
          const beforeSend = async () => {
            unsent = true;
            const allowed = await stillAllowed(connection);
            unsent = !allowed;
            return allowed;
          };
          try {
            await gbp.replyToReview(args, { beforeSend });
          } catch (error) {
            // A refusal says nothing about an earlier try whose answer was lost.
            if (opened && (unsent || definitelyNotWritten(error))) await closeAttempt();
            throw error;
          }
          try {
            await replies.attempts.mark(slug, row.reviewId, { confirmedAt: now.toISOString() });
          } catch {
            alertOf(deps)({ event: "review_reply.attempt_not_confirmed", ...ids });
          }
        },
      },
      consent: consentStoreOf(gbpStore, () => now),
      now,
    });
    published = rowOf(claim, reply, now);
  } catch (error) {
    if (error instanceof ConsentRecordError) {
      // Google has the reply and only its log row failed. Never posted again: the
      // row is published, and the kept attempt is logged by the sweep.
      alertOf(deps)({ event: "review_reply.unrecorded_post", ...ids, grant: error.consentGrantId });
      if (!(await settle({ ...claim, status: "published", publishedAt: now.toISOString(), actionLogId: null, updatedAt: now.toISOString() }))) alertOf(deps)({ event: "review_reply.post_not_saved", ...ids });
      await queuePosted(deps, slug, row.reviewId, now);
      return "posted";
    }
    if (!(await settle(releasedOf(row)))) alertOf(deps)({ event: "review_reply.claim_not_released", ...ids });
    return "failed";
  }
  // The post happened. If the row cannot say so, it keeps the claim, so the retry never posts it again.
  if (!(await settle(published))) alertOf(deps)({ event: "review_reply.post_not_saved", ...ids, actionLog: published.actionLogId ?? "" });
  // Logged and announced, the attempt is done. A notice not queued keeps it for the sweep.
  if (await queuePosted(deps, slug, row.reviewId, now)) await closeAttempt();
  else alertOf(deps)({ event: "review_reply.notice_not_queued", ...ids });
  return "posted";
}

/**
 * Settles the open attempts `postOne` will not reach: the plan or connection
 * changed, the reply or its review is gone, or a claim was never settled.
 * Reads Google, never writes it.
 */
export async function sweepAttempts(slug: string, planAllows: boolean, ctx: RecoveryContext): Promise<{ posted: number; failed: number; settled: ReadonlySet<string> }> {
  const { gbpStore, replies, now, deps } = ctx;
  let posted = 0;
  let failed = 0;
  /** Already counted here: the caller does not try these again in the same run. */
  const settled = new Set<string>();
  const open = await replies.attempts.list(slug);
  if (open.length === 0) return { posted, failed, settled };
  const reviews = await cachedReviews(gbpStore, slug);
  const live = new Set((await liveConnections(gbpStore, slug)).map((c) => c.id));
  // Unreadable consent is no consent: `resolveAttempt` asks again before any read.
  const consent = await gbpStore.activeGrant(slug, "reviews").then(Boolean, () => false);
  for (const attempt of open) {
    // A fresh attempt may still be in flight, or not yet showing on Google.
    if (now.getTime() - Date.parse(attempt.sentAt) < CLAIM_HOLD_MS) continue;
    const row = await replies.get(slug, attempt.reviewId);
    if (row && isPosting(row, now)) continue;
    if (planAllows && consent && !attempt.confirmedAt && row?.status === "approved" && !isClaimed(row) && reviews.has(row.reviewId) && live.has(row.connectionId)) continue;
    if (deps.outOfTime?.()) break;
    const outcome = await resolveAttempt(attempt, ctx);
    if (outcome === "recorded") posted += 1;
    else if (outcome === "unresolved" || outcome === "held") failed += 1;
    else continue;
    settled.add(attempt.reviewId);
  }
  return { posted, failed, settled };
}
