import { loadSubscription } from "@/app/_lib/billing/store";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { pollManagerInvitations, removalDueBy, retryManagerRemovals, type PollResult } from "@/app/_lib/gbp/manager";
import type { GbpStore, ManagerInvite } from "@/app/_lib/gbp/store";
import { appGbpStore, liveManagerAdapters } from "@/app/_lib/gbp/wiring";
import { profileWriteAttemptsFor } from "@/app/_lib/gbp/write-attempts";
import { settleProfileWrites, type WriteRecoveryResult } from "@/app/_lib/gbp/write-recovery";
import { savedLocationName } from "@/app/_lib/locations/owner";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { thrownKind } from "@/app/_lib/ops/write-audit";
import { refusalBody } from "@/app/_lib/preview-gate";
import { loadProspect } from "@/app/_lib/sites/store";
import {
  buildGbpRemovalPendingAlert,
  OPS_ALERT_MAX_ROWS,
  transactionalEmailFromEnv,
  type EmailMessage,
  type GbpRemovalCause,
  type GbpRemovalPendingRow,
} from "@/lib/providers/email";

/**
 * `GET /api/cron/gbp-manager`, daily (`vercel.json`): the Business Profile
 * manager job (issue #64, compliance finding 3 on PR #199, the PR #163 nit).
 * Four steps, each on its own so one failing never skips the next:
 *
 *   POLL. `pollManagerInvitations`. While `GBP_ENABLED` is false it answers
 *   `disabled` before it reads a token or calls Google; this route passes no
 *   `enabled` and no adapters (`flag-guard.test.ts`), so the flag decides.
 *   RETRY. `retryManagerRemovals`, NOT behind the flag (INV-5): an owner can
 *   always take access back. With nothing to retry it builds no adapters and
 *   calls nothing.
 *   ALERT. After the retry, every removal Google has still not confirmed
 *   `GBP_REMOVAL_ALERT_BUSINESS_DAYS` (5) business days after the request
 *   reaches ops in one `ops_alert` (`gbp_removal_pending`): `OPS_ALERT_TO`
 *   only, identifiers and times only, no customer mail. It repeats each day
 *   until Google confirms, so a missed run never drops it. INV-5's seven
 *   business days (`removalDueBy`) are unchanged; this alert comes two
 *   business days before them. Ruled (SIC, Dec 2, 2026): an approved
 *   internal ops alert, ungated by `GBP_ENABLED`, OPS_ALERT_TO only.
 *
 *   WRITES. `settleProfileWrites`: a profile write whose answer was lost is
 *   settled by reading Google, never by writing again. Google is read only
 *   with the flag on. A record still unclear, or removed without ever showing,
 *   answers 500. The outcome carries `writes` only when there was one.
 *
 * Same posture as `/api/cron/gbp-purge`: the bearer secret first, CRON_SECRET
 * unset refuses everything with the shared 404, and the body is status words
 * and counts, never a tenant, an id or a location. Files mode is a 200 that
 * does nothing. In postgres mode with no store, a thrown step, or an alert
 * that could not reach ops, the run answers 500, and `withCronAlert` on the
 * route reaches ops. A removal Google refused again is counted, not a 500:
 * the retry tomorrow and the 5-day alert are its escalation.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

/** Compliance finding 3 on PR #199: alert ops when a removal is still unconfirmed this many business days after the request. */
export const GBP_REMOVAL_ALERT_BUSINESS_DAYS = 5;

export type GbpManagerPollStep = PollResult | { readonly status: "failed"; readonly error: string };
export type GbpManagerRetryStep = { readonly status: "retried"; readonly removed: number; readonly failed: number } | { readonly status: "failed"; readonly error: string };
export type GbpManagerWritesStep = WriteRecoveryResult | { readonly status: "failed"; readonly error: string };
export type GbpManagerAlertStep =
  | { readonly status: "none_pending" }
  | { readonly status: "sent"; readonly count: number }
  | { readonly status: "check_failed"; readonly error: string }
  | { readonly status: "no_recipient"; readonly count: number }
  | { readonly status: "no_sender"; readonly count: number }
  | { readonly status: "send_failed"; readonly count: number; readonly error: string };

