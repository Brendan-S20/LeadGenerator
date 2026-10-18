import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { leadFormConfig, type LeadEnv } from "./config";
import { hasDeliveryMethods, leadStore, type LeadStore } from "./store";

/**
 * The honest count (ADR-0028 decision 8; compliance ll1, Part 1, the count's
 * definition, a condition of V5-P8, P9 and Q2):
 *   - stored requests, received since the site was published, minus those the
 *     owner marked as not a request;
 *   - every stored request is one that was emailed or queued to email (a
 *     form is live only with a sender configured), and a bot-trap failure is
 *     never stored (`handler.ts`);
 *   - by week, cut at Monday 00:00 US Eastern time (ll3b LC-K2:
 *     LEAD_WEEK_TIME_ZONE, daylight saving included), newest first, weeks
 *     with zero shown.
 * No benchmark, trend, value or comparison. /ops gets counts only.
 */

export interface WeekCount {
  /** The Monday the week starts, `YYYY-MM-DD`, in US Eastern time. */
  readonly weekStart: string;
  readonly count: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const OWNER_WEEKS_SHOWN = 8;

/**
 * The zone the owner's weeks are cut in (ll3b LC-K2: "Weeks are cut on Monday
 * in US Eastern time, and the code states that zone").
 *
 * Left Eastern on purpose (issue #35, ADR-0033). Every other owner facing
 * date reads in the business's own zone, but this cut is pinned by the LC-K2
 * ruling, and lead capture is off, so no owner sees these weeks today. Moving
 * it to `ownerTimeZone(facts.region)` needs a new ruling first; the account
 * page already holds the facts, so the change is a parameter here.
 */
export const LEAD_WEEK_TIME_ZONE = "America/New_York";

const ZONE = new Intl.DateTimeFormat("en-US", {
  timeZone: LEAD_WEEK_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  weekday: "short",
  hourCycle: "h23",
});
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function zoned(at: Date): { y: number; m: number; d: number; h: number; mi: number; s: number; weekday: number } {
  const parts = Object.fromEntries(ZONE.formatToParts(at).map((p) => [p.type, p.value]));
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
function offsetMs(at: Date): number {
  const z = zoned(at);
  return Date.UTC(z.y, z.m - 1, z.d, z.h, z.mi, z.s) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant the US Eastern week containing `at` began: Monday 00:00 in LEAD_WEEK_TIME_ZONE. */
export function weekStartEastern(at: Date): Date {
  const z = zoned(at);
  const sinceMonday = (z.weekday + 6) % 7;
  const localMidnight = Date.UTC(z.y, z.m - 1, z.d - sinceMonday);
  let guess = localMidnight - offsetMs(new Date(localMidnight));
  guess = localMidnight - offsetMs(new Date(guess));
  return new Date(guess);
}

/** The US Eastern calendar date of an instant, `YYYY-MM-DD`. */
function easternDate(at: Date): string {
  const z = zoned(at);
  return `${z.y}-${String(z.m).padStart(2, "0")}-${String(z.d).padStart(2, "0")}`;
}

/** Shown on /account only with the switch on (the code constant included, LL2-S1) and a published site. */
export function ownerLeadCountVisible(sub: Pick<SubscriptionRecord, "publishedAt">, env: LeadEnv = process.env, captureLive?: boolean): boolean {
  const config = captureLive === undefined ? leadFormConfig(env) : leadFormConfig(env, captureLive);
  return config.enabled && sub.publishedAt !== null;
}

/**
 * This tenant's weeks, newest first, from the week of publish to this week,
 * at most `weeks` of them. `[]` before publish; null when there is no store.
 */
export async function ownerWeeklyCounts(
  slug: string,
  opts: { publishedAt: string | null; now: Date; store?: LeadStore | null; weeks?: number },
): Promise<WeekCount[] | null> {
  const store = opts.store === undefined ? leadStore() : opts.store;
  if (store === null) return null;
  if (opts.publishedAt === null) return [];
  const published = new Date(opts.publishedAt);
  const firstWeek = weekStartEastern(published).getTime();
  const out: WeekCount[] = [];
  let to = weekStartEastern(new Date(weekStartEastern(opts.now).getTime() + 7.5 * DAY_MS));
  for (let start = weekStartEastern(opts.now); start.getTime() >= firstWeek && out.length < (opts.weeks ?? OWNER_WEEKS_SHOWN); ) {
    const from = new Date(Math.max(start.getTime(), published.getTime()));
    out.push({ weekStart: easternDate(start), count: await store.countForTenant(slug, { from, to }) });
    to = start;
    start = weekStartEastern(new Date(start.getTime() - 12 * 60 * 60 * 1000));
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
