import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { leadFormConfig, type LeadEnv } from "./config";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { hasDeliveryMethods, leadStore, type LeadStore } from "./store";

/**
 * The honest count (ADR-0028 decision 8; compliance ll1, Part 1, the count's
 * definition, a condition of V5-P8, P9 and Q2):
 *   - stored requests, received since the site was published, minus those the
 *     owner marked as not a request;
 *   - every stored request is one that was emailed or queued to email (a
 *     form is live only with a sender configured), and a bot-trap failure is
 *     never stored (`handler.ts`);
 *   - by week, cut at Monday 00:00 in the business's own time zone (ll3b
 *     LC-K2 as amended by the row 20 ruling, issue #35: `ownerTimeZone` from
 *     its state, Eastern when unknown, daylight saving included), newest
 *     first, weeks with zero shown.
 * No benchmark, trend, value or comparison. /ops gets counts only.
 */

export interface WeekCount {
  /** The Monday the week starts, `YYYY-MM-DD`, in the business's own zone. */
  readonly weekStart: string;
  readonly count: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const OWNER_WEEKS_SHOWN = 8;

/**
 * The zone a week is cut in when the caller has no business zone: Eastern,
 * the same fallback `ownerTimeZone` uses for an unknown state (ADR-0033).
 *
 * The owner's weeks are cut in the business's own zone (ll3b LC-K2 as amended
 * by Brendan's row 20 ruling on issue #35, Oct 17, 2026: CustomerReady serves
 * businesses nationwide, so Monday 00:00 is the business's local midnight,
 * not Eastern's). Callers pass `ownerTimeZone(facts.region)`.
 */
export const LEAD_WEEK_FALLBACK_TIME_ZONE = ownerTimeZone(null);

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FORMATS = new Map<string, Intl.DateTimeFormat>();

function format(timeZone: string): Intl.DateTimeFormat {
  let f = FORMATS.get(timeZone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
      hourCycle: "h23",
    });
    FORMATS.set(timeZone, f);
  }
  return f;
}

function zoned(at: Date, timeZone: string): { y: number; m: number; d: number; h: number; mi: number; s: number; weekday: number } {
  const parts = Object.fromEntries(format(timeZone).formatToParts(at).map((p) => [p.type, p.value]));
  return {
    y: Number(parts.year),
    m: Number(parts.month),
    d: Number(parts.day),
    h: Number(parts.hour),
    mi: Number(parts.minute),
    s: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ""),
  };
}

/** The zone's offset from UTC at an instant, in ms (negative west of Greenwich). */
function offsetMs(at: Date, timeZone: string): number {
  const z = zoned(at, timeZone);
  return Date.UTC(z.y, z.m - 1, z.d, z.h, z.mi, z.s) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant the week containing `at` began: Monday 00:00 in `timeZone` (Eastern when not given). */
export function weekStart(at: Date, timeZone: string = LEAD_WEEK_FALLBACK_TIME_ZONE): Date {
  const z = zoned(at, timeZone);
  const sinceMonday = (z.weekday + 6) % 7;
  const localMidnight = Date.UTC(z.y, z.m - 1, z.d - sinceMonday);
  let guess = localMidnight - offsetMs(new Date(localMidnight), timeZone);
  guess = localMidnight - offsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

/** The calendar date of an instant in `timeZone`, `YYYY-MM-DD`. */
function localDate(at: Date, timeZone: string): string {
  const z = zoned(at, timeZone);
  return `${z.y}-${String(z.m).padStart(2, "0")}-${String(z.d).padStart(2, "0")}`;
}

/** Shown on /account only with the switch on (the code constant included, LL2-S1) and a published site. */
export function ownerLeadCountVisible(sub: Pick<SubscriptionRecord, "publishedAt">, env: LeadEnv = process.env, captureLive?: boolean): boolean {
  const config = captureLive === undefined ? leadFormConfig(env) : leadFormConfig(env, captureLive);
  return config.enabled && sub.publishedAt !== null;
}

/**
 * This tenant's weeks, newest first, from the week of publish to this week,
 * at most `weeks` of them, cut in `timeZone` (the business's own,
 * `ownerTimeZone(facts.region)`; Eastern when not given). `[]` before publish;
 * null when there is no store.
 */
export async function ownerWeeklyCounts(
  slug: string,
  opts: { publishedAt: string | null; now: Date; store?: LeadStore | null; weeks?: number; timeZone?: string },
): Promise<WeekCount[] | null> {
  const store = opts.store === undefined ? leadStore() : opts.store;
  if (store === null) return null;
  if (opts.publishedAt === null) return [];
  const zone = opts.timeZone ?? LEAD_WEEK_FALLBACK_TIME_ZONE;
  const published = new Date(opts.publishedAt);
  const firstWeek = weekStart(published, zone).getTime();
  const out: WeekCount[] = [];
  let to = weekStart(new Date(weekStart(opts.now, zone).getTime() + 7.5 * DAY_MS), zone);
  for (let start = weekStart(opts.now, zone); start.getTime() >= firstWeek && out.length < (opts.weeks ?? OWNER_WEEKS_SHOWN); ) {
    const from = new Date(Math.max(start.getTime(), published.getTime()));
    out.push({ weekStart: localDate(start, zone), count: await store.countForTenant(slug, { from, to }) });
    to = start;
    start = weekStart(new Date(start.getTime() - 12 * 60 * 60 * 1000), zone);
  }
  return out;
}

export interface OpsLeadView {
  readonly enabled: boolean;
  readonly counts: { stored: number; unnotified: number; pastPurge: number } | null;
  /** LF3: requests not yet emailed, count and the oldest one's age, never a detail. Null with no delivery store. */
  readonly unnotified: { count: number; oldestAgeMinutes: number | null } | null;
}

/** /ops: counts only, or null when there is no store. Never throws. */
export async function opsLeadCounts(store: LeadStore | null, now: Date): Promise<OpsLeadView["counts"]> {
  if (store === null) return null;
  try {
    return await store.opsCounts(now);
  } catch {
    return null;
  }
}

/** /ops: unnotified requests by count and the oldest one's age in minutes, or null. Never throws. */
export async function opsUnnotified(store: LeadStore | null, now: Date): Promise<OpsLeadView["unnotified"]> {
  if (store === null || !hasDeliveryMethods(store)) return null;
  try {
    const s = await store.unnotifiedSummary();
    const oldest = s.oldestReceivedAt === null ? null : Math.max(0, Math.floor((now.getTime() - Date.parse(s.oldestReceivedAt)) / 60_000));
    return { count: s.count, oldestAgeMinutes: oldest };
  } catch {
    return null;
  }
}

/** What the /ops overview shows. */
export async function loadOpsLeadView(now: Date = new Date(), env: LeadEnv = process.env): Promise<OpsLeadView> {
  const store = leadStore();
  return { enabled: leadFormConfig(env).enabled, counts: await opsLeadCounts(store, now), unnotified: await opsUnnotified(store, now) };
}
