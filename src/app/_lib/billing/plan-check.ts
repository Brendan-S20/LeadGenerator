import type { TierId } from "@/lib/providers/billing";
import { owedPlanKeys } from "./plan-marks";

/**
 * Issue #62: finds plan changes that were saved but never recorded in the plan
 * history, a code flag, false. While false the check reads nothing.
 *
 * Switch on in this order, in the same sitting: migration 0077 (the table),
 * then migration 0084 with the recorder that writes the marks and the rows,
 * then this check. Before the recorder runs there are no marks and no rows, so
 * every running paid subscription would be reported as missing its row.
 *
 * Read-only: it reports. It never writes plan history, never repairs and never
 * calls Stripe. Customer data stays out of what it reports: slugs go to the
 * server log as identifiers, the response carries counts only.
 *
 * What it can catch: (a) an owed mark with no done mark, once the subscription
 * has been untouched for the grace period; (b) a running paid subscription
 * (active or past due) whose newest plan row disagrees with its current tier,
 * or that has no row. (b) does not depend on the marks, so it still catches a
 * plan change whose marks were lost. The ledger is grow-only today: nothing
 * trims `processedEventKeys` (the stores only add, and dedupe).
 *
 * What it cannot catch: a plan change that never reached the subscription (an
 * event Stripe never delivered), and a wrong tier that both the record and the
 * history agree on.
 *
 * Time: the marks carry none. A key is `stripe_event:<id>` (no time) or embeds
 * the event's own time, which is when Stripe made it, not when it was saved. So
 * the age used is the subscription row's own last-write time, which can only be
 * later than the mark's write: a finding is never reported younger than the
 * grace period. A subscription that keeps being written is reported once it
 * has been quiet for the grace period.
 */
export const PLAN_CHECK_LIVE = false as boolean;

/** Stripe retries a failed webhook for up to 3 days; one more day on top. */
export const PLAN_CHECK_GRACE_MS = 4 * 24 * 60 * 60 * 1000;

export interface CheckedSubscription {
  readonly slug: string;
  readonly state: string;
  readonly tier: TierId | null;
  readonly processedEventKeys: readonly string[];
  readonly updatedAt: string;
}

export interface PlanCheckDeps {
  readonly now: Date;
  readonly graceMs?: number;
  readonly subscriptions: () => Promise<readonly CheckedSubscription[]>;
  readonly planChanges: (slug: string) => Promise<readonly { at: string; tier: TierId }[]>;
}

export interface PlanCheckResult {
  readonly checked: number;
  /** Owed marks past the grace period, by slug. */
  readonly owed: readonly string[];
  /** Running subscriptions whose newest row names another tier, by slug. */
  readonly mismatched: readonly string[];
  /** Running subscriptions with no row at all, by slug. */
  readonly noRow: readonly string[];
  /** Subscriptions that could not be checked (a failed or unreadable read). */
  readonly unreadable: readonly string[];
}

const RUNNING = new Set(["active", "past_due"]);

/** Throws when the subscriptions cannot be listed: that is a failed check, never a clear one. */
export async function checkPlanHistory(deps: PlanCheckDeps): Promise<PlanCheckResult> {
  const grace = deps.graceMs ?? PLAN_CHECK_GRACE_MS;
  const subs = await deps.subscriptions();
  const owed: string[] = [];
  const mismatched: string[] = [];
  const noRow: string[] = [];
  const unreadable: string[] = [];
  for (const sub of subs) {
    const wrote = Date.parse(sub.updatedAt);
    if (Number.isNaN(wrote)) {
      unreadable.push(sub.slug);
      continue;
    }
    const settled = deps.now.getTime() - wrote >= grace;
    if (settled && owedPlanKeys(sub.processedEventKeys).length > 0) owed.push(sub.slug);
    if (!RUNNING.has(sub.state)) continue;
    // Read even inside the grace period, so a missing table fails the check
    // instead of passing while every subscription is young. Only the findings
    // wait: inside the grace period a write may still be retried.
    try {
      const rows = await deps.planChanges(sub.slug);
      const times = rows.map((r) => Date.parse(r.at));
      if (times.some((t) => Number.isNaN(t))) {
        unreadable.push(sub.slug);
        continue;
      }
      if (!settled) continue;
      if (rows.length === 0) {
        noRow.push(sub.slug);
        continue;
      }
      let newest = 0;
      times.forEach((t, i) => {
        if (t > times[newest]) newest = i;
      });
      if (rows[newest].tier !== sub.tier) mismatched.push(sub.slug);
    } catch {
      unreadable.push(sub.slug);
    }
  }
  return { checked: subs.length, owed, mismatched, noRow, unreadable };
}

export function planCheckFindings(r: PlanCheckResult): number {
  return r.owed.length + r.mismatched.length + r.noRow.length + r.unreadable.length;
}
