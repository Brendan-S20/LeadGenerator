import { createHash } from "node:crypto";
import { ConsentError, ConsentRecordError, withConsent, type ConsentStore } from "@/lib/consent";
import { isGbpError, type GbpErrorKind } from "@/lib/providers/gbp/errors";
import { consentStoreOf } from "@/app/_lib/gbp/sync";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { enqueueNotice } from "@/app/_lib/owner-notices/outbox";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import type { ReplyAttempt } from "./attempts";
import type { OwnerReplyDeps } from "./owner";
import { claimOf, isClaimed, releasedOf, type ReviewRepliesStore } from "./store";
import type { ReviewReplyGbp } from "./wiring";

/**
 * Issue #69: what an open attempt (`./attempts.ts`) turns into. Google is only
 * read here, never written.
 */

/** The outbox key for a posted reply: a hash, so a Google review id is not stored as a key. */
function postedKey(reviewId: string): string {
  return createHash("sha256").update(reviewId).digest("hex").slice(0, 32);
}

/** Queues the 48-hour notice, dated when the reply was sent. Never throws. */
export async function queuePosted(deps: OwnerReplyDeps, slug: string, reviewId: string, at: Date): Promise<void> {
  try {
    if (deps.notifyPosted) await deps.notifyPosted(slug, reviewId, at);
    else await enqueueNotice(appOutboxStore(), { tenantSlug: slug, dedupeKey: postedKey(reviewId), payload: { kind: "reply_posted", postedAt: at.toISOString() }, now: at });
  } catch {
    // The reply is on Google already; a missing notice is logged by the outbox and never undoes the post.
  }
}

/** Google may store the text with other line endings or spacing, so only the words are compared. */
const words = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
export const wordsHash = (s: string) => createHash("sha256").update(words(s)).digest("hex");

/**
 * True when the reply on Google is our own: we were about to send these words
 * (an open attempt) and Google shows them. With no attempt, the same words were
 * put there by the owner, not by us.
 */
export function isOurs(onGoogle: string | undefined, attempt: ReplyAttempt | null): boolean {
  return attempt !== null && onGoogle !== undefined && words(onGoogle) !== "" && wordsHash(onGoogle) === attempt.textHash;
}

const REFUSALS: readonly GbpErrorKind[] = ["no_consent", "invalid_request", "unauthorized", "not_found", "rate_limited", "crypto"];

/** Google (or our own check before the request) said no. A timeout, a 5xx or an unreadable answer may still have posted. */
export function definitelyNotWritten(error: unknown): boolean {
  return isGbpError(error) && error.status !== 408 && REFUSALS.includes(error.kind);
}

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
 * "recorded": Google shows our words; logged, the row published, the notice
 * queued. "cleared": they are not there, or can never be confirmed (the
 * operator is told). "unresolved": try again later; the attempt stays open.
 */
export type Resolution = "recorded" | "cleared" | "unresolved";

export async function resolveAttempt(attempt: ReplyAttempt, ctx: RecoveryContext): Promise<Resolution> {
  const { tenantSlug: slug, reviewId } = attempt;
  const { gbpStore, replies, gbp } = ctx;
  if (!gbp) return "unresolved";
  const unconfirmed = async (): Promise<Resolution> => {
    ctx.alert({ event: "review_reply.attempt_unconfirmed", tenant: slug, review: reviewId });
    await replies.attempts.close(slug, reviewId);
    return "cleared";
  };
  try {
    const all = await gbpStore.connections(slug);
    const own = all.find((c) => c.id === attempt.connectionId);
    // A profile connected again is read through its new connection.
    const connection = all.find((c) => !c.revokedAt && (c.id === attempt.connectionId || c.ref.locationId === own?.ref.locationId)) ?? own;
    if (!connection) return await unconfirmed();
    let current;
    try {
      current = await gbp.getReview(connection.ref, reviewId);
    } catch (error) {
      // Gone from Google, or a disconnected profile we may no longer read.
      if (isGbpError(error) && (error.kind === "not_found" || (error.kind === "unauthorized" && connection.revokedAt))) return await unconfirmed();
      return "unresolved";
    }
    if (!isOurs(current.ownerReply, attempt)) {
      await replies.attempts.close(slug, reviewId);
      return "cleared";
    }
    return await record(attempt, ctx);
  } catch {
    return "unresolved";
  }
}

/** Records a reply found on Google. The row may be gone by now; the log row and the notice do not need it. */
async function record(attempt: ReplyAttempt, ctx: RecoveryContext): Promise<Resolution> {
  const { tenantSlug: slug, reviewId } = attempt;
  const { gbpStore, replies, now, deps } = ctx;
  const ids = { tenant: slug, review: reviewId };
  const row = await replies.get(slug, reviewId);
  // Claimed first, so two callers cannot both log it.
  const claim = row?.status === "approved" ? claimOf(row, now) : null;
  if (claim && !(await replies.swap(row!, claim))) return "unresolved";
  const at = new Date(attempt.attemptedAt);
  let actionLogId: string | null = null;
  if (row?.status !== "published") {
    const store = consentStoreOf(gbpStore, () => at);
    const logging: ConsentStore = {
      liveGrant: (tenantId, cls) => store.liveGrant(tenantId, cls),
      recordAction: async (args) => {
        const out = await store.recordAction(args);
        actionLogId = out.actionLogId;
        return out;
      },
    };
    try {
      await withConsent(logging, { tenantId: slug, class: "reviews", action: "replyToReview", target: reviewId }, async () => {});
    } catch (error) {
      if (!(error instanceof ConsentError)) {
        if (error instanceof ConsentRecordError) ctx.alert({ event: "review_reply.unlogged_post_retry", ...ids, grant: error.consentGrantId });
        // Given back as it was: a stale claim stays one, so it is never posted again.
        if (claim && !(await replies.swap(claim, isClaimed(row!) ? row! : releasedOf(row!)))) ctx.alert({ event: "review_reply.claim_not_released", ...ids });
        return "unresolved";
      }
      // Consent turned off since: it cannot be logged, and the owner is still told.
      ctx.alert({ event: "review_reply.unrecorded_post", ...ids });
    }
  }
  if (claim) {
    const published = { ...claim, status: "published" as const, publishedAt: attempt.attemptedAt, actionLogId, updatedAt: now.toISOString() };
    if (!(await replies.swap(claim, published))) ctx.alert({ event: "review_reply.post_not_saved", ...ids, actionLog: actionLogId ?? "" });
  }
  await queuePosted(deps, slug, reviewId, at);
  await replies.attempts.close(slug, reviewId);
  return "recorded";
}
