import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "../testing/scratch-postgres";

// 0087's down-script on scratch Postgres: apply every migration, run the down,
// show only 0087's objects are gone, then re-apply 0087 and get the same schema.
const config = requireScratchOrAnnounceSkip("message-ids-rollback.pg.test.ts");
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const UP = "supabase/migrations/0087_review_message_ids.sql";
const DOWN = "supabase/rollbacks/0087_review_message_ids.down.sql";

const SNAPSHOT = `
  select 'rel ' || c.relname || ' ' || c.relkind::text as o from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
  union all select 'fn ' || p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  union all select 'policy ' || tablename || ' ' || policyname from pg_policies where schemaname = 'public'
  union all select 'con ' || conrelid::regclass::text || ' ' || conname from pg_constraint where connamespace = 'public'::regnamespace
  union all select 'trg ' || tgrelid::regclass::text || ' ' || tgname from pg_trigger where not tgisinternal
  union all select 'priv ' || table_name || ' ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema = 'public'
  union all select 'enum ' || e.enumlabel from pg_enum e
`;

describe.skipIf(!config)("0087 rollback on scratch Postgres", () => {
  const stack = useScratchStack(config);
  const snap = async () => (await stack().sql<{ o: string }>(SNAPSHOT)).map((r) => r.o).sort();
  const run = (rel: string) => stack().sqlAs("postgres", read(rel));

  it("down removes its objects and nothing else, and 0087 re-applies to the same schema", async () => {
    const before = await snap();
    expect(before).toContain("rel review_request_messages r");
    await run(DOWN);
    const after = await snap();
    const removed = before.filter((o) => !after.includes(o));
    expect(after.filter((o) => !before.includes(o))).toEqual([]);
    expect(removed).toContain("rel review_request_messages r");
    expect(removed).toContain("fn review_request_messages_guard()");
    for (const o of removed) expect(o).toContain("review_request_messages");
    expect(after).toContain("rel review_request_customers r"); // 0042 untouched
    await run(UP);
    expect(await snap()).toEqual(before);
  }, 60_000);

  it("down is safe to run twice", async () => {
    await run(DOWN);
    await run(DOWN);
    await run(UP);
  }, 60_000);

  it("a dry run (BEGIN ... ROLLBACK) leaves the schema unchanged", async () => {
    const before = await snap();
    await stack().sqlAs("postgres", `begin;\n${read(DOWN)}\nrollback;`);
    expect(await snap()).toEqual(before);
  }, 60_000);

  it("down refuses while the table holds rows, and deletes nothing", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, 'rollback-guard' from organizations where name = 'The North';`);
    await s.sqlAs(
      "postgres",
      `insert into review_request_customers (tenant_id, name, email, source, owner_statement, stated_by) select id, 'RB', 'rb@example.test', 'owner_single', 'test', 'test' from tenants where slug = 'rollback-guard';`,
    );
    await s.sqlAs(
      "postgres",
      `insert into review_request_messages (tenant_id, customer_id, step, message_id, recipient)
         select c.tenant_id, c.id, 'request', 'rb-1@example.test', 'rb@example.test' from review_request_customers c where c.email = 'rb@example.test';`,
    );
    await expect(run(DOWN)).rejects.toThrow(/has rows/);
    expect(await s.sql<{ n: number }>("select count(*)::int as n from review_request_messages")).toEqual([{ n: 1 }]);
  }, 60_000);
});
