import { createHash } from "node:crypto";
import { ConsentError, ConsentRecordError, withConsent, type ConsentStore } from "@/lib/consent";
import { definitelyNotWritten, isGbpError } from "@/lib/providers/gbp/errors";
import { consentStoreOf } from "@/app/_lib/gbp/sync";
import type { GbpConnection, GbpStore } from "@/app/_lib/gbp/store";
import { postedKey } from "@/app/_lib/owner-notices/posted-key";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import type { GbpReview } from "@/lib/providers/types";
import type { ReplyAttempt } from "./attempts";
import type { OwnerReplyDeps } from "./owner";
import { claimOf, isClaimed, releasedOf, type ReviewRepliesStore, type ReviewReplyRow } from "./store";
import type { ReviewReplyGbp } from "./wiring";

/**
 * Issue #69: what an open attempt (`./attempts.ts`) turns into. Google is only
 * read here, never written, and only while the owner's `reviews` grant and a
 * connection to that location are live (compliance ruling on PR #946).
 */

export const CLAIM_HOLD_MS = 10 * 60_000;
/** How long a reply that does not show on Google is still looked for. */
export const RECHECK_MS = 24 * 3_600_000;
/** How far Google's reply time may sit from our send and still be that send. */
const BEFORE_SEND_MS = 2 * 60_000;
const AFTER_SEND_MS = 10 * 60_000;

/** `sentAt` is set when this notice had already gone out before this call. */
export interface QueuedNotice {
  readonly sentAt: Date | null;
}

/** Queues the 48-hour notice, dated when the reply was sent. Never throws; false when it was not queued. */
export async function queuePosted(deps: OwnerReplyDeps, slug: string, reviewId: string, at: Date): Promise<false | QueuedNotice> {
  try {
    if (deps.notifyPosted) {
      const answer = await deps.notifyPosted(slug, reviewId, at);
      return answer === false ? false : { sentAt: (answer as Partial<QueuedNotice> | null | undefined)?.sentAt ?? null };
    }
    const store = appOutboxStore();
    // The outbox answers with the row it already has for this key, sent or not.
    const row = await store?.enqueue({ tenantSlug: slug, dedupeKey: postedKey(reviewId, at), payload: { kind: "reply_posted", postedAt: at.toISOString() }, now: at });
    if (row) return { sentAt: row.sentAt };
  } catch {
    // Logged below.
  }
  console.warn(`[notices] reply_posted not queued for ${slug}`);
  return false;
}

/** Google may store the text with other line endings or spacing, so only the words are compared. */
const words = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
export const wordsHash = (s: string) => createHash("sha256").update(words(s)).digest("hex");

/** The reply on Google has the words of this attempt. Alone it does not prove we put them there. */
export function sameWords(onGoogle: string | undefined, attempt: ReplyAttempt | null): boolean {
  return attempt !== null && onGoogle !== undefined && words(onGoogle) !== "" && wordsHash(onGoogle) === attempt.textHash;
}

/** Google's reply time is that of our first or latest send. A copy the owner pasted later is not. */
function sentByUs(repliedAt: Date, attempt: ReplyAttempt): boolean {
  return [attempt.attemptedAt, attempt.sentAt].some((t) => {
    const after = repliedAt.getTime() - Date.parse(t);
    return after >= -BEFORE_SEND_MS && after <= AFTER_SEND_MS;
  });
}

export { definitelyNotWritten };

export interface RecoveryContext {
  readonly gbpStore: GbpStore;
  readonly replies: ReviewRepliesStore;
  /** Null with posting off: nothing can be confirmed. */
  readonly gbp: ReviewReplyGbp | null;
  readonly now: Date;
  readonly deps: OwnerReplyDeps;
  readonly alert: (line: Record<string, string>) => void;
}

/**
 * "recorded": it is posted; logged, the row published, the notice queued.
 * "cleared": not there after `RECHECK_MS`; the record is removed.
 * "held" is also our words at another time, after `RECHECK_MS`.
 * "pending": not there yet; the record stays and is looked for again.
 * "held": we may not look, or cannot tell whose reply it is; the operator is told.
 * "unresolved": a step failed, or another settler has it; try again.
 */
export type Resolution = "recorded" | "cleared" | "pending" | "held" | "unresolved";

