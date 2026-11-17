import { timingSafeEqual } from "node:crypto";
import {
  buildOpsAlert,
  buildOwnerLedgerAlert,
  buildTakedownOverdueAlert,
  OPS_ALERT_MAX_ROWS,
  opsAlertRecipient,
  transactionalEmailFromEnv,
  type EmailMessage,
  type OpsAlertRow,
  type OwnerLedgerAlertData,
  type OwnerLedgerAlertVersion,
  type TakedownOverdueRow,
} from "@/lib/providers/email";
import { overdueTakedowns, takedownDueAt } from "@/app/_lib/takedown/deadline";
import { listOpsTakedowns } from "./takedowns";
import type { TakedownRequestRow } from "@/lib/providers/db";
import {
  loadUnfinishedOwnerChangesForOps,
  loadUnnotifiedForOps,
  UNNOTIFIED_ALERT_HOURS,
  type UnfinishedOwnerChangeReader,
  type UnnotifiedReader,
} from "./unnotified";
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
 *   READ. `loadUnnotifiedForOps`, the one loader the dashboard reads too;
 *   and, GP5, `loadUnfinishedOwnerChangesForOps` for served versions whose
 *   owner-photo change has no row 36 hours after it (`runOwnerLedgerAlert`).
 *   SEND. Only when rows exist: one `ops_alert` built by `buildOpsAlert` (or,
 *   for GP5, its `owner_ledger_unfinished` kind by `buildOwnerLedgerAlert`),
 *   so the recipient is `OPS_ALERT_TO` and nothing a caller chooses (O1); the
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
  /** GP5. Omitted, the backend's reader (`defaultUnfinishedOwnerChangeReader`). */
  readonly readUnfinished?: UnfinishedOwnerChangeReader;
  /** Issue #41: every take-down request. Omitted, the /ops/takedowns read. */
  readonly readTakedowns?: () => Promise<readonly TakedownRequestRow[]>;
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

// ------------------------------------------------------------------ GP5

/**
 * GP5 (docs/03 INV-14, "Ruling 2026-09-28, a first generation places approved
 * owner photos"): the same scheduled run also reports each served version
 * whose owner-photo change is unfinished (no action_log row names some of its
 * ids) 36 hours after its `generation.finishedAt` (`./unnotified.ts`). Those
 * have no action_log id, so they go as the `owner_ledger_unfinished` kind of
 * the one `ops_alert` template (`buildOwnerLedgerAlert`), named by tenant slug
 * and site version ref, under the same O1 to O6 rules. A version whose stored
 * finish time cannot be read is listed with a null time, never dropped.
 */
export type { OwnerLedgerAlertData, OwnerLedgerAlertVersion };

export type OwnerLedgerAlertOutcome =
  | { readonly status: "none_late" }
  | { readonly status: "sent"; readonly count: number }
  | { readonly status: "check_failed"; readonly error: string }
  | { readonly status: "no_recipient"; readonly count: number }
  | { readonly status: "no_sender"; readonly count: number }
  | { readonly status: "send_failed"; readonly count: number; readonly error: string };

