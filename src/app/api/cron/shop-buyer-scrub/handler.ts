import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultBuyerScrubDeps, runBuyerScrub, type BuyerScrubOutcome } from "@/app/_lib/shop/buyer-scrub";

/**
 * `GET /api/cron/shop-buyer-scrub`, daily (`vercel.json`): the buyer-detail
 * retention scrub (compliance ruling 2026-11-12, issue #177, S2;
 * `src/app/_lib/shop/buyer-scrub.ts`).
 *
 * Same posture as the other crons: the bearer secret first, CRON_SECRET
 * unset refuses everything with the shared 404, and the body is status words
 * and counts, never a slug, an id or a buyer's detail. A failed run, or a
 * row more than 7 days past its date, answers 500; the route's
 * `withCronAlert` then sends the operator's production_error alert (E5's
 * pattern, counts only), so no new alert kind is needed.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface BuyerScrubRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  scrub: () => Promise<BuyerScrubOutcome>;
}

export function defaultBuyerScrubRouteDeps(): BuyerScrubRouteDeps {
  return { env: process.env, scrub: () => runBuyerScrub(defaultBuyerScrubDeps()) };
}

export async function handleBuyerScrubCron(authorization: string | null, deps: BuyerScrubRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: BuyerScrubOutcome;
  try {
    outcome = await deps.scrub();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const failed = outcome.status === "failed" || outcome.status === "rows_overdue";
  return Response.json(outcome, { status: failed ? 500 : 200, headers: NO_STORE });
}
