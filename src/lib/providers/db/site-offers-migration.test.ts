import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_OFFER_ACTOR_MAX, SITE_OFFER_MAX_DAYS, SITE_OFFER_TERMS_MAX, SITE_OFFER_TEXT_MAX, SITE_OFFERS_TABLE } from "./site-offers";

/**
 * Migration 0037 (issue #67) against the adapter's table name and limits. The
 * schema itself is a scratch-Postgres job; this checks the file's shape
 * without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0037_site_offers.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0037_site_offers.sql", () => {
  it("is the only 0037, says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0037_"))).toEqual(["0037_site_offers.sql"]);
    expect(SQL).toMatch(/^-- 0037: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #67/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's table, one row per tenant, and alters no other table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${SITE_OFFERS_TABLE} \\(`));
    expect(CODE).toMatch(/tenant_id\s+uuid primary key references tenants\(id\) on delete cascade/);
    expect(CODE).not.toMatch(/alter table (?!site_offers)/);
  });

  it("its limits are the adapter's", () => {
    expect(CODE).toContain(`length(btrim(offer_text)) between 1 and ${SITE_OFFER_TEXT_MAX}`);
    expect(CODE).toContain(`length(btrim(terms)) between 1 and ${SITE_OFFER_TERMS_MAX}`);
    expect(CODE).toContain(`length(btrim(set_by)) between 1 and ${SITE_OFFER_ACTOR_MAX}`);
    expect(CODE).toContain(`ends_on - starts_on <= ${SITE_OFFER_MAX_DAYS}`);
  });

  it("is service_role only behind RLS, with the tenant policy", () => {
    expect(CODE).toMatch(/alter table site_offers enable row level security;/);
    expect(CODE).toMatch(/create policy site_offers_tenant_scoped on site_offers for all/);
    expect(CODE).toMatch(/revoke all on table site_offers from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update, delete on table site_offers to service_role;/);
  });
});
