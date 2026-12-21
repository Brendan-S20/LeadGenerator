import { describe, expect, it } from "vitest";
import { postgresReviewMessageIds } from "@/app/_lib/review-requests/message-ids";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { handleReviewMessagePurgeCron, type ReviewMessagePurgeDeps } from "./handler";

// The daily cleanup through the real handler and the real store, on a scratch
// cluster with the real migrations and a fixed clock.
//   (a) retention: kept under 90 days, kept at exactly 90, deleted past it.
//   (b) suppression, unsubscribe and customer rows are never touched.
//   (c) a repeat run purges 0 and leaves every row as it was.
// Plus: 0087 missing answers 200 no_table (the schedule can go live first).

const config = requireScratchOrAnnounceSkip("api/cron/review-message-purge/purge.pg.test.ts");
const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const NOW = new Date("2026-12-20T12:00:00.000Z");
const at = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const DAY = 86_400_000;
const RETENTION = 90 * DAY;
const ADDRESS = "ann@example.com";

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

/** One digest per public table other than the one being cleaned, so "nothing else changed" covers every table. */
async function others(s: ScratchStack): Promise<Record<string, string>> {
  const tables = await s.sql<{ tbl: string }>(
    "select table_name as tbl from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'review_request_messages' order by 1",
  );
  const out: Record<string, string> = {};
  for (const { tbl: t } of tables) {
    out[t] = (await s.sql<{ d: string }>(`select coalesce(md5(string_agg(x::text, '|' order by x::text)), 'empty') as d from public."${t}" x`))[0]!.d;
  }
  return out;
}

const messageRows = (s: ScratchStack) =>
  s.sql<{ message_id: string; sent_at: string }>("select message_id, sent_at::text as sent_at from review_request_messages order by message_id");

describe.skipIf(!config)("scratch Postgres: review message purge cron (0087)", () => {
  const stack = useScratchStack(config);
  const deps = (patch: Partial<ReviewMessagePurgeDeps> = {}): ReviewMessagePurgeDeps => {
    const h = pgHelpersOf(stack().db);
    if (!h) throw new Error("no helpers");
    return { env: ENV, backend: () => "postgres", messages: () => postgresReviewMessageIds(h), retentionDays: 90, now: () => NOW, log: () => {}, ...patch };
  };
  const runCron = async () => {
    const res = await handleReviewMessagePurgeCron(AUTH, deps());
    return { status: res.status, body: await res.json() };
  };
  async function seedMessages(s: ScratchStack, tenantId: string, customerId: string, rows: [string, number][]): Promise<void> {
    for (const [id, ageMs] of rows) {
      await s.sqlAs(
        "postgres",
        `insert into review_request_messages (tenant_id, customer_id, step, message_id, recipient, sent_at) values ('${tenantId}', '${customerId}', 'request', '${id}', '${ADDRESS}', '${at(ageMs)}');`,
      );
    }
  }

  it("(a) retention: records under 90 days and at exactly 90 days are kept, older ones are deleted", async () => {
    const s = stack();
    const t = await tenant(s, "alpha-roofing");
    const c = await customer(s, t, ADDRESS);
    await seedMessages(s, t, c, [
      ["fresh@mail.test", 1 * DAY],
      ["day89@mail.test", 89 * DAY],
      ["justunder@mail.test", RETENTION - 1_000], // 1 second inside the window
      ["exactly90@mail.test", RETENTION], // strict "older than": kept
      ["justover@mail.test", RETENTION + 1_000], // 1 second past: deleted
      ["day91@mail.test", 91 * DAY],
      ["day400@mail.test", 400 * DAY],
    ]);
    const { status, body } = await runCron();
    expect([status, body]).toEqual([200, { status: "ran", purged: 3, retentionDays: 90 }]);
    expect((await messageRows(s)).map((r) => r.message_id)).toEqual(["day89@mail.test", "exactly90@mail.test", "fresh@mail.test", "justunder@mail.test"]);
  }, 60_000);

  it("(b) suppression, unsubscribe and customer rows are never deleted, even for the address of a purged message", async () => {
    const s = stack();
    const t = await tenant(s, "alpha-roofing");
    const c = await customer(s, t, ADDRESS);
    // Old records for the very address whose messages are about to be purged.
    for (const reason of ["unsubscribe", "hard_bounce", "complaint", "operator"]) {
      await s.sqlAs(
        "postgres",
        `insert into outbound_suppressions (normalized_email, reason, occurred_at, source) values ('${ADDRESS}', '${reason}', '${at(400 * DAY)}', 'unsubscribe_page');`,
      );
    }
    await seedMessages(s, t, c, [["old1@mail.test", 200 * DAY], ["old2@mail.test", 120 * DAY], ["keep@mail.test", 5 * DAY]]);
    const suppressionsBefore = await s.sql("select id, normalized_email, reason, occurred_at::text as occurred_at, source from outbound_suppressions order by id");
    const customersBefore = await s.sql("select * from review_request_customers order by id");
    expect(suppressionsBefore.length).toBeGreaterThanOrEqual(4);
    const before = await others(s);

    const { status, body } = await runCron();
    expect([status, body]).toEqual([200, { status: "ran", purged: 2, retentionDays: 90 }]);

    expect(await s.sql("select id, normalized_email, reason, occurred_at::text as occurred_at, source from outbound_suppressions order by id")).toEqual(suppressionsBefore);
    expect(await s.sql("select * from review_request_customers order by id")).toEqual(customersBefore);
    expect(await others(s)).toEqual(before); // every other table, row for row
  }, 60_000);

  it("(c) a repeat run is safe: 200, purges 0, and leaves every remaining row identical", async () => {
    const s = stack();
    const t = await tenant(s, "alpha-roofing");
    const c = await customer(s, t, ADDRESS);
    await seedMessages(s, t, c, [["old@mail.test", 150 * DAY], ["keep1@mail.test", 10 * DAY], ["keep2@mail.test", RETENTION]]);
    const first = await runCron();
    expect([first.status, first.body]).toEqual([200, { status: "ran", purged: 1, retentionDays: 90 }]);
    const afterFirst = await messageRows(s);
    const otherAfterFirst = await others(s);
    const second = await runCron();
    expect([second.status, second.body]).toEqual([200, { status: "ran", purged: 0, retentionDays: 90 }]);
    expect(await messageRows(s)).toEqual(afterFirst);
    expect(await others(s)).toEqual(otherAfterFirst);
    expect(afterFirst.map((r) => r.message_id)).toEqual(["keep1@mail.test", "keep2@mail.test"]);
  }, 60_000);

  it("with 0087 missing the cron answers 200 no_table and deletes nothing (local scratch only)", async () => {
    const s = stack();
    const before = await others(s);
    await s.sqlAs("postgres", "drop table review_request_messages");
    let last: { status: number; body: unknown } = { status: 0, body: null };
    // PostgREST's schema cache can lag the drop; the first answers may be 500 (42883-style) until it reloads.
    for (let i = 0; i < 20; i++) {
      last = await runCron();
      if ((last.body as { status?: string }).status === "no_table") break;
      await new Promise((r) => setTimeout(r, 250));
    }
    expect([last.status, last.body]).toEqual([200, { status: "no_table" }]);
    expect(await others(s)).toEqual(before);
  }, 60_000);
});
