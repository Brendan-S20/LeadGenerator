import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { defaultIntakePurgeDeps, runIntakePurge, type IntakePurgeOutcome, type IntakePurgeReason } from "@/app/_lib/intake/retention";
import { buildIntakePurgeAlert, transactionalEmailFromEnv, type EmailMessage } from "@/lib/providers/email";

/**
 * `GET /api/cron/intake-purge`, daily (`vercel.json`): the request retention
 * purge (issue #39, `src/app/_lib/intake/retention.ts`). Home page waitlist
 * requests and start form requests are deleted 180 days after they are sent,
 * unless the sender became a customer.
 *
 * Same posture as the leads purge: the bearer secret first, CRON_SECRET unset
 * refuses everything with the shared 404, and the body is status words and
 * counts, never a business, an email or an id.
 *
 * THE ALERT. A refused run (no DELETE grant, migration 0034 not applied) or a
 * failed one sends the `intake_purge_unfinished` ops alert built HERE with
 * `buildIntakePurgeAlert`, to `OPS_ALERT_TO` only. Either way the run answers
 * 500, so the cron log marks it whether or not the alert sent. Files mode is
 * a clean 200 that deletes nothing.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

type Sender = { send(message: EmailMessage): Promise<void> } | null;

export interface IntakePurgeRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  /** Runs the purge with the alert this handler built. */
  purge: (alert: (reason: IntakePurgeReason, checkedAt: Date) => Promise<boolean>) => Promise<IntakePurgeOutcome>;
  sender: (env: Readonly<Record<string, string | undefined>>) => Sender;
}

export function defaultIntakePurgeRouteDeps(): IntakePurgeRouteDeps {
  return {
    env: process.env,
    purge: (alert) => runIntakePurge({ ...defaultIntakePurgeDeps(), alert }),
    sender: (env) => transactionalEmailFromEnv(env),
  };
}

function alertWith(deps: IntakePurgeRouteDeps): (reason: IntakePurgeReason, checkedAt: Date) => Promise<boolean> {
  return async (reason, checkedAt) => {
    const message = buildIntakePurgeAlert({ kind: "intake_purge_unfinished", checkedAt, reason }, deps.env);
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

export async function handleIntakePurgeCron(authorization: string | null, deps: IntakePurgeRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: IntakePurgeOutcome;
  try {
    outcome = await deps.purge(alertWith(deps));
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const ok = outcome.status === "purged" || outcome.status === "files_backend";
  return Response.json(outcome, { status: ok ? 200 : 500, headers: NO_STORE });
}
