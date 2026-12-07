import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0025 (ADR-0028 decision 4, compliance ll1 Part 2): `site_leads`.
// Proven against a scratch cluster with every migration applied: the tenant
// key is required and cascades; no IP or user-agent column exists; the size
// and shape CHECKs; medical_dental refused (LF4); purge_after at most 180 days
// after receipt and only ever moved earlier; only the state columns and
// purge_after update; RLS on with no policies and nothing for anon or
// authenticated; the precondition refuses a second run; the reverse runs by
// its stated steps and 0025 applies again. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("leads/site-leads.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0025_site_leads.sql"), "utf8");

function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

const V = "a".repeat(64);

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'The North';`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

const insert = (tenantId: string, extra = "") =>
  `insert into site_leads (tenant_id, name, phone, pack, form_version${extra ? `, ${extra.split("=")[0]}` : ""}) values ('${tenantId}', 'Ana Ruiz', '6165550142', 'trades_replacement', '${V}'${extra ? `, ${extra.split("=").slice(1).join("=")}` : ""});`;

async function leadId(s: ScratchStack, tenantId: string): Promise<string> {
  const rows = await s.sql<{ id: string }>(`select id from site_leads where tenant_id = '${tenantId}' order by received_at desc, id limit 1`);
  return rows[0]!.id;
}

describe.skipIf(!config)("scratch Postgres: site_leads (0025)", () => {
  const stack = useScratchStack(config);

  it("stores a request as the service role, with a default purge_after 180 days out and no IP column", async () => {
    const s = stack();
    const t = await tenant(s, "vandenberg-roofing");
    await s.sqlAs("service_role", insert(t));
    // Compared as the column default computes it: counting elapsed days gives 179 across a daylight saving change.
    const [row] = await s.sql<{ default_180_days: boolean; attempts: number }>(
      "select purge_after = received_at + interval '180 days' as default_180_days, notify_attempts as attempts from site_leads",
    );
    expect(row).toEqual({ default_180_days: true, attempts: 0 });
    const cols = await s.sql<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'site_leads' order by ordinal_position");
    const names = cols.map((c) => c.column_name);
    expect(names).toEqual([
      "id",
      "tenant_id",
      "received_at",
      "name",
      "phone",
      "email",
      "message",
      "extra",
      "pack",
      "form_version",
      "notified_at",
      "notify_attempts",
      "owner_seen_at",
      "not_request_at",
      "purge_after",
    ]);
    for (const n of names) expect(n).not.toMatch(/ip|agent|addr/);
  });

  it("the tenant key is required and cascades on tenant delete", async () => {
    const s = stack();
    expect(await rejects(() => s.sqlAs("service_role", "insert into site_leads (name, phone, pack, form_version) values ('A', '6165550142', 'trades_replacement', '" + V + "');"))).toMatch(/tenant_id/);
    const t = await tenant(s, "cascade-roofing");
    await s.sqlAs("service_role", insert(t));
    await s.sqlAs("postgres", `delete from tenants where id = '${t}';`);
    const [n] = await s.sql<{ n: number }>("select count(*)::int as n from site_leads");
    expect(n!.n).toBe(0);
  });

  it("refuses an oversized field, a bad form_version, a non-object or oversized extra, and medical_dental (LF4)", async () => {
    const s = stack();
    const t = await tenant(s, "checks-roofing");
    const bad = [
      `insert into site_leads (tenant_id, name, phone, pack, form_version) values ('${t}', '${"x".repeat(101)}', '6165550142', 'trades_replacement', '${V}');`,
      `insert into site_leads (tenant_id, name, phone, pack, form_version) values ('${t}', 'A', '12', 'trades_replacement', '${V}');`,
      `insert into site_leads (tenant_id, name, phone, pack, form_version, message) values ('${t}', 'A', '6165550142', 'trades_replacement', '${V}', '${"x".repeat(1001)}');`,
      `insert into site_leads (tenant_id, name, phone, pack, form_version) values ('${t}', 'A', '6165550142', 'trades_replacement', 'nothex');`,
      `insert into site_leads (tenant_id, name, phone, pack, form_version, extra) values ('${t}', 'A', '6165550142', 'trades_replacement', '${V}', '[1]'::jsonb);`,
      `insert into site_leads (tenant_id, name, phone, pack, form_version, extra) values ('${t}', 'A', '6165550142', 'trades_replacement', '${V}', jsonb_build_object('town_or_zip', repeat('x', 3000)));`,
      `insert into site_leads (tenant_id, name, phone, pack, form_version) values ('${t}', 'A', '6165550142', 'medical_dental', '${V}');`,
    ];
    for (const sql of bad) expect(await rejects(() => s.sqlAs("service_role", sql)), sql.slice(0, 120)).toMatch(/check|violates/i);
  });

  it("purge_after is at most 180 days after receipt, and an update can only move it earlier", async () => {
    const s = stack();
    const t = await tenant(s, "retention-roofing");
    expect(await rejects(() => s.sqlAs("service_role", insert(t, "purge_after=now() + interval '181 days'")))).toMatch(/site_leads_purge_within_180_days/);
    await s.sqlAs("service_role", insert(t));
    const id = await leadId(s, t);
    await s.sqlAs("service_role", `update site_leads set purge_after = received_at + interval '30 days' where id = '${id}';`);
    expect(await rejects(() => s.sqlAs("service_role", `update site_leads set purge_after = received_at + interval '60 days' where id = '${id}';`))).toMatch(
      /0025: purge_after may only move earlier/,
    );
  });

  it("only the state columns and purge_after update; the request itself is immutable", async () => {
    const s = stack();
    const t = await tenant(s, "immutable-roofing");
    await s.sqlAs("service_role", insert(t));
    const id = await leadId(s, t);
    await s.sqlAs("service_role", `update site_leads set notified_at = now(), notify_attempts = 1, owner_seen_at = now(), not_request_at = now() where id = '${id}';`);
    for (const set of ["name = 'B'", "phone = '6165550000'", "message = 'x'", "received_at = now()", `form_version = '${"b".repeat(64)}'`, "pack = 'auto_marine'"]) {
      expect(await rejects(() => s.sqlAs("service_role", `update site_leads set ${set} where id = '${id}';`)), set).toMatch(/permission denied/);
    }
    // The service role deletes (the owner's delete, the purge).
    await s.sqlAs("service_role", `delete from site_leads where id = '${id}';`);
  });

  it("RLS is on with no policies, and anon and authenticated hold nothing", async () => {
    const s = stack();
    const t = await tenant(s, "rls-roofing");
    await s.sqlAs("service_role", insert(t));
    const [rls] = await s.sql<{ on: boolean; policies: number }>(
      "select relrowsecurity as on, (select count(*)::int from pg_policies where tablename = 'site_leads') as policies from pg_class where relname = 'site_leads'",
    );
    expect(rls).toEqual({ on: true, policies: 0 });
    for (const role of ["anon", "authenticated"]) {
      expect(await rejects(() => s.sqlAs(role, "select * from site_leads;")), role).toMatch(/permission denied/);
      expect(await rejects(() => s.sqlAs(role, insert(t))), role).toMatch(/permission denied/);
    }
  });

  it("the precondition refuses a second run", async () => {
    const s = stack();
    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toMatch(/0025: site_leads already exists/);
  });

  it("reverses by its stated steps, then applies again in one transaction", async () => {
    const s = stack();
    // 0063's site_lead_files references site_leads, so its foreign key goes first.
    await s.sqlAs("postgres", `alter table site_lead_files drop constraint site_lead_files_lead_fk;\n${reverseSql()}`);
    const [gone] = await s.sql<{ gone: boolean }>("select (to_regclass('public.site_leads') is null) as gone");
    expect(gone!.gone).toBe(true);
    await s.sqlAs("postgres", `begin;\n${MIGRATION}\ncommit;`);
    const t = await tenant(s, "again-roofing");
    await s.sqlAs("service_role", insert(t));
  });
});
