import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { LOOKUPS_PER_BUSINESS_PER_DAY as PER, LOOKUPS_PER_DAY_OVERALL as ALL, postgresLookupCap } from "./lookup-cap";

// Migration 0085 (issue #68, #12): the daily cap on paid carrier lookups,
// proven against a scratch cluster with every migration applied, through the
// real adapter and PostgREST. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("sms/lookup-cap.pg.test.ts");
const DAY = "2026-12-15";
const LIMITS = { perBusiness: PER, overall: ALL } as const;

describe.skipIf(!config)("scratch Postgres: 0085 sms_lookup_reserve", () => {
  const stack = useScratchStack(config);
  const store = () => postgresLookupCap(pgHelpersOf(stack().db)!);
  const counts = async () => (await stack().sql<{ scope: string; count: number }>("select scope, count from public.sms_lookup_counts where day = '2026-12-15' order by scope")).map((r) => [r.scope, Number(r.count)]);

  it("30 parallel reservations for one business grant exactly 25", async () => {
    const s = store();
    const results = await Promise.all(Array.from({ length: 30 }, () => s.reserve("kent-plumbing", DAY, LIMITS)));
    expect(results.filter(Boolean)).toHaveLength(PER);
    expect(await counts()).toEqual([["*", PER], ["kent-plumbing", PER]]);
  });

  it("300 parallel reservations over 12 businesses grant exactly 250, none above 25 each", async () => {
    const s = store();
    const results = await Promise.all(Array.from({ length: 300 }, (_, i) => s.reserve(`biz-${i % 12}`, DAY, LIMITS)));
    expect(results.filter(Boolean)).toHaveLength(ALL);
    const rows = await counts();
    expect(rows.find(([k]) => k === "*")![1]).toBe(ALL);
    for (const [k, n] of rows) if (k !== "*") expect(n as number).toBeLessThanOrEqual(PER);
    expect(rows.filter(([k]) => k !== "*").reduce((a, [, n]) => a + (n as number), 0)).toBe(ALL);
  });

  it("a business at its cap does not block another; a new day starts again", async () => {
    const s = store();
    for (let i = 0; i < PER; i += 1) expect(await s.reserve("a", DAY, LIMITS)).toBe(true);
    expect(await s.reserve("a", DAY, LIMITS)).toBe(false);
    expect(await s.reserve("b", DAY, LIMITS)).toBe(true);
    expect(await s.reserve("a", "2026-12-16", LIMITS)).toBe(true);
  });

  it("a refusal counts nothing", async () => {
    const s = store();
    for (let i = 0; i < PER + 5; i += 1) await s.reserve("a", DAY, LIMITS);
    expect(await counts()).toEqual([["*", PER], ["a", PER]]);
  });

  it("only the service role can reach the table and the function, and rows hold no number", async () => {
    const s = stack();
    await s.reset();
    await s.sqlAs("service_role", `select public.sms_lookup_reserve('a', '${DAY}', 25, 250)`);
    for (const role of ["anon", "authenticated"]) {
      await expect(s.sqlAs(role, `select public.sms_lookup_reserve('a', '${DAY}', 25, 250)`)).rejects.toThrow(/permission denied/);
      await expect(s.sqlAs(role, "select * from public.sms_lookup_counts")).rejects.toThrow(/permission denied/);
    }
    const [t] = await s.sql<{ rls: boolean; cfg: string[] }>(`select c.relrowsecurity as rls, (select p.proconfig from pg_proc p where p.proname = 'sms_lookup_reserve') as cfg from pg_class c where c.oid = 'public.sms_lookup_counts'::regclass`);
    expect(t!.rls).toBe(true);
    expect(t!.cfg).toContain('search_path=""');
    const cols = await s.sql<{ column_name: string }>("select column_name from information_schema.columns where table_name = 'sms_lookup_counts' order by 1");
    expect(cols.map((c) => c.column_name)).toEqual(["count", "day", "scope"]);
  });

  it("a bad argument raises instead of counting", async () => {
    const s = stack();
    await expect(s.sqlAs("service_role", `select public.sms_lookup_reserve('*', '${DAY}', 25, 250)`)).rejects.toThrow(/bad arguments/);
    await expect(s.sqlAs("service_role", `select public.sms_lookup_reserve('a', '${DAY}', 0, 250)`)).rejects.toThrow(/bad arguments/);
  });

  it("the migration file says NOT APPLIED and carries its rollback", () => {
    const text = readFileSync(join(process.cwd(), "supabase/migrations/0085_sms_lookup_cap.sql"), "utf8");
    expect(text).toMatch(/NOT APPLIED/);
    expect(text).toMatch(/drop function public\.sms_lookup_reserve/);
    expect(text).toMatch(/drop table public\.sms_lookup_counts/);
  });
});
