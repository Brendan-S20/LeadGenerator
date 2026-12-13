import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultReviewPostBatchDeps, runReviewPostBatch, type ReviewPostBatchOutcome } from "@/app/_lib/review-replies/post-batch";

/**
 * Issue #69: `GET /api/cron/review-posts`, the daily post of owner-approved
 * review replies (`@/app/_lib/review-replies/post-batch.ts`), scheduled once a
 * day in `vercel.json` after the draft cron. Same posture as
 * `review-drafts`: the bearer secret first, CRON_SECRET unset refuses
 * everything with the shared 404, and the body is a status word and counts.
 * With `GBP_ENABLED` or `REVIEW_REPLIES_LIVE` false (in code) the run answers
 * `off` before it lists anything. A failed post, a thrown run or a tenant left
 * over when the time budget ran out answers 500.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface ReviewPostsRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  run: () => Promise<ReviewPostBatchOutcome>;
}

export function defaultReviewPostsRouteDeps(): ReviewPostsRouteDeps {
  return { env: process.env, run: () => runReviewPostBatch(defaultReviewPostBatchDeps()) };
}

export async function handleReviewPostsCron(authorization: string | null, deps: ReviewPostsRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: ReviewPostBatchOutcome;
  try {
    outcome = await deps.run();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const body = outcome.status === "off" ? { status: "off" } : { status: "ran", tenants: outcome.tenants, posted: outcome.posted, refused: outcome.refused, failed: outcome.failed, deferred: outcome.deferred };
  const failed = outcome.status === "ran" && (outcome.failed > 0 || outcome.deferred > 0);
  return Response.json(body, { status: failed ? 500 : 200, headers: NO_STORE });
}
