import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { postgresReplyAttemptStore, type ReplyAttempt } from "./attempts";

/**
 * Migration 0090 (issue #69) on a throwaway local cluster, applied on top of
 * main's migrations, through the real adapter and PostgREST. Nothing shared is
 * touched: the harness refuses any Supabase host. Skips loudly without a cluster.
 */

const config = requireScratchOrAnnounceSkip("app/_lib/review-replies/attempts.pg.test.ts");
const AT = "2026-11-12T03:00:00.000Z";

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? `${error.message} ${(error as { stderr?: string }).stderr ?? ""}` : String(error);
  }
  throw new Error("expected the database to refuse");
}

describe.skipIf(!config)("scratch Postgres: review_reply_attempts (0090)", () => {
  const stack = useScratchStack(config);

  async function tenant(s: ScratchStack, slug: string): Promise<ReplyAttempt> {
    const org = `Org ${slug} ${randomUUID()}`;
    await s.sqlAs("postgres", `insert into organizations (name) values ('${org}'); insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
    const grantId = randomUUID();
    await s.sqlAs(
      "postgres",
      `insert into consent_grants (id, tenant_id, class, granted_by, method, evidence) select '${grantId}', id, 'reviews', 'owner', 'portal_toggle', 'test' from tenants where slug = '${slug}';`,
    );
    return { reviewId: "same-review", tenantSlug: slug, connectionId: randomUUID(), grantId, textHash: "a".repeat(64), attemptedAt: AT, sentAt: AT };
  }

  it("keeps two tenants with the same review id apart", async () => {
    const s = stack();
    const store = postgresReplyAttemptStore(pgHelpersOf(s.db)!);
    const a = await tenant(s, "alpha-plumbing");
    const b = await tenant(s, "bravo-plumbing");
    expect(await store.open(a)).toBe(true);
    expect(await store.open(b)).toBe(true);
    expect(await store.open({ ...a, textHash: "b".repeat(64) })).toBe(false);
    expect((await store.get(a.tenantSlug, a.reviewId))!.textHash).toBe(a.textHash);
    await store.mark(a.tenantSlug, a.reviewId, { confirmedAt: AT });
    expect((await store.get(a.tenantSlug, a.reviewId))!.confirmedAt).toBe(AT);
    expect((await store.get(b.tenantSlug, b.reviewId))!.confirmedAt).toBeNull();
    await store.close(a.tenantSlug, a.reviewId);
    expect(await store.list(a.tenantSlug)).toEqual([]);
    expect(await store.list(b.tenantSlug)).toHaveLength(1);
  });

  it("gives one settler the row at a time", async () => {
    const s = stack();
    const store = postgresReplyAttemptStore(pgHelpersOf(s.db)!);
    const a = await tenant(s, "alpha-plumbing");
    await store.open(a);
    const now = new Date(AT);
    const until = new Date(now.getTime() + 600_000);
    const got = await Promise.all([store.claim(a.tenantSlug, a.reviewId, now, until), store.claim(a.tenantSlug, a.reviewId, now, until)]);
    expect(got.sort()).toEqual([false, true]);
    await store.release(a.tenantSlug, a.reviewId);
    expect(await store.claim(a.tenantSlug, a.reviewId, now, until)).toBe(true);
  });

  it("refuses to delete a tenant with an open row, lets no client role in, and service_role changes progress only", async () => {
    const s = stack();
    const store = postgresReplyAttemptStore(pgHelpersOf(s.db)!);
    const a = await tenant(s, "alpha-plumbing");
    await store.open(a);
    // 0001's purge guard already refuses a tenant with a consent grant, which every open row has.
    expect(await rejects(() => s.sqlAs("postgres", "delete from tenants where slug = 'alpha-plumbing';"))).toMatch(/tenant_purge_guard|violates foreign key/);
    // Its own key restricts too, and row security is on. Raises when either is not so.
    await s.sqlAs(
      "postgres",
      `do $$ begin
        if not exists (select 1 from pg_constraint where conrelid = 'public.review_reply_attempts'::regclass and confrelid = 'public.tenants'::regclass and confdeltype = 'r') then raise exception 'tenant key is not on delete restrict'; end if;
        if not exists (select 1 from pg_constraint where conrelid = 'public.review_reply_attempts'::regclass and confrelid = 'public.consent_grants'::regclass and confdeltype = 'r') then raise exception 'consent grant key is not on delete restrict'; end if;
        if not (select relrowsecurity from pg_class where oid = 'public.review_reply_attempts'::regclass) then raise exception 'row security is off'; end if;
      end $$;`,
    );
    for (const role of ["anon", "authenticated"] as const) {
      expect(await rejects(() => s.sqlAs(role, "select * from review_reply_attempts;"))).toMatch(/permission denied/);
    }
    expect(await rejects(() => s.sqlAs("service_role", "update review_reply_attempts set text_hash = repeat('c', 64);"))).toMatch(/permission denied/);
  });

  // Last: it drops the table the tests above use. PostgREST 12 and 14 answer the embedded read differently.
  it("lists no tenant when the table is not there", async () => {
    const s = stack();
    const store = postgresReplyAttemptStore(pgHelpersOf(s.db)!);
    await s.sqlAs("postgres", "drop table review_reply_attempts;");
    // As where the migration was never applied: PostgREST's schema cache does not have the table either.
    await s.sqlAs("postgres", "notify pgrst, 'reload schema';");
    await new Promise((r) => setTimeout(r, 3_000));
    expect(await store.tenants()).toEqual([]);
  });
});