export type GbpManagerOutcome =
  | { readonly status: "files_backend" }
  | { readonly status: "no_store" }
  | { readonly status: "ran"; readonly poll: GbpManagerPollStep; readonly retry: GbpManagerRetryStep; readonly alert: GbpManagerAlertStep; readonly writes?: GbpManagerWritesStep };

export interface GbpManagerRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly backend: () => DataBackend;
  readonly store: () => GbpStore | null;
  readonly now: () => Date;
  /** One poller pass. Production: `pollManagerInvitations` with no `enabled` and no adapters, so `GBP_ENABLED` decides. */
  readonly poll: (store: GbpStore, now: () => Date) => Promise<PollResult>;
  /** One removal retry pass. Production: `retryManagerRemovals`, not behind the flag (INV-5). */
  readonly retry: (store: GbpStore, now: () => Date) => Promise<{ removed: number; failed: number }>;
  /** Settles open profile write records (`settleProfileWrites`). */
  readonly writes?: (store: GbpStore, now: () => Date) => Promise<WriteRecoveryResult>;
  /** The transactional sender, or null when none can deliver. */
  readonly sender: (env: Readonly<Record<string, string | undefined>>) => { send(message: EmailMessage): Promise<void> } | null;
  readonly log: (line: string) => void;
}

/**
 * One location's confirmed business name, for the poller's in-memory match:
 * `business_facts.displayName` for location 1, the location row's own name
 * after (issue #474). Null when there is none (or LOCATIONS_LIVE is false), and
 * the invitation waits.
 */
export async function businessNameOf(slug: string, locationPosition: number): Promise<string | null> {
  if (locationPosition === 1) return (await loadProspect(slug))?.facts.displayName?.trim() || null;
  return savedLocationName(slug, locationPosition);
}

export function defaultGbpManagerRouteDeps(): GbpManagerRouteDeps {
  return {
    env: process.env,
    backend: () => selectDataBackend(),
    store: () => appGbpStore(),
    now: () => new Date(),
    poll: (store, now) => pollManagerInvitations({ store, now, businessNameOf, planOf: (slug) => loadSubscription(slug) }),
    retry: (store, now) => retryManagerRemovals({ store, now }),
    writes: (store, now) => settleProfileWrites({ store, now, attempts: profileWriteAttemptsFor(store), gbp: () => liveManagerAdapters().gbp }),
    sender: (env) => transactionalEmailFromEnv(env),
    log: (line) => console.error(line),
  };
}

/** UTC midnight of the date `days` business days after `from` (weekends skipped, holidays not), the way `removalDueBy` counts INV-5's seven. */
export function businessDaysAfter(from: Date, days: number): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) left--;
  }
  return d;
}

/** The same removals `retryManagerRemovals` works on: asked for, not confirmed, with a location to remove from or an invitation still pending. */
function removalOutstanding(i: ManagerInvite): boolean {
  if (!i.removeRequestedAt || i.removedAt) return false;
  if (i.state === "pending") return true;
  if (!i.ref) return false;
  return i.state === "accepted" || (i.state === "declined" && i.lastFailure === "remove_failed");
}

/**
 * What the record shows, never who asked: a declined record with a decline
 * reason is our access check refusing the profile; anything else is a removal
 * requested on the record (a disconnect or a canceled subscription).
 */
export function removalCauseOf(i: ManagerInvite): GbpRemovalCause {
  return i.state === "declined" && i.declineReason ? `access_check:${i.declineReason}` : "removal_requested";
}

/** Outstanding removals whose 5-business-day mark has come, oldest request first. */
export function removalsToAlert(invites: readonly ManagerInvite[], now: Date): ManagerInvite[] {
  return invites
    .filter((i) => removalOutstanding(i) && businessDaysAfter(i.removeRequestedAt!, GBP_REMOVAL_ALERT_BUSINESS_DAYS).getTime() <= now.getTime())
    .sort((a, b) => a.removeRequestedAt!.getTime() - b.removeRequestedAt!.getTime());
}

