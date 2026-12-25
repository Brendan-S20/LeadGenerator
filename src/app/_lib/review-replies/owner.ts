import { noticeApproved } from "@/app/_lib/owner-notices/gate";
import { planGetsReviewRefresh } from "@/app/_lib/gbp/plan";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { checkDraft, type DraftViolation } from "@/lib/reviews/draft-rules";
import type { DraftSource } from "@/lib/reviews/drafter";
import { approveDraft, editDraft, ReplyStateError, reviewVersionOf, skipDraft, tierGetsReplyDrafts, type ReplyActor, type ReplyStatus } from "@/lib/reviews/reply-state";
import { ANONYMOUS_REVIEWER } from "@/lib/providers/gbp";
import type { CachedReview, GbpStore } from "@/app/_lib/gbp/store";
import { replyGrantEnded } from "./past-grant";
import { REPLY_CONSENT_STATUS, REPLY_CONSENT_WORDING, type ReplyMessageCode } from "./copy";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { approvalLapsed, approvalOutdated, isClaimed, replyOf, rowOf, withdrawnOf, storableReplyText, type ReviewRepliesStore, type ReviewReplyRow } from "./store";
import { cachedReviews, isPosting, liveConnections, nowOf, alertOf, posterOf, postOne, publishOf, recoveryOf, sweepAttempts } from "./post";
import { beginLastRead } from "./last-read";
import { resolveAttempt } from "./recovery";
import { replyWiring, type ReviewReplyGbp } from "./wiring";

import { isHealthPack, packRefusesReplies } from "./drafts";
import { queueUnconfirmed } from "./unconfirmed";
import type { OutboxStore } from "@/app/_lib/owner-notices/outbox";
import { withdrawReplyContent } from "./withdraw";
import { loadProspectVertical } from "@/app/_lib/sites/store";

export { CLAIM_HOLD_MS } from "./post";

/**
 * Issue #69: the owner's side of review replies. List, edit, approve, skip,
 * and the `reviews` consent toggle. Every rule is checked here on the server:
 * the flag, the plan (Command only; Growth and Foundation are refused), the
 * tenant (every read is by the session's own slug), and the state machine,
 * which only an owner actor can move to `approved`.
 *
 * Posting. An approval posts only when `GBP_ENABLED` and `REVIEW_REPLIES_LIVE`
 * are both true. The poster is then the manager model's adapter (#160):
 * CustomerReady calls Google as its own manager account, never with an owner
 * token. Neither flag is true, so today an approval stores the owner's
 * approval and nothing reaches Google.
 *
 * Concurrency. Every write is a compare-and-swap on the row as it was read,
 * and a post first claims the approval (`claimOf`), so one caller posts it
 * and an approval that was since edited, skipped or retried posts nothing.
 * While a claim is fresh the owner's edit, approve and skip refuse. A claim
 * that was never settled (a crash, a failed write after the post) is never
 * posted again by the retry; after `CLAIM_HOLD_MS` the owner may edit or skip.
 * Each call to Google is recorded just before it (`./attempts.ts`), and an open
 * record is settled by reading Google (`./recovery.ts`) before the reply is
 * edited or skipped; a send not showing yet keeps its record.
 */

export interface OwnerReplyDeps {
  readonly enabled?: boolean;
  /** Both flags by default. Tests only override it. */
  readonly publishEnabled?: boolean;
  readonly gbpStore?: GbpStore;
  readonly replies?: ReviewRepliesStore;
  /** Tests only. Production uses the manager-account poster (`livePoster`), built only with both flags on. */
  readonly gbp?: ReviewReplyGbp | null;
  readonly now?: () => Date;
  /** Whether an earlier reply grant was revoked. Defaults to `./past-grant.ts`. */
  readonly grantEnded?: (slug: string) => Promise<boolean>;
  /** Tests only: offer and record a grant while the wording or the reply-posted email is unapproved. */
  readonly allowDraftCopy?: boolean;
  /** The tenant's industry pack id. Defaults to the prospect store's vertical. */
  readonly packOf?: (slug: string) => Promise<string | null>;
  /** Where an unrecorded or unsettled post is reported for the operator. Defaults to console.error of a JSON line. */
  readonly alert?: (line: Record<string, string>) => void;
  /** The daily job's time budget: once true, no further reply is claimed and the outcome says `cutShort`. */
  readonly outOfTime?: () => boolean;
  /** Queues the 48-hour "reply posted" notice (INV-2). Defaults to the owner notice outbox. Never throws; the post has already happened. */
  readonly notifyPosted?: (slug: string, reviewId: string, at: Date) => Promise<unknown>;
  /** Tests: where turning replies off queues the unconfirmed-reply notice. Defaults to the owner notice outbox. */
  readonly outbox?: OutboxStore | null;
}

