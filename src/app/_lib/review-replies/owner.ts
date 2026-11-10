import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { ConsentRecordError } from "@/lib/consent";
import { checkDraft, type DraftViolation } from "@/lib/reviews/draft-rules";
import type { DraftSource } from "@/lib/reviews/drafter";
import { publishApprovedReply, type ReviewReplyPoster } from "@/lib/reviews/publish";
import { approveDraft, editDraft, ReplyStateError, skipDraft, tierGetsReplyDrafts, type ReplyActor, type ReplyStatus } from "@/lib/reviews/reply-state";
import { ANONYMOUS_REVIEWER } from "@/lib/providers/gbp";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { consentStoreOf } from "@/app/_lib/gbp/sync";
import type { CachedReview, GbpConnection, GbpStore } from "@/app/_lib/gbp/store";
import { REPLY_CONSENT_STATUS, REPLY_CONSENT_WORDING, type ReplyMessageCode } from "./copy";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { replyOf, rowOf, type ReviewRepliesStore, type ReviewReplyRow } from "./store";
import { livePoster, replyWiring } from "./wiring";
import { isHealthPack } from "./drafts";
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
 */

export interface OwnerReplyDeps {
  readonly enabled?: boolean;
  /** Both flags by default. Tests only override it. */
  readonly publishEnabled?: boolean;
  readonly gbpStore?: GbpStore;
  readonly replies?: ReviewRepliesStore;
  /** Tests only. Production uses the manager-account poster (`livePoster`), built only with both flags on. */
  readonly gbp?: ReviewReplyPoster | null;
  readonly now?: () => Date;
  /** Tests only: record a grant while the consent wording is still a draft. */
  readonly allowDraftCopy?: boolean;
  /** The tenant's industry pack id. Defaults to the prospect store's vertical. */
  readonly packOf?: (slug: string) => Promise<string | null>;
  /** Where an unrecorded post is reported for the operator. Defaults to console.error of a JSON line. */
  readonly alert?: (line: Record<string, string>) => void;
}

