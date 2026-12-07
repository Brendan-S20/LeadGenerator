import { afterAll, describe, expect, it, vi } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Scratch Postgres: migration 0015, `magic_link_uses`, the record that makes a
// magic link single use. Proves the table, its CHECK and its grants as the
// migration states them, with 0068's one added grant: service_role may insert,
// read and delete (the sweep of expired rows), never update or truncate; anon and authenticated may do nothing; insert-on-conflict-do-nothing is
// the "first use wins" check the db provider's `magicLinkUses.consume` will
// run. The provider method itself is owed (integrations-engineer), so the
// supabase-js wire path is not exercised here yet. Skips loudly without a
// cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("accounts/magic-link-use.pg.test.ts");

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

/** Inserts as service_role and fails (division by zero, at run time) unless exactly `expected` rows were inserted. */
function consumeExpecting(hash: string, expected: 0 | 1): string {
  return `with ins as (
    insert into magic_link_uses (token_hash, expires_at) values ('${hash}', now() + interval '15 minutes')
    on conflict (token_hash) do nothing returning 1
  ) select 1 / ((select count(*) from ins) = ${expected})::int;`;
}

describe.skipIf(!config)("scratch Postgres: magic_link_uses (0015)", () => {
  const stack = useScratchStack(config);

  it("the first insert of a hash wins and a second inserts nothing, as service_role", async () => {
    await stack().sqlAs("service_role", consumeExpecting(HASH_A, 1));
    await stack().sqlAs("service_role", consumeExpecting(HASH_A, 0));
    await stack().sqlAs("service_role", consumeExpecting(HASH_B, 1));
    const rows = await stack().sql<{ token_hash: string }>("select token_hash from magic_link_uses order by token_hash");
    expect(rows.map((r) => r.token_hash)).toEqual([HASH_A, HASH_B]);
  });

  it("refuses anything but a 64-character lowercase hex hash, so a token can never be stored in it", async () => {
    for (const bad of ["1.abc.def.ghi.mac", "A".repeat(64), "a".repeat(63), ""]) {
      await expect(
        stack().sqlAs("service_role", `insert into magic_link_uses (token_hash, expires_at) values ('${bad}', now());`),
        bad,
      ).rejects.toThrow();
    }
  });

  it("a used link stays used: the sweep leaves a live row, and service_role cannot update or truncate", async () => {
    await stack().sqlAs("service_role", consumeExpecting(HASH_A, 1));
    await expect(stack().sqlAs("service_role", "update magic_link_uses set expires_at = now();")).rejects.toThrow(/permission denied/);
    await expect(stack().sqlAs("service_role", "truncate magic_link_uses;")).rejects.toThrow(/permission denied/);
    // 0068 grants delete for the sweep alone. Run the app's own sweep: the
    // unexpired row survives it, so the same hash still inserts nothing.
    expect(await stack().db.magicLinkUses.deleteExpired(new Date().toISOString())).toBe(0);
    await stack().sqlAs("service_role", consumeExpecting(HASH_A, 0));
  });

  it("anon and authenticated can do nothing with it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await expect(stack().sqlAs(role, "select * from magic_link_uses;"), role).rejects.toThrow(/permission denied/);
      await expect(stack().sqlAs(role, consumeExpecting(HASH_B, 1)), role).rejects.toThrow(/permission denied/);
    }
  });

  it("RLS is on with no policies", async () => {
    const [table] = await stack().sql<{ rls: boolean }>("select relrowsecurity as rls from pg_class where relname = 'magic_link_uses'");
    expect(table?.rls).toBe(true);
    const policies = await stack().sql("select policyname from pg_policies where tablename = 'magic_link_uses'");
    expect(policies).toEqual([]);
  });
});
