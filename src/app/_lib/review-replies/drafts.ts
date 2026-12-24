import type { TierId } from "@/lib/providers/billing/tiers";
import type { PackId } from "@/lib/industry/packs";
import type { TransactionalEmail } from "@/lib/providers/types";
import { createDraft, tierGetsReplyDrafts } from "@/lib/reviews/reply-state";
import { draftReplyText, templateDrafter, type ReplyDrafter } from "@/lib/reviews/drafter";
import type { GbpConnection, GbpStore } from "@/app/_lib/gbp/store";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { reviewerNameOf, type ReviewRepliesStore } from "./store";
import { sendReplyDigest, type DigestResult } from "./email";

/**
 * Issue #69: one drafting run for one connected location, after its review
 * sync (`syncReviews`, #147) refreshed the cache. Each cached review posted
 * after the reply grant, with no owner reply on Google and no row of ours,
 * gets one draft, checked by the
 * draft rules before it is stored. Then one digest email for the run's new
 * drafts.
 *
 * Refuses, before it reads a review, when the flag is off, the plan is not
 * Command, the connection is revoked, or the owner has no live `reviews`
 * grant (INV-1: the owner turned drafted replies on), and for a health
 * practice (INV-12: a reply can confirm that someone is a patient). Drafting writes nothing
 * to Google; the post step is `owner.ts`, after the owner approves.
 */

export interface DraftRunDeps {
  readonly enabled?: boolean;
  readonly gbpStore: GbpStore;
  readonly replies: ReviewRepliesStore;
  readonly drafter?: ReplyDrafter;
  /** The digest. Omit to draft without emailing. */
  readonly email?: TransactionalEmail;
  /** Where `NORTHLIGHT_REPLY_TO` is read for the digest. Defaults to process.env. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => Date;
  /**
   * Where a digest that did not go is queued, so the hourly drain retries it
   * (INV-2 is a 48-hour promise; one lost attempt used to lose it). Omit to keep
   * the old one-attempt behavior. Never throws.
   */
  readonly queueDigest?: (slug: string, count: number, at: Date) => Promise<unknown>;
}

export type DraftRunResult =
  | { readonly status: "drafted"; readonly created: readonly string[]; readonly digest: DigestResult | null }
  | { readonly status: "refused"; readonly reason: "disabled" | "tier" | "health" | "revoked" | "no_consent" };

/** INV-12: no drafted reply, and no post, for a health practice. */
export function isHealthPack(pack: string | null | undefined): boolean {
  return pack === "medical_dental";
}

/** No replies for a health practice, nor for a business with no type set: it may be one. */
export function packRefusesReplies(pack: string | null | undefined): boolean {
  return !pack || isHealthPack(pack);
}

export async function draftNewReplies(
  args: {
    readonly connection: GbpConnection;
    readonly tier: TierId | null;
    /** The tenant's industry pack. `medical_dental` is refused (INV-12). */
    readonly pack: PackId | null;
    /** From `business_facts` (INV-9). */
    readonly businessName: string;
    readonly services: readonly string[];
    readonly ownerEmail: string | null;
    readonly accountUrl: string;
  },
  deps: DraftRunDeps,
): Promise<DraftRunResult> {
  const enabled = deps.enabled ?? REVIEW_REPLIES_LIVE;
  if (!enabled) return { status: "refused", reason: "disabled" };
  if (!tierGetsReplyDrafts(args.tier)) return { status: "refused", reason: "tier" };
  if (packRefusesReplies(args.pack)) return { status: "refused", reason: "health" };
  const { connection } = args;
  if (connection.revokedAt) return { status: "refused", reason: "revoked" };
  const grant = await deps.gbpStore.activeGrant(connection.tenantSlug, "reviews");
  if (!grant) return { status: "refused", reason: "no_consent" };

  const now = (deps.now ?? (() => new Date()))();
  const drafter = deps.drafter ?? templateDrafter();
  const created: string[] = [];
  for (const review of await deps.gbpStore.reviews(connection.id)) {
    // The consent says "each new review": posted after the live grant. `createdAt` is Google's create time, so an edit does not make an old review new.
    if (review.createdAt.getTime() <= grant.grantedAt.getTime()) continue;
    if (review.ownerReply && review.ownerReply.trim().length > 0) continue;
    if (await deps.replies.get(connection.tenantSlug, review.id)) continue;
    const reviewerDisplayName = reviewerNameOf(review);
    const outcome = await draftReplyText(
      { reviewerDisplayName, comment: review.comment, businessName: args.businessName, services: args.services },
      drafter,
    );
    const { reply } = createDraft({ reviewId: review.id, tenantId: connection.tenantSlug, reviewerDisplayName }, outcome.text, args.tier);
    const at = now.toISOString();
    const inserted = await deps.replies.insertIfAbsent({
      reviewId: reply.reviewId,
      tenantSlug: connection.tenantSlug,
      connectionId: connection.id,
      status: reply.status,
      text: reply.text,
      source: outcome.source,
      ownerEdited: false,
      approvedBy: null,
      approvedAt: null,
      approvedTextHash: null,
      publishedAt: null,
      actionLogId: null,
      createdAt: at,
      updatedAt: at,
    });
    if (inserted) created.push(review.id);
  }

  const digest =
    deps.email && created.length > 0
      ? await sendReplyDigest(
          { businessName: args.businessName, count: created.length, accountUrl: args.accountUrl, to: args.ownerEmail, tenantSlug: connection.tenantSlug },
          { email: deps.email, enabled, env: deps.env },
        )
      : null;
  // A digest that did not go (flag-held provider, no address yet, a send error) is queued, never dropped.
  if (!digest?.sent && deps.queueDigest && created.length > 0) {
    try {
      await deps.queueDigest(connection.tenantSlug, created.length, now);
    } catch {
      // The drafts are stored; a digest that cannot be queued is not worth failing the run.
    }
  }
  return { status: "drafted", created, digest };
}
