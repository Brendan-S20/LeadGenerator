import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import { BUSINESS_LOCATIONS_TABLE, BusinessLocation, LOCATION_EVENTS_TABLE } from "@/lib/locations";
import type { LocationsStore } from "./store";

/**
 * Issue #71: the locations store over the live database. Migration 0044
 * created `business_locations` and `location_events`; it was applied to
 * production on Nov 9, 2026 (schema_migrations version 20261109193602), and
 * both tables held 0 rows when this store was written (Dec 2, 2026).
 *
 * Built from the shared adapter's helpers (`pgHelpersOf`), the way the
 * Business Profile store is, so it shares the one service-role client, the
 * retry policy, the tenant resolution and the error mapping. 0044 grants
 * these tables to service_role only (select, insert, update on locations;
 * select, insert on events), so this server-side store is their only reader
 * and writer. There is no delete: a removal is a status.
 *
 * Nothing calls this while `LOCATIONS_LIVE` is false: `serveLocationPage`
 * and every owner action check the flag before they ask `store.ts`
 * for a store. With 0 rows a tenant reads as its single implicit location
 * from `business_facts`, exactly as before.
 */

const OP_LIST = "locations.list";
const OP_PUT = "locations.put";
const OP_COMMIT = "locations.commit";
const OP_HISTORY = "locations.history";

const COLS =
  "id, tenant_id, position, slug, display_name, service_area_only, street, city, region, postal_code, phone, hours, service_area, services, licenses, gbp_location_id, status, confirmed_by, confirmed_at, removed_by, removed_at";

const Raw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  position: z.number(),
  slug: z.string(),
  display_name: z.string(),
  service_area_only: z.boolean(),
  street: z.string().nullable(),
  city: z.string(),
  region: z.string(),
  postal_code: z.string().nullable(),
  phone: z.string(),
  hours: z.record(z.string()).nullable(),
  service_area: z.array(z.string()),
  services: z.array(z.string()),
  licenses: z.array(z.object({ kind: z.string(), number: z.string().optional() })),
  gbp_location_id: z.string().nullable(),
  status: z.enum(["draft", "confirmed", "removed"]),
  confirmed_by: z.string().nullable(),
  confirmed_at: z.string().nullable(),
  removed_by: z.string().nullable(),
  removed_at: z.string().nullable(),
});

const IdRow = z.object({ id: z.string() });
const SpanRow = z.object({ id: z.string(), position: z.number(), confirmed_at: z.string().nullable(), removed_at: z.string().nullable() });
const ConfirmedEvent = z.object({ location_id: z.string(), created_at: z.string() });

const iso = (s: string) => new Date(s).toISOString();

function toLocation(raw: z.infer<typeof Raw>): BusinessLocation {
  const parsed = BusinessLocation.safeParse({
    id: raw.id,
    tenantId: raw.tenant_id,
    position: raw.position,
    slug: raw.slug,
    displayName: raw.display_name,
    serviceAreaOnly: raw.service_area_only,
    ...(raw.street !== null ? { street: raw.street } : {}),
    city: raw.city,
    region: raw.region,
    ...(raw.postal_code !== null ? { postalCode: raw.postal_code } : {}),
    phone: raw.phone,
    ...(raw.hours !== null ? { hours: raw.hours } : {}),
    serviceArea: raw.service_area,
    services: raw.services,
    licenses: raw.licenses,
    ...(raw.gbp_location_id !== null ? { gbpLocationId: raw.gbp_location_id } : {}),
    status: raw.status,
    ...(raw.confirmed_by !== null ? { confirmedBy: raw.confirmed_by } : {}),
    ...(raw.confirmed_at !== null ? { confirmedAt: iso(raw.confirmed_at) } : {}),
    ...(raw.removed_by !== null ? { removedBy: raw.removed_by } : {}),
    ...(raw.removed_at !== null ? { removedAt: iso(raw.removed_at) } : {}),
  });
  if (!parsed.success) throw new DbError("malformed_response", OP_LIST, {}, "A business_locations row does not match BusinessLocation.");
  return parsed.data;
}

/** The SHA-256 of the location's name, address and phone, as `location_events.nap_sha256`. */
export function napSha256(row: BusinessLocation): string {
  const nap = [row.displayName, row.street ?? "", row.city, row.region, row.postalCode ?? "", row.phone];
  return createHash("sha256").update(JSON.stringify(nap)).digest("hex");
}

/** The columns `put` writes. `tenant_id` and `id` are added by the caller; `created_at` and `updated_at` are the table's. */
function columnsOf(row: BusinessLocation) {
  return {
    position: row.position,
    slug: row.slug,
    display_name: row.displayName,
    service_area_only: row.serviceAreaOnly,
    street: row.street ?? null,
    city: row.city,
    region: row.region,
    postal_code: row.postalCode ?? null,
    phone: row.phone,
    hours: row.hours ?? null,
    service_area: row.serviceArea,
    services: row.services,
    licenses: row.licenses,
    gbp_location_id: row.gbpLocationId ?? null,
    status: row.status,
    confirmed_by: row.confirmedBy ?? null,
    confirmed_at: row.confirmedAt ?? null,
    removed_by: row.removedBy ?? null,
    removed_at: row.removedAt ?? null,
  };
}