type Sub = Pick<SubscriptionRecord, "state" | "tier">;

/** Command, on an active or past-due plan. */
export function replyPlanAllows(subscription: Sub): boolean {
  return planGetsReviewRefresh(subscription) && tierGetsReplyDrafts(subscription.tier);
}

/** The stores; `gbpStore` is null while #160's postgres store is not wired (`appGbpStore`). */
function stores(deps: OwnerReplyDeps): { gbpStore: GbpStore | null; replies: ReviewRepliesStore } {
  const w = deps.gbpStore && deps.replies ? null : replyWiring();
  return { gbpStore: deps.gbpStore ?? w!.gbpStore, replies: deps.replies ?? w!.replies };
}

const enabledOf = (deps: OwnerReplyDeps) => deps.enabled ?? REVIEW_REPLIES_LIVE;
/** Why the business type refuses replies, or null. A business with no type set is not told it is a health practice. */
const refusedByType = async (slug: string, deps: OwnerReplyDeps): Promise<"health" | "no_type" | null> => {
  const pack = await (deps.packOf ?? loadProspectVertical)(slug);
  if (!packRefusesReplies(pack)) return null;
  return isHealthPack(pack) ? "health" : "no_type";
};

/** A new grant needs approved words and, since they promise it, an approved reply-posted email (INV-2). */
const consentOfferable = (deps: OwnerReplyDeps) =>
  deps.allowDraftCopy === true || (REPLY_CONSENT_STATUS === ("approved" as string) && noticeApproved("reply_posted"));

export interface OwnerReplyItem {
  readonly reviewId: string;
  /** As Google shows it; Google's own words for an anonymous reviewer. */
  readonly reviewer: string;
  readonly rating: 1 | 2 | 3 | 4 | 5;
  readonly comment: string;
  /** `reviewVersionOf` what is shown here. Approve sends it back, so a review edited since is not approved unseen. */
  readonly seen: string;
  readonly reviewedAt: string;
  readonly text: string;
  readonly status: ReplyStatus;
  readonly source: DraftSource;
  readonly ownerEdited: boolean;
  readonly violations: readonly DraftViolation[];
  readonly approvedAt: string | null;
  readonly publishedAt: string | null;
  /**
   * `unconfirmed`: a send is on record and not settled. `lapsed`: approved
   * before the current reply grant, so drafted replies were turned off since.
   * Gone once the old approval is cleared. `silent`: being posted now, or
   * Google accepted the send and we have not recorded it, so no line is shown.
   */
  readonly held?: "unconfirmed" | "lapsed" | "silent";
}

export type OwnerReplyView =
  | { readonly kind: "hidden" }
  /** `consentOn`: a live `reviews` grant remains, so the turn-off control still shows (consent is withdrawable on any plan). */
  /** `silent`: no line is shown, only the turn-off control (no business type set). */
  | { readonly kind: "unavailable"; readonly consentOn: boolean; readonly silent?: true }
  | { readonly kind: "health"; readonly consentOn: boolean }
  | { readonly kind: "not_connected" }
  | { readonly kind: "off"; readonly wording: string }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly pending: readonly OwnerReplyItem[]; readonly done: readonly OwnerReplyItem[] };

export const REPLY_DONE_SHOWN = 10;

