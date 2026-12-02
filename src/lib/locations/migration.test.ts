import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUSINESS_LOCATIONS_TABLE, LOCATION_EVENTS_TABLE, LOCATION_SLUG_MAX, LOCATION_STATUSES, LOCATIONS_LAUNCH_MAX } from "./index";

/**
 * Migration 0044 (issue #71) against the module's table names and limits.
 * Shape only, without a database. 0044 was applied to production on Nov 9,
 * 2026 (schema_migrations version 20261109193602); the header says so.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0044_business_locations.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0044_business_locations.sql", () => {
  it("is the only 0044, records its Nov 9 apply, names the issue and its down steps", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0044_"))).toEqual(["0044_business_locations.sql"]);
    expect(SQL).toMatch(/^-- 0044: /);
    expect(SQL).toMatch(/APPLIED to production on Nov 9, 2026/);
    expect(SQL).toMatch(/20261109193602/);
    expect(SQL).not.toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #71/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates exactly the module's tables and alters no existing table", () => {
    const created = [...CODE.matchAll(/create table (\w+)/g)].map((m) => m[1]);
    expect(created.sort()).toEqual([BUSINESS_LOCATIONS_TABLE, LOCATION_EVENTS_TABLE].sort());
    const altered = [...CODE.matchAll(/alter table (\w+)/g)].map((m) => m[1]);
    expect(new Set(altered)).toEqual(new Set([BUSINESS_LOCATIONS_TABLE, LOCATION_EVENTS_TABLE]));
    expect(CODE).not.toMatch(/gbp_connections|drop table|update business_facts|delete from/i);
  });

  it("holds the module's statuses, slug rule and the launch cap", () => {
    expect(CODE).toContain(`status in (${LOCATION_STATUSES.map((s) => `'${s}'`).join(",")})`);
    expect(CODE).toContain(`position between 1 and ${LOCATIONS_LAUNCH_MAX}`);
    expect(CODE).toContain(`if live >= ${LOCATIONS_LAUNCH_MAX} then`);
    expect(CODE).toContain(`length(slug) <= ${LOCATION_SLUG_MAX}`);
  });

  it("keeps a service-area location street-free, the main location unremovable, and removal final", () => {
    expect(CODE).toContain("check (not service_area_only or street is null)");
    expect(CODE).toContain("check (not (position = 1 and status = 'removed'))");
    expect(CODE).toContain("a removed location is final");
  });

  it("turns on RLS with the owns_tenant policy on both tables, and the events table is select and insert only", () => {
    expect(CODE).toContain("alter table business_locations enable row level security");
    expect(CODE).toContain("alter table location_events enable row level security");
    expect(CODE).toMatch(/create policy tenant_scoped on business_locations for all\s+using \(owns_tenant\(tenant_id\)\) with check \(owns_tenant\(tenant_id\)\)/);
    expect(CODE).toContain("create policy tenant_scoped_read on location_events for select");
    expect(CODE).toContain("create policy tenant_scoped_insert on location_events for insert");
    expect(CODE).not.toMatch(/on location_events for (all|update|delete)/);
    expect(CODE).toContain("location_events is append-only");
  });

  it("revokes everything from public, anon and authenticated, and grants service_role only what it needs, as 0042 and 0043", () => {
    expect(CODE).toContain("revoke all on table business_locations, location_events from public, anon, authenticated, service_role;");
    expect(CODE).toContain("grant select, insert, update on table business_locations to service_role;");
    expect(CODE).toContain("grant select, insert on table location_events to service_role;");
    expect(CODE).toContain("revoke all on function business_locations_guard(), location_events_append_only() from public, anon, authenticated;");
    expect(CODE).toContain("grant execute on function business_locations_guard(), location_events_append_only() to service_role;");
    expect(CODE).not.toMatch(/grant [^;]*\bto\s+(public|anon|authenticated)\b/i);
    expect(CODE).not.toMatch(/grant [^;]*delete[^;]*on table location_events/i);
  });

  it("the backfill skips exactly the rows the header's dry-run count counts, and filters every length CHECK", () => {
    const filter = /from business_facts f\s+where ([\s\S]+?);/.exec(CODE)?.[1];
    const count = /select count\(\*\) from business_facts f where not \(([\s\S]+?)\);/.exec(
      SQL.split("\n")
        .filter((l) => l.startsWith("--"))
        .map((l) => l.replace(/^--\s?/, ""))
        .join("\n"),
    )?.[1];
    const words = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
    expect(filter).toBeDefined();
    expect(words(count)).toBe(words(filter));
    for (const bound of [
      "length(btrim(f.city)) between 1 and 80",
      "length(btrim(f.region)) between 2 and 40",
      "length(btrim(f.phone)) between 7 and 32",
      "length(btrim(f.display_name)) between 1 and 120",
      "length(btrim(f.street)) <= 200",
    ]) {
      expect(filter, bound).toContain(bound);
    }
    expect(CODE).toContain("between 1 and 80),");
    expect(CODE).toContain("left(btrim(regexp_replace(lower(f.city)");
  });

  it("backfills one confirmed position-1 location per tenant with facts, from business_facts", () => {
    expect(CODE).toMatch(/insert into business_locations \([\s\S]+?\)\s+select[\s\S]+?from business_facts f/);
    expect(CODE).toMatch(/select\s+f\.tenant_id,\s+1,/);
    expect(CODE).toContain("'confirmed',");
    expect(CODE).toContain("'backfill', 'backfill:0044'");
  });
});
