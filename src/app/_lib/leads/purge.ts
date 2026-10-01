import { loadEndedSubscriptions } from "@/app/_lib/ops/ended-subscriptions";
import { leadStore, type LeadStore } from "./store";

/**
 * Retention (ADR-0028 decision 5; compliance ll1 Part 2, retention): a request
 * is deleted 180 days after receipt, or 30 days after the subscription ends,
 * whichever is first. The daily cron (`/api/cron/leads-purge`, CRON_SECRET)
 * runs this:
 *   1. for every ended subscription, pull its rows' purge_after to 30 days
 *      after the end, where that is earlier (0025's trigger refuses later);
 *   2. delete every row at or past purge_after;
 *   3. re-count rows past purge_after. Any left, or any step failing, reaches
 *      the operator (E5's pattern) with counts only.
 *
 * No store means nothing can have been stored (`store.ts`), so the run is a
 * clean no-op, not a failure.
 *
 *   JOIN POINT (OPEN): the alert. The operator-alert kinds live in
 *   `src/lib/providers/email/templates.ts` (integrations-engineer), and none
 *   carries a lead-purge failure yet. Until one does, `alert` is null: the
 *   run still answers 500 so the cron log marks it, and /ops shows the
 *   past-purge count.
 */

export const LEAD_RETENTION_DAYS = 180;
export const LEAD_RETENTION_AFTER_END_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface LeadPurgeCounts {
  readonly failed: boolean;
  readonly pastPurge: number | null;
  readonly checkedAt: Date;
}

export type LeadPurgeOutcome =
  | { readonly status: "no_store" }
  | { readonly status: "purged"; readonly deleted: number; readonly shortened: number; readonly pastPurge: 0 }
  | { readonly status: "rows_past_purge"; readonly deleted: number; readonly shortened: number; readonly pastPurge: number; readonly alerted: boolean }
  | { readonly status: "failed"; readonly error: string; readonly alerted: boolean };

export interface LeadPurgeDeps {
  readonly store: LeadStore | null;
  now(): Date;
  /** Subscriptions that have ended, with when. */
  ended(): Promise<ReadonlyArray<{ slug: string; endedAt: Date }>>;
  /** Sends the counts-only alert; null until the alert kind exists. Returns whether it sent. */
  readonly alert?: ((counts: LeadPurgeCounts) => Promise<boolean>) | null;
}

export function defaultLeadPurgeDeps(): LeadPurgeDeps {
  return {
    store: leadStore(),
    now: () => new Date(),
    ended: () => loadEndedSubscriptions(),
    alert: null,
  };
}

async function alertOf(deps: LeadPurgeDeps, counts: LeadPurgeCounts): Promise<boolean> {
  if (!deps.alert) return false;
  try {
    return await deps.alert(counts);
  } catch {
    return false;
  }
}

export async function runLeadPurge(deps: LeadPurgeDeps): Promise<LeadPurgeOutcome> {
  const store = deps.store;
  if (store === null) return { status: "no_store" };
  const now = deps.now();
  let deleted: number;
  let shortened = 0;
  try {
    for (const { slug, endedAt } of await deps.ended()) {
      shortened += await store.shortenRetention(slug, new Date(endedAt.getTime() + LEAD_RETENTION_AFTER_END_DAYS * DAY_MS));
    }
    deleted = await store.deleteExpired(now);
  } catch (error) {
    const alerted = await alertOf(deps, { failed: true, pastPurge: null, checkedAt: now });
    return { status: "failed", error: error instanceof Error ? error.name : "unknown", alerted };
  }
  let pastPurge: number;
  try {
    pastPurge = (await store.opsCounts(now)).pastPurge;
  } catch (error) {
    const alerted = await alertOf(deps, { failed: true, pastPurge: null, checkedAt: now });
    return { status: "failed", error: error instanceof Error ? error.name : "unknown", alerted };
  }
  if (pastPurge > 0) {
    const alerted = await alertOf(deps, { failed: false, pastPurge, checkedAt: now });
    return { status: "rows_past_purge", deleted, shortened, pastPurge, alerted };
  }
  return { status: "purged", deleted, shortened, pastPurge: 0 };
}
