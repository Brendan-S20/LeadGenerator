import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { LEGACY_PRACTICE_AREA_SOURCES, PRACTICE_AREA_SOURCES, STORED_PRACTICE_AREA_SOURCES } from "./practice-area-sources";

// Migration 0023 (docs/03 rulings kk27 item 2, kk28 part 3): the source an
// operator checked, recorded on a practice-area report's resolution. Proven
// against a scratch cluster with every migration applied: the six sources
// (state-neutral since 0031, which also keeps the three legacy names) and
// nothing else; only on a report naming practiceArea; only in the update that
// resolves it (never at insert, never on an open row, never after); the
// precondition refuses a second run; the reverse refuses while a source is
// recorded, then restores 0021's guard and lets 0023 apply again. Skips
// loudly without a cluster.

const config = requireScratchOrAnnounceSkip("sites/verified-source.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0023_fact_correction_verified_source.sql"), "utf8");

function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

const V1 = "a".repeat(64);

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

async function report(s: ScratchStack, tenantId: string, fields: string): Promise<string> {
  await s.sqlAs("service_role", `insert into fact_corrections (tenant_id, facts_version, fields, note, reported_by) values ('${tenantId}', '${V1}', ${fields}, 'x', 'acct_1');`);
  const rows = await s.sql<{ id: string }>(`select id from fact_corrections where tenant_id = '${tenantId}' order by reported_at desc, id limit 1`);
  return rows[0]!.id;
}

const resolve = (id: string, source: string | null) =>
  `update fact_corrections set resolved_at = now(), resolved_by = 'Brendan North', resolution = 'facts_updated'${source === null ? "" : `, verified_source = '${source}'`} where id = '${id}';`;

describe.skipIf(!config)("scratch Postgres: the verified source on a resolution (0023)", () => {
  const stack = useScratchStack(config);

  it("records each of the six sources when a practice-area report is resolved, and nothing else", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    for (const source of PRACTICE_AREA_SOURCES) {
      const r = await report(s, id, "array['practiceArea']");
      await s.sqlAs("service_role", resolve(r, source));
      const [row] = await s.sql<{ verified_source: string }>(`select verified_source from fact_corrections where id = '${r}'`);
      expect(row!.verified_source).toBe(source);
    }
    const r = await report(s, id, "array['practiceArea']");
    for (const bad of ["Google", "owner note", "lara", ""]) {
      expect(await rejects(() => s.sqlAs("service_role", resolve(r, bad))), bad).toMatch(/fact_corrections_verified_source_check/);
    }
  });

  it("0031: still admits the three legacy Michigan names, so rows stored before it stay valid (issue #40)", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    for (const legacy of Object.keys(LEGACY_PRACTICE_AREA_SOURCES)) {
      const r = await report(s, id, "array['practiceArea']");
      await s.sqlAs("service_role", resolve(r, legacy));
      const [row] = await s.sql<{ verified_source: string }>(`select verified_source from fact_corrections where id = '${r}'`);
      expect(row!.verified_source).toBe(legacy);
    }
    const [def] = await s.sql<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'fact_corrections_verified_source_check' and conrelid = 'public.fact_corrections'::regclass",
    );
    for (const name of STORED_PRACTICE_AREA_SOURCES) expect(def!.def).toContain(`'${name}'`);
  });

  it("a report that does not name practiceArea takes no source", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    const r = await report(s, id, "array['phone']");
    expect(await rejects(() => s.sqlAs("service_role", resolve(r, "LARA")))).toMatch(/fact_corrections_source_for_area/);
    await s.sqlAs("service_role", resolve(r, null));
  });

  it("the source is set only by the resolving update: not at insert, not on an open row, not afterwards", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    expect(
      await rejects(() =>
        s.sqlAs("service_role", `insert into fact_corrections (tenant_id, facts_version, fields, note, reported_by, verified_source) values ('${id}', '${V1}', array['practiceArea'], 'x', 'acct_1', 'LARA');`),
      ),
    ).toMatch(/set only by the update that resolves the report/);
    const r = await report(s, id, "array['practiceArea']");
    expect(await rejects(() => s.sqlAs("service_role", `update fact_corrections set verified_source = 'LARA' where id = '${r}';`))).toMatch(/set only by the update that resolves the report/);
    await s.sqlAs("service_role", resolve(r, null));
    expect(await rejects(() => s.sqlAs("service_role", `update fact_corrections set verified_source = 'LARA' where id = '${r}';`))).toMatch(/cannot be changed once recorded/);
  });

  it("the precondition refuses a second run, and changes nothing", async () => {
    const s = stack();
    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toMatch(/0023: fact_corrections.verified_source already exists/);
  });

  it("the reverse refuses while a source is recorded, and drops nothing", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    const r = await report(s, id, "array['practiceArea']");
    await s.sqlAs("service_role", resolve(r, "own website"));
    expect(await rejects(() => s.sqlAs("postgres", reverseSql()))).toMatch(/0023 reverse refused: rows record a verified source/);
    expect(await s.sql("select 1 from fact_corrections where verified_source is not null")).toHaveLength(1);
  });

  it("reverses by its stated steps to 0021's guard, then applies again in one transaction", async () => {
    const s = stack();
    await s.sqlAs("postgres", reverseSql());
    const cols = await s.sql("select 1 from information_schema.columns where table_name = 'fact_corrections' and column_name = 'verified_source'");
    expect(cols).toEqual([]);
    const id = await tenant(s, "pb-firm");
    const r = await report(s, id, "array['practiceArea']");
    await s.sqlAs("service_role", resolve(r, null));
    await s.sqlAs("postgres", `begin;\n${MIGRATION}\ncommit;`);
    const r2 = await report(s, id, "array['practiceArea']");
    await s.sqlAs("service_role", resolve(r2, "LARA"));
  });
});
