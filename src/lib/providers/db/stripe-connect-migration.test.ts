import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0055 (issue #174) checked as a file, without a database: the
 * tables the Postgres adapter reads, and the service-role-only access that
 * keeps an owner session from reading or writing a connected account id (the
 * 0046 pattern). The scratch-cluster proof is stripe-connect.pg.test.ts.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0055_stripe_connect_accounts.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const ADAPTER = readFileSync(join(process.cwd(), "src/lib/providers/db/stripe-connect-postgres.ts"), "utf8");

describe("0055_stripe_connect_accounts.sql", () => {
  it("is the only 0055, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0055_"))).toEqual(["0055_stripe_connect_accounts.sql"]);
    expect(SQL).toMatch(/^-- 0055: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #174/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(SQL).toMatch(/--\s+drop table if exists public\.stripe_connect_events;/);
    expect(SQL).toMatch(/--\s+drop table if exists public\.stripe_connect_accounts;/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("one account per tenant, and one tenant per account", () => {
    expect(CODE).toMatch(/tenant_id\s+uuid primary key references tenants \(id\) on delete cascade/);
    expect(CODE).toMatch(/account_id\s+text not null unique check \(account_id ~ '\^acct_/);
  });

  it("stores capability flags only: no name, email, bank or identity column", () => {
    const table = CODE.slice(CODE.indexOf("create table stripe_connect_accounts"), CODE.indexOf(");", CODE.indexOf("create table stripe_connect_accounts")));
    expect(table).not.toMatch(/\b(name|email|phone|bank|routing|ssn|tax|address|token|secret)\b/i);
  });

  it("service role only: RLS on, no policy, every client grant revoked", () => {
    expect(CODE).toMatch(/alter table stripe_connect_accounts enable row level security;/);
    expect(CODE).toMatch(/alter table stripe_connect_events enable row level security;/);
    expect(CODE).toMatch(/revoke all on table stripe_connect_accounts, stripe_connect_events from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update on table stripe_connect_accounts to service_role;/);
    expect(CODE).toMatch(/grant select, insert on table stripe_connect_events to service_role;/);
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/i);
  });

  it("every column the adapter reads or writes exists in the file", () => {
    for (const column of ["account_id", "charges_enabled", "payouts_enabled", "details_submitted", "disabled_reason", "livemode", "connected_at", "status_at", "disconnected_at", "event_id", "type"]) {
      expect(ADAPTER).toContain(column);
      expect(CODE).toMatch(new RegExp(`\\b${column}\\s+(text|boolean|timestamptz|uuid)`));
    }
  });
});
