import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INDEX_ACTOR_MAX, INDEX_APPROVAL_ACTIONS, INDEX_APPROVAL_EVENTS_TABLE, INDEX_PATHS_MAX } from "./indexing";

/**
 * Migration 0057 (issue #41, ADR-0055) against the adapter: the file's
 * shape only. It is never applied by code.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0057_site_indexing.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const quoted = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(",");

describe("0057_site_indexing.sql", () => {
  it("is the only 0057, says it is not applied, names the issue and the ADR, and its down path", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0057_"))).toEqual(["0057_site_indexing.sql"]);
    expect(SQL).toMatch(/^-- 0057: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #41/);
    expect(SQL).toMatch(/ADR-0055/);
    expect(SQL).toMatch(/needs-brendan/);
    expect(SQL).toMatch(/DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("adds the two approval columns to tenants, set together or null together, and nothing else to tenants", () => {
    expect(CODE).toContain("add column index_approved_at timestamptz");
    expect(CODE).toContain(`add column index_approved_by text check (index_approved_by is null or length(btrim(index_approved_by)) between 1 and ${INDEX_ACTOR_MAX})`);
    expect(CODE).toContain("(index_approved_at is null and index_approved_by is null)");
    expect(CODE).toContain("or (index_approved_at is not null and index_approved_by is not null)");
    expect(CODE.match(/alter table tenants/g)).toHaveLength(1);
    expect(CODE).not.toMatch(/drop column|alter column|update tenants/);
  });

  it("creates the adapter's ledger with its action list, limits and the append-only trigger, and touches no serving rule or billing table", () => {
    expect(CODE).toMatch(new RegExp(`create table ${INDEX_APPROVAL_EVENTS_TABLE} \\(`));
    expect(CODE).toContain(`action in (${quoted(INDEX_APPROVAL_ACTIONS)})`);
    expect(CODE).toContain(`length(btrim(actor)) between 1 and ${INDEX_ACTOR_MAX}`);
    expect(CODE).toContain(`cardinality(paths) between 0 and ${INDEX_PATHS_MAX}`);
    expect(CODE).toContain("reason ~ '^[a-z][a-z_]{0,39}$'");
    expect(CODE).toMatch(/create trigger index_approval_events_append_only before update or delete on index_approval_events/);
    expect(CODE).not.toMatch(/resolve_published_tenant|resolve_custom_domain/);
    expect(CODE).not.toMatch(/subscriptions|receipts|stripe/);
  });

  it("is service_role only behind RLS with no policy, select and insert only", () => {
    expect(CODE).toMatch(/alter table index_approval_events enable row level security;/);
    expect(CODE).not.toMatch(/create policy/);
    expect(CODE).toMatch(/revoke all on table index_approval_events from public, anon, authenticated, service_role;/);
    expect(CODE).toMatch(/grant select, insert on table index_approval_events to service_role;/);
    expect(CODE).not.toMatch(/grant [^;]*(update|delete)[^;]*index_approval_events/);
  });
});
