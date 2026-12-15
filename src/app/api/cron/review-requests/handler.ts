import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultReviewRunDeps, runReviewRequests, type ReviewRunOutcome } from "@/app/_lib/review-requests/run";

/**
 * `GET /api/cron/review-requests`, hourly (`vercel.json`): sends the review
 * requests and reminders that are due (issue #65, `src/app/_lib/review-requests/run.ts`).
 * The bearer secret first; CRON_SECRET unset refuses everything with the
 * shared 404. The body is a status word and counts, never a slug, a name or
 * an address. With REVIEW_REQUESTS_ENABLED false it answers `disabled` and
 * reads nothing. A failed send or a missing sender setting answers 500 so the
 * cron log marks it. A message the composer refuses (a name it will not carry)
 * is counted as `refused` and answers 200: it is not claimed, it cannot be
 * fixed by a retry, and a 500 every hour for up to 30 days would bury a real
 * failure. A real send failure in the same run still answers 500.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface ReviewCronDeps {
  env: Readonly<Record<string, string | undefined>>;
  run: () => Promise<ReviewRunOutcome>;
}

export function defaultReviewCronDeps(): ReviewCronDeps {
  return { env: process.env, run: () => runReviewRequests(defaultReviewRunDeps()) };
}

export async function handleReviewRequestCron(authorization: string | null, deps: ReviewCronDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: ReviewRunOutcome;
  try {
    outcome = await deps.run();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const bad = outcome.status === "not_configured" || (outcome.status === "ran" && outcome.failed > 0);
  return Response.json(outcome, { status: bad ? 500 : 200, headers: NO_STORE });
}
