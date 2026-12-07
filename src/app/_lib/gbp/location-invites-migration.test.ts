import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0073 (issue #474) checked as a file, without a database: the open
 * invitation index moves from one per tenant to one per tenant and location.
 * Not applied; `store.pg.test.ts` is the scratch-cluster proof.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const FILE = "0073_gbp_manager_invites_per_location.sql";
const SQL = readFileSync(join(DIR, FILE), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0073_gbp_manager_invites_per_location.sql", () => {
  it("is the only 0073, says it is not applied, names the issue, needs 0051 and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0073_"))).toEqual([FILE]);
    expect(SQL).toMatch(/^-- 0073: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #474/);
    expect(CODE).toMatch(/table_name = 'gbp_manager_invites'/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(SQL).toMatch(/--\s+drop index public\.gbp_manager_invites_open_location;/);
    expect(SQL.includes(String.fromCharCode(0x2014))).toBe(false);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("adds location_position defaulting to 1, and scopes the open index to tenant and location", () => {
    expect(CODE).toMatch(/add column location_position int not null default 1/);
    expect(CODE).toMatch(/check \(location_position between 1 and 5\)/);
    expect(CODE).toMatch(/drop index public\.gbp_manager_invites_open_tenant;/);
    expect(CODE).toMatch(/create unique index gbp_manager_invites_open_location\s+on public\.gbp_manager_invites \(tenant_id, location_position\)\s+where state in \('invited', 'pending', 'accepted'\);/);
    // The cross-tenant guard on one accepted invitation per Google location stays 0051's.
    expect(CODE).not.toMatch(/gbp_manager_invites_accepted_location/);
    expect(CODE).not.toMatch(/\b(delete|truncate|update)\b/i);
  });
});