async function alertPendingRemovals(store: GbpStore, deps: GbpManagerRouteDeps): Promise<GbpManagerAlertStep> {
  const checkedAt = deps.now();
  let pending: ManagerInvite[];
  try {
    pending = removalsToAlert(await store.invites(), checkedAt);
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[cron] gbp removal check failed: ${error}`);
    return { status: "check_failed", error };
  }
  if (pending.length === 0) return { status: "none_pending" };
  const count = pending.length;
  const rows: GbpRemovalPendingRow[] = pending
    .slice(0, OPS_ALERT_MAX_ROWS)
    .map((i) => ({ slug: i.tenantSlug, cause: removalCauseOf(i), requestedAt: i.removeRequestedAt!, dueBy: removalDueBy(i.removeRequestedAt!) }));
  const message = buildGbpRemovalPendingAlert({ kind: "gbp_removal_pending", checkedAt, thresholdBusinessDays: GBP_REMOVAL_ALERT_BUSINESS_DAYS, count, rows }, deps.env);
  if (message === null) {
    deps.log(`[cron] gbp removal alert not sent: OPS_ALERT_TO is not set (${count} pending)`);
    return { status: "no_recipient", count };
  }
  const sender = deps.sender(deps.env);
  if (sender === null) {
    deps.log(`[cron] gbp removal alert not sent: no transactional sender (${count} pending)`);
    return { status: "no_sender", count };
  }
  try {
    await sender.send(message);
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[cron] gbp removal alert send failed: ${error} (${count} pending)`);
    return { status: "send_failed", count, error };
  }
  return { status: "sent", count };
}

export async function runGbpManager(deps: GbpManagerRouteDeps): Promise<GbpManagerOutcome> {
  if (deps.backend() !== "postgres") return { status: "files_backend" };
  const store = deps.store();
  if (!store) return { status: "no_store" };
  const now = deps.now;

  let poll: GbpManagerPollStep;
  try {
    poll = await deps.poll(store, now);
  } catch (err) {
    poll = { status: "failed", error: thrownKind(err) };
    deps.log(`[cron] gbp poll failed: ${poll.error}`);
  }

  let retry: GbpManagerRetryStep;
  try {
    const r = await deps.retry(store, now);
    retry = { status: "retried", ...r };
  } catch (err) {
    retry = { status: "failed", error: thrownKind(err) };
    deps.log(`[cron] gbp removal retry failed: ${retry.error}`);
  }

  let writes: GbpManagerWritesStep | undefined;
  try {
    const w = await deps.writes?.(store, now);
    if (w && w.recorded + w.dropped + w.unclear > 0) writes = w;
  } catch (err) {
    writes = { status: "failed", error: thrownKind(err) };
    deps.log(`[cron] gbp profile write check failed: ${writes.error}`);
  }

  const alert = await alertPendingRemovals(store, deps);
  return { status: "ran", poll, retry, alert, ...(writes ? { writes } : {}) };
}

/** A run is a failure when a step threw, the store is missing, or a due alert did not reach ops. */
export function gbpManagerStatusOf(outcome: GbpManagerOutcome): number {
  if (outcome.status === "files_backend") return 200;
  if (outcome.status === "no_store") return 500;
  const alertOk = outcome.alert.status === "none_pending" || outcome.alert.status === "sent";
  const w = outcome.writes;
  const writesOk = !w || (!("status" in w) && w.unclear === 0 && w.dropped === 0);
  return outcome.poll.status !== "failed" && outcome.retry.status !== "failed" && alertOk && writesOk ? 200 : 500;
}

export async function handleGbpManagerCron(authorization: string | null, deps: GbpManagerRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  let outcome: GbpManagerOutcome;
  try {
    outcome = await runGbpManager(deps);
  } catch (err) {
    deps.log(`[cron] gbp manager run failed: ${thrownKind(err)}`);
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  return Response.json(outcome, { status: gbpManagerStatusOf(outcome), headers: NO_STORE });
}
