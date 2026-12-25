import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { siteReviewsRefused } from "./health";
import { planGetsReviewRefresh } from "./plan";
import { loadProspectVertical } from "@/app/_lib/sites/store";
import type { GbpProvider } from "@/lib/providers/types";
import type { GbpConnection, GbpStore } from "./store";
import { syncReviews } from "./sync";
import { appGbpStore, liveManagerAdapters } from "./wiring";
import { gbpAnyOn, gbpOn } from "@/app/_lib/test-site/switch";

/**
 * Issue #64, slice 64-C: the daily review sync for Growth. The site reads its
 * Google reviews from the cache (`live-proof.ts`) and the cache is purged at
 * 29 days, so without a scheduled sync a connected Growth site never shows a
 * review. Command is synced by the review-drafts batch (#69), which lists
 * Command only, so the two never sync the same tenant.
 *
 * Fails closed: `GBP_ENABLED` first (off answers before a store, a tenant or
 * Google is touched), then per tenant an active or past-due Growth plan and a
 * pack that is not a health pack. A connected customer on any plan with no
 * business type set is reported to ops and counted (`noType`). `syncReviews` checks the connection and the
 * `site_reviews` grant itself. It reads from Google and writes only our cache;
 * it sends no email. `enabled` is for tests only.
 *
 * Time budget: no sync starts after `REVIEW_SYNC_BUDGET_MS`, so the run ends
 * and reports inside the route's `maxDuration`. The longest-unsynced go first,
 * so a connection left over (`deferred`) is near the front of the next run.
 *
 * Back-off (#658): a profile that times out every time is never synced, so it
 * would sort first on every run. A connection with no sync for
 * `REVIEW_OVERDUE_MS` is overdue: the overdue ones share
 * `REVIEW_OVERDUE_BUDGET_MS` at the start of the run, then wait until every
 * other connection has had its turn. Their order moves on by one each day, so
 * a healthy one caught behind them gets to the front. All of this is read from
 * the connection itself; nothing new is stored.
 */

/** Leaves a minute of the route's 300 seconds for the last sync and the answer. */
export const REVIEW_SYNC_BUDGET_MS = 240_000;

/** Two daily runs without a sync. A connection never synced counts from when it was granted. */
export const REVIEW_OVERDUE_MS = 48 * 3_600_000;

/** The most that overdue connections may take before the others have run. */
export const REVIEW_OVERDUE_BUDGET_MS = 60_000;

export interface GrowthReviewSyncDeps {
  /** Tests only. Falls back to `GBP_ENABLED`. */
  readonly enabled?: boolean;
  readonly store: () => GbpStore | null;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  readonly packOf: (slug: string) => Promise<string | null>;
  /** Built only after the flag check, and only when there is a connection to sync. */
  readonly gbp: () => GbpProvider;
  readonly now?: () => Date;
  /** Ops line, identifiers only. */
  readonly alert?: (line: Record<string, string>) => void;
  /** Tests only. Elapsed time for the budget, in milliseconds. */
  readonly clock?: () => number;
}

export type GrowthReviewSyncOutcome =
  | { readonly status: "off" }
  | { readonly status: "no_store" }
  | { readonly status: "ran"; readonly connections: number; readonly synced: number; readonly refused: number; readonly failed: number; readonly deferred: number; readonly noType?: number };

export function defaultGrowthReviewSyncDeps(): GrowthReviewSyncDeps {
  return {
    store: () => appGbpStore(),
    subscription: (slug) => loadSubscription(slug),
    packOf: (slug) => loadProspectVertical(slug),
    gbp: () => liveManagerAdapters().gbp,
  };
}

export async function runGrowthReviewSync(deps: GrowthReviewSyncDeps): Promise<GrowthReviewSyncOutcome> {
  const on = deps.enabled ?? gbpAnyOn();
  if (!on) return { status: "off" };
  const store = deps.store();
  if (!store) return { status: "no_store" };
  const clock = deps.clock ?? Date.now;
  const started = clock();
  let gbp: GbpProvider | null = null;
  let connections = 0;
  let synced = 0;
  let refused = 0;
  let failed = 0;
  let deferred = 0;
  let noType = 0;
  const alert = deps.alert ?? ((line: Record<string, string>) => console.error(JSON.stringify(line)));
  const due: GbpConnection[] = [];
  const slugs = new Set((await store.invites()).filter((i) => i.state === "accepted").map((i) => i.tenantSlug));
  for (const slug of slugs) {
    if (!(deps.enabled ?? gbpOn(slug))) continue;
    try {
      // Any plan: with no type set, reviews and replies are refused, and only ops can set it.
      if (!(await deps.packOf(slug)) && (await store.connections(slug)).some((c) => !c.revokedAt)) {
        noType++;
        alert({ event: "gbp.review_sync.no_business_type", tenant: slug });
        continue;
      }
      const subscription = await deps.subscription(slug);
      // Command is refreshed by the review-drafts batch.
      if (subscription.tier !== "growth" || !planGetsReviewRefresh(subscription)) continue;
      if (await siteReviewsRefused(slug, deps.packOf)) continue;
      for (const connection of await store.connections(slug)) {
        if (!connection.revokedAt) due.push(connection);
      }
    } catch {
      // One tenant's plan or pack read failing never stops the rest.
      failed++;
    }
  }
  const now = (deps.now?.() ?? new Date()).getTime();
  const overdue = (c: GbpConnection) => now - (c.snapshotFetchedAt ?? c.grantedAt).getTime() > REVIEW_OVERDUE_MS;
  // Never synced (or purged) first, then oldest cache first.
  const age = (c: GbpConnection) => c.snapshotFetchedAt?.getTime() ?? 0;
  const onTime = due.filter((c) => !overdue(c)).sort((a, b) => age(a) - age(b));
  const late = due.filter(overdue).sort((a, b) => a.id.localeCompare(b.id));
  const first = late.length ? Math.floor(now / 86_400_000) % late.length : 0;
  const queue = [...late.slice(first), ...late.slice(0, first), ...onTime].map((connection) => ({ connection, late: overdue(connection) }));
  let lateSpent = 0;
  // `queue` grows while it is walked: a postponed connection goes to the back once.
  for (const item of queue) {
    const { connection } = item;
    if (item.late && lateSpent >= REVIEW_OVERDUE_BUDGET_MS) {
      queue.push({ connection, late: false });
      continue;
    }
    connections++;
    if (clock() - started >= REVIEW_SYNC_BUDGET_MS) {
      deferred++;
      continue;
    }
    const began = clock();
    try {
      gbp ??= deps.gbp();
      const result = await syncReviews(connection, { enabled: on, store, gbp, now: deps.now });
      if (result.status === "synced") synced++;
      else refused++;
    } catch {
      failed++;
    }
    if (item.late) lateSpent += clock() - began;
  }
  return { status: "ran", connections, synced, refused, failed, deferred, ...(noType ? { noType } : {}) };
}
