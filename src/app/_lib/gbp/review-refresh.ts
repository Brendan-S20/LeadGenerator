import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { isHealthPack } from "@/app/_lib/review-replies/drafts";
import { loadProspectVertical } from "@/app/_lib/sites/store";
import type { GbpProvider } from "@/lib/providers/types";
import { GBP_ENABLED } from "./flag";
import type { GbpConnection, GbpStore } from "./store";
import { syncReviews } from "./sync";
import { appGbpStore, liveManagerAdapters } from "./wiring";

/**
 * Issue #64, slice 64-C: the daily review sync for Growth. The site reads its
 * Google reviews from the cache (`live-proof.ts`) and the cache is purged at
 * 29 days, so without a scheduled sync a connected Growth site never shows a
 * review. Command is synced by the review-drafts batch (#69), which lists
 * Command only, so the two never sync the same tenant.
 *
 * Fails closed: `GBP_ENABLED` first (off answers before a store, a tenant or
 * Google is touched), then per tenant an active or past-due Growth plan and a
 * pack that is not a health pack. `syncReviews` checks the connection and the
 * `site_reviews` grant itself. It reads from Google and writes only our cache;
 * it sends no email. `enabled` is for tests only.
 *
 * Time budget: no sync starts after `REVIEW_SYNC_BUDGET_MS`, so the run ends
 * and reports inside the route's `maxDuration`. The longest-unsynced go first,
 * so a connection left over (`deferred`) is near the front of the next run.
 */

/** Leaves a minute of the route's 300 seconds for the last sync and the answer. */
export const REVIEW_SYNC_BUDGET_MS = 240_000;

export interface GrowthReviewSyncDeps {
  /** Tests only. Falls back to `GBP_ENABLED`. */
  readonly enabled?: boolean;
  readonly store: () => GbpStore | null;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  readonly packOf: (slug: string) => Promise<string | null>;
  /** Built only after the flag check, and only when there is a connection to sync. */
  readonly gbp: () => GbpProvider;
  readonly now?: () => Date;
  /** Tests only. Elapsed time for the budget, in milliseconds. */
  readonly clock?: () => number;
}

export type GrowthReviewSyncOutcome =
  | { readonly status: "off" }
  | { readonly status: "no_store" }
  | { readonly status: "ran"; readonly connections: number; readonly synced: number; readonly refused: number; readonly failed: number; readonly deferred: number };

export function defaultGrowthReviewSyncDeps(): GrowthReviewSyncDeps {
  return {
    store: () => appGbpStore(),
    subscription: (slug) => loadSubscription(slug),
    packOf: (slug) => loadProspectVertical(slug),
    gbp: () => liveManagerAdapters().gbp,
  };
}

export async function runGrowthReviewSync(deps: GrowthReviewSyncDeps): Promise<GrowthReviewSyncOutcome> {
  const on = deps.enabled ?? GBP_ENABLED;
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
  const due: GbpConnection[] = [];
  const slugs = new Set((await store.invites()).filter((i) => i.state === "accepted").map((i) => i.tenantSlug));
  for (const slug of slugs) {
    try {
      const { state, tier } = await deps.subscription(slug);
      if (tier !== "growth" || (state !== "active" && state !== "past_due")) continue;
      if (isHealthPack(await deps.packOf(slug))) continue;
      for (const connection of await store.connections(slug)) {
        if (!connection.revokedAt) due.push(connection);
      }
    } catch {
      // One tenant's plan or pack read failing never stops the rest.
      failed++;
    }
  }
  // Never synced (or purged) first, then oldest cache first.
  const age = (c: GbpConnection) => c.snapshotFetchedAt?.getTime() ?? 0;
  for (const connection of due.sort((a, b) => age(a) - age(b))) {
    connections++;
    if (clock() - started >= REVIEW_SYNC_BUDGET_MS) {
      deferred++;
      continue;
    }
    try {
      gbp ??= deps.gbp();
      const result = await syncReviews(connection, { enabled: on, store, gbp, now: deps.now });
      if (result.status === "synced") synced++;
      else refused++;
    } catch {
      failed++;
    }
  }
  return { status: "ran", connections, synced, refused, failed, deferred };
}
