/** Test support for `switch-on-leftovers.test.ts`. No application file imports it. */
import type { GbpPurgeRouteDeps } from "@/app/api/cron/gbp-purge/handler";
import type { DriftItemStore } from "./drift";
import type { GbpStore } from "./store";

export const ownerItem = (items: DriftItemStore, tenantSlug: string, openedAt: Date) => items.open({ tenantSlug, locationId: "1", planId: "a".repeat(64), changes: [], openedAt });

export const GBP_PURGE_DEPS = (store: GbpStore, items: DriftItemStore, now: Date): GbpPurgeRouteDeps => ({ env: {}, backend: () => "postgres", store: () => store, driftItems: () => items, now: () => now });
