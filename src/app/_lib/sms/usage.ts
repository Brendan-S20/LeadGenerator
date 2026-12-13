import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { TierId } from "@/lib/providers/billing";
import type { CallRow, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import type { SmsMessageRow, SmsStore, UsageAlertRow, UsageLedgerRow, UsageResource } from "@/lib/providers/db/sms";
import { ALLOWANCES, LINE_ITEMS, OVERAGE_CENTS, OWNER_ALERT_SHARE, REGISTRATION_CENTS, type Allowance } from "./billing-names";
import { SMS_PICTURE_COUNTING_LIVE } from "./flag";
import type { SmsNotifier } from "./notify";
import { daysBefore, localDay } from "./time";

/**
 * Issue #12: usage per tenant per billing period, the owner's 80% notice,
 * the daily spike alert to support, and the overage and fee records.
 *
 * Nothing here can stop, slow or cap a text or a call. Every check runs
 * after the text is sent and recorded (or the call has ended), never
 * before, and a check that fails is swallowed: the alert is lost, the text
 * is not. There is no hard cap (approved Oct 24 2026).
 */

/**
 * The spike rule, one config value (issue #12: "kept in one config value so
 * they can change without a code rewrite"). A day is a spike when its count
 * is at least `multiplier` times the tenant's own average over the previous
 * `windowDays` days and at least `floor` (so 3 texts after a day of 1 is not
 * a spike). A tenant with fewer than `minHistoryDays` days of history is
 * compared with its plan's daily share of the monthly allowance instead
 * (allowance / 30), since it has no average of its own yet. Days are the
 * business's own local days.
 */
export const SPIKE_ALERT = {
  windowDays: 14,
  multiplier: 3,
  minHistoryDays: 3,
  floor: { texts: 30, call_minutes: 60 },
} as const;

export interface BillingPeriod {
  /** `YYYY-MM-DD`, the period's first day (UTC). The key for owner notices and ledger lines. */
  readonly key: string;
  readonly startAt: Date;
  readonly endAt: Date;
}

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function periodStart(year: number, month: number, anchor: number): Date {
  return new Date(Date.UTC(year, month, Math.min(anchor, daysIn(year, month))));
}

/**
 * The billing period `now` falls in, from the subscription's anchor day
 * (Stripe bills monthly on it). Unused allowance does not carry over: each
 * period counts from zero.
 */
export function billingPeriod(sub: Pick<SubscriptionRecord, "billingAnchorDay" | "startedAt">, now: Date): BillingPeriod {
  const started = sub.startedAt ? new Date(sub.startedAt) : null;
  const anchor = sub.billingAnchorDay ?? (started && !Number.isNaN(started.getTime()) ? started.getUTCDate() : 1);
  let y = now.getUTCFullYear();
  let m = now.getUTCMonth();
  let start = periodStart(y, m, anchor);
  if (start > now) {
    m -= 1;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
    start = periodStart(y, m, anchor);
  }
  const nm = m === 11 ? 0 : m + 1;
  const ny = m === 11 ? y + 1 : y;
  return { key: start.toISOString().slice(0, 10), startAt: start, endAt: periodStart(ny, nm, anchor) };
}

/** Billable minutes of one call: whole minutes, rounded up, of the forwarded leg. */
export function callMinutes(row: Pick<CallRow, "durationSeconds">): number {
  const s = row.durationSeconds;
  return typeof s === "number" && s > 0 ? Math.ceil(s / 60) : 0;
}

/** A usage event: when, and how many units. */
interface Unit {
  readonly at: string;
  readonly n: number;
}

/**
 * Issue #62: a message carrying media, either direction, is one picture
 * message however many files it has. It bills as that, each, with no
 * allowance, and its parts are not also counted as texts.
 */
function isPicture(m: SmsMessageRow, countPictures: boolean): boolean {
  return countPictures && (m.mediaCount ?? 0) > 0;
}

function unitsOf(resource: UsageResource, messages: readonly SmsMessageRow[], calls: readonly CallRow[], countPictures: boolean): Unit[] {
  return resource === "texts" ? messages.filter((m) => !isPicture(m, countPictures)).map((m) => ({ at: m.at, n: m.segments })) : calls.map((c) => ({ at: c.startedAt, n: callMinutes(c) }));
}

function sumIn(units: readonly Unit[], from: Date, to: Date): number {
  const a = from.toISOString();
  const b = to.toISOString();
  let total = 0;
  for (const u of units) if (u.at >= a && u.at < b) total += u.n;
  return total;
}

export function included(tier: TierId | null, resource: UsageResource): number {
  const a: Allowance = ALLOWANCES[tier ?? "foundation"];
  return resource === "texts" ? a.texts : a.callMinutes;
}

export interface PeriodUsage {
  readonly period: BillingPeriod;
  readonly texts: number;
  /** Always 0 while SMS_PICTURE_COUNTING_LIVE is false. */
  readonly pictureMessages: number;
  readonly callMinutes: number;
  readonly recordingMinutes: number;
}

export function periodUsage(period: BillingPeriod, messages: readonly SmsMessageRow[], calls: readonly CallRow[], countPictures: boolean = SMS_PICTURE_COUNTING_LIVE): PeriodUsage {
  return {
    period,
    texts: sumIn(unitsOf("texts", messages, [], countPictures), period.startAt, period.endAt),
    pictureMessages: sumIn(
      messages.filter((m) => isPicture(m, countPictures)).map((m) => ({ at: m.at, n: 1 })),
      period.startAt,
      period.endAt,
    ),
    callMinutes: sumIn(unitsOf("call_minutes", [], calls, countPictures), period.startAt, period.endAt),
    recordingMinutes: sumIn(
      calls.filter((c) => c.recorded).map((c) => ({ at: c.startedAt, n: callMinutes(c) })),
      period.startAt,
      period.endAt,
    ),
  };
}

/**
 * The most tracking numbers the tenant held at the same moment inside the
 * period, released ones included. A number swapped for another counts once:
 * a release and a purchase at the same instant do not overlap. A proposal
 * until Brendan approves the rule (#62).
 */
export function peakNumbers(period: BillingPeriod, numbers: ReadonlyArray<Pick<TrackingNumberRow, "provisionedAt" | "releasedAt">>): number {
  const start = period.startAt.getTime();
  const end = period.endAt.getTime();
  const held = numbers
    .map((n) => ({ from: Math.max(Date.parse(n.provisionedAt), start), to: n.releasedAt === null ? end : Math.min(Date.parse(n.releasedAt), end) }))
    .filter((h) => h.to > h.from);
  // The count only rises when a number starts, so those are the moments to check.
  return held.reduce((peak, at) => Math.max(peak, held.filter((h) => h.from <= at.from && h.to > at.from).length), 0);
}

export interface SpikeVerdict {
  readonly spike: boolean;
  readonly day: string;
  readonly today: number;
  /** The recent daily average, or the plan's daily share for a new tenant. */
  readonly baseline: number;
  readonly historyDays: number;
}

/** The spike rule over one resource's events. Pure; `SPIKE_ALERT` is the only tuning. */
export function spikeVerdict(args: {
  readonly resource: UsageResource;
  readonly units: ReadonlyArray<{ readonly at: string; readonly n: number }>;
  readonly tier: TierId | null;
  readonly now: Date;
  readonly timeZone: string;
  readonly config?: typeof SPIKE_ALERT;
}): SpikeVerdict {
  const cfg = args.config ?? SPIKE_ALERT;
  const day = localDay(args.now, args.timeZone);
  const perDay = new Map<string, number>();
  let first: string | null = null;
  for (const u of args.units) {
    const d = localDay(new Date(u.at), args.timeZone);
    if (d > day) continue;
    perDay.set(d, (perDay.get(d) ?? 0) + u.n);
    if (first === null || d < first) first = d;
  }
  const today = perDay.get(day) ?? 0;
  let historyDays = 0;
  let historyTotal = 0;
  for (let i = 1; i <= cfg.windowDays; i += 1) {
    const d = daysBefore(day, i);
    if (first === null || d < first) break;
    historyDays += 1;
    historyTotal += perDay.get(d) ?? 0;
  }
  const baseline = historyDays >= cfg.minHistoryDays ? historyTotal / historyDays : included(args.tier, args.resource) / 30;
  const spike = today >= cfg.floor[args.resource] && today >= cfg.multiplier * baseline;
  return { spike, day, today, baseline: Math.round(baseline * 100) / 100, historyDays };
}

export interface UsageCheckDeps {
  readonly store: SmsStore;
  readonly calls: (slug: string) => Promise<CallRow[]>;
  readonly notifier: SmsNotifier;
  readonly subscription: Pick<SubscriptionRecord, "tier" | "billingAnchorDay" | "startedAt">;
  readonly timeZone: string;
  readonly now: Date;
  /** Default SMS_PICTURE_COUNTING_LIVE. */
  readonly countPictures?: boolean;
}

export interface UsageCheckResult {
  readonly ownerAlert: UsageAlertRow | null;
  readonly spikeAlert: UsageAlertRow | null;
}

/**
 * After a text or a call: the 80% owner notice (once per resource per
 * period) and the spike alert to support (once per resource per day). Never
 * throws. Returns what it recorded, for tests and logs.
 */
export async function checkUsage(slug: string, resource: UsageResource, deps: UsageCheckDeps): Promise<UsageCheckResult> {
  const none: UsageCheckResult = { ownerAlert: null, spikeAlert: null };
  try {
    const [messages, calls] = await Promise.all([resource === "texts" ? deps.store.messages(slug) : Promise.resolve([]), resource === "call_minutes" ? deps.calls(slug) : Promise.resolve([])]);
    const units = unitsOf(resource, messages, calls, deps.countPictures ?? SMS_PICTURE_COUNTING_LIVE);
    const period = billingPeriod(deps.subscription, deps.now);
    const used = sumIn(units, period.startAt, period.endAt);
    const allowance = included(deps.subscription.tier, resource);

    let ownerAlert: UsageAlertRow | null = null;
    if (allowance > 0 && used >= Math.ceil(allowance * OWNER_ALERT_SHARE)) {
      ownerAlert = await deps.store.recordAlert(slug, { resource, kind: "owner_80", key: period.key, count: used, baseline: allowance, at: deps.now });
      if (ownerAlert) await deps.notifier.ownerUsage({ slug, resource, used, included: allowance }).catch(() => undefined);
    }

    let spikeAlert: UsageAlertRow | null = null;
    const v = spikeVerdict({ resource, units, tier: deps.subscription.tier, now: deps.now, timeZone: deps.timeZone });
    if (v.spike) {
      spikeAlert = await deps.store.recordAlert(slug, { resource, kind: "spike", key: v.day, count: v.today, baseline: v.baseline, at: deps.now });
      if (spikeAlert) await deps.notifier.supportSpike({ slug, resource, day: v.day, count: v.today, average: v.baseline }).catch(() => undefined);
    }
    return { ownerAlert, spikeAlert };
  } catch {
    return none;
  }
}

export interface OverageLine {
  readonly lineItem: string;
  readonly units: number;
  readonly unitCents: number;
  readonly amountCents: number;
}

/** What extra locations (#71) add to the plan's pool for one period. */
export type ExtraAllowance = Pick<Allowance, "texts" | "callMinutes" | "numbers">;

/**
 * What a closed period bills over its allowance, at the approved rates. One
 * line per resource with anything to bill. Picture messages have no
 * allowance: every one counted bills.
 */
export function overageLines(
  /** The plan, or the pool already worked out for a period that changed plans (`plan-periods.ts`). */
  tier: TierId | Allowance | null,
  usage: { readonly texts: number; readonly pictureMessages?: number; readonly callMinutes: number; readonly recordingMinutes: number; readonly numbers: number },
  extra: ExtraAllowance = { texts: 0, callMinutes: 0, numbers: 0 },
): OverageLine[] {
  const plan = typeof tier === "object" && tier !== null ? tier : ALLOWANCES[tier ?? "foundation"];
  const a: Allowance = { texts: plan.texts + extra.texts, callMinutes: plan.callMinutes + extra.callMinutes, numbers: plan.numbers + extra.numbers };
  const line = (lineItem: string, units: number, unitCents: number): OverageLine[] => (units > 0 ? [{ lineItem, units, unitCents, amountCents: units * unitCents }] : []);
  return [
    ...line(LINE_ITEMS.texts, Math.max(0, usage.texts - a.texts), OVERAGE_CENTS.texts),
    ...line(LINE_ITEMS.pictureMessages, Math.max(0, usage.pictureMessages ?? 0), OVERAGE_CENTS.pictureMessages),
    ...line(LINE_ITEMS.callMinutes, Math.max(0, usage.callMinutes - a.callMinutes), OVERAGE_CENTS.callMinutes),
    ...line(LINE_ITEMS.recordingMinutes, Math.max(0, usage.recordingMinutes), OVERAGE_CENTS.recordingMinutes),
    ...line(LINE_ITEMS.extraNumber, Math.max(0, usage.numbers - a.numbers), OVERAGE_CENTS.extraNumber),
  ];
}

/**
 * Records a closed period's overage lines in the ledger, once each. Records
 * only: no Stripe call (#62, approval: billing).
 */
export async function recordPeriodOverage(
  slug: string,
  args: { readonly tier: TierId | Allowance | null; readonly period: BillingPeriod; readonly usage: Parameters<typeof overageLines>[1]; readonly extra?: ExtraAllowance; readonly at: Date },
  store: SmsStore,
): Promise<UsageLedgerRow[]> {
  const out: UsageLedgerRow[] = [];
  for (const l of overageLines(args.tier, args.usage, args.extra)) {
    const kind = l.lineItem === LINE_ITEMS.extraNumber ? "extra_number" : "overage";
    out.push(await store.recordLedger(slug, { kind, periodKey: args.period.key, lineItem: l.lineItem, units: l.units, unitCents: l.unitCents, billable: true, at: args.at }));
  }
  return out;
}

export type RegistrationFee = "brand" | "vetting" | "campaign_monthly_low_volume" | "campaign_monthly_standard" | "resubmit";

/**
 * Records a registration fee at Twilio's cost, as "Text messaging
 * registration". A resubmit is billable only when /ops marked the rejection
 * as the customer's own details; our mistake is recorded and never billed.
 */
export async function recordRegistrationFee(
  slug: string,
  args: { readonly fee: RegistrationFee; readonly period: BillingPeriod; readonly fault?: "ours" | "customer" | null; readonly at: Date; readonly attempt?: number },
  store: SmsStore,
): Promise<UsageLedgerRow> {
  const cents: Record<RegistrationFee, number> = {
    brand: REGISTRATION_CENTS.brand,
    vetting: REGISTRATION_CENTS.vetting,
    campaign_monthly_low_volume: REGISTRATION_CENTS.campaignMonthlyLowVolume,
    campaign_monthly_standard: REGISTRATION_CENTS.campaignMonthlyStandard,
    resubmit: REGISTRATION_CENTS.vetting,
  };
  const kind = args.fee === "resubmit" ? "registration_resubmit" : args.fee.startsWith("campaign_monthly") ? "registration_monthly" : "registration_one_time";
  if (args.fee === "resubmit" && args.fault !== "ours" && args.fault !== "customer") throw new Error("recordRegistrationFee: a resubmit needs the fault set in /ops");
  return store.recordLedger(slug, {
    kind,
    periodKey: args.period.key,
    lineItem: LINE_ITEMS.registration,
    units: 1,
    unitCents: cents[args.fee],
    billable: args.fee !== "resubmit" || args.fault === "customer",
    at: args.at,
    discriminator: `${args.fee}:${args.attempt ?? 1}`,
  });
}
