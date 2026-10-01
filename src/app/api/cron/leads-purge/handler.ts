import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultLeadPurgeDeps, runLeadPurge, type LeadPurgeOutcome } from "@/app/_lib/leads/purge";

/**
 * `GET /api/cron/leads-purge`, the daily retention purge of quote requests
 * (ADR-0028 decision 5; `src/app/_lib/leads/purge.ts`). Same posture as the
 * other crons: the bearer secret first, CRON_SECRET unset refuses everything
 * with the shared 404, and the body is a status word and counts, never a
 * slug, an id or a requester's detail. A failed run, or a row left past its
 * purge date, answers 500 so the cron log marks it.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface LeadPurgeRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  run: () => Promise<LeadPurgeOutcome>;
}

export function defaultLeadPurgeRouteDeps(): LeadPurgeRouteDeps {
  return { env: process.env, run: () => runLeadPurge(defaultLeadPurgeDeps()) };
}

export async function handleLeadPurgeCron(authorization: string | null, deps: LeadPurgeRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: LeadPurgeOutcome;
  try {
    outcome = await deps.run();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  switch (outcome.status) {
    case "no_store":
      return Response.json({ status: "no_store" }, { status: 200, headers: NO_STORE });
    case "purged":
      return Response.json(outcome, { status: 200, headers: NO_STORE });
    case "rows_past_purge":
      return Response.json(outcome, { status: 500, headers: NO_STORE });
    case "failed":
      return Response.json({ status: "failed", error: outcome.error, alerted: outcome.alerted }, { status: 500, headers: NO_STORE });
  }
}
