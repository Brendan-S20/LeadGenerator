import { timingSafeEqual } from "node:crypto";
import { buildOpsAlert, OPS_ALERT_MAX_ROWS, opsAlertRecipient, transactionalEmailFromEnv, type EmailMessage, type OpsAlertRow } from "@/lib/providers/email";
import { loadUnnotifiedForOps, UNNOTIFIED_ALERT_HOURS, type UnnotifiedReader } from "./unnotified";
import { thrownKind } from "./write-audit";

/**
 * The scheduled B3 check (INV-14 B3, INV-2; INV-8 amendment 2026-09-27c, O1
 * to O6), behind `GET /api/cron/unnotified`, which Vercel's cron calls every 6
 * hours (`vercel.json`, O4: a row crossing 36 hours reaches the operator with
 * at least 6 hours left before INV-2's 48).
 *
 *   AUTH. `Authorization: Bearer <CRON_SECRET>`, compared in constant time.
 *   CRON_SECRET unset or blank refuses every call: there is no open mode.
 *   A refusal is the plain 404 every other gate here answers, and reads
 *   nothing.
 *   READ. `loadUnnotifiedForOps`, the one loader the dashboard reads too.
 *   SEND. Only when rows exist: one `ops_alert` built by `buildOpsAlert`, so
 *   the recipient is `OPS_ALERT_TO` and nothing a caller chooses (O1); the
 *   body is identifiers only (O2). No reply-to, no customer address, no link.
 *   NEVER A NOTICE. Nothing here writes: `notified_at` is never set, and the
 *   alert never counts as telling the owner (O4).
 *   A FAILURE IS VISIBLE (O5). A failed read, an unset OPS_ALERT_TO, no
 *   sender, or a failed send logs one line (class only, ADR-0024 decision 2)
 *   and answers 500, so Vercel's cron log marks the run failed; the
 *   dashboard's needs-attention lists every late row whether or not this sent,
 *   and says when the alert cannot send.
 */

export interface UnnotifiedAlertDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => Date;
  /** Omitted, the backend's reader (`defaultUnnotifiedReader`). */
  readonly read?: UnnotifiedReader;
  /** The transactional sender, or null when none can deliver. */
  readonly sender: (env: Readonly<Record<string, string | undefined>>) => { send(message: EmailMessage): Promise<void> } | null;
  readonly log: (line: string) => void;
}

export function defaultUnnotifiedAlertDeps(): UnnotifiedAlertDeps {
  return {
    env: process.env,
    now: () => new Date(),
    sender: (env) => transactionalEmailFromEnv(env),
    log: (line) => console.error(line),
  };
}

export const CRON_SECRET_ENV = "CRON_SECRET";

/** True only for `Bearer <CRON_SECRET>` exactly, with CRON_SECRET set and non-blank. */
export function cronAuthorized(authorization: string | null, env: Readonly<Record<string, string | undefined>>): boolean {
  const secret = env[CRON_SECRET_ENV]?.trim() ?? "";
  if (secret === "") return false;
  if (typeof authorization !== "string") return false;
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const given = Buffer.from(authorization, "utf8");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

/** What one run did, for the response body and the tests. Identifiers and counts only. */
export type UnnotifiedAlertOutcome =
  | { readonly status: "none_late" }
  | { readonly status: "sent"; readonly count: number }
  | { readonly status: "check_failed"; readonly error: string }
  | { readonly status: "no_recipient"; readonly count: number }
  | { readonly status: "no_sender"; readonly count: number }
  | { readonly status: "send_failed"; readonly count: number; readonly error: string };

const HOUR_MS = 60 * 60 * 1000;

export async function runUnnotifiedAlert(deps: UnnotifiedAlertDeps): Promise<UnnotifiedAlertOutcome> {
  const checkedAt = deps.now();
  const check = await loadUnnotifiedForOps(checkedAt, deps.read);
  if (!check.ok) {
    deps.log(`[cron] unnotified check failed: ${check.error}`);
    return { status: "check_failed", error: check.error };
  }
  const rows = check.rows;
  if (rows.length === 0) return { status: "none_late" };

  const listed: OpsAlertRow[] = rows.slice(0, OPS_ALERT_MAX_ROWS).map((r) => ({
    actionId: r.id,
    slug: r.slug,
    actionClass: r.actionClass,
    performedAt: new Date(r.performedAt),
  }));
  const oldest = Date.parse(rows[0]?.performedAt ?? "");
  const message = buildOpsAlert(
    {
      kind: "action_log_unnotified",
      thresholdHours: UNNOTIFIED_ALERT_HOURS,
      checkedAt,
      count: rows.length,
      oldestAgeHours: Math.floor((checkedAt.getTime() - oldest) / HOUR_MS),
      rows: listed,
    },
    deps.env,
  );
  if (message === null) {
    deps.log(`[cron] unnotified alert not sent: OPS_ALERT_TO is not set (${rows.length} late)`);
    return { status: "no_recipient", count: rows.length };
  }
  const sender = deps.sender(deps.env);
  if (sender === null) {
    deps.log(`[cron] unnotified alert not sent: no transactional sender (${rows.length} late)`);
    return { status: "no_sender", count: rows.length };
  }
  try {
    await sender.send(message);
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[cron] unnotified alert send failed: ${error} (${rows.length} late)`);
    return { status: "send_failed", count: rows.length, error };
  }
  return { status: "sent", count: rows.length };
}

/** The HTTP status for an outcome: a run that could not reach the operator is a failure. */
export function statusOf(outcome: UnnotifiedAlertOutcome): number {
  return outcome.status === "none_late" || outcome.status === "sent" ? 200 : 500;
}

/** Whether the alert could send right now, for the dashboard (O5). Reads env only; sends nothing. */
export function unnotifiedAlertReadiness(
  env: Readonly<Record<string, string | undefined>>,
  sender: (env: Readonly<Record<string, string | undefined>>) => unknown | null = (e) => transactionalEmailFromEnv(e),
): { readonly recipient: boolean; readonly sender: boolean; readonly cronSecret: boolean } {
  let hasSender = false;
  try {
    hasSender = sender(env) !== null;
  } catch {
    hasSender = false;
  }
  return { recipient: opsAlertRecipient(env) !== null, sender: hasSender, cronSecret: (env[CRON_SECRET_ENV]?.trim() ?? "") !== "" };
}
