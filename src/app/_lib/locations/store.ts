import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { DbError } from "@/lib/providers/db/errors";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { extraLocationIntervals, type BusinessLocation, type ExtraLocationInterval, type LocationSpan } from "@/lib/locations";
import { postgresLocationsStore } from "./store-postgres";

/**
 * Issue #71: where a tenant's saved locations live. Files mode keeps an
 * in-memory store for the process. Postgres mode reads and writes 0044's
 * `business_locations` and `location_events` through the service-role
 * adapter (`store-postgres.ts`). 0044 was applied on Nov 9, 2026
 * (schema_migrations version 20261109193602); both tables held 0 rows on
 * Dec 2, 2026, so every tenant reads as its one implicit location.
 * Nothing reaches either store while `LOCATIONS_LIVE` is false (`owner.ts`,
 * `serve.ts`): both check the flag before they ask for a store.
 *
 * If the adapter in hand is not the postgres one (a misconfigured backend),
 * every call fails closed with `not_configured`, which the callers answer as
 * their error line or a 404.
 */
export interface LocationsStore {
  /** Every saved row for the tenant, any status. */
  list(slug: string): Promise<BusinessLocation[]>;
  /** Insert or replace the row at `row.position` for the tenant. */
  put(slug: string, row: BusinessLocation): Promise<void>;
  /**
   * `put` for a billed change (#62): the row and its audit event are saved
   * together or not at all, the event stamped `at`. Needs 0078 in postgres.
   */
  commit(slug: string, row: BusinessLocation, at: Date): Promise<void>;
  /**
   * When each location was on the site, removed ones too, from its first
   * confirmation (a later edit does not move it). Never confirmed: left out.
   */
  history(slug: string): Promise<LocationSpan[]>;
}

/**
 * What the period close needs from #71 (`PeriodCloseDeps.extraLocations`).
 * The period close cron reads this. It reads confirmations, not charges: no code adds
 * the Stripe "Extra location" quantity (#62).
 */
export const extraLocationsFrom =
  (store: Pick<LocationsStore, "history">) =>
  async (slug: string): Promise<ExtraLocationInterval[]> =>
    extraLocationIntervals(await store.history(slug));

export function memoryLocationsStore(): LocationsStore {
  const rows = new Map<string, BusinessLocation[]>();
  // Kept apart from `rows`: a new location replaces a removed one at its position there.
  const spans = new Map<string, LocationSpan[]>();
  const record = (slug: string, row: BusinessLocation) => {
    const all = spans.get(slug) ?? [];
    const i = all.findIndex((s) => s.position === row.position && s.to === null);
    if (row.status === "confirmed" && i < 0 && row.confirmedAt) all.push({ position: row.position, from: new Date(row.confirmedAt), to: null });
    if (row.status === "removed" && i >= 0 && row.removedAt) all[i] = { ...all[i]!, to: new Date(row.removedAt) };
    spans.set(slug, all);
  };
  const put = async (slug: string, row: BusinessLocation) => {
    const kept = (rows.get(slug) ?? []).filter((r) => r.position !== row.position);
    rows.set(slug, [...kept, { ...row }].sort((a, b) => a.position - b.position));
    record(slug, row);
  };
  return {
    async list(slug) {
      return (rows.get(slug) ?? []).map((r) => ({ ...r }));
    },
    put,
    // The spans here read the row's own times, which a billed change sets to `at`.
    commit: (slug, row) => put(slug, row),
    async history(slug) {
      return (spans.get(slug) ?? []).map((s) => ({ ...s }));
    },
  };
}

/** Postgres mode: the adapter is resolved on first use, never at module load. */
function databaseStore(): LocationsStore {
  let store: LocationsStore | null = null;
  const resolve = (): LocationsStore => {
    if (store) return store;
    const helpers = pgHelpersOf(storeDb());
    if (!helpers) throw new DbError("not_configured", "locations", {}, "The postgres adapter is not the db in hand.");
    store = postgresLocationsStore(helpers);
    return store;
  };
  return { list: (slug) => resolve().list(slug), put: (slug, row) => resolve().put(slug, row), commit: (slug, row, at) => resolve().commit(slug, row, at), history: (slug) => resolve().history(slug) };
}

let shared: LocationsStore | null = null;
let override: LocationsStore | null = null;

export function locationsStore(): LocationsStore {
  if (override) return override;
  if (!shared) shared = selectDataBackend() === "postgres" ? databaseStore() : memoryLocationsStore();
  return shared;
}

/** Tests: install a store, or null to restore the real one. */
export function setLocationsStoreForTests(store: LocationsStore | null): void {
  override = store;
  shared = null;
}
