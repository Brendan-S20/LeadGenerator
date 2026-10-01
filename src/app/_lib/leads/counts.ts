import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { leadFormConfig, type LeadEnv } from "./config";
import { leadStore, type LeadStore } from "./store";

/**
 * The honest count (ADR-0028 decision 8; compliance ll1, Part 1, the count's
 * definition, a condition of V5-P8, P9 and Q2):
 *   - stored requests, received since the site was published, minus those the
 *     owner marked as not a request;
 *   - every stored request is one that was emailed or queued to email (a
 *     form is live only with a sender configured), and a bot-trap failure is
 *     never stored (`handler.ts`);
 *   - by week, Monday 00:00 UTC, newest first, weeks with zero shown.
 * No benchmark, trend, value or comparison. /ops gets counts only.
 */

export interface WeekCount {
  /** The Monday the week starts, `YYYY-MM-DD`, UTC. */
  readonly weekStart: string;
  readonly count: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const OWNER_WEEKS_SHOWN = 8;

export function weekStartUtc(d: Date): Date {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - sinceMonday * DAY_MS);
}

/** Shown on /account only with the switch on and a published site. */
export function ownerLeadCountVisible(sub: Pick<SubscriptionRecord, "publishedAt">, env: LeadEnv = process.env): boolean {
  return leadFormConfig(env).enabled && sub.publishedAt !== null;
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
  const firstWeek = weekStartUtc(published).getTime();
  const out: WeekCount[] = [];
  for (let start = weekStartUtc(opts.now).getTime(); start >= firstWeek && out.length < (opts.weeks ?? OWNER_WEEKS_SHOWN); start -= 7 * DAY_MS) {
    const from = new Date(Math.max(start, published.getTime()));
    const to = new Date(start + 7 * DAY_MS);
    out.push({ weekStart: new Date(start).toISOString().slice(0, 10), count: await store.countForTenant(slug, { from, to }) });
  }
  return out;
}

export interface OpsLeadView {
  readonly enabled: boolean;
  readonly counts: { stored: number; unnotified: number; pastPurge: number } | null;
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

/** What the /ops overview shows. */
export async function loadOpsLeadView(now: Date = new Date(), env: LeadEnv = process.env): Promise<OpsLeadView> {
  return { enabled: leadFormConfig(env).enabled, counts: await opsLeadCounts(leadStore(), now) };
}
