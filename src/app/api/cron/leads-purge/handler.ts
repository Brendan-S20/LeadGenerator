import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultLeadPurgeDeps, runLeadPurge, type LeadPurgeCounts, type LeadPurgeOutcome } from "@/app/_lib/leads/purge";
import { defaultThrottleSweep, runThrottleSweep, type ThrottleSweepOutcome } from "@/app/_lib/leads/throttle-sweep";
import { LEAD_CAPTURE_LIVE } from "@/app/control/_components/launch-flags";
import { buildLeadPurgeAlert, transactionalEmailFromEnv, type EmailMessage } from "@/lib/providers/email";

/**
 * `GET /api/cron/leads-purge`, daily (`vercel.json`): the quote-request
 * retention purge (ADR-0028 decision 5, `src/app/_lib/leads/purge.ts`) and the
 * throttle-row sweep owed since 0015 (ll3b P7b, `throttle-sweep.ts`).
 *
 * Same posture as the other crons: the bearer secret first, CRON_SECRET unset
 * refuses everything with the shared 404, and the body is status words and
 * counts, never a slug, an id or a requester's detail.
 *
 * THE ALERT (E5's pattern, compliance ll2 condition 6). A failed purge, or a
 * row left past its purge date, sends the `lead_purge_unfinished` ops alert
 * built HERE with `buildLeadPurgeAlert` (integrations' O3: the alert names
 * live only in the allowed callers, and purge.ts receives a plain function).
 * To `OPS_ALERT_TO` only, counts only. Either way the run answers 500, so the
 * cron log marks it whether or not the alert sent.
 *
 * The sweep: a failure is a 500. `unavailable` (postgres before its join
 * point) is reported in the body, and is a 500 only once LEAD_CAPTURE_LIVE is
 * on, when the notice's {days} promise is live.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

type Sender = { send(message: EmailMessage): Promise<void> } | null;

export interface LeadPurgeRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  /** Runs the purge with the alert this handler built. */
  purge: (alert: (counts: LeadPurgeCounts) => Promise<boolean>) => Promise<LeadPurgeOutcome>;
  sweep: () => Promise<ThrottleSweepOutcome>;
  sender: (env: Readonly<Record<string, string | undefined>>) => Sender;
  captureLive: boolean;
}

export function defaultLeadPurgeRouteDeps(): LeadPurgeRouteDeps {
  return {
    env: process.env,
    purge: (alert) => runLeadPurge({ ...defaultLeadPurgeDeps(), alert }),
    sweep: () => runThrottleSweep(defaultThrottleSweep(), new Date()),
    sender: (env) => transactionalEmailFromEnv(env),
    captureLive: LEAD_CAPTURE_LIVE,
  };
}

function alertWith(deps: LeadPurgeRouteDeps): (counts: LeadPurgeCounts) => Promise<boolean> {
  return async (counts) => {
    const message = buildLeadPurgeAlert(counts, deps.env);
    if (message === null) return false;
    const sender = deps.sender(deps.env);
    if (sender === null) return false;
    try {
      await sender.send(message);
      return true;
    } catch {
      return false;
    }
  };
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
    outcome = await deps.purge(alertWith(deps));
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  let throttleSweep: ThrottleSweepOutcome;
  try {
    throttleSweep = await deps.sweep();
  } catch (error) {
    throttleSweep = { status: "failed", error: error instanceof Error ? error.name : "unknown" };
  }
  const sweepFailed = throttleSweep.status === "failed" || (throttleSweep.status === "unavailable" && deps.captureLive);
  const purgeFailed = outcome.status === "failed" || outcome.status === "rows_past_purge";
  const body =
    outcome.status === "failed" ? { status: "failed", error: outcome.error, alerted: outcome.alerted, throttleSweep } : { ...outcome, throttleSweep };
  return Response.json(body, { status: purgeFailed || sweepFailed ? 500 : 200, headers: NO_STORE });
}
