import { createHash } from "node:crypto";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { ConsentError, ConsentRecordError } from "@/lib/consent";
import { checkDraft, type DraftViolation } from "@/lib/reviews/draft-rules";
import type { DraftSource } from "@/lib/reviews/drafter";
import { publishApprovedReply } from "@/lib/reviews/publish";
import { approveDraft, editDraft, ReplyStateError, reviewVersionOf, skipDraft, tierGetsReplyDrafts, type ReplyActor, type ReplyStatus } from "@/lib/reviews/reply-state";
import { ANONYMOUS_REVIEWER } from "@/lib/providers/gbp";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { consentStoreOf } from "@/app/_lib/gbp/sync";
import type { CachedReview, GbpConnection, GbpStore } from "@/app/_lib/gbp/store";
import { enqueueNotice } from "@/app/_lib/owner-notices/outbox";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import { REPLY_CONSENT_STATUS, REPLY_CONSENT_WORDING, type ReplyMessageCode } from "./copy";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { approvalOutdated, claimOf, isClaimed, releasedOf, replyOf, rowOf, wasTried, withdrawnOf, storableReplyText, type ReviewRepliesStore, type ReviewReplyRow } from "./store";
import { livePoster, replyWiring, type ReviewReplyGbp } from "./wiring";
import { isHealthPack } from "./drafts";
import { withdrawReplyContent } from "./withdraw";
import { loadProspectVertical } from "@/app/_lib/sites/store";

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
  /** Tests only: record a grant while the consent wording is still a draft. */
  readonly allowDraftCopy?: boolean;
  /** The tenant's industry pack id. Defaults to the prospect store's vertical. */
  readonly packOf?: (slug: string) => Promise<string | null>;
  /** Where an unrecorded or unsettled post is reported for the operator. Defaults to console.error of a JSON line. */
  readonly alert?: (line: Record<string, string>) => void;
  /** The daily job's time budget: once true, no further reply is claimed and the outcome says `cutShort`. */
  readonly outOfTime?: () => boolean;
  /** Queues the 48-hour "reply posted" notice (INV-2). Defaults to the owner notice outbox. Never throws; the post has already happened. */
  readonly notifyPosted?: (slug: string, reviewId: string, at: Date) => Promise<unknown>;
}

/** The outbox key for a posted reply: a hash, so a Google review id is not stored as a key. */
function postedKey(reviewId: string): string {
  return createHash("sha256").update(reviewId).digest("hex").slice(0, 32);
}

async function queuePosted(deps: OwnerReplyDeps, slug: string, reviewId: string, at: Date): Promise<void> {
  try {
    if (deps.notifyPosted) await deps.notifyPosted(slug, reviewId, at);
    else await enqueueNotice(appOutboxStore(), { tenantSlug: slug, dedupeKey: postedKey(reviewId), payload: { kind: "reply_posted", postedAt: at.toISOString() }, now: at });
  } catch {
    // The reply is on Google already; a missing notice is logged by the outbox and never undoes the post.
  }
}

/**
 * True when the reply on Google is our own post, whose answer was lost: we
 * tried this approval before, and Google shows its words. Google may store the
 * text with other line endings or spacing, so only the words are compared. On
 * a first try the same words were put there by the owner, not by us.
 */
function isOurs(onGoogle: string | undefined, row: ReviewReplyRow): boolean {
  if (!wasTried(row)) return false;
  const approved = row.text;
  const words = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
  return onGoogle !== undefined && words(onGoogle) !== "" && words(onGoogle) === words(approved);
}

type Sub = Pick<SubscriptionRecord, "state" | "tier">;

export const CLAIM_HOLD_MS = 10 * 60_000;

/** Command, on an active or past-due plan. */
export function replyPlanAllows(subscription: Sub): boolean {
  return (subscription.state === "active" || subscription.state === "past_due") && tierGetsReplyDrafts(subscription.tier);
}

/** The stores; `gbpStore` is null while #160's postgres store is not wired (`appGbpStore`). */
function stores(deps: OwnerReplyDeps): { gbpStore: GbpStore | null; replies: ReviewRepliesStore } {
  const w = deps.gbpStore && deps.replies ? null : replyWiring();
  return { gbpStore: deps.gbpStore ?? w!.gbpStore, replies: deps.replies ?? w!.replies };
}

/** The poster for a post: the test's, or the manager account's once both flags are on. */
function posterOf(deps: OwnerReplyDeps): ReviewReplyGbp | null {
  if (!publishOf(deps)) return null;
  if (deps.gbp !== undefined) return deps.gbp;
  try {
    return livePoster();
  } catch {
    return null;
  }
}

