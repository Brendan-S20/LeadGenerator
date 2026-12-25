import { loadEndedSubscriptions } from "@/app/_lib/ops/ended-subscriptions";
import { BUYER_RETENTION_AFTER_PLAN_END_DAYS, type ShopOrderStore } from "@/lib/providers/db/shop-orders";
import { appStandingOrderStore } from "./orders-wiring";

/**
 * The buyer-detail scrub (compliance ruling 2026-11-12, issue #177, S1 to
 * S3). The daily cron (`/api/cron/shop-buyer-scrub`, CRON_SECRET) runs this
 * whatever SHOP_ENABLED says:
 *   1. for every ended plan, pull its orders' `buyer_purge_after` to 30 days
 *      after the end, where that is earlier (0066's trigger refuses later);
 *   2. scrub every unscrubbed order at or past `buyer_purge_after`;
 *   3. re-count rows past their date. Any more than `SCRUB_GRACE_DAYS` past
 *      it, or any step failing, is a 500, which `withCronAlert` turns into
 *      the operator's production_error alert (E5's pattern, counts only).
 *
 * No store means nothing can have been stored, so the run is a clean no-op.
 * In postgres mode there is always a store, so migration 0066 has to be
 * applied: without its tables the run fails and alerts.
 */

/** S2: rows past their date by more than this are a failure, not a backlog. */
export const SCRUB_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export type BuyerScrubOutcome =
  | { readonly status: "no_store" }
  | { readonly status: "scrubbed"; readonly scrubbed: number; readonly shortened: number; readonly pastPurge: number; readonly overdue: 0 }
  | { readonly status: "rows_overdue"; readonly scrubbed: number; readonly shortened: number; readonly pastPurge: number; readonly overdue: number }
  | { readonly status: "failed"; readonly error: string };

export interface BuyerScrubDeps {
  readonly store: ShopOrderStore | null;
  now(): Date;
  /** Plans that have ended, with when. */
  ended(): Promise<ReadonlyArray<{ slug: string; endedAt: Date }>>;
}

export function defaultBuyerScrubDeps(): BuyerScrubDeps {
  return { store: appStandingOrderStore(), now: () => new Date(), ended: () => loadEndedSubscriptions() };
}

export async function runBuyerScrub(deps: BuyerScrubDeps): Promise<BuyerScrubOutcome> {
  const store = deps.store;
  if (store === null) return { status: "no_store" };
  const now = deps.now();
  let shortened = 0;
  let scrubbed: number;
  let counts: { pastPurge: number; overdue: number };
  try {
    for (const { slug, endedAt } of await deps.ended()) {
      shortened += await store.shortenBuyerRetention(slug, new Date(endedAt.getTime() + BUYER_RETENTION_AFTER_PLAN_END_DAYS * DAY_MS));
    }
    scrubbed = await store.scrubExpired(now);
    counts = await store.scrubCounts(now, SCRUB_GRACE_DAYS);
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.name : "unknown" };
  }
  if (counts.overdue > 0) return { status: "rows_overdue", scrubbed, shortened, pastPurge: counts.pastPurge, overdue: counts.overdue };
  return { status: "scrubbed", scrubbed, shortened, pastPurge: counts.pastPurge, overdue: 0 };
}

/**
 * S4: a buyer's deletion request, carried out on the named orders of one
 * tenant now. Counts only come back; the caller journals the count and never
 * the buyer's details.
 */
export async function scrubNamedOrders(slug: string, orderIds: readonly string[], deps: Pick<BuyerScrubDeps, "store" | "now">): Promise<{ readonly status: "no_store" } | { readonly status: "scrubbed"; readonly scrubbed: number }> {
  if (deps.store === null) return { status: "no_store" };
  return { status: "scrubbed", scrubbed: await deps.store.scrubOrders(slug, orderIds, deps.now()) };
}
