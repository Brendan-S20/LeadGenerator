import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "../../app/_lib/testing/scratch-postgres";

// Each down-script on scratch Postgres: apply every migration, run the
// rollback, show its objects are gone and nothing else changed, then re-apply
// the migration cleanly. Scratch only; nothing else runs these scripts.
const config = requireScratchOrAnnounceSkip("migrations/rollbacks.pg.test.ts");
const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

// Everything a migration can leave behind that a rollback could miss.
const SNAPSHOT = `
  select 'rel ' || c.relname || ' ' || c.relkind::text as o from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
  union all select 'fn ' || p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  union all select 'policy ' || tablename || ' ' || policyname from pg_policies where schemaname = 'public'
  union all select 'con ' || conrelid::regclass::text || ' ' || conname from pg_constraint where connamespace = 'public'::regnamespace
  union all select 'trg ' || tgrelid::regclass::text || ' ' || tgname from pg_trigger where not tgisinternal
  union all select 'priv ' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema = 'public'
  union all select 'enum ' || e.enumlabel from pg_enum e
`;

// 0050 (and 0054, 0076, 0079-0083, which alter its tables) build on 0049's tracking_numbers. The 0049
// down refuses while they exist, so the 0049 cases remove them first and put
// them back at the end.
const SMS_TABLES = ["sms_accounts", "sms_account_events", "sms_messages", "sms_consent_events", "usage_alerts", "usage_ledger"];
const SMS_UPS = readdirSync(join(root, "supabase/migrations")).filter((f) => /^(0050|0054|0076|0079|0080|0081|0082|0083)_/.test(f)).sort().map((f) => `supabase/migrations/${f}`);
const dropSms = `${SMS_TABLES.map((t) => `drop table if exists public.${t} cascade;`).join(" ")} drop function if exists public.sms_consent_events_append_only() cascade;`;

// 0088 (set_call_recording) builds on 0049's tables and the 0049 down refuses while it exists, so the
// 0049 cases run the real 0088 down first (the true rollback order) and the
// afterEach below puts 0088 back.
const UP_0088 = "supabase/migrations/0088_call_recording_toggle.sql";
const DOWN_0088 = "supabase/rollbacks/0088_call_recording_toggle.down.sql";
const FN_0088 = "public.set_call_recording(uuid,uuid,boolean,text,text,timestamptz)";

const CASES = [
  { n: "0049", up: "supabase/migrations/0049_call_tracking.sql", down: "supabase/rollbacks/0049_call_tracking.down.sql", tables: ["call_log", "tracking_numbers"], keeps: ["enum call_recording"] },
  { n: "0086", up: "supabase/migrations/0086_owner_notice_outbox.sql", down: "supabase/rollbacks/0086_owner_notice_outbox.down.sql", tables: ["owner_notice_outbox"], keeps: [] as string[] },
];

describe("rollback files", () => {
  it("live outside supabase/migrations, where nothing applies them", () => {
    expect(readdirSync(join(root, "supabase/migrations")).filter((f) => /\.down\.sql$/.test(f))).toEqual([]);
  });
});

