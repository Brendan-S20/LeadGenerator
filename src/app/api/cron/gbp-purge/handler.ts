import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { purgeDriftItems, purgeWithdrawnDriftItems, type DriftItemStore } from "@/app/_lib/gbp/drift";
import { appDriftItemStore } from "@/app/_lib/gbp/drift-items";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { purgeExpired, REVIEW_CACHE_DAYS } from "@/app/_lib/gbp/sync";
import { appGbpStore } from "@/app/_lib/gbp/wiring";
import { sweepRepliesContent } from "@/app/_lib/review-replies/withdraw-wiring";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";

/**
 * `GET /api/cron/gbp-purge`, nightly (`vercel.json`): INV-6, the Business
 * Profile Content purge (issue #64). Deletes every cached Google review
 * fetched more than `REVIEW_CACHE_DAYS` (29) days ago and nulls every sync
 * snapshot that old, through the store's `purgeBefore`, which in postgres is
 * 0046's `purge_gbp_content` (it refuses any cutoff outside 1 to 30 days ago,
 * so a wrong clock cannot keep Content past the cap). The pg_cron line in
 * 0046 stays a comment: this route is the schedule.
 *
 * Same posture as the other purges: the bearer secret first, CRON_SECRET
 * unset refuses everything with the shared 404, and the body is a status word
 * and counts, never a tenant, an id or a review.
 *
 * It also deletes drift items older than the same 29 days (`drift.ts`): their
 * `seen` is derived from Google's value. Without migration 0075 there are none,
 * and that alone is not a failure; any other error there, setting up its store
 * included, answers 500 `failed`. Items of a tenant whose `profile_info` is
 * off go at once, whatever their age.
 *
 * It then sweeps reviews held only to draft replies for a customer who can no
 * longer get them (#69, `review-replies/withdraw.ts`), and every stored review
 * and rating snapshot of a plan that gets no daily refresh or of a health practice. That sweep runs even
 * when a purge above failed. A delete that fails there answers 500 `failed` too.
 *
 * NOT behind `GBP_ENABLED`, by the compliance officer's finding 1 on this
 * PR (INV-6): a flag turned on and later off would otherwise leave Content
 * past 30 days with no alert. Deleting nothing costs nothing, and the purge
 * can never cache Content or act at Google. Files mode is a 200 that deletes
 * nothing. In postgres mode with no store (the `Db` is not the adapter) the
 * purge cannot run and the run answers 500 `no_store`; a thrown purge is 500
 * `failed`. Either 500 reaches ops through `withCronAlert` on the route, which
 * is the alert INV-6 asks for when the purge does not run.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export type GbpPurgeOutcome =
  | { readonly status: "files_backend" }
  | { readonly status: "no_store" }
  | { readonly status: "purged"; readonly removed: number; readonly driftItems: number; readonly olderThanDays: number }
  | { readonly status: "failed" };

export interface GbpPurgeRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly backend: () => DataBackend;
  readonly store: () => GbpStore | null;
  /** Null only outside postgres mode. */
  readonly driftItems: () => DriftItemStore | null;
  readonly now: () => Date;
  readonly sweepReplies?: typeof sweepRepliesContent;
}

export function defaultGbpPurgeRouteDeps(): GbpPurgeRouteDeps {
  return { env: process.env, backend: () => selectDataBackend(), store: () => appGbpStore(), driftItems: appDriftItemStore, now: () => new Date(), sweepReplies: sweepRepliesContent };
}

export async function runGbpPurge(deps: GbpPurgeRouteDeps): Promise<GbpPurgeOutcome> {
  if (deps.backend() !== "postgres") return { status: "files_backend" };
  const store = deps.store();
  if (!store) return { status: "no_store" };
  try {
    // Each runs even when the other fails; either failure is the run's.
    const [reviews, drift] = await Promise.allSettled([
      purgeExpired(store, deps.now()),
      (async () => {
        const items = deps.driftItems();
        if (!items) return 0;
        const removed = await purgeDriftItems(items, deps.now());
        const withdrawn = await purgeWithdrawnDriftItems(items, store);
        if (withdrawn.failed > 0) throw new Error("drift items not deleted");
        return removed + withdrawn.removed;
      })(),
    ]);
    // The reply content has its own cap, so a failed purge above does not hold it back.
    const replies = await deps.sweepReplies?.();
    if (reviews.status === "rejected" || drift.status === "rejected") return { status: "failed" };
    if (replies && replies.failed > 0) return { status: "failed" };
    return { status: "purged", removed: reviews.value, driftItems: drift.value, olderThanDays: REVIEW_CACHE_DAYS };
  } catch {
    return { status: "failed" };
  }
}

export async function handleGbpPurgeCron(authorization: string | null, deps: GbpPurgeRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: GbpPurgeOutcome;
  try {
    outcome = await runGbpPurge(deps);
  } catch {
    outcome = { status: "failed" };
  }
  const ok = outcome.status === "files_backend" || outcome.status === "purged";
  return Response.json(outcome, { status: ok ? 200 : 500, headers: NO_STORE });
}
