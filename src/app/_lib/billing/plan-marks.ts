/**
 * Issue #62: the two marks a subscription's `processedEventKeys` ledger carries
 * for a plan-history row. `plan_pending:<event key>` is stored with the event
 * and says a row is owed; `plan_done:<event key>` is added once the row is
 * written. Defined once, here, so the webhook that writes the marks and the
 * check that reads them cannot drift apart.
 */
export const PLAN_PENDING_PREFIX = "plan_pending:";
export const PLAN_DONE_PREFIX = "plan_done:";

/** The event keys that are owed a plan row: a pending mark with no done mark. */
export function owedPlanKeys(ledger: readonly string[]): string[] {
  const done = new Set(ledger.filter((k) => k.startsWith(PLAN_DONE_PREFIX)).map((k) => k.slice(PLAN_DONE_PREFIX.length)));
  return ledger.filter((k) => k.startsWith(PLAN_PENDING_PREFIX)).map((k) => k.slice(PLAN_PENDING_PREFIX.length)).filter((k) => !done.has(k));
}
