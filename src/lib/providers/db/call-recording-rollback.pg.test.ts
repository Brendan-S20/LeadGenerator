import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "../../../app/_lib/testing/scratch-postgres";

// 0088's down-script on scratch Postgres: apply every migration, run the down,
// show only set_call_recording is gone, then re-apply 0088 and get the same schema.
const config = requireScratchOrAnnounceSkip("call-recording-rollback.pg.test.ts");
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const UP = "supabase/migrations/0088_call_recording_toggle.sql";
const DOWN = "supabase/rollbacks/0088_call_recording_toggle.down.sql";
const FN = "set_call_recording(uuid,uuid,boolean,text,text,timestamp with time zone)"; // as regprocedure prints it

const SNAPSHOT = `
  select 'rel ' || c.relname || ' ' || c.relkind::text as o from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
  union all select 'fn ' || p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  union all select 'policy ' || tablename || ' ' || policyname from pg_policies where schemaname = 'public'
  union all select 'con ' || conrelid::regclass::text || ' ' || conname from pg_constraint where connamespace = 'public'::regnamespace
  union all select 'trg ' || tgrelid::regclass::text || ' ' || tgname from pg_trigger where not tgisinternal
  union all select 'priv ' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema = 'public'
  union all select 'enum ' || e.enumlabel from pg_enum e
`;

describe.skipIf(!config)("0088 rollback on scratch Postgres", () => {
  const stack = useScratchStack(config);
  const snap = async () => (await stack().sql<{ o: string }>(SNAPSHOT)).map((r) => r.o).sort();
  const run = (rel: string) => stack().sqlAs("postgres", read(rel));

  it("down removes set_call_recording and nothing else, and 0088 re-applies to the same schema", async () => {
    const before = await snap();
    expect(before).toContain(`fn ${FN}`);
    await run(DOWN);
    const after = await snap();
    expect(before.filter((o) => !after.includes(o))).toEqual([`fn ${FN}`]);
    expect(after.filter((o) => !before.includes(o))).toEqual([]);
    expect(await stack().sql("select to_regprocedure('public.set_call_recording(uuid,uuid,boolean,text,text,timestamptz)') as f")).toEqual([{ f: null }]);
    await run(UP);
    expect(await snap()).toEqual(before);
  }, 60_000);

  it("down is safe to run twice, and 0049's tables are untouched", async () => {
    await run(DOWN);
    await run(DOWN);
    const now = await snap();
    expect(now).toContain("rel tracking_numbers r");
    expect(now).toContain("rel call_log r");
    await run(UP);
  }, 60_000);

  it("a dry run (BEGIN ... ROLLBACK) leaves the function in place", async () => {
    const before = await snap();
    await stack().sqlAs("postgres", `begin;\n${read(DOWN)}\nrollback;`);
    expect(await snap()).toEqual(before);
  }, 60_000);
});