export async function ownerReplyView(slug: string, subscription: Sub, deps: OwnerReplyDeps = {}): Promise<OwnerReplyView> {
  if (!enabledOf(deps)) return { kind: "hidden" };
  try {
    const { gbpStore, replies } = stores(deps);
    if (!gbpStore) return { kind: "not_connected" };
    if (!replyPlanAllows(subscription)) return { kind: "unavailable", consentOn: (await gbpStore.activeGrant(slug, "reviews")) !== null };
    const refusal = await refusedByType(slug, deps);
    if (refusal) {
      const consentOn = (await gbpStore.activeGrant(slug, "reviews")) !== null;
      if (refusal === "health") return { kind: "health", consentOn };
      return consentOn ? { kind: "unavailable", consentOn, silent: true } : { kind: "hidden" };
    }
    if ((await liveConnections(gbpStore, slug)).length === 0) return { kind: "not_connected" };
    const grant = await gbpStore.activeGrant(slug, "reviews");
    // No box the server would refuse.
    if (!grant) return consentOfferable(deps) ? { kind: "off", wording: REPLY_CONSENT_WORDING } : { kind: "hidden" };
    const reviews = await cachedReviews(gbpStore, slug);
    const items: OwnerReplyItem[] = [];
    const sends = new Map((await replies.attempts.list(slug)).map((a) => [a.reviewId, a]));
    for (const row of await replies.list(slug)) {
      // INV-6: a reply whose review left the cache is not shown (in postgres it cascades away).
      const review = reviews.get(row.reviewId);
      if (!review) continue;
      const reply = replyOf(row, review);
      // Shown as a draft again; the next action or post clears the stored approval.
      const lapsed = approvalLapsed(row, grant) && !isPosting(row, nowOf(deps));
      const outdated = approvalOutdated(row, review) || lapsed;
      const send = sends.get(row.reviewId);
      const silent = isPosting(row, nowOf(deps)) || Boolean(send?.confirmedAt);
      const held = silent ? "silent" : send ? "unconfirmed" : lapsed ? "lapsed" : undefined;
      const status = outdated ? "drafted" : row.status;
      items.push({
        reviewId: row.reviewId,
        reviewer: review.author.trim() || ANONYMOUS_REVIEWER,
        rating: review.rating,
        comment: review.comment,
        seen: reviewVersionOf(review),
        reviewedAt: review.createdAt.toISOString(),
        text: row.text,
        status,
        source: row.source,
        ownerEdited: row.ownerEdited,
        violations: status === "drafted" ? checkDraft(row.text, { reviewerDisplayName: reply.reviewerDisplayName }) : [],
        approvedAt: outdated ? null : row.approvedAt,
        publishedAt: row.publishedAt,
        ...(held ? { held } : {}),
      });
    }
    const byReviewDate = (a: OwnerReplyItem, b: OwnerReplyItem) => b.reviewedAt.localeCompare(a.reviewedAt);
    return {
      kind: "ready",
      pending: items.filter((i) => i.status === "drafted" || i.status === "approved").sort(byReviewDate),
      done: items.filter((i) => i.status === "published" || i.status === "rejected").sort(byReviewDate).slice(0, REPLY_DONE_SHOWN),
    };
  } catch {
    return { kind: "error" };
  }
}

/** The common opening of every owner action: flag, plan, the row (by the session's slug) and its review. */
async function load(slug: string, subscription: Sub, reviewId: string, deps: OwnerReplyDeps) {
  if (!enabledOf(deps) || !replyPlanAllows(subscription)) return { ok: false as const, refused: "unavailable" as const };
  const { gbpStore, replies } = stores(deps);
  if (!gbpStore) return { ok: false as const, refused: "unavailable" as const };
  const grant = await gbpStore.activeGrant(slug, "reviews");
  if (!grant) return { ok: false as const, refused: "unavailable" as const };
  const refusal = await refusedByType(slug, deps);
  // "unavailable" names the plan, which is not why a business with no type is refused.
  if (refusal) return { ok: false as const, refused: refusal === "health" ? ("unavailable" as const) : ("failed" as const) };
  const row = typeof reviewId === "string" && reviewId.length > 0 && reviewId.length <= 200 ? await replies.get(slug, reviewId) : null;
  if (!row) return { ok: false as const, refused: "not_found" as const };
  // A try that may have posted is settled before anything changes the reply. One
  // not showing yet, or that may not be read, stays on record and is not dropped.
  if (!isPosting(row, nowOf(deps))) {
    let outcome;
    try {
      const attempt = await replies.attempts.get(slug, row.reviewId);
      outcome = attempt ? await resolveAttempt(attempt, recoveryOf(gbpStore, replies, deps)) : null;
    } catch {
      outcome = "unresolved" as const;
    }
    if (outcome === "recorded") return { ok: false as const, refused: "posted" as const };
    if (outcome === "unresolved") return { ok: false as const, refused: "failed" as const };
  }
  const review = (await cachedReviews(gbpStore, slug)).get(row.reviewId) ?? null;
  if (!review) return { ok: false as const, refused: "not_found" as const };
  const lapsed = approvalLapsed(row, grant) && !isPosting(row, nowOf(deps));
  if (!lapsed && !approvalOutdated(row, review)) return { ok: true as const, gbpStore, replies, row, review };
  const withdrawn = withdrawnOf(row, nowOf(deps));
  if (!(await replies.swap(row, withdrawn))) return { ok: false as const, refused: "stale" as const };
  return { ok: true as const, gbpStore, replies, row: withdrawn, review };
}

function codeOf(error: unknown): ReplyMessageCode {
  if (error instanceof ReplyStateError) {
    if (error.code === "draft_rules") return "rules";
    if (error.code === "invalid_transition") return "not_found";
  }
  return "failed";
}

