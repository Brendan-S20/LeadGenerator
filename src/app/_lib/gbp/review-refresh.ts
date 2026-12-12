import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { isHealthPack } from "@/app/_lib/review-replies/drafts";
import { loadProspectVertical } from "@/app/_lib/sites/store";
import type { GbpProvider } from "@/lib/providers/types";
import { GBP_ENABLED } from "./flag";
import type { GbpStore } from "./store";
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
 */

export interface GrowthReviewSyncDeps {
  /** Tests only. Falls back to `GBP_ENABLED`. */
  readonly enabled?: boolean;
  readonly store: () => GbpStore | null;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  readonly packOf: (slug: string) => Promise<string | null>;
  /** Built only after the flag check, and only when there is a connection to sync. */
  readonly gbp: () => GbpProvider;
  readonly now?: () => Date;
}

export type GrowthReviewSyncOutcome =
  | { readonly status: "off" }
  | { readonly status: "no_store" }
  | { readonly status: "ran"; readonly connections: number; readonly synced: number; readonly refused: number; readonly failed: number };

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
  let gbp: GbpProvider | null = null;
  let connections = 0;
  let synced = 0;
  let refused = 0;
  let failed = 0;
  const slugs = new Set((await store.invites()).filter((i) => i.state === "accepted").map((i) => i.tenantSlug));
  for (const slug of slugs) {
    try {
      const { state, tier } = await deps.subscription(slug);
      if (tier !== "growth" || (state !== "active" && state !== "past_due")) continue;
      if (isHealthPack(await deps.packOf(slug))) continue;
      for (const connection of await store.connections(slug)) {
        if (connection.revokedAt) continue;
        connections++;
        try {
          gbp ??= deps.gbp();
          const result = await syncReviews(connection, { enabled: on, store, gbp, now: deps.now });
          if (result.status === "synced") synced++;
          else refused++;
        } catch {
          failed++;
        }
      }
    } catch {
      // One tenant's plan or pack read failing never stops the rest.
      failed++;
    }
  }
  return { status: "ran", connections, synced, refused, failed };
}
