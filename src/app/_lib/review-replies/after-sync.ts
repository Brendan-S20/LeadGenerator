import { syncReviews, type ReviewSyncResult, type SyncDeps } from "@/app/_lib/gbp/sync";
import type { GbpConnection } from "@/app/_lib/gbp/store";
import { tierGetsReplyDrafts } from "@/lib/reviews/reply-state";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { draftNewReplies, packRefusesReplies, type DraftRunDeps, type DraftRunResult } from "./drafts";

/**
 * Issue #69: one location's review sync, then its drafting run. `syncReviews`
 * (#147) refreshes the cache; only when it reports `synced` does
 * `draftNewReplies` run, on the same store, over what was just cached. Any
 * refusal from the sync (flag off, revoked, no consent, a race) ends the run
 * with no draft and no digest.
 *
 * Each step keeps its own switch: the sync falls back to `GBP_ENABLED` and the
 * drafting run to `REVIEW_REPLIES_LIVE`, which refuses before a review is read.
 * Both are false in code. Drafting writes nothing to Google.
 */

export type DraftArgs = Omit<Parameters<typeof draftNewReplies>[0], "connection">;

export interface SyncThenDraftDeps {
  readonly sync: SyncDeps;
  /** The drafting run's deps. Its review store is the sync's store. */
  readonly drafts: Omit<DraftRunDeps, "gbpStore">;
}

export interface SyncThenDraftResult {
  readonly sync: ReviewSyncResult;
  /** Null when the sync did not cache, so no drafting run started. */
  readonly drafts: DraftRunResult | null;
}

export async function syncReviewsThenDraft(connection: GbpConnection, args: DraftArgs, deps: SyncThenDraftDeps): Promise<SyncThenDraftResult> {
  // The reply grant refreshes the cache only when this run could draft from it.
  const canDraft = (deps.drafts.enabled ?? REVIEW_REPLIES_LIVE) && tierGetsReplyDrafts(args.tier) && !packRefusesReplies(args.pack);
  const forDrafting = canDraft ? { answeredIds: async () => (await deps.drafts.replies.list(connection.tenantSlug)).map((r) => r.reviewId) } : undefined;
  const sync = await syncReviews(connection, deps.sync, { forDrafting });
  if (sync.status !== "synced") return { sync, drafts: null };
  const drafts = await draftNewReplies({ ...args, connection }, { ...deps.drafts, gbpStore: deps.sync.store });
  return { sync, drafts };
}
