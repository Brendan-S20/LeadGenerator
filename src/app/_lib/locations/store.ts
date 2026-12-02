import { selectDataBackend } from "@/app/_lib/data-backend";
import { DbError } from "@/lib/providers/db/errors";
import type { BusinessLocation } from "@/lib/locations";

/**
 * Issue #71: where a tenant's saved locations live. Files mode keeps an
 * in-memory store for the process. Postgres mode refuses every call:
 * migration 0044 is NOT APPLIED, so there is no `business_locations` table
 * to read, and production fails closed (the call tracking store's precedent).
 * Nothing reaches either store while `LOCATIONS_LIVE` is false (`owner.ts`).
 *
 * 0044's `business_locations` already holds what a second location needs
 * (phone, gbp_location_id, position), so the postgres store needs no new
 * migration once 0044 is applied.
 */
export interface LocationsStore {
  /** Every saved row for the tenant, any status. */
  list(slug: string): Promise<BusinessLocation[]>;
  /** Insert or replace the row at `row.position` for the tenant. */
  put(slug: string, row: BusinessLocation): Promise<void>;
}

export function memoryLocationsStore(): LocationsStore {
  const rows = new Map<string, BusinessLocation[]>();
  return {
    async list(slug) {
      return (rows.get(slug) ?? []).map((r) => ({ ...r }));
    },
    async put(slug, row) {
      const kept = (rows.get(slug) ?? []).filter((r) => r.position !== row.position);
      rows.set(slug, [...kept, { ...row }].sort((a, b) => a.position - b.position));
    },
  };
}

function refusingStore(): LocationsStore {
  const refuse = async (): Promise<never> => {
    throw new DbError("not_configured", "locations", {}, "0044 is not applied; the postgres locations store is not wired.");
  };
  return { list: refuse, put: refuse };
}

let shared: LocationsStore | null = null;
let override: LocationsStore | null = null;

export function locationsStore(): LocationsStore {
  if (override) return override;
  if (!shared) shared = selectDataBackend() === "postgres" ? refusingStore() : memoryLocationsStore();
  return shared;
}

/** Tests: install a store, or null to restore the real one. */
export function setLocationsStoreForTests(store: LocationsStore | null): void {
  override = store;
  shared = null;
}
