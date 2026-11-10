import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MANAGER_DECLINE_REASONS, MANAGER_FAILURES, MANAGER_INVITE_STATES } from "./store";

/**
 * Migration 0051 (the manager model, finding 4 on PR #147) against the
 * store's shape. This checks the file without a database. The migration is
 * not applied anywhere, not even a scratch database, by instruction for this
 * PR; the scratch-Postgres proof is a step before Brendan's prod OK.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const FILE = "0051_gbp_manager_invites.sql";
const SQL = readFileSync(join(DIR, FILE), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(",\\s*");

describe("0051_gbp_manager_invites.sql", () => {
  it("is the only 0051, says it is not applied, and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0051_"))).toEqual([FILE]);
    expect(SQL).toMatch(/^-- 0051: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
    expect(SQL.includes(String.fromCharCode(0x2014))).toBe(false);
  });

  it("refuses to run before 0046 or over a connection row", () => {
    expect(CODE).toMatch(/apply 0046 first/);
    expect(CODE).toMatch(/if exists \(select 1 from gbp_connections\) then/);
  });

  it("holds the store's states, decline reasons and failures, no more and no fewer", () => {
    expect(CODE).toMatch(new RegExp(`state in \\(${list(MANAGER_INVITE_STATES)}\\)`));
    expect(CODE.replace(/\s+/g, " ")).toMatch(new RegExp(`decline_reason in \\( ?${list(MANAGER_DECLINE_REASONS)}\\)`.replace(/\\s\*/g, " ?")));
    expect(CODE).toMatch(new RegExp(`last_failure in \\(${list(MANAGER_FAILURES)}\\)`));
  });

  it("one open invitation per tenant, one accepted per location across tenants", () => {
    expect(CODE).toMatch(/create unique index gbp_manager_invites_open_tenant on gbp_manager_invites \(tenant_id\)\s+where state in \('invited', 'pending', 'accepted'\)/);
    expect(CODE).toMatch(/create unique index gbp_manager_invites_accepted_location on gbp_manager_invites \(location_id\)\s+where state = 'accepted'/);
  });

  it("no owner token can be stored on a connection", () => {
    expect(CODE).toMatch(/alter column refresh_token_enc drop not null/);
    expect(CODE).toMatch(/add constraint gbp_connections_no_owner_token check \(refresh_token_enc is null\)/);
    expect(CODE).not.toMatch(/add column [a-z_]*token/);
    expect(CODE).toMatch(/add column invite_id uuid not null/);
    expect(CODE).toMatch(/foreign key \(invite_id, tenant_id\) references gbp_manager_invites \(id, tenant_id\)/);
  });

  it("stores ids and dates only: no title, address or email column", () => {
    const table = CODE.slice(CODE.indexOf("create table gbp_manager_invites"), CODE.indexOf(");", CODE.indexOf("create table gbp_manager_invites")));
    expect(table).not.toMatch(/\b(title|address|email|location_name|admin)\b/);
  });

  it("tenant isolation: RLS on with owns_tenant, no client-role table access, service_role select/insert/update", () => {
    expect(CODE).toMatch(/alter table gbp_manager_invites enable row level security;/);
    expect(CODE).toMatch(/create policy gbp_manager_invites_tenant_scoped on gbp_manager_invites for all\s+using \(owns_tenant\(tenant_id\)\) with check \(owns_tenant\(tenant_id\)\);/);
    expect(CODE).toMatch(/revoke all on table gbp_manager_invites from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update on table gbp_manager_invites to service_role;/);
    expect(CODE).not.toMatch(/grant [a-z, ]*delete[a-z, ]* on table gbp_manager_invites/);
    expect(CODE).toMatch(/has_table_privilege\('anon', 'public\.gbp_manager_invites', 'SELECT'\)/);
    // The connection's invitation is the same tenant's.
    expect(CODE).toMatch(/constraint gbp_manager_invites_id_tenant_key unique \(id, tenant_id\)/);
  });

  it("the DOWN block undoes every change", () => {
    const down = SQL.slice(SQL.indexOf("-- DOWN (by hand)"))
      .split("\n")
      .filter((l) => l.startsWith("--   "))
      .map((l) => l.slice(5))
      .join("\n");
    expect(down).toMatch(/drop table public\.gbp_manager_invites;/);
    expect(down).toMatch(/drop constraint gbp_connections_no_owner_token;/);
    expect(down).toMatch(/drop constraint gbp_connections_invite_tenant_fkey;/);
    expect(down).toMatch(/drop column invite_id;/);
    expect(down).toMatch(/alter column refresh_token_enc set not null;/);
    expect(down).toMatch(/alter column scope set not null;/);
  });
});
