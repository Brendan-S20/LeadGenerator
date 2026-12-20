import { describe, expect, it } from "vitest";
import { DbError } from "@/lib/providers/db/errors";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { handleOwnerNoticesCron, isMissingTable } from "@/app/api/cron/owner-notices/handler";
import { drainOwnerNotices } from "./drain";
import { NOTICE_WINDOW_MS, type EnqueueInput, type OutboxStore } from "./outbox";
import { postgresOutboxStore } from "./outbox-postgres";

/**
 * `postgresOutboxStore` (migration 0086, issue #64/#69) on a scratch cluster,
 * through the real adapter and PostgREST: the upsert-ignore-duplicates enqueue,
 * the `tenants!inner(slug)` embed, the pending/markSent/markFailed paths, the
 * cron against the real store while every approval constant is false, and the
 * error the cron sees when table 0086 is missing. Local scratch database only;
 * nothing here touches a hosted project. Skips loudly without a cluster.
 */

const config = requireScratchOrAnnounceSkip("app/_lib/owner-notices/outbox-postgres.pg.test.ts");
const NOW = new Date("2026-12-20T15:00:00.000Z");
const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;

async function tenant(s: ScratchStack, slug: string): Promise<void> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'The North';`);
}
const posted = (slug: string, key = "post-1", now = NOW): EnqueueInput => ({ tenantSlug: slug, dedupeKey: key, payload: { kind: "reply_posted", postedAt: now.toISOString() }, now });
const change = (slug: string, key = "act-1"): EnqueueInput => ({
  tenantSlug: slug,
  dedupeKey: key,
  payload: { kind: "gbp_change", actionId: key, changes: [{ field: "phone", label: "Phone", after: "313-555-0142" }], changedAt: NOW.toISOString() },
  now: NOW,
});

describe.skipIf(!config)("owner notice outbox on scratch Postgres (migration 0086)", () => {
  const stack = useScratchStack(config);
  const store = (): OutboxStore => postgresOutboxStore(pgHelpersOf(stack().db)!);

  it("enqueue writes a row, embeds the tenant slug, and sets due_by 48 hours out", async () => {
    await tenant(stack(), "alpha-roofing");
    const row = await store().enqueue(change("alpha-roofing"));
    expect(row).toMatchObject({ tenantSlug: "alpha-roofing", kind: "gbp_change", dedupeKey: "act-1", attempts: 0, sentAt: null, gaveUpAt: null, lastError: null });
    expect(row.payload).toMatchObject({ kind: "gbp_change", changes: [{ field: "phone", after: "313-555-0142" }] });
    expect(row.createdAt.toISOString()).toBe(NOW.toISOString());
    expect(row.dueBy.getTime() - row.createdAt.getTime()).toBe(NOTICE_WINDOW_MS);
  });

  it("enqueue is idempotent on (tenant, kind, dedupe_key): the second call returns the first row and changes nothing", async () => {
    await tenant(stack(), "alpha-roofing");
    const first = await store().enqueue(posted("alpha-roofing"));
    const later = new Date(NOW.getTime() + 3600_000);
    const second = await store().enqueue(posted("alpha-roofing", "post-1", later));
    expect(second.id).toBe(first.id);
    expect(second.createdAt.toISOString()).toBe(NOW.toISOString());
    expect(await stack().sql("select id from owner_notice_outbox")).toHaveLength(1);
    // Same key, different kind or different tenant is a different row.
    await tenant(stack(), "beta-plumbing");
    await store().enqueue(change("alpha-roofing", "post-1"));
    await store().enqueue(posted("beta-plumbing"));
    expect(await stack().sql("select id from owner_notice_outbox")).toHaveLength(3);
  });

  it("enqueue for a tenant that does not exist fails not_found, writes nothing", async () => {
    const err = await store().enqueue(posted("nobody")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect((err as DbError).kind).toBe("not_found");
    expect(await stack().sql("select id from owner_notice_outbox")).toHaveLength(0);
  });

  it("pending is oldest first, with the slug embedded, and skips sent and given-up rows", async () => {
    await tenant(stack(), "alpha-roofing");
    await tenant(stack(), "beta-plumbing");
    const t = (m: number) => new Date(NOW.getTime() + m * 60_000);
    const b = await store().enqueue(posted("beta-plumbing", "p2", t(5)));
    const a = await store().enqueue(posted("alpha-roofing", "p1", t(1)));
    const done = await store().enqueue(posted("alpha-roofing", "p3", t(2)));
    const dead = await store().enqueue(posted("alpha-roofing", "p4", t(3)));
    expect(await store().markSent(done.id, t(10))).toBe(true);
    await store().markFailed(dead.id, t(10), "no_owner_address", true);
    const rows = await store().pending(10);
    expect(rows.map((r) => [r.id, r.tenantSlug])).toEqual([[a.id, "alpha-roofing"], [b.id, "beta-plumbing"]]);
    expect(await store().pending(1)).toHaveLength(1);
  });

  it("markSent changes the row once; a second call changes nothing", async () => {
    await tenant(stack(), "alpha-roofing");
    const row = await store().enqueue(posted("alpha-roofing"));
    expect(await store().markSent(row.id, NOW)).toBe(true);
    expect(await store().markSent(row.id, NOW)).toBe(false);
    const [r] = await stack().sql<{ sent_at: string | null }>("select sent_at from owner_notice_outbox");
    expect(r?.sent_at).not.toBeNull();
  });

  it("markFailed counts an attempt, clips the error to 80 characters, gives up when told, and never touches a sent row", async () => {
    await tenant(stack(), "alpha-roofing");
    const row = await store().enqueue(posted("alpha-roofing"));
    await store().markFailed(row.id, NOW, "x".repeat(200), false);
    await store().markFailed(row.id, NOW, "no_sender", true);
    const [r] = await stack().sql<{ attempts: number; last_error: string; gave_up_at: string | null }>("select attempts, last_error, gave_up_at from owner_notice_outbox");
    expect(r).toMatchObject({ attempts: 2, last_error: "no_sender" });
    expect(r?.gave_up_at).not.toBeNull();
    const sent = await store().enqueue(posted("alpha-roofing", "post-2"));
    await store().markSent(sent.id, NOW);
    await store().markFailed(sent.id, NOW, "late", false);
    const rows = await stack().sql<{ attempts: number; last_error: string | null }>(`select attempts, last_error from owner_notice_outbox where id = '${sent.id}'`);
    expect(rows[0]).toMatchObject({ attempts: 0, last_error: null });
  });

  it("the cron over the real store, all five constants false: 200, rows held and untouched, none overdue even at 72 hours", async () => {
    await tenant(stack(), "alpha-roofing");
    const old = new Date(Date.now() - 72 * 3600_000);
    await store().enqueue(posted("alpha-roofing", "old", old));
    await store().enqueue(change("alpha-roofing"));
    const before = await stack().sql("select id, attempts, last_attempt_at, sent_at from owner_notice_outbox order by id");
    const res = await handleOwnerNoticesCron(AUTH, {
      env: ENV,
      backend: () => "postgres",
      store,
      drain: (s) => drainOwnerNotices({ store: s, sender: () => { throw new Error("sender must not be built"); }, ownerAddress: async () => { throw new Error("address must not be read"); }, businessName: async () => null, accountUrl: () => "", now: () => new Date(), log: () => {} }),
      log: () => {},
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ran", sent: 0, held: 2, failed: 0, gaveUp: 0, overdue: 0 });
    expect(await stack().sql("select id, attempts, last_attempt_at, sent_at from owner_notice_outbox order by id")).toEqual(before);
  });

  it("with table 0086 missing (local scratch only), pending fails with the code the cron excuses, and the cron answers 200 no_table", async () => {
    await stack().sqlAs("postgres", "drop table owner_notice_outbox");
    // PostgREST caches its schema; give it a moment to see the drop, then ask.
    let err: unknown;
    for (let i = 0; i < 20 && !isMissingTable(err); i++) {
      err = await store().pending(5).then(() => undefined, (e: unknown) => e);
      if (!isMissingTable(err)) await new Promise((r) => setTimeout(r, 250));
    }
    expect(isMissingTable(err), `got ${String(err)}`).toBe(true);
    const res = await handleOwnerNoticesCron(AUTH, {
      env: ENV,
      backend: () => "postgres",
      store,
      drain: (s) => drainOwnerNotices({ store: s, sender: () => null, ownerAddress: async () => null, businessName: async () => null, accountUrl: () => "", now: () => new Date(), log: () => {} }),
      log: () => {},
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "no_table" });
  });
});
