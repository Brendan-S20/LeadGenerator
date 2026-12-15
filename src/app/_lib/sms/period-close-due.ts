import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { UsageInvoicer } from "@/lib/providers/billing/stripe-usage-items";
import { closeCancelledOverage, closePeriodOverage, type PeriodCloseDeps, type PeriodCloseOutcome } from "./period-close";
import { billingPeriod } from "./usage";

/**
 * Issue #12: the daily run over every open texting account. It records each
 * closed period's overage in the ledger and, only with billing switched on,
 * puts the billable lines of closed periods (overage and registration fees)
 * on the Stripe sandbox subscription. Safe to run any number of times.
 *
 * Only periods that start at or after `billFrom` are billed. A cancelled
 * client has no next invoice, so its lines go on one draft invoice that a
 * person finalizes: nothing here collects it.
 */

export interface PeriodCloseRunDeps extends PeriodCloseDeps {
  readonly subscription: (slug: string) => Promise<SubscriptionRecord>;
  /** Null while billing is off: lines are recorded and nothing calls Stripe. */
  readonly invoicer: UsageInvoicer | null;
  /** When billing turned on (SMS_USAGE_BILLING_FROM). Null bills nothing. */
  readonly billFrom: string | null;
}

export interface PeriodCloseRun {
  /** Invoice items added. */
  readonly added: number;
  /** Clients a person has to look at: a period that could not be counted, or lines that cannot be billed. */
  readonly held: string[];
  readonly failed: string[];
}

const needsAPerson = (o: PeriodCloseOutcome) => o.kind === "skipped" && (o.reason === "no_plan_history" || o.reason === "too_many_rows" || o.reason === "failed");

/** A period key is its first day, UTC. An unreadable `billFrom` compares false, so nothing is billed. */
const startsInBilling = (periodKey: string, billFrom: string | null) => billFrom !== null && Date.parse(`${periodKey}T00:00:00Z`) >= Date.parse(billFrom);

export async function runPeriodCloses(slugs: readonly string[], deps: PeriodCloseRunDeps): Promise<PeriodCloseRun> {
  let added = 0;
  const held: string[] = [];
  const failed: string[] = [];
  if (!deps.live) return { added, held, failed };
  const now = (deps.now ?? (() => new Date()))();
  for (const slug of slugs) {
    try {
      const sub = await deps.subscription(slug);
      const outcomes = sub.state === "canceled" ? await closeCancelledOverage(slug, sub, deps) : [await closePeriodOverage(slug, sub, deps)];
      let hold = outcomes.some(needsAPerson);
      if (deps.invoicer && sub.startedAt) {
        // The current period is still open, unless the plan is canceled.
        const open = sub.state === "canceled" ? null : billingPeriod(sub, now).key;
        const due = (await deps.sms.ledger(slug)).filter(
          (r) => r.billable && r.amountCents > 0 && startsInBilling(r.periodKey, deps.billFrom) && (open === null || r.periodKey < open),
        );
        if (due.length > 0) {
          // A live plan is not billed from here.
          if (sub.live === true || !sub.activeSessionId) hold = true;
          else if (sub.state === "canceled") {
            const drafted = await deps.invoicer.draftFinalInvoice(sub.activeSessionId, due);
            // Held on the run that changes the draft, so a person hears of it once.
            if (drafted > 0) hold = true;
            added += drafted;
          } else added += await deps.invoicer.addLines(sub.activeSessionId, due);
        }
      }
      if (hold) held.push(slug);
    } catch {
      failed.push(slug);
    }
  }
  return { added, held, failed };
}
