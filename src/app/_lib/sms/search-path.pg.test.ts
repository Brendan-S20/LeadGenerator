import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0054 (issue #12, PR #158): the append-only trigger function on
// sms_consent_events gets a fixed, empty search_path (Supabase advisor
// function_search_path_mutable). Proven against a scratch cluster with every
// migration applied: the function's proconfig carries search_path, a second
// run of 0054 leaves the same state, and the trigger still uses the function
// and still refuses an update. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("sms/search-path.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0054_sms_consent_search_path.sql"), "utf8");

const PROCONFIG = `
  select p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'sms_consent_events_append_only'`;

describe.skipIf(!config)("scratch Postgres: 0054 pins search_path on sms_consent_events_append_only", () => {
  const stack = useScratchStack(config);

  it("the function's proconfig contains search_path, set to empty", async () => {
    const [row] = await stack().sql<{ proconfig: string[] | null }>(PROCONFIG);
    expect(row?.proconfig ?? []).toEqual(expect.arrayContaining([expect.stringMatching(/^search_path=/)]));
    expect(row!.proconfig).toContain('search_path=""');
  });

  it("is safe to re-run: a second 0054 leaves the same setting", async () => {
    const s = stack();
    await s.sql(MIGRATION);
    const [row] = await s.sql<{ proconfig: string[] | null }>(PROCONFIG);
    expect(row!.proconfig).toEqual(['search_path=""']);
  });

  it("leaves the trigger as it was: still bound to the function, still refusing an update", async () => {
    const s = stack();
    const [trigger] = await s.sql<{ bound: boolean }>(`
      select t.tgfoid = 'public.sms_consent_events_append_only()'::regprocedure as bound
      from pg_trigger t
      where t.tgrelid = 'public.sms_consent_events'::regclass and t.tgname = 'sms_consent_events_no_update'`);
    expect(trigger).toEqual({ bound: true });
    let refused = "";
    try {
      // The trigger fires per row, so give it a row to refuse without needing a tenant: disable the FK check only inside this statement's transaction.
      await s.sql(`
        begin;
        set local session_replication_role = replica;
        insert into public.sms_consent_events (tenant_id, phone, event, source, evidence, at)
          values (gen_random_uuid(), '+16165550177', 'opt_out', 'keyword_stop', 'STOP', now());
        set local session_replication_role = origin;
        update public.sms_consent_events set event = 'opt_in';
        commit;`);
    } catch (error) {
      refused = error instanceof Error ? error.message : String(error);
      await s.sql("rollback;").catch(() => undefined);
    }
    expect(refused).toMatch(/sms_consent_events is append only/);
  });
});