const enabledOf = (deps: OwnerReplyDeps) => deps.enabled ?? REVIEW_REPLIES_LIVE;
const publishOf = (deps: OwnerReplyDeps) => deps.publishEnabled ?? (GBP_ENABLED && REVIEW_REPLIES_LIVE);
const nowOf = (deps: OwnerReplyDeps) => (deps.now ?? (() => new Date()))();
const alertOf = (deps: OwnerReplyDeps) => deps.alert ?? ((l: Record<string, string>) => console.error(JSON.stringify(l)));
const isPosting = (row: ReviewReplyRow, now: Date) => isClaimed(row) && now.getTime() - Date.parse(row.updatedAt) < CLAIM_HOLD_MS;
const healthOf = async (slug: string, deps: OwnerReplyDeps) => isHealthPack(await (deps.packOf ?? loadProspectVertical)(slug));

async function liveConnections(gbpStore: GbpStore, slug: string): Promise<GbpConnection[]> {
  return (await gbpStore.connections(slug)).filter((c) => !c.revokedAt);
}

/** The cached reviews of the tenant's live connections, by review id. */
async function cachedReviews(gbpStore: GbpStore, slug: string): Promise<Map<string, CachedReview>> {
  const out = new Map<string, CachedReview>();
  for (const c of await liveConnections(gbpStore, slug)) for (const r of await gbpStore.reviews(c.id)) out.set(r.id, r);
  return out;
}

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
}