/**
 * An edit the table cannot hold is refused before anything is written, so an
 * earlier approval stands, and the message says so.
 */
function refusedEdit(row: ReviewReplyRow, text: string): ReplyMessageCode | null {
  if (row.status !== "drafted" && row.status !== "approved") return null;
  if (storableReplyText(text.trim())) return null;
  return row.status === "approved" ? "edit_refused_approved" : "edit_refused";
}

export async function editReply(
  slug: string,
  subscription: Sub,
  input: { readonly reviewId: string; readonly text: string; readonly userId: string },
  deps: OwnerReplyDeps = {},
): Promise<ReplyMessageCode> {
  const got = await load(slug, subscription, input.reviewId, deps);
  if (!got.ok) return got.refused;
  if (isPosting(got.row, nowOf(deps))) return "posting";
  const refused = refusedEdit(got.row, input.text);
  if (refused) return refused;
  const actor: ReplyActor = { kind: "owner", userId: input.userId };
  try {
    const { reply } = editDraft(replyOf(got.row, got.review), input.text, actor);
    if (!(await got.replies.swap(got.row, rowOf(got.row, reply, nowOf(deps))))) return "stale";
    return "saved";
  } catch (error) {
    return codeOf(error);
  }
}

/**
 * The owner approves the text in the form. If it differs from the stored
 * draft, it is saved as the owner's edit first, so what is approved is
 * exactly what the owner had on screen. Then, only with both flags on and a
 * poster passed in, it posts.
 */
export async function approveReply(
  slug: string,
  subscription: Sub,
  /** `seen` is `OwnerReplyItem.seen` from the screen the owner approved on. The form always sends it. */
  input: { readonly reviewId: string; readonly text: string; readonly userId: string; readonly seen?: string },
  deps: OwnerReplyDeps = {},
): Promise<ReplyMessageCode> {
  const got = await load(slug, subscription, input.reviewId, deps);
  if (!got.ok) return got.refused;
  const actor: ReplyActor = { kind: "owner", userId: input.userId };
  const now = nowOf(deps);
  if (isPosting(got.row, now)) return "posting";
  // The review changed between the screen loading and Approve.
  if (input.seen !== undefined && input.seen !== reviewVersionOf(got.review)) return "stale";
  if (input.text.trim() !== got.row.text) {
    const refused = refusedEdit(got.row, input.text);
    if (refused) return refused;
  }
  let approvedRow: ReviewReplyRow;
  try {
    let reply = replyOf(got.row, got.review);
    if (input.text.trim() !== reply.text) reply = editDraft(reply, input.text, actor).reply;
    reply = approveDraft(reply, actor, now);
    approvedRow = rowOf(got.row, reply, now);
    if (!(await got.replies.swap(got.row, approvedRow))) return "stale";
  } catch (error) {
    // A rule-breaking edit is still kept as the owner's draft, so their words are not lost.
    if (error instanceof ReplyStateError && error.code === "draft_rules" && input.text.trim() !== got.row.text) {
      try {
        const { reply } = editDraft(replyOf(got.row, got.review), input.text, actor);
        if (!(await got.replies.swap(got.row, rowOf(got.row, reply, now)))) return "stale";
      } catch {
        return "failed";
      }
    }
    return codeOf(error);
  }
  const poster = posterOf(deps);
  if (!poster) return "approved";
  const posted = await postOne(approvedRow, got.gbpStore, got.replies, poster, deps);
  if (posted === "review_changed") return "stale";
  if (posted === "posted" || posted === "already_replied" || posted === "stale") return posted;
  return "post_failed";
}

export async function skipReply(
  slug: string,
  subscription: Sub,
  input: { readonly reviewId: string; readonly userId: string },
  deps: OwnerReplyDeps = {},
): Promise<ReplyMessageCode> {
  const got = await load(slug, subscription, input.reviewId, deps);
  if (!got.ok) return got.refused;
  if (isPosting(got.row, nowOf(deps))) return "posting";
  try {
    const reply = skipDraft(replyOf(got.row, got.review), { kind: "owner", userId: input.userId });
    if (!(await got.replies.swap(got.row, rowOf(got.row, reply, nowOf(deps))))) return "stale";
    return "skipped";
  } catch (error) {
    return codeOf(error);
  }
}

