import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { EXTRA_LOCATION_ALLOWANCE, extraAllowanceForPeriod, type ExtraLocationInterval } from "@/lib/locations";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import { CALL_READ_MAX } from "@/lib/providers/db/call-tracking";
import { SMS_READ_MAX, type SmsStore, type UsageLedgerRow } from "@/lib/providers/db/sms";
import { smsAllows } from "./gate";
import { billingPeriod, peakNumbers, periodUsage, recordPeriodOverage, type BillingPeriod } from "./usage";

/**
 * Issue #12: record what the last closed billing period went over its
 * allowance. Ledger rows only: no Stripe or Twilio call. Nothing calls this
 * yet.
 *
 * A ledger line is written once and never corrected, so anything that cannot
 * be counted in full records nothing.
 *
 * Tracking numbers are the most held at once during the period
 * (`peakNumbers`). Every extra location on the plan at any time in the period
 * includes its number for that period, so removing one never bills the
 * number it had. Both are proposals until approved (#62).
 *
 * Before this is wired (#62): the tier is the one on the subscription now,
 * with no history of a plan change inside the period; a cancelled tenant's
 * last period is not closed.
 */

export type PeriodCloseOutcome =
  | { readonly kind: "recorded"; readonly period: BillingPeriod; readonly lines: readonly UsageLedgerRow[] }
  | { readonly kind: "skipped"; readonly reason: "plan" | "no_closed_period" | "too_many_rows" | "failed" };

export interface PeriodCloseDeps {
  readonly sms: SmsStore;
  readonly calls: Pick<CallTrackingStore, "calls" | "allNumbers">;
  readonly live: boolean;
  /**
   * When each extra location was on the Command subscription (#71). Required,
   * so a caller cannot forget the pooled allowance and overbill. A throw
   * records nothing.
   */
  readonly extraLocations: (slug: string) => Promise<readonly ExtraLocationInterval[]>;
  readonly now?: () => Date;
}

/** The period before the one `now` is in, or null when the subscription had not started. */
export function closedPeriod(sub: Pick<SubscriptionRecord, "billingAnchorDay" | "startedAt">, now: Date): BillingPeriod | null {
  const startedAt = sub.startedAt ? Date.parse(sub.startedAt) : Number.NaN;
  if (Number.isNaN(startedAt)) return null;
  const previous = billingPeriod(sub, new Date(billingPeriod(sub, now).startAt.getTime() - 1));
  return previous.endAt.getTime() > startedAt ? previous : null;
}

/** A capped, newest-first read is complete for the period only if it reaches back past its start. */
function cutShort(oldestAt: string | undefined, rows: number, max: number, period: BillingPeriod): boolean {
  return rows >= max && oldestAt !== undefined && oldestAt >= period.startAt.toISOString();
}

export async function closePeriodOverage(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier" | "billingAnchorDay" | "startedAt">,
  deps: PeriodCloseDeps,
): Promise<PeriodCloseOutcome> {
  if (!smsAllows(subscription, deps.live)) return { kind: "skipped", reason: "plan" };
  const now = (deps.now ?? (() => new Date()))();
  const period = closedPeriod(subscription, now);
  if (!period) return { kind: "skipped", reason: "no_closed_period" };
  try {
    const [messages, calls, numbers, intervals] = await Promise.all([
      deps.sms.messages(slug),
      deps.calls.calls(slug),
      deps.calls.allNumbers(slug),
      subscription.tier === "command" ? deps.extraLocations(slug) : Promise.resolve([]),
    ]);
    if (cutShort(messages.at(-1)?.at, messages.length, SMS_READ_MAX, period) || cutShort(calls.at(-1)?.startedAt, calls.length, CALL_READ_MAX, period)) {
      return { kind: "skipped", reason: "too_many_rows" };
    }
    const extra = extraAllowanceForPeriod(intervals, { start: period.startAt, end: period.endAt });
    const usage = periodUsage(period, messages, calls);
    const locations = intervals.filter((i) => i.from < period.endAt && (i.to === null || i.to > period.startAt)).length;
    const lines = await recordPeriodOverage(
      slug,
      {
        tier: subscription.tier,
        period,
        usage: { ...usage, numbers: peakNumbers(period, numbers) },
        extra: { texts: extra.texts, callMinutes: extra.callMinutes, numbers: locations * EXTRA_LOCATION_ALLOWANCE.trackingNumbers },
        at: now,
      },
      deps.sms,
    );
    return { kind: "recorded", period, lines };
  } catch {
    // Lines already written stay; a rerun writes the rest, once each.
    return { kind: "skipped", reason: "failed" };
  }
}
