import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0044 (issue #64) against the store's shape. The schema was proven
 * on a scratch Postgres 16 cluster (0001 to 0044 applied in order, every rule
 * probed: see the PR); this checks the file without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0044_gbp_connections_per_location.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0044_gbp_connections_per_location.sql", () => {
  it("is the only 0044, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0044_"))).toEqual(["0044_gbp_connections_per_location.sql"]);
    expect(SQL).toMatch(/^-- 0044: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #64/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("refuses to run over rows, and keys connections per location (issue #71)", () => {
    expect(CODE).toMatch(/exists \(select 1 from gbp_connections\) or exists \(select 1 from reviews\)/);
    expect(CODE).toMatch(/primary key \(id\)/);
    expect(CODE).toMatch(/create unique index gbp_connections_live_location on gbp_connections \(tenant_id, location_id\) where revoked_at is null/);
  });

  it("adds the store's snapshot columns and the review's connection", () => {
    for (const column of ["new_review_uri", "maps_uri", "average_rating", "total_review_count"]) {
      expect(CODE).toMatch(new RegExp(`add column ${column} `));
    }
    expect(CODE).toMatch(/add column connection_id uuid not null references gbp_connections\(id\) on delete cascade/);
    expect(CODE).toMatch(/add column owner_reply text/);
  });

  it("takes the owner session's access away from the token table (service_role only)", () => {
    expect(CODE).toMatch(/drop policy if exists tenant_scoped on gbp_connections;/);
    expect(CODE).toMatch(/drop policy if exists tenant_scoped on reviews;/);
    expect(CODE).toMatch(/revoke all on gbp_connections, reviews from public, anon, authenticated;/);
    expect(CODE).not.toMatch(/create policy/);
  });

  it("purges at 30 days and refuses a shorter cutoff (INV-6), with the schedule left to Brendan", () => {
    expect(CODE).toMatch(/p_cutoff > now\(\) - interval '30 days'/);
    expect(CODE).toMatch(/delete from reviews where fetched_at < p_cutoff/);
    expect(CODE).not.toMatch(/cron\.schedule/);
    expect(SQL).toMatch(/--\s+select cron\.schedule\('purge-gbp-content'/);
  });
});