/** INV-1: the owner turns drafted replies on. One unticked box; the stored evidence is always `REPLY_CONSENT_WORDING`. */
export async function turnOnReplies(
  slug: string,
  subscription: Sub,
  input: { readonly userId: string; readonly checked: boolean },
  deps: OwnerReplyDeps = {},
): Promise<ReplyMessageCode> {
  if (!enabledOf(deps) || !replyPlanAllows(subscription)) return "unavailable";
  if (!consentOfferable(deps)) return "unavailable";
  if (!input.checked) return "consent_box";
  const refusal = await refusedByType(slug, deps);
  if (refusal) return refusal === "health" ? "unavailable" : "failed";
  try {
    const { gbpStore } = stores(deps);
    if (!gbpStore || (await liveConnections(gbpStore, slug)).length === 0) return "unavailable";
    if (await gbpStore.activeGrant(slug, "reviews")) return "consent_on";
    // A read that fails never blocks turning on; the usual line shows.
    const again = await (deps.grantEnded ?? replyGrantEnded)(slug).catch(() => false);
    await gbpStore.grant({ tenantSlug: slug, class: "reviews", grantedBy: input.userId, grantedAt: nowOf(deps), method: "portal_toggle", evidence: REPLY_CONSENT_WORDING });
    return again ? "consent_on_again" : "consent_on";
  } catch {
    return "failed";
  }
}

/**
 * Consent is withdrawable on any plan, with the flag on. Approved replies that
 * have not posted will not post. Reviews held only for drafting are deleted at
 * once (`./withdraw.ts`); a failed delete is reported and swept daily.
 */
export async function turnOffReplies(slug: string, deps: OwnerReplyDeps = {}): Promise<ReplyMessageCode> {
  if (!enabledOf(deps)) return "unavailable";
  try {
    const { gbpStore, replies } = stores(deps);
    if (!gbpStore) return "unavailable";
    // Already off means something else ended it (or an earlier turn-off, which queued its own).
    const wasOn = await gbpStore.activeGrant(slug, "reviews").then(Boolean, () => false);
    // One short look for a reply whose answer was lost, asked while we still may.
    const finish = await beginLastRead(slug, { gbpStore, deps });
    await gbpStore.revokeGrants(slug, ["reviews"], nowOf(deps));
    await finish();
    // Runs whatever the read showed, and after it so a confirmed post is recorded first.
    await withdrawReplyContent(slug, { gbpStore, replies, alert: alertOf(deps), now: deps.now });
    if (wasOn) await queueUnconfirmed(slug, { replies, outbox: deps.outbox, now: nowOf(deps) });
    return "consent_off";
  } catch {
    return "failed";
  }
}

/**
 * Posts every approved reply of one tenant: the retry after a failed post,
 * run by the job runner once the flags are on. Refuses with either flag off
 * before it reads a row. Each post re-runs every check (`assertPublishable`,
 * the live `reviews` grant) and claims its row first. A row another caller
 * changed or took since the list counts as neither posted nor failed. Open
 * attempts are settled first, even when the plan no longer posts.
 */
export async function postApprovedReplies(
  slug: string,
  subscription: Sub,
  deps: OwnerReplyDeps,
): Promise<{ readonly status: "refused" } | { readonly status: "ran"; readonly posted: number; readonly failed: number; readonly cutShort?: true }> {
  if (!enabledOf(deps) || !publishOf(deps)) return { status: "refused" };
  const { gbpStore, replies } = stores(deps);
  const poster = posterOf(deps);
  if (!gbpStore || !poster) return { status: "refused" };
  // A downgraded or canceled plan, or a health practice, posts nothing it approved earlier.
  const allowed = replyPlanAllows(subscription) && !(await refusedByType(slug, deps));
  const swept = await sweepAttempts(slug, allowed, recoveryOf(gbpStore, replies, deps));
  let { posted, failed } = swept;
  // A plan that posts nothing still reports what the sweep found.
  if (!allowed) return failed > 0 ? { status: "ran", posted, failed } : { status: "refused" };
  const reviews = await cachedReviews(gbpStore, slug);
  for (const row of await replies.list(slug)) {
    if (row.status !== "approved" || !reviews.has(row.reviewId) || swept.settled.has(row.reviewId)) continue;
    if (isClaimed(row)) {
      // Another caller is posting it, or a claim was never settled: never posted again here.
      if (!isPosting(row, nowOf(deps))) {
        alertOf(deps)({ event: "review_reply.stuck_claim", tenant: slug, review: row.reviewId });
        failed += 1;
      }
      continue;
    }
    // Checked before the claim: a claimed reply a cut-off run never settles is never posted.
    if (deps.outOfTime?.()) return { status: "ran", posted, failed, cutShort: true };
    const outcome = await postOne(row, gbpStore, replies, poster, deps);
    if (outcome === "posted") posted += 1;
    else if (outcome !== "stale" && outcome !== "review_changed") failed += 1;
  }
  return { status: "ran", posted, failed };
}
