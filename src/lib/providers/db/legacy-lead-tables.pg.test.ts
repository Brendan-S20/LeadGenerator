import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0029 (issue #22): the old lead project's tables locked to the
// service role. Proven against a scratch cluster with every migration applied.
// The scratch stub creates public.leads with an id column only and no policy,
// so each test first rebuilds the live defect by hand (outreach_drafts and
// runs created, every privilege granted to anon and authenticated, RLS on, one
// "authenticated full access" policy per table), shows it is real, then runs
// 0029 again and proves a plain authenticated user and anon are refused
// select, insert, update and delete while service_role keeps working and
// tenants.lead_id still links. The check file is run both ways: clean after
// 0029, and refusing on the defect. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("providers/db/legacy-lead-tables.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0029_lock_legacy_lead_tables.sql"), "utf8");
const CHECK = readFileSync(join(process.cwd(), "supabase/checks/legacy_lead_tables_lockdown_check.sql"), "utf8");
const TABLES = ["leads", "outreach_drafts", "runs"] as const;

/** The live state before 0029, rebuilt on the scratch stub. */
const LIVE_DEFECT = `
create table if not exists public.outreach_drafts (id uuid primary key default gen_random_uuid(), body text);
create table if not exists public.runs (id bigserial primary key, note text);
${TABLES.map(
  (t) => `
alter table public.${t} enable row level security;
grant all on table public.${t} to anon, authenticated;
drop policy if exists "authenticated full access" on public.${t};
create policy "authenticated full access" on public.${t} for all to authenticated using (true) with check (true);`,
).join("\n")}
grant all on sequence public.runs_id_seq to anon, authenticated;
`;

const asUser = (sql: string) =>
  `select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', false);\nset role authenticated;\n${sql}`;

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

const statements = (t: string) => [
  `select count(*) from public.${t};`,
  `insert into public.${t} (id) values (default);`,
  `update public.${t} set id = id;`,
  `delete from public.${t};`,
];

async function rebuildDefect(s: ScratchStack): Promise<void> {
  await s.sqlAs("postgres", LIVE_DEFECT);
}

describe.skipIf(!config)("scratch Postgres: legacy lead tables lockdown (0029)", () => {
  const stack = useScratchStack(config);

  it("the defect is real before 0029: a signed-up user reads and writes every legacy table", async () => {
    const s = stack();
    await rebuildDefect(s);
    for (const t of TABLES) {
      await s.sqlAs("postgres", asUser(`select count(*) from public.${t}; delete from public.${t};`));
    }
  });

  it("after 0029 a plain authenticated user is refused select, insert, update and delete on all three", async () => {
    const s = stack();
    await rebuildDefect(s);
    await s.sqlAs("postgres", MIGRATION);
    for (const t of TABLES) {
      for (const stmt of statements(t)) {
        expect(await rejects(() => s.sqlAs("postgres", asUser(stmt)))).toMatch(/permission denied/);
      }
    }
  });

  it("after 0029 anon is refused the same four statements", async () => {
    const s = stack();
    await rebuildDefect(s);
    await s.sqlAs("postgres", MIGRATION);
    for (const t of TABLES) {
      for (const stmt of statements(t)) {
        expect(await rejects(() => s.sqlAs("anon", stmt))).toMatch(/permission denied/);
      }
    }
  });

  it("leaves RLS on and no policy, and service_role keeps select, insert, update and delete", async () => {
    const s = stack();
    await rebuildDefect(s);
    await s.sqlAs("postgres", MIGRATION);
    const rows = await s.sql<{ relname: string; rls: boolean; policies: number }>(
      `select c.relname, c.relrowsecurity as rls,
              (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
         from pg_class c where c.oid in ('public.leads'::regclass, 'public.outreach_drafts'::regclass, 'public.runs'::regclass)
        order by c.relname`,
    );
    expect(rows).toEqual([
      { relname: "leads", rls: true, policies: 0 },
      { relname: "outreach_drafts", rls: true, policies: 0 },
      { relname: "runs", rls: true, policies: 0 },
    ]);
    for (const t of TABLES) {
      // The stub's leads.id has no default; the other two do.
      await s.sqlAs(
        "service_role",
        `insert into public.${t} (id) values (${t === "leads" ? "gen_random_uuid()" : "default"});
         update public.${t} set id = id;
         select count(*) from public.${t};
         delete from public.${t};`,
      );
    }
  });

  it("tenants.lead_id still links: the service role sets it and deleting the lead nulls it", async () => {
    const s = stack();
    await s.sqlAs("postgres", MIGRATION);
    const lead = "00000000-0000-4000-8000-0000000000aa";
    await s.sqlAs("service_role", `insert into public.leads (id) values ('${lead}');`);
    await s.sqlAs(
      "postgres",
      `insert into tenants (org_id, slug, lead_id) select id, 'bridge-test', '${lead}' from organizations where name = 'The North';`,
    );
    await s.sqlAs("service_role", `delete from public.leads where id = '${lead}';`);
    const [row] = await s.sql<{ lead_id: string | null }>(`select lead_id from tenants where slug = 'bridge-test'`);
    expect(row).toEqual({ lead_id: null });
  });

  it("is safe to run twice and refuses a policy nobody has reviewed", async () => {
    const s = stack();
    await rebuildDefect(s);
    await s.sqlAs("postgres", MIGRATION);
    await s.sqlAs("postgres", MIGRATION);
    await s.sqlAs("postgres", `create policy "someone else's" on public.runs for select to authenticated using (true);`);
    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toMatch(/0029: public\.runs carries unexpected policies/);
    await s.sqlAs("postgres", `drop policy "someone else's" on public.runs;`);
  });

  it("the check file passes after 0029 and bites on the defect", async () => {
    const s = stack();
    await rebuildDefect(s);
    expect(await rejects(() => s.sqlAs("postgres", CHECK))).toMatch(/LOCKDOWN FAILURE/);
    await s.sqlAs("postgres", MIGRATION);
    await s.sqlAs("postgres", CHECK);
  });
});