export async function runOwnerLedgerAlert(deps: UnnotifiedAlertDeps): Promise<OwnerLedgerAlertOutcome> {
  const checkedAt = deps.now();
  const check = await loadUnfinishedOwnerChangesForOps(checkedAt, deps.readUnfinished);
  if (!check.ok) {
    deps.log(`[cron] owner ledger check failed: ${check.error}`);
    return { status: "check_failed", error: check.error };
  }
  const versions = check.versions;
  if (versions.length === 0) return { status: "none_late" };
  const count = versions.length;
  const listed: OwnerLedgerAlertVersion[] = versions.slice(0, OPS_ALERT_MAX_ROWS).map((v) => {
    const finishedAt = new Date(v.finishedAt);
    return { slug: v.slug, siteRef: v.ref, finishedAt: Number.isNaN(finishedAt.getTime()) ? null : finishedAt, unlogged: v.unlogged };
  });
  // GP5b: the oldest READABLE finish across every late version, not the
  // capped list and not versions[0]: an unreadable one sorts first and has no age.
  const readable = versions.flatMap((v) => {
    const t = Date.parse(v.finishedAt);
    return Number.isNaN(t) ? [] : [t];
  });
  const oldestAgeHours =
    readable.length === 0 ? UNNOTIFIED_ALERT_HOURS : Math.max(UNNOTIFIED_ALERT_HOURS, Math.floor((checkedAt.getTime() - Math.min(...readable)) / HOUR_MS));
  const message = buildOwnerLedgerAlert(
    { kind: "owner_ledger_unfinished", thresholdHours: UNNOTIFIED_ALERT_HOURS, checkedAt, count, oldestAgeHours, versions: listed },
    deps.env,
  );
  if (message === null) {
    deps.log(`[cron] owner ledger alert not sent: OPS_ALERT_TO is not set (${count} unfinished)`);
    return { status: "no_recipient", count };
  }
  const sender = deps.sender(deps.env);
  if (sender === null) {
    deps.log(`[cron] owner ledger alert not sent: no transactional sender (${count} unfinished)`);
    return { status: "no_sender", count };
  }
  try {
    await sender.send(message);
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[cron] owner ledger alert send failed: ${error} (${count} unfinished)`);
    return { status: "send_failed", count, error };
  }
  return { status: "sent", count };
}

/** The HTTP status for a GP5 outcome, as `statusOf` for the row check. */
export function ownerLedgerStatusOf(outcome: OwnerLedgerAlertOutcome): number {
  return outcome.status === "none_late" || outcome.status === "sent" ? 200 : 500;
}

// ------------------------------------------------------- take-downs overdue

/**
 * Issue #41, a follow-up to PR #185: the prospect notice promises removal
 * within 1 business day of a take-down request. The ops overview and
 * /ops/takedowns show an open request past that deadline, but nothing
 * reached an operator who was not looking. This runs beside the B3 check on
 * the same 6-hourly cron, under the same rules: one `ops_alert` to
 * `OPS_ALERT_TO`, identifiers and times only (slug, received, due), nothing
 * written, and every failure logged by class and answered as a failed run.
 * With no request newly past its deadline it sends nothing, so it stays dark
 * until a prospect site exists and a business asks for it to come down.
 *
 * ONCE PER REQUEST, with nothing stored (Product gate 5865540735, option b).
 * A run alerts only the requests whose deadline fell in the 6-hour slot
 * before its own on the cron's grid (`takedownAlertWindow`): the 12:00 run
 * covers deadlines in [06:00, 12:00), the 18:00 run [12:00, 18:00), and so
 * on. The slot comes from the grid, not from the run's own clock, so a run
 * that fires minutes late neither repeats the previous run's rows nor skips
 * the ones due in between. A run repeated inside its slot (a retry after a
 * failed send) resends the same rows, which is the retry wanted; a run that
 * never fires drops its slot's alerts, and the overview still lists them.
 * There is no digest: a request still open after its one alert stays on the
 * overview and /ops/takedowns until Take offline.
 *
 * HOLIDAYS are not counted: `takedownDueAt` skips Saturday and Sunday only,
 * counted in Eastern (#250), so a US holiday is a business day. A deadline is
 * the end of an Eastern business day (11:59:59.999 PM ET, 03:59 or 04:59
 * UTC), so it falls in the [00:00, 06:00) UTC slot and the 06:00 UTC run
 * alerts it. An early alert is the safe direction for an internal one.
 */
export type TakedownOverdueAlertOutcome = UnnotifiedAlertOutcome;

/** The cron's interval: `0 *\/6 * * *` in `vercel.json` (its test pins the two together). */
export const TAKEDOWN_ALERT_INTERVAL_HOURS = 6;

/**
 * The deadlines one run alerts: the interval before the run's slot on the
 * UTC grid, `[slot - interval, slot)`, where the slot is `now` floored to
 * the interval. Consecutive runs get adjoining, disjoint windows.
 */
export function takedownAlertWindow(now: Date): { readonly from: Date; readonly to: Date } {
  const interval = TAKEDOWN_ALERT_INTERVAL_HOURS * HOUR_MS;
  const slot = Math.floor(now.getTime() / interval) * interval;
  return { from: new Date(slot - interval), to: new Date(slot) };
}

/** The open requests whose deadline fell in this run's window, oldest first: each is alerted on this run and no other. */
export function takedownsToAlert<T extends Pick<TakedownRequestRow, "receivedAt" | "resolvedAt">>(rows: readonly T[], now: Date): T[] {
  const { from, to } = takedownAlertWindow(now);
  return overdueTakedowns(rows, now).filter((r) => {
    const due = takedownDueAt(new Date(r.receivedAt)).getTime();
    return due >= from.getTime() && due < to.getTime();
  });
}

export async function runTakedownOverdueAlert(deps: UnnotifiedAlertDeps): Promise<TakedownOverdueAlertOutcome> {
  const checkedAt = deps.now();
  let rows: readonly TakedownRequestRow[];
  try {
    rows = await (deps.readTakedowns ?? listOpsTakedowns)();
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[cron] take-down check failed: ${error}`);
    return { status: "check_failed", error };
  }
  const overdue = takedownsToAlert(rows, checkedAt);
  if (overdue.length === 0) return { status: "none_late" };
  const count = overdue.length;
  const listed: TakedownOverdueRow[] = overdue.slice(0, OPS_ALERT_MAX_ROWS).map((r) => {
    const receivedAt = new Date(r.receivedAt);
    return { slug: r.slug, receivedAt, dueAt: takedownDueAt(receivedAt) };
  });
  const message = buildTakedownOverdueAlert({ kind: "takedown_overdue", checkedAt, count, rows: listed }, deps.env);
  if (message === null) {
    deps.log(`[cron] take-down alert not sent: OPS_ALERT_TO is not set (${count} newly overdue)`);
    return { status: "no_recipient", count };
  }
  const sender = deps.sender(deps.env);
  if (sender === null) {
    deps.log(`[cron] take-down alert not sent: no transactional sender (${count} newly overdue)`);
    return { status: "no_sender", count };
  }
  try {
    await sender.send(message);
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[cron] take-down alert send failed: ${error} (${count} newly overdue)`);
    return { status: "send_failed", count, error };
  }
  return { status: "sent", count };
}

/** The HTTP status for a take-down outcome, as `statusOf` for the row check. */
export function takedownOverdueStatusOf(outcome: TakedownOverdueAlertOutcome): number {
  return statusOf(outcome);
}
