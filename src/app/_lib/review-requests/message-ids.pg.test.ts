import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { DbError } from "@/lib/providers/db/errors";
import { postgresReviewMessageIds, PURGE_OP } from "./message-ids";

// Migration 0087 on a scratch cluster: the CHECKs, the tenant guard, the unique
// Message-ID, the cascade, no client access, and the real adapter over PostgREST.

const config = requireScratchOrAnnounceSkip("review-requests/message-ids.pg.test.ts");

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
  return (await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`))[0]!.id;
}

async function customer(s: ScratchStack, tenantId: string, email: string): Promise<string> {
  await s.sqlAs(
    "postgres",
    `insert into review_request_customers (tenant_id, name, email, source, owner_statement, stated_by)
     values ('${tenantId}', 'Ann', '${email}', 'owner_single', 'I did business with this person.', 'acct_1');`,
  );
  return (await s.sql<{ id: string }>(`select id from review_request_customers where tenant_id = '${tenantId}' and email = '${email}'`))[0]!.id;
}

describe.skipIf(!config)("scratch Postgres: review_request_messages (0087)", () => {
  const stack = useScratchStack(config);
  const store = () => {
    const h = pgHelpersOf(stack().db);
    if (!h) throw new Error("no helpers");
    return postgresReviewMessageIds(h);
  };

  it("records, resolves with or without brackets, and keeps the first record of an id", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-roofing");
    const c = await customer(s, a, "ann@example.com");
    const m = store();
    expect(await m.record("alpha-roofing", c, "request", "<Id1@Mail.Test>", "Ann@Example.com")).toBe(true);
    expect(await m.record("alpha-roofing", c, "reminder", "id1@mail.test", "other@example.com")).toBe(false);
    expect(await m.recipientOf("id1@mail.test")).toBe("ann@example.com");
    expect(await m.recipientOf("<ID1@mail.test>")).toBe("ann@example.com");
    expect(await m.recipientOf("missing@mail.test")).toBeNull();
    expect(await m.record("alpha-roofing", c, "request", "unknown", "ann@example.com")).toBe(false);
  });

  it("refuses a customer from another tenant, a bad shape, and an unknown step", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-roofing");
    const b = await tenant(s, "bravo-plumbing");
    const cb = await customer(s, b, "bo@example.com");
    await rejects(() => store().record("alpha-roofing", cb, "request", "x1@mail.test", "bo@example.com"));
    expect(await s.sql(`select 1 from review_request_messages`)).toEqual([]);
    await rejects(() => s.sqlAs("postgres", `insert into review_request_messages (tenant_id, customer_id, step, message_id, recipient) values ('${b}', '${cb}', 'request', '<Upper>', 'bo@example.com');`));
    await rejects(() => s.sqlAs("postgres", `insert into review_request_messages (tenant_id, customer_id, step, message_id, recipient) values ('${b}', '${cb}', 'third', 'ok@mail.test', 'bo@example.com');`));
    await rejects(() => s.sqlAs("postgres", `insert into review_request_messages (tenant_id, customer_id, step, message_id, recipient) values ('${b}', '${cb}', 'request', 'ok@mail.test', 'not an address');`));
    void a;
  });

  it("pins the guard's search_path, so a shadowing schema cannot let a customer from another tenant through", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-roofing");
    const b = await tenant(s, "bravo-plumbing");
    const cb = await customer(s, b, "bo@example.com");
    expect(await s.sql(`select proconfig as cfg, prosecdef as definer from pg_proc where proname = 'review_request_messages_guard'`)).toEqual([{ cfg: ["search_path=public, pg_temp"], definer: false }]);
    // A look-alike table earlier on the caller's search_path says the customer is in alpha.
    await s.sqlAs("postgres", `create schema evil; create table evil.review_request_customers (id uuid, tenant_id uuid); insert into evil.review_request_customers values ('${cb}', '${a}');`);
    try {
      await rejects(() =>
        s.sqlAs("postgres", `set search_path = evil, public; insert into public.review_request_messages (tenant_id, customer_id, step, message_id, recipient) values ('${a}', '${cb}', 'request', 'shadow@mail.test', 'bo@example.com');`),
      );
      expect(await s.sql(`select 1 from review_request_messages`)).toEqual([]);
    } finally {
      await s.sqlAs("postgres", "drop schema evil cascade;");
    }
  });

  it("goes with its customer, can't be updated by the service role, and is closed to anon and authenticated", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-roofing");
    const c = await customer(s, a, "ann@example.com");
    await store().record("alpha-roofing", c, "request", "id2@mail.test", "ann@example.com");
    await rejects(() => s.sqlAs("service_role", `update review_request_messages set recipient = 'x@example.com';`));
    await rejects(() => s.sqlAs("anon", `select * from review_request_messages;`));
    await rejects(() => s.sqlAs("authenticated", `select * from review_request_messages;`));
    await s.sqlAs("postgres", `delete from review_request_customers where id = '${c}';`);
    expect(await store().recipientOf("id2@mail.test")).toBeNull();
  });

  it("purges by age through the real adapter, in batches, and leaves newer rows", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-roofing");
    const c = await customer(s, a, "ann@example.com");
    await s.sqlAs(
      "postgres",
      `insert into review_request_messages (tenant_id, customer_id, step, message_id, recipient, sent_at)
       select '${a}', '${c}', 'request', 'old' || g || '@mail.test', 'ann@example.com', now() - interval '120 days' from generate_series(1, 7) g;
       insert into review_request_messages (tenant_id, customer_id, step, message_id, recipient, sent_at)
       values ('${a}', '${c}', 'reminder', 'fresh@mail.test', 'ann@example.com', now() - interval '10 days');`,
    );
    expect(await store().purgeBefore(new Date(Date.now() - 90 * 86_400_000))).toBe(7);
    expect(await store().recipientOf("old1@mail.test")).toBeNull();
    expect(await store().recipientOf("fresh@mail.test")).toBe("ann@example.com");
    expect(await store().purgeBefore(new Date(Date.now() - 90 * 86_400_000))).toBe(0);
  });

  it("with 0087 missing (local scratch only), the purge fails with the code the cron excuses", async () => {
    await stack().sqlAs("postgres", "drop table review_request_messages");
    const missing = (e: unknown) => e instanceof DbError && (e.code === "PGRST205" || e.code === "42P01");
    let err: unknown = null;
    for (let i = 0; i < 20 && !missing(err); i++) {
      err = await store().purgeBefore(new Date()).then(() => null, (e: unknown) => e);
      if (!missing(err)) await new Promise((r) => setTimeout(r, 250));
    }
    expect(missing(err), `got ${String(err)}`).toBe(true);
    expect((err as DbError).op).toBe(PURGE_OP);
  }, 30_000);
});