/** The connection a read may go through now, or null: the owner disconnected or withdrew `reviews`. */
export async function readableConnection(gbpStore: GbpStore, attempt: ReplyAttempt): Promise<GbpConnection | null> {
  if (!(await gbpStore.activeGrant(attempt.tenantSlug, "reviews"))) return null;
  const all = await gbpStore.connections(attempt.tenantSlug);
  const locationId = all.find((c) => c.id === attempt.connectionId)?.ref.locationId;
  // A profile connected again is read through its new connection, never the revoked one.
  return all.find((c) => !c.revokedAt && (c.id === attempt.connectionId || c.ref.locationId === locationId)) ?? null;
}

export type ReadAnswer = { readonly review: GbpReview } | { readonly error: unknown };

/** What the answer from Google says about the attempt. "ours": record it. */
export function judge(attempt: ReplyAttempt, answer: ReadAnswer): "ours" | "unknown_time" | "absent" | "unread" {
  if ("error" in answer) return isGbpError(answer.error) && answer.error.kind === "not_found" ? "absent" : "unread";
  const { ownerReply, ownerReplyAt } = answer.review;
  if (!sameWords(ownerReply, attempt)) return "absent";
  if (!ownerReplyAt) return "unknown_time";
  return sentByUs(ownerReplyAt, attempt) ? "ours" : "absent";
}

/** Runs `fn` as the attempt's only settler. */
export async function asSettler(attempt: ReplyAttempt, ctx: RecoveryContext, fn: (current: ReplyAttempt) => Promise<Resolution>): Promise<Resolution> {
  const { tenantSlug: slug, reviewId } = attempt;
  const { attempts } = ctx.replies;
  if (!(await attempts.claim(slug, reviewId, ctx.now, new Date(ctx.now.getTime() + CLAIM_HOLD_MS)))) return "unresolved";
  try {
    const current = await attempts.get(slug, reviewId);
    return current ? await fn(current) : "unresolved";
  } finally {
    await attempts.release(slug, reviewId).catch(() => {});
  }
}

export async function resolveAttempt(found: ReplyAttempt, ctx: RecoveryContext): Promise<Resolution> {
  try {
    return await asSettler(found, ctx, async (attempt) => {
      const { tenantSlug: slug, reviewId } = attempt;
      // Google accepted the write: only our records are owed, and Google is not asked.
      if (attempt.confirmedAt) return await record(attempt, ctx);
      const connection = await readableConnection(ctx.gbpStore, attempt);
      if (!connection) {
        ctx.alert({ event: "review_reply.attempt_unconfirmed", tenant: slug, review: reviewId });
        return "held";
      }
      if (!ctx.gbp) return "unresolved";
      let answer: ReadAnswer;
      let withdrawn = false;
      try {
        // The notice check can take a while: consent is asked again after it, with only the request left.
        await ctx.gbp.ready?.(slug);
        const still = await readableConnection(ctx.gbpStore, attempt);
        if (!still) {
          ctx.alert({ event: "review_reply.attempt_unconfirmed", tenant: slug, review: reviewId });
          return "held";
        }
        // Asked again with the token in hand: fetching it takes time.
        const beforeSend = async () => {
          withdrawn = !(await readableConnection(ctx.gbpStore, attempt));
          return !withdrawn;
        };
        answer = { review: await (ctx.gbp.readNow ?? ctx.gbp.getReview)(still.ref, reviewId, { beforeSend }) };
      } catch (error) {
        answer = { error };
      }
      if (withdrawn) {
        ctx.alert({ event: "review_reply.attempt_unconfirmed", tenant: slug, review: reviewId });
        return "held";
      }
      const verdict = judge(attempt, answer);
      if (verdict === "ours") return await record(attempt, ctx);
      if (verdict === "unread") {
        // Still unreadable after the wait: ops is told, identifiers only.
        if (ctx.now.getTime() - Date.parse(attempt.sentAt) >= RECHECK_MS) ctx.alert({ event: "review_reply.attempt_unreadable", tenant: slug, review: reviewId });
        return "unresolved";
      }
      if (verdict === "unknown_time") {
        ctx.alert({ event: "review_reply.attempt_needs_confirmation", tenant: slug, review: reviewId });
        return "held";
      }
      if (ctx.now.getTime() - Date.parse(attempt.sentAt) < RECHECK_MS) return "pending";
      // Never cleared quietly. The same words at another time may be ours or a
      // copy: held for ops, up to the retention limit (`./attempt-retention.ts`).
      if ("review" in answer && sameWords(answer.review.ownerReply, attempt)) {
        ctx.alert({ event: "review_reply.attempt_outside_window", tenant: slug, review: reviewId });
        return "held";
      }
      ctx.alert({ event: "review_reply.attempt_not_found", tenant: slug, review: reviewId });
      await ctx.replies.attempts.close(slug, reviewId);
      return "cleared";
    });
  } catch {
    return "unresolved";
  }
}

