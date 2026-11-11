import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INDEX_ACTOR_MAX, INDEX_APPROVAL_ACTIONS, INDEX_APPROVAL_EVENTS_TABLE, INDEX_PATHS_MAX, UNPUBLISH_REVOKE_INDEX_ARGS, UNPUBLISH_REVOKE_INDEX_RPC } from "./indexing";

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

const SQL59 = readFileSync(join(DIR, "0059_unpublish_revokes_index.sql"), "utf8");
const CODE59 = SQL59.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

describe("0059_unpublish_revokes_index.sql", () => {
  it("is the only 0059, says it is not applied, names the issue, the ADR and 0057, and its down path", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0059_"))).toEqual(["0059_unpublish_revokes_index.sql"]);
    expect(readdirSync(DIR).filter((f) => f.startsWith("0058_"))).toEqual([]);
    expect(SQL59).toMatch(/^-- 0059: /);
    expect(SQL59).toMatch(/NOT APPLIED/);
    expect(SQL59).toMatch(/issue #41/);
    expect(SQL59).toMatch(/ADR-0055/);
    expect(SQL59).toMatch(/needs-brendan/);
    expect(SQL59).toMatch(/apply 0057 first/);
    expect(SQL59).toMatch(/DOWN \(by hand\)/);
    expect(CODE59).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("creates the adapter's function with its argument order, does every write in the one body, and never touches preview", () => {
    expect(CODE59).toContain(`create function ${UNPUBLISH_REVOKE_INDEX_RPC}(`);
    const signature = new RegExp(`create function ${UNPUBLISH_REVOKE_INDEX_RPC}\\(\\s*${UNPUBLISH_REVOKE_INDEX_ARGS.map((a) => `${a} \\w+`).join(",\\s*")}\\s*\\) returns jsonb`);
    expect(CODE59).toMatch(signature);
    expect(CODE59).toMatch(/security definer\s+set search_path = public/);
    expect(CODE59).toContain("if p_status not in ('paused', 'offboarding') then");
    expect(CODE59).toContain("where t.slug = lower(p_slug) and t.status in ('live', 'publishing')");
    expect(CODE59).toContain("for update");
    expect(CODE59).toContain("index_approved_at = null,");
    expect(CODE59).toContain("index_approved_by = null");
    expect(CODE59).toContain("insert into publish_events (tenant_id, action, result, actor, site_ref, rules, at)");
    expect(CODE59).toContain("insert into index_approval_events (tenant_id, action, actor, paths, reason, at)");
    expect(CODE59).toContain("values (v_id, 'revoke', btrim(p_actor), '{}', p_reason, p_at)");
    expect(CODE59).toContain("jsonb_build_object('outcome', 'unpublished', 'revoked', v_approved)");
    expect(CODE59).toContain("jsonb_build_object('outcome', 'not_live', 'revoked', false)");
    expect(CODE59).not.toMatch(/'preview'/);
    expect(CODE59).not.toMatch(/create table|alter table|drop /);
    expect(CODE59).not.toMatch(/subscriptions|resolve_published_tenant|resolve_custom_domain/);
  });

  it("is service_role only", () => {
    expect(CODE59).toMatch(/revoke all on function unpublish_tenant_revoke_index\(text, text, text, text, text, timestamptz\) from public, anon, authenticated;/);
    expect(CODE59).toMatch(/grant execute on function unpublish_tenant_revoke_index\(text, text, text, text, text, timestamptz\) to service_role;/);
  });
});