export function postgresLocationsStore(h: PgHelpers, newId: () => string = randomUUID): LocationsStore {
  const { client, run, exec, rows, one, tenantIdFor } = h;
  return {
    list: (slug) =>
      run(OP_LIST, async () => {
        const tenantId = await tenantIdFor(OP_LIST, slug);
        const raws = await rows(
          OP_LIST,
          Raw,
          client.from(BUSINESS_LOCATIONS_TABLE).select(COLS).eq("tenant_id", tenantId).order("position", { ascending: true }).order("id", { ascending: true }),
        );
        return raws.map(toLocation);
      }),

    history: (slug) =>
      run(OP_HISTORY, async () => {
        const tenantId = await tenantIdFor(OP_HISTORY, slug);
        const locations = await rows(OP_HISTORY, SpanRow, client.from(BUSINESS_LOCATIONS_TABLE).select("id, position, confirmed_at, removed_at").eq("tenant_id", tenantId));
        // Oldest first, so a row cap could only cut later events: a location with none fails below.
        const events = await rows(
          OP_HISTORY,
          ConfirmedEvent,
          client.from(LOCATION_EVENTS_TABLE).select("location_id, created_at").eq("tenant_id", tenantId).eq("kind", "confirmed").order("created_at", { ascending: true }),
        );
        const first = new Map<string, string>();
        for (const e of events) if (!first.has(e.location_id)) first.set(e.location_id, e.created_at);
        // Location 1 is left out: it is always live and its row may be a backfill.
        return locations.flatMap((l) => {
          if (l.position === 1 || l.confirmed_at === null) return [];
          const from = first.get(l.id);
          // The row's own confirmed_at is the latest edit, so it cannot stand in for the start.
          if (from === undefined) throw new DbError("malformed_response", OP_HISTORY, {}, "A confirmed location has no confirmation event.");
          return [{ position: l.position, from: new Date(from), to: l.removed_at === null ? null : new Date(l.removed_at) }];
        });
      }),

    commit: (slug, row, at) => {
      // Chosen once, so a retried call is a no-op in the function (0078).
      const locationId = newId();
      const eventId = newId();
      return run(OP_COMMIT, async () => {
        const tenantId = await tenantIdFor(OP_COMMIT, slug);
        await exec(
          OP_COMMIT,
          client.rpc("save_business_location", {
            p_tenant_id: tenantId,
            p_location_id: locationId,
            p_event_id: eventId,
            p_row: columnsOf(row),
            p_nap_sha256: napSha256(row),
            p_at: at.toISOString(),
          }),
        );
      });
    },

    put: (slug, row) =>
      run(OP_PUT, async () => {
        const tenantId = await tenantIdFor(OP_PUT, slug);
        // The row at this position that is not removed, if any: the one `put` replaces.
        const existing = await one(
          OP_PUT,
          IdRow,
          client.from(BUSINESS_LOCATIONS_TABLE).select("id").eq("tenant_id", tenantId).eq("position", row.position).neq("status", "removed").maybeSingle(),
        );
        let locationId: string;
        if (existing) {
          const updated = await rows(
            OP_PUT,
            IdRow,
            client.from(BUSINESS_LOCATIONS_TABLE).update(columnsOf(row)).eq("id", existing.id).eq("tenant_id", tenantId).select("id"),
          );
          if (!updated[0]) throw new DbError("not_found", OP_PUT, {}, "The location changed under the update.");
          locationId = existing.id;
        } else {
          // A client-chosen id with ignore-duplicates, so a retried insert is a no-op (client.ts).
          locationId = newId();
          await rows(
            OP_PUT,
            IdRow,
            client
              .from(BUSINESS_LOCATIONS_TABLE)
              .upsert({ id: locationId, tenant_id: tenantId, ...columnsOf(row) }, { onConflict: "id", ignoreDuplicates: true })
              .select("id"),
          );
        }
        // The audit trail 0044 keeps: who confirmed this NAP, or who confirmed the removal.
        const kind = row.status === "confirmed" ? "confirmed" : row.status === "removed" ? "removed" : null;
        if (kind) {
          await rows(
            OP_PUT,
            IdRow,
            client
              .from(LOCATION_EVENTS_TABLE)
              .upsert(
                {
                  id: newId(),
                  tenant_id: tenantId,
                  location_id: locationId,
                  kind,
                  actor: (kind === "confirmed" ? row.confirmedBy : row.removedBy) ?? null,
                  nap_sha256: napSha256(row),
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select("id"),
          );
        }
      }),
  };
}
