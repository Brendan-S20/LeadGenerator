import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import type { ReviewCustomerInput } from "./types";

// Migration 0042 (issue #65) on a scratch cluster: the CHECKs and the guard
// trigger by direct SQL, tenant isolation as an end user through the
// owns_tenant policy, and the real adapter (supabase-js over PostgREST)
// for add, claim, record and remove. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("providers/db/review-customers.pg.test.ts");

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-10-01T15:00:00.000Z");

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string, org = "The North"): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

const insert = (tenantId: string, email: string, extra = "") =>
  `insert into review_request_customers (tenant_id, name, email, source, owner_statement, stated_by${extra ? ", request_at" : ""})
   values ('${tenantId}', 'Ann', '${email}', 'owner_single', 'I did business with this person.', 'acct_1'${extra ? `, ${extra}` : ""});`;

const customer = (email: string): ReviewCustomerInput => ({
  name: "Ann",
  email,
  source: "owner_csv",
  statement: "I did business with each person I add here.",
  statedBy: "acct_1",
  at: T0,
});

describe.skipIf(!config)("scratch Postgres: review_request_customers (0042)", () => {
  const stack = useScratchStack(config);

  it("refuses a duplicate address, an unnormalized address, an unknown source and a row that has already sent", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", insert(id, "ann@example.com"));
    expect(await rejects(() => s.sqlAs("service_role", insert(id, "ann@example.com")))).toMatch(/review_request_customers_once/);
    expect(await rejects(() => s.sqlAs("service_role", insert(id, "Ann@Example.com")))).toMatch(/email_check/);
    expect(await rejects(() => s.sqlAs("service_role", insert(id, "x@example.com").replace("'owner_single'", "'scraped'")))).toMatch(/source_check/);
    expect(await rejects(() => s.sqlAs("service_role", insert(id, "y@example.com", "now()")))).toMatch(/a new customer has sent nothing/);
  });

  it("each send column once, a reminder only 7 days after a sent request, and a claimed row kept", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", insert(id, "ann@example.com"));
    const set = (sql: string) => s.sqlAs("service_role", `update review_request_customers set ${sql} where tenant_id = '${id}';`);
    expect(await rejects(() => set("reminder_at = now()"))).toMatch(/reminder_after_sent/);
    await set("request_at = now() - interval '8 days'");
    expect(await rejects(() => set("request_at = now()"))).toMatch(/recorded once/);
    expect(await rejects(() => set("reminder_at = now()"))).toMatch(/reminder_after_sent/);
    await set("request_outcome = 'sent'");
    expect(await rejects(() => set("request_outcome = 'failed'"))).toMatch(/recorded once/);
    expect(await rejects(() => set("reminder_at = now() - interval '2 days'"))).toMatch(/reminder_after_sent/);
    await set("reminder_at = now()");
    expect(await rejects(() => set("reminder_at = now() + interval '1 day'"))).toMatch(/recorded once/);
    expect(await rejects(() => set("name = 'Changed'"))).toMatch(/only the request and reminder columns/);
    expect(await rejects(() => s.sqlAs("service_role", `delete from review_request_customers where tenant_id = '${id}';`))).toMatch(/is kept/);
    // The tenant's own deletion still cascades past the kept row.
    await s.sqlAs("postgres", `delete from tenants where id = '${id}';`);
    expect((await s.sql<{ n: number }>("select count(*)::int as n from review_request_customers"))[0]!.n).toBe(0);
  });

  it("tenant isolation: no client role reads the table, and the policy scopes each owner to their own tenant", async () => {
    const s = stack();
    await s.sqlAs(
      "postgres",
      `insert into organizations (name) values ('Org A'), ('Org B');
       insert into auth.users (id) values ('${USER_A}'), ('${USER_B}');
       insert into org_members (org_id, user_id, role) select id, '${USER_A}', 'owner' from organizations where name = 'Org A';
       insert into org_members (org_id, user_id, role) select id, '${USER_B}', 'owner' from organizations where name = 'Org B';`,
    );
    const a = await tenant(s, "alpha-roofing", "Org A");
    const b = await tenant(s, "bravo-roofing", "Org B");
    await s.sqlAs("service_role", insert(a, "ann@example.com"));
    await s.sqlAs("service_role", insert(b, "bo@example.com"));
    await s.sqlAs("service_role", insert(b, "cy@example.com"));
    expect(await rejects(() => s.sqlAs("authenticated", `set request.jwt.claim.sub = '${USER_A}';\nselect * from review_request_customers;`))).toMatch(
      /permission denied/,
    );
    // The policy itself, with a grant that exists only inside this transaction.
    await s.sqlAs(
      "postgres",
      `begin;
       grant select, insert on review_request_customers to authenticated;
       set local role authenticated;
       set local request.jwt.claim.sub = '${USER_A}';
       do $$ begin
         if (select count(*) from review_request_customers) <> 1 then raise exception 'ISOLATION: A saw % rows', (select count(*) from review_request_customers); end if;
         if exists (select 1 from review_request_customers where tenant_id = '${b}') then raise exception 'ISOLATION: A saw B'; end if;
       end $$;
       rollback;`,
    );
    expect(
      await rejects(() =>
        s.sqlAs(
          "postgres",
          `begin;
           grant select, insert on review_request_customers to authenticated;
           set local role authenticated;
           set local request.jwt.claim.sub = '${USER_A}';
           ${insert(b, "evil@example.com")}
           rollback;`,
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("the real adapter: add skips duplicates, one claim wins a race, the reminder waits 7 days, and remove keeps a claimed row", async () => {
    const s = stack();
    await tenant(s, "alpha-roofing");
    await tenant(s, "bravo-roofing");
    const db = s.db;
    const { added, duplicates } = await db.reviewCustomers.add("alpha-roofing", [customer("Ann@Example.com"), customer("ann@example.com"), customer("bo@example.com")]);
    expect(added.map((r) => r.email)).toEqual(["ann@example.com", "bo@example.com"]);
    expect(duplicates).toBe(1);
    expect(await db.reviewCustomers.list("bravo-roofing")).toEqual([]);
    const ann = added[0]!.id;
    const claims = await Promise.all(Array.from({ length: 5 }, () => db.reviewCustomers.claim("alpha-roofing", ann, "request", T0)));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await db.reviewCustomers.record("alpha-roofing", ann, "request", "sent")).toBe(true);
    expect(await db.reviewCustomers.claim("alpha-roofing", ann, "reminder", new Date(T0.getTime() + 6 * DAY))).toBe(false);
    expect(await db.reviewCustomers.claim("bravo-roofing", ann, "reminder", new Date(T0.getTime() + 7 * DAY))).toBe(false);
    expect(await db.reviewCustomers.claim("alpha-roofing", ann, "reminder", new Date(T0.getTime() + 7 * DAY))).toBe(true);
    expect(await db.reviewCustomers.remove("alpha-roofing", ann)).toBe(false);
    expect(await db.reviewCustomers.cancelReminder("alpha-roofing", ann, T0)).toBe(false);
    const bo = added[1]!.id;
    expect(await db.reviewCustomers.cancelReminder("alpha-roofing", bo, T0)).toBe(false);
    expect(await db.reviewCustomers.claim("alpha-roofing", bo, "request", T0)).toBe(true);
    await db.reviewCustomers.record("alpha-roofing", bo, "request", "sent");
    expect(await db.reviewCustomers.cancelReminder("bravo-roofing", bo, T0)).toBe(false);
    expect(await db.reviewCustomers.cancelReminder("alpha-roofing", bo, T0)).toBe(true);
    expect(await db.reviewCustomers.claim("alpha-roofing", bo, "reminder", new Date(T0.getTime() + 8 * DAY))).toBe(false);
    expect(await db.reviewCustomers.remove("alpha-roofing", bo)).toBe(false);
    expect(await db.reviewCustomers.placeIdOf("alpha-roofing")).toBeNull();
    await s.sqlAs("postgres", "update tenants set place_id = 'ChIJN1t_tDeuEmsRUsoyG83frY4' where slug = 'alpha-roofing';");
    expect(await db.reviewCustomers.placeIdOf("alpha-roofing")).toBe("ChIJN1t_tDeuEmsRUsoyG83frY4");
  });
});