/** The one log row of this attempt, if a settler or the post already wrote it. */
async function loggedAt(attempt: ReplyAttempt, gbpStore: GbpStore): Promise<string | null> {
  const since = Date.parse(attempt.attemptedAt);
  const found = (await gbpStore.actions(attempt.tenantSlug)).find((a) => a.action === "replyToReview" && a.target === attempt.reviewId && a.performedAt.getTime() >= since);
  return found?.id ?? null;
}

/** Writes the log row against the grant in force at the send, not whichever is live now. */
async function log(attempt: ReplyAttempt, gbpStore: GbpStore): Promise<string> {
  const at = new Date(attempt.attemptedAt);
  const store = consentStoreOf(gbpStore, () => at);
  const then: ConsentStore = {
    liveGrant: async (tenantId, cls) => ({ id: attempt.grantId, tenantId, class: cls, grantedAt: at, revokedAt: null }),
    recordAction: (args) => store.recordAction(args),
  };
  await withConsent(then, { tenantId: attempt.tenantSlug, class: "reviews", action: "replyToReview", target: attempt.reviewId }, async () => {});
  return store.lastId()!;
}

/**
 * Records a posted reply: the log row, the reply row, the notice, and only then
 * the attempt goes. Safe to run again after a stop at any point. The row may be
 * gone by now; the log row and the notice do not need it. The caller holds the
 * attempt (`asSettler`).
 */
export async function record(attempt: ReplyAttempt, ctx: RecoveryContext): Promise<Resolution> {
  const { tenantSlug: slug, reviewId } = attempt;
  const { gbpStore, replies, now, deps } = ctx;
  const ids = { tenant: slug, review: reviewId };
  // Posted is known by now, so it stays on record as confirmed even if a step below fails.
  if (!attempt.confirmedAt) await replies.attempts.mark(slug, reviewId, { confirmedAt: now.toISOString() }).catch(() => {});
  const row = await replies.get(slug, reviewId);
  // A post in flight finishes first.
  if (row && isClaimed(row) && now.getTime() - Date.parse(row.updatedAt) < CLAIM_HOLD_MS) return "unresolved";
  // Only the row that holds the words we sent is marked published.
  const ours = row && wordsHash(row.text) === attempt.textHash ? row : null;
  const claim = ours?.status === "approved" ? claimOf(ours, now) : null;
  if (claim && !(await replies.swap(ours!, claim))) return "unresolved";
  const at = new Date(attempt.attemptedAt);
  let actionLogId: string;
  try {
    actionLogId = (await loggedAt(attempt, gbpStore)) ?? (await log(attempt, gbpStore));
  } catch (error) {
    if (error instanceof ConsentRecordError || error instanceof ConsentError) ctx.alert({ event: "review_reply.unlogged_post_retry", ...ids, grant: attempt.grantId });
    // Given back as it was: a stale claim stays one, so it is never posted again.
    if (claim && !(await replies.swap(claim, isClaimed(ours!) ? ours! : releasedOf(ours!)))) ctx.alert({ event: "review_reply.claim_not_released", ...ids });
    return "unresolved";
  }
  const published = (from: ReviewReplyRow): ReviewReplyRow => ({ ...from, status: "published", publishedAt: attempt.attemptedAt, actionLogId, updatedAt: new Date(Math.max(now.getTime(), Date.parse(from.updatedAt) + 1)).toISOString() });
  const unsaved = claim ?? (ours?.status === "published" && !ours.actionLogId ? ours : null);
  if (unsaved && !(await replies.swap(unsaved, published(unsaved)))) ctx.alert({ event: "review_reply.post_not_saved", ...ids, actionLog: actionLogId });
  // Keyed on the latest send, as the post itself is, so one reply never gets two notices.
  const queued = await queuePosted(deps, slug, reviewId, new Date(attempt.sentAt));
  // Sent before this log row existed: nothing else stamps it, so the 36-hour alert would flag an owner who was told.
  const stamped = !queued || !queued.sentAt || (await gbpStore.markNotified(slug, actionLogId, queued.sentAt).then(() => true, () => false));
  if (!queued || !stamped) {
    ctx.alert({ event: queued ? "review_reply.notice_not_stamped" : "review_reply.notice_not_queued", ...ids });
    // Kept, as a post Google has: the sweep queues it again.
    if (!attempt.confirmedAt) await replies.attempts.mark(slug, reviewId, { confirmedAt: now.toISOString() });
    return "unresolved";
  }
  await replies.attempts.close(slug, reviewId);
  return "recorded";
}