describe.skipIf(!config)("rollbacks on scratch Postgres", () => {
  const stack = useScratchStack(config);
  const snap = async () => (await stack().sql<{ o: string }>(SNAPSHOT)).map((r) => r.o).sort();
  afterEach(async () => {
    // Leave the shared scratch database as the migrations made it.
    for (const c of CASES) {
      if ((await snap()).includes(`rel ${c.tables[0]} r`)) continue;
      await stack().sqlAs("postgres", read(c.up));
    }
    if (!(await snap()).includes("rel sms_accounts r")) for (const f of SMS_UPS) await stack().sqlAs("postgres", read(f));
    if (!(await has0088())) await stack().sqlAs("postgres", read(UP_0088));
  });
  const has0088 = async () => (await stack().sql<{ f: string | null }>(`select to_regprocedure('${FN_0088}')::text as f`))[0]!.f !== null;
  const no0088 = () => stack().sqlAs("postgres", read(DOWN_0088));
  // What the 0049 cases need: 0088 and 0050 rolled back, in that order.
  const prep0049 = async () => {
    await no0088();
    await noSms();
  };
  const noSms = () => stack().sqlAs("postgres", dropSms);
  const run = (rel: string) => stack().sqlAs("postgres", read(rel));

  for (const c of CASES) {
    it(`${c.n}: down removes its objects and nothing else, and the migration re-applies`, async () => {
      if (c.n === "0049") await prep0049();
      const before = await snap();
      for (const t of c.tables) expect(before).toContain(`rel ${t} r`);

      await run(c.down);
      const after = await snap();
      const removed = before.filter((o) => !after.includes(o));
      expect(after.filter((o) => !before.includes(o))).toEqual([]); // adds nothing
      for (const t of c.tables) expect(removed).toContain(`rel ${t} r`);
      // Every removed line belongs to one of this migration's tables.
      for (const o of removed) expect(c.tables.some((t) => o.includes(t))).toBe(true);
      for (const k of c.keeps) expect(after).toContain(k);

      await run(c.up);
      expect(await snap()).toEqual(before);
    }, 60_000);

    it(`${c.n}: down is safe to run twice`, async () => {
      if (c.n === "0049") await prep0049();
      await run(c.down);
      await run(c.down);
      await run(c.up);
    }, 60_000);
  }

  it("0086: down refuses while the table holds rows, and deletes nothing", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, 'rollback-guard' from organizations where name = 'The North';`);
    await s.sqlAs(
      "postgres",
      `insert into owner_notice_outbox (tenant_id, kind, dedupe_key, payload, due_by) select id, 'gbp_change', 'k', '{}', now() from tenants where slug = 'rollback-guard';`,
    );
    await expect(run(CASES[1]!.down)).rejects.toThrow(/has rows/);
    expect(await s.sql<{ n: number }>("select count(*)::int as n from owner_notice_outbox")).toEqual([{ n: 1 }]);
  }, 60_000);

  it("holds an ACCESS EXCLUSIVE lock on its table from before the count until the drop", () => {
    for (const c of CASES) {
      const sql = read(c.down);
      for (const t of c.tables) {
        const lock = sql.indexOf(`lock table public.${t} in access exclusive mode`);
        const count = sql.indexOf(`select count(*) from public.${t}`);
        const drop = sql.indexOf(`drop table if exists public.${t}`);
        expect(lock).toBeGreaterThan(-1);
        expect(lock).toBeLessThan(count);
        expect(count).toBeLessThan(drop);
      }
      // lock, count and drop sit in one DO block, so one transaction.
      expect(sql.match(/\bdo \$\$/g)).toHaveLength(1);
    }
  });

  it("a dry run (BEGIN ... ROLLBACK) leaves the schema unchanged", async () => {
    await prep0049();
    const before = await snap();
    for (const c of CASES) await stack().sqlAs("postgres", `begin;\n${read(c.down)}\nrollback;`);
    expect(await snap()).toEqual(before);
  }, 60_000);

  it("0049: down refuses while 0088's function exists, and changes nothing", async () => {
    expect(await has0088()).toBe(true);
    const full = await snap();
    await expect(run(CASES[0]!.down)).rejects.toThrow(/0088/);
    expect(await snap()).toEqual(full);
    // Rolled back in order (0088 first), the refusal is 0050's, not 0088's.
    await no0088();
    await expect(run(CASES[0]!.down)).rejects.toThrow(/0050/);
  }, 60_000);

  it("0049: down refuses while any of 0050's objects exist, and changes nothing", async () => {
    await no0088();
    const full = await snap();
    expect(full).toContain("rel sms_accounts r");
    await expect(run(CASES[0]!.down)).rejects.toThrow(/0050/);
    expect(await snap()).toEqual(full);
    // Each 0050 object alone is enough to refuse.
    await noSms();
    for (const sql of [
      "create table public.usage_ledger (id int)",
      "create table public.sms_messages (id int)",
      "create function public.sms_consent_events_append_only() returns int language sql as $$ select 1 $$",
    ]) {
      await stack().sqlAs("postgres", sql);
      await expect(run(CASES[0]!.down)).rejects.toThrow(/0050/);
      expect((await snap()).includes("rel call_log r")).toBe(true);
      await noSms();
    }
  }, 90_000);

  it("0049: down is allowed once 0088 and 0050 are gone", async () => {
    await prep0049();
    await run(CASES[0]!.down);
    const after = await snap();
    expect(after).not.toContain("rel call_log r");
    expect(after).not.toContain("rel tracking_numbers r");
  }, 60_000);
});