type Sub = Pick<SubscriptionRecord, "state" | "tier">;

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
function posterOf(deps: OwnerReplyDeps): ReviewReplyPoster | null {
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
      items.push({
        reviewId: row.reviewId,
        reviewer: review.author.trim() || ANONYMOUS_REVIEWER,
        rating: review.rating,
        comment: review.comment,
        reviewedAt: review.createdAt.toISOString(),
        text: row.text,
        status: row.status,
        source: row.source,
        ownerEdited: row.ownerEdited,
        violations: row.status === "drafted" ? checkDraft(row.text, { reviewerDisplayName: reply.reviewerDisplayName }) : [],
        approvedAt: row.approvedAt,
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
  return { ok: true as const, gbpStore, replies, row, review };
}

function codeOf(error: unknown): ReplyMessageCode {
  if (error instanceof ReplyStateError) {
    if (error.code === "draft_rules") return "rules";
    if (error.code === "invalid_transition") return "not_found";
  }
  return "failed";
}

export async function editReply(
  slug: string,
  subscription: Sub,
  input: { readonly reviewId: string; readonly text: string; readonly userId: string },
  deps: OwnerReplyDeps = {},
): Promise<ReplyMessageCode> {
  const got = await load(slug, subscription, input.reviewId, deps);
  if (!got.ok) return got.refused;
  const actor: ReplyActor = { kind: "owner", userId: input.userId };
  try {
    const { reply } = editDraft(replyOf(got.row, got.review), input.text, actor);
    await got.replies.save(rowOf(got.row, reply, nowOf(deps)));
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
  input: { readonly reviewId: string; readonly text: string; readonly userId: string },
  deps: OwnerReplyDeps = {},
): Promise<ReplyMessageCode> {
  const got = await load(slug, subscription, input.reviewId, deps);
  if (!got.ok) return got.refused;
  const actor: ReplyActor = { kind: "owner", userId: input.userId };
  const now = nowOf(deps);
  let approvedRow: ReviewReplyRow;
  try {
    let reply = replyOf(got.row, got.review);
    if (input.text.trim() !== reply.text) reply = editDraft(reply, input.text, actor).reply;
    reply = approveDraft(reply, actor, now);
    approvedRow = rowOf(got.row, reply, now);
    await got.replies.save(approvedRow);
  } catch (error) {
    // A rule-breaking edit is still kept as the owner's draft, so their words are not lost.
    if (error instanceof ReplyStateError && error.code === "draft_rules" && input.text.trim() !== got.row.text) {
      try {
        const { reply } = editDraft(replyOf(got.row, got.review), input.text, actor);
        await got.replies.save(rowOf(got.row, reply, now));
      } catch {
        return "failed";
      }
    }
    return codeOf(error);
  }
  const poster = posterOf(deps);
  if (!poster) return "approved";
  const posted = await postOne(approvedRow, got.review, got.gbpStore, got.replies, poster, deps);
  return posted === "posted" ? "posted" : posted === "already_replied" ? "already_replied" : "post_failed";
}

export async function skipReply(
  slug: string,
  subscription: Sub,
  input: { readonly reviewId: string; readonly userId: string },
  deps: OwnerReplyDeps = {},
): Promise<ReplyMessageCode> {
  const got = await load(slug, subscription, input.reviewId, deps);
  if (!got.ok) return got.refused;
  try {
    const reply = skipDraft(replyOf(got.row, got.review), { kind: "owner", userId: input.userId });
    await got.replies.save(rowOf(got.row, reply, nowOf(deps)));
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

/** Consent is withdrawable on any plan, with the flag on. Approved replies that have not posted will not post. */
export async function turnOffReplies(slug: string, deps: OwnerReplyDeps = {}): Promise<ReplyMessageCode> {
  if (!enabledOf(deps)) return "unavailable";
  try {
    const { gbpStore } = stores(deps);
    if (!gbpStore) return "unavailable";
    await gbpStore.revokeGrants(slug, ["reviews"], nowOf(deps));
    return "consent_off";
  } catch {
    return "failed";
  }
}

async function postOne(
  row: ReviewReplyRow,
  review: CachedReview,
  gbpStore: GbpStore,
  replies: ReviewRepliesStore,
  gbp: ReviewReplyPoster,
  deps: OwnerReplyDeps,
): Promise<"posted" | "already_replied" | "failed"> {
  const now = nowOf(deps);
  // A post is a PUT that replaces any reply on Google. The owner agreed to add
  // a reply, never to replace one: a reply already on Google retires ours.
  if (review.ownerReply && review.ownerReply.trim().length > 0) {
    await replies.save({ ...row, status: "rejected", approvedBy: null, approvedAt: null, approvedTextHash: null, updatedAt: now.toISOString() });
    return "already_replied";
  }
  const connection = (await liveConnections(gbpStore, row.tenantSlug)).find((c) => c.id === row.connectionId);
  if (!connection) return "failed";
  try {
    const published = await publishApprovedReply({
      reply: replyOf(row, review),
      ref: connection.ref,
      gbp,
      consent: consentStoreOf(gbpStore, () => now),
      now,
    });
    await replies.save(rowOf(row, published, now));
    return "posted";
  } catch (error) {
    if (error instanceof ConsentRecordError) {
      // The reply is on Google but its action_log row is not, so no notice
      // will go (INV-2). Never post it again: mark it published with no log
      // row, and tell the operator. Identifiers only.
      await replies.save({ ...row, status: "published", publishedAt: now.toISOString(), actionLogId: null, updatedAt: now.toISOString() });
      (deps.alert ?? ((l) => console.error(JSON.stringify(l))))({
        event: "review_reply.unrecorded_post",
        tenant: row.tenantSlug,
        review: row.reviewId,
        grant: error.consentGrantId,
      });
      return "posted";
    }
    return "failed";
  }
}

/**
 * Posts every approved reply of one tenant: the retry after a failed post,
 * run by the job runner once the flags are on. Refuses with either flag off
 * before it reads a row. Each post re-runs every check (`assertPublishable`,
 * the live `reviews` grant).
 */
export async function postApprovedReplies(
  slug: string,
  subscription: Sub,
  deps: OwnerReplyDeps,
): Promise<{ readonly status: "refused" } | { readonly status: "ran"; readonly posted: number; readonly failed: number }> {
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
    if (row.status !== "approved") continue;
    const review = reviews.get(row.reviewId);
    if (!review) continue;
    if ((await postOne(row, review, gbpStore, replies, poster, deps)) === "posted") posted += 1;
    else failed += 1;
  }
  return { status: "ran", posted, failed };
}
