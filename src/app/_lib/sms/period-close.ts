import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { EXTRA_LOCATION_ALLOWANCE, extraAllowanceForPeriod, type ExtraLocationInterval } from "@/lib/locations";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import { CALL_READ_MAX } from "@/lib/providers/db/call-tracking";
import { SMS_READ_MAX, type SmsStore, type UsageLedgerRow } from "@/lib/providers/db/sms";
import { numbersOverPlan, planSegments, proratedAllowance, type PlanChange } from "./plan-periods";
import { billingPeriod, periodUsage, recordPeriodOverage, type BillingPeriod } from "./usage";

/**
 * Issue #12: record what a billing period went over its allowance. Ledger
 * rows only: no Stripe or Twilio call. `period-close-due.ts` runs it daily.
 *
 * A ledger line is written once and never corrected, so anything that cannot
 * be counted in full records nothing.
 *
 * The plan is read from the record of plan changes, part by part (#62,
 * `plan-periods.ts`), never from the tier on the subscription now.
 *
 * Tracking numbers are the most held at once over what the plan included then.
 * Every extra location on the plan at any time in the period includes its
 * number for that period, so removing one never bills the number it had.
 *
 * A cancelled tenant's last period stops at the cancel time: only usage up to
 * then counts, against the whole period's allowance, since a cancel refunds
 * nothing.
 */

export type PeriodCloseOutcome =
  | { readonly kind: "recorded"; readonly period: BillingPeriod; readonly lines: readonly UsageLedgerRow[] }
  | { readonly kind: "skipped"; readonly reason: "plan" | "no_closed_period" | "no_plan_history" | "too_many_rows" | "failed" };

export interface PeriodCloseDeps {
  readonly sms: SmsStore;
  readonly calls: Pick<CallTrackingStore, "calls" | "allNumbers">;
  readonly live: boolean;
  /** The tenant's recorded plan changes, the first checkout included. A throw records nothing. */
  readonly planChanges: (slug: string) => Promise<readonly PlanChange[]>;
  /**
   * When each extra location was on the Command subscription (#71). Required,
   * so a caller cannot forget the pooled allowance and overbill. A throw
   * records nothing.
   */
  readonly extraLocations: (slug: string) => Promise<readonly ExtraLocationInterval[]>;
  readonly now?: () => Date;
  /** Default SMS_PICTURE_COUNTING_LIVE. */
  readonly countPictures?: boolean;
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

/** One period, counted up to `until`. Reads and writes; the caller has checked the flag and the state. */
async function closeOne(slug: string, period: BillingPeriod, startedAt: Date, until: Date, now: Date, deps: PeriodCloseDeps): Promise<PeriodCloseOutcome> {
  try {
    const changes = await deps.planChanges(slug);
    // A change after the cancel is not a plan the tenant held.
    const segments = planSegments(
      changes.filter((c) => !(Date.parse(c.at) >= until.getTime())),
      period,
      startedAt,
    );
    if (!segments) return { kind: "skipped", reason: "no_plan_history" };
    // Foundation has no texting or call tracking.
    if (segments.every((s) => s.tier === "foundation")) return { kind: "skipped", reason: "plan" };
    const [messages, calls, numbers, intervals] = await Promise.all([
      deps.sms.messages(slug),
      deps.calls.calls(slug),
      deps.calls.allNumbers(slug),
      segments.some((s) => s.tier === "command") ? deps.extraLocations(slug) : Promise.resolve([]),
    ]);
    if (cutShort(messages.at(-1)?.at, messages.length, SMS_READ_MAX, period) || cutShort(calls.at(-1)?.startedAt, calls.length, CALL_READ_MAX, period)) {
      return { kind: "skipped", reason: "too_many_rows" };
    }
    // A location removed as the plan was cancelled keeps its share: it was paid for.
    const held = intervals.map((i) => (i.to && i.to >= until && until < period.endAt ? { from: i.from, to: null } : i));
    const extra = extraAllowanceForPeriod(held, { start: period.startAt, end: period.endAt });
    const plan = proratedAllowance(segments, period);
    const usage = periodUsage({ ...period, endAt: until }, messages, calls, deps.countPictures);
    const locations = held.filter((i) => i.from < until && (i.to === null || i.to > period.startAt)).length;
    const lines = await recordPeriodOverage(
      slug,
      {
        // The plan's included numbers are already taken off `numbers`, moment by moment.
        tier: { texts: plan.texts, callMinutes: plan.callMinutes, numbers: 0 },
        period,
        usage: { ...usage, numbers: numbersOverPlan(segments, numbers, until) },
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

/** The last closed period of a running plan. */
export async function closePeriodOverage(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "billingAnchorDay" | "startedAt">,
  deps: PeriodCloseDeps,
): Promise<PeriodCloseOutcome> {
  if (!deps.live || (subscription.state !== "active" && subscription.state !== "past_due")) return { kind: "skipped", reason: "plan" };
  const now = (deps.now ?? (() => new Date()))();
  const period = closedPeriod(subscription, now);
  if (!period || !subscription.startedAt) return { kind: "skipped", reason: "no_closed_period" };
  return closeOne(slug, period, new Date(subscription.startedAt), period.endAt, now, deps);
}

/**
 * A cancelled tenant: the period the cancel fell in, closed at the cancel
 * time, and the one before it, which `closePeriodOverage` can no longer reach
 * (periods start at UTC midnight, so a cancel at Stripe's period end lands
 * just inside the next one). Oldest first; each is written once.
 */
export async function closeCancelledOverage(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "billingAnchorDay" | "startedAt" | "canceledAt">,
  deps: PeriodCloseDeps,
): Promise<PeriodCloseOutcome[]> {
  if (!deps.live || subscription.state !== "canceled") return [{ kind: "skipped", reason: "plan" }];
  const now = (deps.now ?? (() => new Date()))();
  const canceledAt = Date.parse(subscription.canceledAt ?? "");
  const startedAt = Date.parse(subscription.startedAt ?? "");
  if (!(canceledAt <= now.getTime()) || !(startedAt < canceledAt)) return [{ kind: "skipped", reason: "no_closed_period" }];
  const last = billingPeriod(subscription, new Date(canceledAt - 1));
  const before = closedPeriod(subscription, last.startAt);
  const out: PeriodCloseOutcome[] = [];
  if (before) out.push(await closeOne(slug, before, new Date(startedAt), before.endAt, now, deps));
  out.push(await closeOne(slug, last, new Date(startedAt), new Date(Math.min(canceledAt, last.endAt.getTime())), now, deps));
  return out;
}