export type OwnerReplyView =
  | { readonly kind: "hidden" }
  /** `consentOn`: a live `reviews` grant remains, so the turn-off control still shows (consent is withdrawable on any plan). */
  | { readonly kind: "unavailable"; readonly consentOn: boolean }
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
    if (await healthOf(slug, deps)) return { kind: "health", consentOn: (await gbpStore.activeGrant(slug, "reviews")) !== null };
    if ((await liveConnections(gbpStore, slug)).length === 0) return { kind: "not_connected" };
    if (!(await gbpStore.activeGrant(slug, "reviews"))) return { kind: "off", wording: REPLY_CONSENT_WORDING };
    const reviews = await cachedReviews(gbpStore, slug);
    const items: OwnerReplyItem[] = [];
    for (const row of await replies.list(slug)) {
      // INV-6: a reply whose review left the cache is not shown (in postgres it cascades away).
      const review = reviews.get(row.reviewId);
      if (!review) continue;
      const reply = replyOf(row, review);
      // Shown as a draft again; the next action or post clears the stored approval.
      const outdated = approvalOutdated(row, review);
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
  if (!(await gbpStore.activeGrant(slug, "reviews"))) return { ok: false as const, refused: "unavailable" as const };
  if (await healthOf(slug, deps)) return { ok: false as const, refused: "unavailable" as const };
  const row = typeof reviewId === "string" && reviewId.length > 0 && reviewId.length <= 200 ? await replies.get(slug, reviewId) : null;
  if (!row) return { ok: false as const, refused: "not_found" as const };
  const review = (await cachedReviews(gbpStore, slug)).get(row.reviewId) ?? null;
  if (!review) return { ok: false as const, refused: "not_found" as const };
  if (!approvalOutdated(row, review)) return { ok: true as const, gbpStore, replies, row, review };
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
  if (REPLY_CONSENT_STATUS !== ("approved" as string) && !deps.allowDraftCopy) return "unavailable";
  if (!input.checked) return "consent_box";
  if (await healthOf(slug, deps)) return "unavailable";
  try {
    const { gbpStore } = stores(deps);
    if (!gbpStore || (await liveConnections(gbpStore, slug)).length === 0) return "unavailable";
    if (await gbpStore.activeGrant(slug, "reviews")) return "consent_on";
    await gbpStore.grant({ tenantSlug: slug, class: "reviews", grantedBy: input.userId, grantedAt: nowOf(deps), method: "portal_toggle", evidence: REPLY_CONSENT_WORDING });
    return "consent_on";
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
    await gbpStore.revokeGrants(slug, ["reviews"], nowOf(deps));
    await withdrawReplyContent(slug, { gbpStore, replies, alert: alertOf(deps), now: deps.now });
    return "consent_off";
  } catch {
    return "failed";
  }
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
 * If an earlier try failed and Google now shows the approved words, that post
 * landed and its answer was lost. That is recorded as posted (log row, notice) and Google is
 * not written to again.
 */
async function postOne(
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
  /** Clears an approval that no longer fits the review. Null: it still fits. */
  const retire = async (seen: Pick<CachedReview, "rating" | "comment" | "ownerReply">) => {
    // A post is a PUT that replaces any reply on Google. The owner agreed to add
    // a reply, never to replace one: a reply already on Google retires ours.
    if (seen.ownerReply && seen.ownerReply.trim().length > 0) {
      const retired = await replies.swap(row, { ...row, status: "rejected", approvedBy: null, approvedAt: null, approvedTextHash: null, updatedAt: now.toISOString() });
      return retired ? "already_replied" : "stale";
    }
    if (approvalOutdated(row, seen)) return (await replies.swap(row, withdrawnOf(row, now))) ? "review_changed" : "stale";
    return null;
  };
  // A cached copy of our own reply is not the last word: Google's current answer decides below.
  const cachedOurs = isOurs(review.ownerReply, row);
  const retiredByCache = cachedOurs ? null : await retire(review);
  if (retiredByCache) return retiredByCache;
  const connection = (await liveConnections(gbpStore, row.tenantSlug)).find((c) => c.id === row.connectionId);
  if (!connection) return "failed";
  let current;
  try {
    current = await gbp.getReview(connection.ref, row.reviewId);
  } catch {
    return "failed";
  }
  const landed = isOurs(current.ownerReply, row);
  // Our reply was on Google and is gone: it was removed there, so it is never posted again.
  const retiredByGoogle = landed ? null : await retire(cachedOurs && !current.ownerReply ? { ...current, ownerReply: review.ownerReply } : current);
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
          return gbp.replyToReview(args);
        },
      },
      consent: consentStoreOf(gbpStore, () => now),
      now,
    });
    published = rowOf(claim, reply, now);
  } catch (error) {
    // Found on Google already: a brief store error is given back and retried, since no write is at stake.
    const cannotLog = landed && (error instanceof ConsentError || error instanceof ReplyStateError);
    if (cannotLog || error instanceof ConsentRecordError) {
      // The reply is on Google but its action_log row is not, so no notice
      // will go (INV-2). Never post it again: mark it published with no log
      // row, and tell the operator. Identifiers only. A reply found already on
      // Google ends here too when it cannot be logged (consent since turned off,
      // or the review edited since).
      alertOf(deps)({ event: "review_reply.unrecorded_post", ...ids, ...(error instanceof ConsentRecordError ? { grant: error.consentGrantId } : {}) });
      if (!(await settle({ ...claim, status: "published", publishedAt: now.toISOString(), actionLogId: null, updatedAt: now.toISOString() }))) {
        alertOf(deps)({ event: "review_reply.post_not_saved", ...ids });
      }
      await queuePosted(deps, row.tenantSlug, row.reviewId, now);
      return "posted";
    }
    if (!(await settle(releasedOf(row)))) alertOf(deps)({ event: "review_reply.claim_not_released", ...ids });
    return "failed";
  }
  // The post happened. If the row cannot say so, it keeps the claim, so the retry never posts it again.
  if (!(await settle(published))) alertOf(deps)({ event: "review_reply.post_not_saved", ...ids, actionLog: published.actionLogId ?? "" });
  await queuePosted(deps, row.tenantSlug, row.reviewId, now);
  return "posted";
}

/**
 * Posts every approved reply of one tenant: the retry after a failed post,
 * run by the job runner once the flags are on. Refuses with either flag off
 * before it reads a row. Each post re-runs every check (`assertPublishable`,
 * the live `reviews` grant) and claims its row first. A row another caller
 * changed or took since the list counts as neither posted nor failed.
 */
export async function postApprovedReplies(
  slug: string,
  subscription: Sub,
  deps: OwnerReplyDeps,
): Promise<{ readonly status: "refused" } | { readonly status: "ran"; readonly posted: number; readonly failed: number; readonly cutShort?: true }> {
  if (!enabledOf(deps) || !publishOf(deps)) return { status: "refused" };
  // A downgraded or canceled plan, or a health practice, posts nothing it approved earlier.
  if (!replyPlanAllows(subscription) || (await healthOf(slug, deps))) return { status: "refused" };
  const { gbpStore, replies } = stores(deps);
  const poster = posterOf(deps);
  if (!gbpStore || !poster) return { status: "refused" };
  const reviews = await cachedReviews(gbpStore, slug);
  let posted = 0;
  let failed = 0;
  for (const row of await replies.list(slug)) {
    if (row.status !== "approved" || !reviews.has(row.reviewId)) continue;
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
