import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DIRECTORY_ACTOR_MAX, DIRECTORY_LISTINGS_TABLE, DIRECTORY_STATEMENT_MAX, DIRECTORY_TRADE_SHAPE } from "./directory";
import { DIRECTORY_TRADE_IDS } from "@/app/_lib/directory/trades";

/**
 * Migration 0048 (issue #125) against the adapter's table name and limits,
 * the way review-customers-migration.test.ts checks 0042. The file's shape,
 * without a database: it is not applied anywhere.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0048_directory_listings.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0048_directory_listings.sql", () => {
  it("is the only 0048, says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0048_"))).toEqual(["0048_directory_listings.sql"]);
    expect(SQL).toMatch(/^-- 0048: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #125/);
    expect(SQL).toMatch(/BEGIN \.\.\. ROLLBACK dry run/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("adds no directory migration under any other number (0044 to 0047 belong to other drafts)", () => {
    expect(readdirSync(DIR).filter((f) => f.includes("directory_listings"))).toEqual(["0048_directory_listings.sql"]);
  });

  it("creates the adapter's table, keyed by tenant, and alters no other table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${DIRECTORY_LISTINGS_TABLE} \\(`));
    expect(CODE).toMatch(/tenant_id\s+uuid primary key references tenants\(id\) on delete cascade/);
    expect(CODE).not.toMatch(/alter table (?!directory_listings)/);
    // No third-party data: nothing reads or names the Google reviews cache.
    expect(CODE).not.toMatch(/\breviews\b/);
  });

  it("its limits and trade shape are the adapter's, and every trade in code fits the CHECK", () => {
    expect(CODE).toContain(`length(btrim(statement)) between 1 and ${DIRECTORY_STATEMENT_MAX}`);
    expect(CODE).toContain(`length(btrim(opted_in_by)) between 1 and ${DIRECTORY_ACTOR_MAX}`);
    expect(CODE).toContain(`trade ~ '${DIRECTORY_TRADE_SHAPE.source}'`);
    for (const id of DIRECTORY_TRADE_IDS) expect(DIRECTORY_TRADE_SHAPE.test(id), id).toBe(true);
  });

  it("holds the opt-in rules in its guard", () => {
    expect(CODE).toMatch(/before insert or update on directory_listings/);
    expect(CODE).toContain("a new listing is opted in");
    expect(CODE).toContain("a withdrawal changes nothing else");
    expect(CODE).toContain("opting in again needs a new opted_in_at");
    expect(CODE).toContain("published_at is set once");
    expect(CODE).toContain("while opted in only the trade may change");
    expect(CODE).toContain("withdrawn_at is null or withdrawn_at >= opted_in_at");
  });

  it("is service_role only behind RLS, with the owns_tenant policy, and no delete grant", () => {
    expect(CODE).toMatch(/alter table directory_listings enable row level security;/);
    expect(CODE).toMatch(
      /create policy directory_listings_tenant_scoped on directory_listings for all\s+using \(owns_tenant\(tenant_id\)\) with check \(owns_tenant\(tenant_id\)\)/,
    );
    expect(CODE).toMatch(/revoke all on table directory_listings from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update on table directory_listings to service_role;/);
    expect(CODE).not.toMatch(/grant[^;]*delete[^;]*directory_listings/);
  });
});
