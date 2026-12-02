import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0046 (issue #64) against the store's shape. The schema was proven
 * on a scratch Postgres 16 cluster (0001 to 0046 applied in order, every rule
 * probed: see the PR); this checks the file without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0046_gbp_connections_per_location.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0046_gbp_connections_per_location.sql", () => {
  it("is the only 0046, records its Nov 9 apply, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0046_"))).toEqual(["0046_gbp_connections_per_location.sql"]);
    expect(SQL).toMatch(/^-- 0046: /);
    expect(SQL).toMatch(/APPLIED to production on Nov 9, 2026/);
    expect(SQL).toMatch(/20261109174140/);
    expect(SQL).not.toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #64/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("refuses to run over rows, and keys connections per location (issue #71)", () => {
    expect(CODE).toMatch(/exists \(select 1 from gbp_connections\) or exists \(select 1 from reviews\)/);
    expect(CODE).toMatch(/primary key \(id\)/);
    // Keeper item 1: unique per Google location across every tenant, not per tenant.
    expect(CODE).toMatch(/create unique index gbp_connections_live_location on gbp_connections \(location_id\) where revoked_at is null/);
    expect(CODE).not.toMatch(/gbp_connections \(tenant_id, location_id\)/);
  });

  it("adds the store's snapshot columns and the review's connection", () => {
    for (const column of ["snapshot_fetched_at", "new_review_uri", "maps_uri", "average_rating", "total_review_count"]) {
      expect(CODE).toMatch(new RegExp(`add column ${column} `));
    }
    expect(CODE).toMatch(/add column connection_id uuid not null,/);
    // Keeper item 2: a review's tenant is its connection's tenant.
    expect(CODE).toMatch(/add constraint gbp_connections_id_tenant_key unique \(id, tenant_id\)/);
    expect(CODE).toMatch(/add constraint reviews_connection_tenant_fkey\s+foreign key \(connection_id, tenant_id\) references gbp_connections \(id, tenant_id\) on delete cascade/);
    expect(CODE).toMatch(/add column owner_reply text/);
  });

  it("takes the owner session's access away from the token table (service_role only)", () => {
    expect(CODE).toMatch(/drop policy if exists tenant_scoped on gbp_connections;/);
    expect(CODE).toMatch(/drop policy if exists tenant_scoped on reviews;/);
    expect(CODE).toMatch(/revoke all on gbp_connections, reviews from public, anon, authenticated;/);
    expect(CODE).not.toMatch(/create policy/);
  });

  it("M1: refuses a cutoff past the 30-day cap or under a day, and is scheduled at 29 days (INV-6)", () => {
    expect(CODE).toMatch(/p_cutoff is null then/);
    expect(CODE).toMatch(/p_cutoff < now\(\) - interval '30 days'/);
    expect(CODE).toMatch(/p_cutoff > now\(\) - interval '1 day'/);
    expect(CODE).toMatch(/delete from public\.reviews where fetched_at < p_cutoff/);
    expect(CODE).not.toMatch(/cron\.schedule/);
    expect(SQL).toMatch(/--\s+select cron\.schedule\('purge-gbp-content'/);
    expect(SQL).toMatch(/purge_gbp_content\(now\(\) - interval '29 days'\)/);
  });

  it("M2: the snapshot purge keys on snapshot_fetched_at, and a snapshot cannot exist undated", () => {
    expect(CODE).toMatch(/where snapshot_fetched_at < p_cutoff/);
    expect(CODE).not.toMatch(/where last_synced_at < p_cutoff/);
    expect(CODE).toMatch(/constraint gbp_connections_snapshot_dated check/);
  });

  it("M3: adds site_reviews to action_class, and keeps Google's average unrounded", () => {
    expect(CODE).toMatch(/alter type action_class add value if not exists 'site_reviews';/);
    expect(CODE).toMatch(/average_rating numeric\(3,2\)/);
  });

  it("keeper item 3: the security-definer purge pins search_path to '' and names public objects", () => {
    const fn = CODE.slice(CODE.indexOf("create or replace function public.purge_gbp_content"), CODE.indexOf("end $$;", CODE.indexOf("purge_gbp_content")));
    expect(fn).toMatch(/security definer\s+set search_path = ''/);
    expect(fn).toMatch(/delete from public\.reviews /);
    expect(fn).toMatch(/update public\.gbp_connections\b/);
    expect(fn).not.toMatch(/\b(from|update)\s+(reviews|gbp_connections)\b/);
    expect(CODE).toMatch(/revoke all on function public\.purge_gbp_content\(timestamptz\) from public, anon, authenticated;/);
    expect(CODE).toMatch(/grant execute on function public\.purge_gbp_content\(timestamptz\) to service_role;/);
  });

  it("keeper item 4: the DOWN block restores the grants and policies the up removes, and undoes the new constraints", () => {
    const down = SQL.slice(SQL.indexOf("-- DOWN (by hand)"))
      .split("\n")
      .filter((l) => l.startsWith("--   "))
      .map((l) => l.slice(5))
      .join("\n");
    expect(down).toMatch(/grant all on public\.gbp_connections, public\.reviews to anon, authenticated, service_role;/);
    expect(down).toMatch(/create policy tenant_scoped on public\.gbp_connections /);
    expect(down).toMatch(/create policy tenant_scoped on public\.reviews /);
    expect(down).toMatch(/drop constraint reviews_connection_tenant_fkey/);
    expect(down).toMatch(/drop constraint gbp_connections_id_tenant_key/);
    expect(down).toMatch(/drop function if exists public\.purge_gbp_content\(timestamptz\);/);
    expect(down).toMatch(/add constraint gbp_connections_pkey primary key \(tenant_id\);/);
  });
});
