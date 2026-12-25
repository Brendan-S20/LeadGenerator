/** Test support for `switch-on-leftovers.test.ts`. No application file imports it. */
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import type { GbpPurgeRouteDeps } from "@/app/api/cron/gbp-purge/handler";
import type { DriftItemStore } from "./drift";
import type { GbpStore } from "./store";
import { REF } from "./testing";

export const ownerItem = (items: DriftItemStore, tenantSlug: string, openedAt: Date) => items.open({ tenantSlug, locationId: REF.locationId, planId: "a".repeat(64), changes: [], openedAt });

export const GBP_PURGE_DEPS = (store: GbpStore, items: DriftItemStore, now: Date): GbpPurgeRouteDeps => ({ env: {}, backend: () => "postgres", store: () => store, driftItems: () => items, now: () => now });

/** Database helpers as PostgREST 12 answers them: the embedded read fails PGRST200, the plain one says whether the table is there. */
export function unembeddable(table: "missing" | "present"): PgHelpers {
  const query: unknown = new Proxy(() => query, { get: (_t, key) => (key === "then" ? undefined : query) });
  const plain = async () => {
    if (table === "missing") throw new DbError("invalid_request", "plain", { code: "42P01" });
    return [];
  };
  const embedded = async () => Promise.reject(new DbError("invalid_request", "embedded", { code: "PGRST200" }));
  return { client: query, run: (_op: string, fn: () => unknown) => fn(), rows: plain, exec: plain, pageAll: embedded, tenantIdFor: async () => "tenant" } as unknown as PgHelpers;
}
