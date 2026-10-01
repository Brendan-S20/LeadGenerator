import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultRetryDeps, runLeadRetry, type LeadRetryOutcome } from "@/app/_lib/leads/delivery";

/**
 * `GET /api/cron/leads-notify`, every 15 minutes (`vercel.json`): retries an
 * undelivered `lead_received` up to three times after its first attempt
 * (compliance ll4, switch-on item 1; `src/app/_lib/leads/delivery.ts`). The
 * bearer secret first, CRON_SECRET unset refuses everything with the shared
 * 404, and the body is a status word and counts, never a slug, an id or a
 * requester's detail. A failed attempt answers 500 so the cron log marks it;
 * a request whose attempts are spent shows in /ops by count and age.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface LeadNotifyRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  run: () => Promise<LeadRetryOutcome>;
}

export function defaultLeadNotifyRouteDeps(): LeadNotifyRouteDeps {
  return { env: process.env, run: () => runLeadRetry(defaultRetryDeps()) };
}

export async function handleLeadNotifyCron(authorization: string | null, deps: LeadNotifyRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: LeadRetryOutcome;
  try {
    outcome = await deps.run();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const failed = outcome.status === "ran" && outcome.failed > 0;
  return Response.json(outcome, { status: failed ? 500 : 200, headers: NO_STORE });
}
