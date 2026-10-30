import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACTOR_MAX,
  CALL_ACTORS,
  CALL_BOOKINGS_TABLE,
  CALL_MINUTES_MAX,
  CALL_MINUTES_MIN,
  CALL_SLOTS_TABLE,
  COMMAND_CONTACTS_TABLE,
  CONTACT_DOMAIN,
  CONTACT_EMAIL_MAX,
  LANDING_NAME_MAX,
  LANDING_NOTE_MAX,
  LANDING_PAGES_MAX,
  LANDING_PAGES_TABLE,
  LANDING_PATH,
  LANDING_PATH_MAX,
  QUARTERLY_REFRESHES_TABLE,
  REFRESH_CHANGES_MAX,
  RESCHEDULE_CALL_RPC,
  SEASON_NOTE_MAX,
} from "./command-service";

/**
 * Migration 0043 (issue #70) against the adapter's table names and limits.
 * The schema itself is proven on a scratch cluster (command-service.pg.test.ts);
 * this checks the file's shape without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0043_command_service.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const TABLES = [COMMAND_CONTACTS_TABLE, CALL_SLOTS_TABLE, CALL_BOOKINGS_TABLE, QUARTERLY_REFRESHES_TABLE, LANDING_PAGES_TABLE];

describe("0043_command_service.sql", () => {
  it("is the only 0043, says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0043_"))).toEqual(["0043_command_service.sql"]);
    expect(SQL).toMatch(/^-- 0043: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #70/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates exactly the adapter's tables and the reschedule function, and alters no other table", () => {
    const created = [...CODE.matchAll(/create table (\w+)/g)].map((m) => m[1]);
    expect(created.sort()).toEqual([...TABLES].sort());
    expect(CODE).not.toMatch(/alter table (?!(command_contacts|call_slots|call_bookings|quarterly_refreshes|landing_pages) enable row level security)/);
    expect(CODE).toMatch(new RegExp(`create function ${RESCHEDULE_CALL_RPC}\\(`));
  });

  it("holds the adapter's limits", () => {
    expect(CODE).toContain(`minutes between ${CALL_MINUTES_MIN} and ${CALL_MINUTES_MAX}`);
    expect(CODE).toContain(`canceled_by in (${CALL_ACTORS.map((a) => `'${a}'`).join(", ")})`);
    expect(CODE).toContain(`between 6 and ${CONTACT_EMAIL_MAX}`);
    expect(CODE).toContain(`contact_email like '%${CONTACT_DOMAIN}'`);
    expect(CODE).toContain(`length(btrim(season_note)) between 1 and ${SEASON_NOTE_MAX}`);
    expect(CODE).toContain(`length(btrim(changes)) between 1 and ${REFRESH_CHANGES_MAX}`);
    expect(CODE).toContain(`length(btrim(service_name)) between 1 and ${LANDING_NAME_MAX}`);
    expect(CODE).toContain(`length(btrim(request_note)) between 1 and ${LANDING_NOTE_MAX}`);
    expect(CODE).toContain(`length(path) <= ${LANDING_PATH_MAX}`);
    expect(CODE).toContain(`>= ${LANDING_PAGES_MAX} then`);
    expect(CODE.match(/between 1 and 128/g)!.length).toBeGreaterThanOrEqual(5);
    expect(ACTOR_MAX).toBe(128);
    for (const ok of ["/go/roof-repair-holland", "/go/a1"]) expect(LANDING_PATH.test(ok)).toBe(true);
    for (const bad of ["/about", "/go/", "/go/Roof", "/go/a--b", "/go/a/b"]) expect(LANDING_PATH.test(bad)).toBe(false);
  });

  it("turns RLS on for every table, scopes the tenant tables to their owner, and gives no client role a grant", () => {
    for (const table of TABLES) expect(CODE).toContain(`alter table ${table} enable row level security`);
    for (const table of TABLES.filter((t) => t !== CALL_SLOTS_TABLE)) {
      expect(CODE).toMatch(new RegExp(`create policy ${table}_tenant_scoped on ${table} for all\\s+using \\(owns_tenant\\(tenant_id\\)\\) with check \\(owns_tenant\\(tenant_id\\)\\)`));
    }
    expect(CODE).not.toMatch(/create policy call_slots/);
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/);
    // Bookings, refreshes and landing pages are never deleted by the app.
    expect(CODE).toMatch(/grant select, insert, update on table call_slots, call_bookings, quarterly_refreshes, landing_pages to service_role/);
  });
});
