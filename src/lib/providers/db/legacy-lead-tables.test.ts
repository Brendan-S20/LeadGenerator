/**
 * Issue #22: 0029 locks the old lead project's tables (public.leads,
 * public.outreach_drafts, public.runs) to the service role. This reads the
 * migration text, comments stripped so the reversal notes are not read as
 * statements, and holds it to what the issue asks: the open policy dropped,
 * RLS kept on, every privilege revoked from public, anon and authenticated,
 * service_role kept, nothing dropped, no policy created, and every statement
 * guarded for a database that lacks the tables. A second sweep holds every
 * migration to the rule 0029 enforces: no policy open to anon, authenticated
 * or every role with a bare `true`. The scratch run in
 * `legacy-lead-tables.pg.test.ts` proves the same on a migrated database, and
 * supabase/checks/legacy_lead_tables_lockdown_check.sql proves it live.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS = join(process.cwd(), "supabase/migrations");
const FILE = "0029_lock_legacy_lead_tables.sql";

function stripComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

const RAW = readFileSync(join(MIGRATIONS, FILE), "utf8");
const SQL = stripComments(RAW);
const squash = (s: string) => s.replace(/\s+/g, " ").toLowerCase();

/**
 * Every `create policy` statement in a migration that grants a bare `true`
 * to anon, authenticated or (no TO clause) every role. A policy scoped to
 * service_role is allowed: that role bypasses RLS and the policy is inert.
 */
function openPolicies(sql: string): string[] {
  const policies = [...squash(stripComments(sql)).matchAll(/create policy[^;]*/g)].map((m) => m[0]);
  return policies.filter((policy) => {
    const open = /\b(using|with check)\s*\(\s*true\s*\)/.test(policy);
    if (!open) return false;
    const to = /\bto\s+([a-z_,\s]+?)\s+(using|with check)\b/.exec(policy);
    if (!to) return true;
    const roles = (to[1] ?? "").split(",").map((r) => r.trim());
    return roles.some((r) => r === "anon" || r === "authenticated" || r === "public");
  });
}

describe("0029 locks the legacy lead tables", () => {
  it("is numbered 0029, leaving 0028 for the start form", () => {
    const names = readdirSync(MIGRATIONS);
    expect(names).toContain(FILE);
    expect(names.filter((n) => n.startsWith("0029_"))).toEqual([FILE]);
  });

  it("names exactly the three legacy tables, in every loop", () => {
    const loops = [...SQL.matchAll(/array\[([^\]]*)\]/g)].map((m) => m[1]).filter((body) => body?.includes("'leads'"));
    expect(loops.length).toBeGreaterThanOrEqual(3);
    for (const body of loops) {
      expect([...(body ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(["leads", "outreach_drafts", "runs"]);
    }
  });

  it("drops the open policy by name, with if exists", () => {
    expect(SQL).toContain(`drop policy if exists "authenticated full access" on public.%I`);
  });

  it("keeps row level security on", () => {
    expect(SQL).toContain("alter table public.%I enable row level security");
    expect(squash(SQL)).not.toMatch(/disable row level security|no force row level security/);
  });

  it("revokes every privilege from public, anon and authenticated, on the table and its sequences", () => {
    expect(SQL).toContain("revoke all on table public.%I from public, anon, authenticated");
    expect(SQL).toContain("revoke all on sequence %s from public, anon, authenticated");
  });

  it("keeps what service_role needs and revokes nothing from it", () => {
    expect(SQL).toContain("grant select, insert, update, delete on table public.%I to service_role");
    expect(squash(SQL)).not.toMatch(/revoke[^;]*service_role/);
  });

  it("grants nothing to anon or authenticated and creates no policy", () => {
    expect(squash(SQL)).not.toMatch(/grant[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/);
    expect(squash(SQL)).not.toContain("create policy");
  });

  it("drops no table, column or data", () => {
    expect(squash(SQL)).not.toMatch(/drop\s+(table|schema|column)|\btruncate\s+(table\s+)?[a-z"]|delete\s+from/);
  });

  it("guards every table by to_regclass and checks its own result", () => {
    expect((SQL.match(/to_regclass\(format\('public\.%I', t\)\) is null/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(SQL).toMatch(/has_table_privilege\(r, rel,/);
    expect(SQL).toMatch(/has_table_privilege\('service_role', rel, r\)/);
  });

  it("keeps a commented reversal and a precondition note, and never enables the thenorth hook", () => {
    expect(RAW).toContain("-- PRECONDITION.");
    expect(RAW).toMatch(/-- -+ reverse/);
    expect(RAW).toContain(`--   create policy "authenticated full access" on public.leads`);
    expect(RAW).not.toMatch(/thenorth_/);
  });
});

describe("no migration opens a policy to anon or authenticated with a bare true", () => {
  const files = readdirSync(MIGRATIONS)
    .filter((name) => /^\d{4}_.*\.sql$/.test(name))
    .sort();

  it.each(files)("%s", (name) => {
    expect(openPolicies(readFileSync(join(MIGRATIONS, name), "utf8"))).toEqual([]);
  });

  it("the sweep bites: the live defect and an unscoped true policy are caught, a service_role one is not", () => {
    expect(openPolicies(`create policy "authenticated full access" on leads for all to authenticated using (true) with check (true);`)).toHaveLength(1);
    expect(openPolicies(`create policy p on t for select using (true);`)).toHaveLength(1);
    expect(openPolicies(`create policy p on t for insert to anon with check ( true );`)).toHaveLength(1);
    expect(openPolicies(`create policy suppression_read on s for select to service_role using (true);`)).toEqual([]);
    expect(openPolicies(`create policy p on t for all using (owns_tenant(tenant_id));`)).toEqual([]);
    expect(openPolicies(`-- create policy p on t for all to authenticated using (true);`)).toEqual([]);
  });
});
