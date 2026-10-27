import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TERMS_ACCEPTANCES_TABLE, TERMS_SESSION_ID_PATTERN, TERMS_VERSION_PATTERN } from "./terms-acceptances";

/**
 * Migration 0036 (issue #55) against the adapter's table name and its CHECK
 * patterns. The schema itself is a scratch-Postgres job; this checks the
 * file's shape without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0036_terms_acceptances.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0036_terms_acceptances.sql", () => {
  it("is the only 0036, says it is not applied, and names the issue and the flag it must precede", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0036_"))).toEqual(["0036_terms_acceptances.sql"]);
    expect(SQL).toMatch(/^-- 0036: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #55/);
    expect(SQL).toMatch(/before setting STRIPE_TERMS_URL_SET=true/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's table, one row per session, and touches no other table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${TERMS_ACCEPTANCES_TABLE} \\(`));
    expect(CODE).toMatch(/session_id\s+text not null unique/);
    expect(CODE).toMatch(/terms_of_service\s+text not null check \(terms_of_service = 'accepted'\)/);
    expect(CODE).toMatch(/live\s+boolean not null/);
    expect(CODE).not.toMatch(/alter table (?!terms_acceptances)/);
    expect(CODE).not.toMatch(/\bsubscriptions\b/);
  });

  it("its CHECK patterns are the adapter's", () => {
    expect(CODE).toContain(`session_id ~ '${TERMS_SESSION_ID_PATTERN.source}'`);
    expect(CODE).toContain(`terms_version ~ '${TERMS_VERSION_PATTERN.source}'`);
  });

  it("is append-only and service_role only, with RLS on and no policy, checked in a postcondition", () => {
    expect(CODE).toMatch(/before update or delete on terms_acceptances/);
    expect(CODE).toMatch(/alter table terms_acceptances enable row level security;/);
    expect(CODE).not.toMatch(/create policy/);
    expect(CODE).toMatch(/revoke all on table terms_acceptances from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert on table terms_acceptances to service_role;/);
    expect(CODE).toMatch(/has_table_privilege\('service_role', rel, 'UPDATE'\)/);
    expect(CODE).toMatch(/on delete restrict/);
  });
});
