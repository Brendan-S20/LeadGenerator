import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memorySocialStore } from "./social-connections";

/**
 * Migration 0058 (issue #179) checked as a file, without a database: the
 * tables the store is shaped on, the token column's form, and the
 * service-role-only access that keeps an owner session from reading a Page
 * token (the 0046 and 0055 pattern). This file is not applied; no scratch-cluster run.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0058_social_connections.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const STORE = readFileSync(join(process.cwd(), "src/lib/providers/db/social-connections.ts"), "utf8");

const COLUMNS = ["page_id", "page_name", "ig_account_id", "ig_username", "scopes", "page_token_enc", "connected_at", "last_checked_at", "reconnect_needed_at", "reconnect_reason", "disconnected_at", "expires_at"];

const camel = (c: string) => c.replace(/_([a-z])/g, (_, l: string) => l.toUpperCase());

describe("0058_social_connections.sql", () => {
  it("is the only 0058, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0058_"))).toEqual(["0058_social_connections.sql"]);
    expect(SQL).toMatch(/^-- 0058: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #179/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(SQL).toMatch(/--\s+drop table if exists public\.social_connect_choices;/);
    expect(SQL).toMatch(/--\s+drop table if exists public\.social_connections;/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("one live connection per tenant, one live connection per Page across tenants", () => {
    expect(CODE).toMatch(/create unique index social_connections_live_tenant on social_connections \(tenant_id\) where disconnected_at is null/);
    expect(CODE).toMatch(/create unique index social_connections_live_page on social_connections \(page_id\) where disconnected_at is null/);
    expect(CODE).toMatch(/tenant_id\s+uuid not null references tenants \(id\) on delete cascade/);
  });

  it("the Page token is ciphertext, present while live and null once disconnected; no user token, name or email column", () => {
    expect(CODE).toMatch(/page_token_enc\s+bytea check/);
    expect(CODE).toMatch(/\(disconnected_at is null and page_token_enc is not null\) or \(disconnected_at is not null and page_token_enc is null\)/);
    const tables = CODE.slice(CODE.indexOf("create table social_connections"), CODE.lastIndexOf(");"));
    expect(tables).not.toMatch(/user_token|access_token|\bemail\b|\bname\b(?!\))|phone|secret/i);
    expect(tables).not.toMatch(/page_token\s+text/);
  });

  it("service role only: RLS on, no policy, every client grant revoked", () => {
    expect(CODE).toMatch(/alter table social_connections enable row level security;/);
    expect(CODE).toMatch(/alter table social_connect_choices enable row level security;/);
    expect(CODE).toMatch(/revoke all on table social_connections, social_connect_choices from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert, update on table social_connections to service_role;/);
    expect(CODE).toMatch(/grant select, insert, update, delete on table social_connect_choices to service_role;/);
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/i);
  });

  it("every column the store is shaped on exists in the file, and the store names no column the file lacks", () => {
    for (const column of COLUMNS) {
      expect(CODE).toMatch(new RegExp(`\\b${column}\\s+(text|text\\[\\]|bytea|timestamptz|uuid)`));
      expect(STORE, column).toContain(camel(column));
    }
    expect(CODE).toMatch(/reconnect_reason in \('token_invalid', 'permission_lost', 'page_gone'\)/);
    for (const reason of ["token_invalid", "permission_lost", "page_gone"]) expect(STORE).toContain(`"${reason}"`);
  });

  it("the memory store enforces the two uniqueness rules the file does", async () => {
    const store = memorySocialStore();
    const at = new Date("2026-11-11T15:00:00Z");
    const row = { pageId: "1", pageName: "A", igAccountId: null, igUsername: null, scopes: [], pageTokenEnc: new Uint8Array(40) };
    await store.saveConnection({ tenantSlug: "alpha", ...row }, at);
    await expect(store.saveConnection({ tenantSlug: "bravo", ...row }, at)).rejects.toThrow(/another tenant/);
    const second = await store.saveConnection({ tenantSlug: "alpha", ...row, pageId: "2" }, new Date(at.getTime() + 1));
    expect((await store.forTenant("alpha"))?.id).toBe(second.id);
    expect(await store.liveForPage("1")).toBeNull();
  });
});
