import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultReviewDraftBatchDeps, runReviewDraftBatch, type ReviewDraftBatchOutcome } from "@/app/_lib/review-replies/batch";

/**
 * Issue #69: `GET /api/cron/review-drafts`, the daily review sync then
 * drafting batch (`@/app/_lib/review-replies/batch.ts`), scheduled once a day
 * in `vercel.json`. Posting to Google is not part of it: no poster is passed.
 * The digest of new drafts is sent through the transactional provider only
 * while drafting is on; a digest that is not sent is counted (`digestsNotSent`)
 * and never makes the run answer 500.
 *
 * Same posture as `leads-notify`: the bearer secret first, CRON_SECRET unset
 * refuses everything with the shared 404, and the body is a status word and
 * counts. With `GBP_ENABLED` false (in code) the run answers `off` before it
 * lists anything. A thrown run, a failed connection or one left over
 * when the time budget ran out answers 500.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface ReviewDraftsRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  run: () => Promise<ReviewDraftBatchOutcome>;
}

export function defaultReviewDraftsRouteDeps(): ReviewDraftsRouteDeps {
  return { env: process.env, run: () => runReviewDraftBatch(defaultReviewDraftBatchDeps()) };
}

export async function handleReviewDraftsCron(authorization: string | null, deps: ReviewDraftsRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: ReviewDraftBatchOutcome;
  try {
    outcome = await deps.run();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const failed = outcome.status === "ran" && (outcome.failed > 0 || outcome.deferred > 0);
  return Response.json(outcome, { status: failed ? 500 : 200, headers: NO_STORE });
}
