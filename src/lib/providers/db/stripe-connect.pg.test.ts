import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0055 (issue #174) on a scratch cluster: an owner session cannot
// read or write any tenant's connected account id, its own included, and
// service_role can. Skips loudly without a cluster. This session did not run
// it: the brief for #174 forbids applying 0055 to any database.

const config = requireScratchOrAnnounceSkip("providers/db/stripe-connect.pg.test.ts");

const USER_A = "11111111-1111-4111-8111-111111111111";

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string, org: string): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

describe.skipIf(!config)("scratch Postgres: stripe connect accounts (0055)", () => {
  const stack = useScratchStack(config);

  it("tenant isolation: neither anon nor an owner session reads or writes a connected account id", async () => {
    const s = stack();
    await s.sqlAs(
      "postgres",
      `insert into organizations (name) values ('Org A'), ('Org B');
       insert into auth.users (id) values ('${USER_A}');
       insert into org_members (org_id, user_id, role) select id, '${USER_A}', 'owner' from organizations where name = 'Org A';`,
    );
    const a = await tenant(s, "alpha-apparel", "Org A");
    const b = await tenant(s, "bravo-apparel", "Org B");
    await s.sqlAs("service_role", `insert into stripe_connect_accounts (tenant_id, account_id) values ('${a}', 'acct_1ALPHA'), ('${b}', 'acct_1BRAVO');`);
    for (const role of ["authenticated", "anon"]) {
      for (const table of ["stripe_connect_accounts", "stripe_connect_events"]) {
        expect(await rejects(() => s.sqlAs(role, `set request.jwt.claim.sub = '${USER_A}';\nselect * from ${table};`))).toMatch(/permission denied/);
      }
      expect(await rejects(() => s.sqlAs(role, `set request.jwt.claim.sub = '${USER_A}';\nupdate stripe_connect_accounts set account_id = 'acct_1EVIL' where tenant_id = '${b}';`))).toMatch(/permission denied/);
      expect(await rejects(() => s.sqlAs(role, `set request.jwt.claim.sub = '${USER_A}';\ninsert into stripe_connect_accounts (tenant_id, account_id) values ('${a}', 'acct_1EVIL');`))).toMatch(/permission denied/);
    }
    // Even with a grant added inside a transaction, RLS with no policy shows the owner nothing.
    await s.sqlAs(
      "postgres",
      `begin;
       grant select on stripe_connect_accounts to authenticated;
       set local role authenticated;
       set local request.jwt.claim.sub = '${USER_A}';
       do $$ begin
         if (select count(*) from stripe_connect_accounts) <> 0 then raise exception 'ISOLATION: an owner saw a connected account'; end if;
       end $$;
       rollback;`,
    );
    const rows = await s.sql<{ account_id: string }>(`select account_id from stripe_connect_accounts order by account_id`);
    expect(rows.map((r) => r.account_id)).toEqual(["acct_1ALPHA", "acct_1BRAVO"]);
  });

  it("one tenant per account: a second tenant cannot take an account id already held", async () => {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('Org C');`);
    const c = await tenant(s, "charlie-apparel", "Org C");
    const d = await tenant(s, "delta-apparel", "Org C");
    await s.sqlAs("service_role", `insert into stripe_connect_accounts (tenant_id, account_id) values ('${c}', 'acct_1SHARED');`);
    expect(await rejects(() => s.sqlAs("service_role", `insert into stripe_connect_accounts (tenant_id, account_id) values ('${d}', 'acct_1SHARED');`))).toMatch(/duplicate key|unique/);
  });
});
