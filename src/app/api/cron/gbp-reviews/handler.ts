import { defaultGrowthReviewSyncDeps, runGrowthReviewSync, type GrowthReviewSyncOutcome } from "@/app/_lib/gbp/review-refresh";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";

/**
 * `GET /api/cron/gbp-reviews`, daily (`vercel.json`): the Growth Google review
 * sync (`@/app/_lib/gbp/review-refresh.ts`). Same posture as the other Business
 * Profile crons: the bearer secret first (CRON_SECRET unset refuses everything
 * with the shared 404), `off` while `GBP_ENABLED` is false, and a body of
 * status words and counts. A thrown run, a missing store, a failed sync, one
 * left over when the time budget ran out, or a connected customer with no
 * business type answers 500, so `withCronAlert` reaches ops.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface GbpReviewsRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly run: () => Promise<GrowthReviewSyncOutcome>;
}

export function defaultGbpReviewsRouteDeps(): GbpReviewsRouteDeps {
  return { env: process.env, run: () => runGrowthReviewSync(defaultGrowthReviewSyncDeps()) };
}

export async function handleGbpReviewsCron(authorization: string | null, deps: GbpReviewsRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: GrowthReviewSyncOutcome;
  try {
    outcome = await deps.run();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const failed = outcome.status === "no_store" || (outcome.status === "ran" && (outcome.failed > 0 || outcome.deferred > 0 || (outcome.noType ?? 0) > 0));
  return Response.json(outcome, { status: failed ? 500 : 200, headers: NO_STORE });
}
