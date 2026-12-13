import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { postgresBlogStore } from "./blog-posts-postgres";
import { createDbClient } from "./client";
import { silentDbLogger } from "./index";
import { postgresSocialPostsStore } from "./social-posts-postgres";
import { defineSocialIsolationSuite } from "./social-posts.isolation";
import { postsHarness, OWNER as HARNESS_OWNER, SLUG as HARNESS_SLUG } from "@/app/_lib/social/posts-testing";
import { runSocialPublishing } from "@/app/_lib/social/publisher";
import { setPostingMode as switchPostingMode } from "@/app/_lib/social/posts";
import { onProductCreated } from "@/app/_lib/social/triggers";

// Migration 0065 (issue #180) on a scratch cluster over PostgREST: tenant
// isolation for all four tables it adds. Skips loudly without a cluster
// (NORTHLIGHT_SCRATCH_PG_URL and NORTHLIGHT_POSTGREST_BIN, see
// docs/11-running-locally.md); NORTHLIGHT_REQUIRE_SCRATCH_PG=1 makes the skip
// a failure. Never a hosted database: scratch-postgres.ts refuses one.
//
// What this proves, at the schema and the wire:
//   - anon (no key, through PostgREST) and authenticated are refused on every
//     0065 table, for reads and writes;
//   - a stray grant to authenticated still shows an owner session no row of
//     any tenant, because RLS is on with no policy;
//   - the service role reads a tenant's rows only when it filters by tenant,
//     and a setting cannot name another tenant's mode switch (composite FK).
//
// And through the application's own service-role path (#213): the postgres
// SocialPostsStore and BlogStore adapters (social-posts-postgres.ts,
// blog-posts-postgres.ts) pass defineSocialIsolationSuite
// (social-posts.isolation.ts), the adapter test ADR-0062 lists as a blocker
// before 0065 is applied. Passing it does not apply 0065: that still needs
// the real run recorded and Brendan's approval.
//
// And 0065's two functions (issue #216), through the adapter: they are refused
// for anon and authenticated; setPostingMode is one transaction (a failure
// mid-flight leaves no switch row, concurrent switches serialize to one
// consistent chain); claimDue leases with FOR UPDATE SKIP LOCKED (a held job
// is passed over without waiting, concurrent claimers never double-lease and
// each still fills its limit); and the mode returned with each claimed job is
// read under the claim's lock (ADR-0062 N2): a switch in flight is waited for
// and its result is what the claim returns. And the publisher over the postgres
// adapter (compliance ruling on PR #217): a switch to approve-first that commits
// after the claim, once the post is saved as publishing, stops the send at the
// fresh re-check right before it.

const config = requireScratchOrAnnounceSkip("providers/db/social-posts.pg.test.ts");

const RPCS = [
  { name: "social_set_posting_mode", call: (t: string) => `select * from social_set_posting_mode(${q(t)}, 'approve', 'x', 'operator', now())` },
  { name: "social_claim_due_posts", call: () => `select * from social_claim_due_posts(now(), 10)` },
] as const;
const OWNER = { id: "acct_owner_a", kind: "owner" } as const;
const OPERATOR = { id: "op_7", kind: "operator" } as const;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const TABLES = ["social_posting_mode_changes", "social_posting_settings", "blog_posts", "social_posts"] as const;
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

// reset() empties tenants but keeps organizations, so an org looked up by name
// would match one row per earlier test. The tenant takes the id of the org
// inserted in the same statement instead (#213).
async function tenant(s: ScratchStack, slug: string): Promise<string> {
  await s.sqlAs(
    "postgres",
    `with org as (insert into organizations (name) values (${q(`Org ${slug}`)}) returning id)
     insert into tenants (org_id, slug) select id, ${q(slug)} from org;`,
  );
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = ${q(slug)}`);
  return row!.id;
}

/** One row in each 0065 table for the tenant, as the superuser. Returns the mode switch id. */
async function seed(s: ScratchStack, tenantId: string, tag: string): Promise<string> {
  const t = q(tenantId);
  await s.sqlAs(
    "postgres",
    `insert into social_posting_mode_changes (tenant_id, from_mode, to_mode, changed_by, changed_by_kind)
       values (${t}, 'approve', 'auto', ${q(`owner-${tag}`)}, 'owner');
     insert into social_posting_settings (tenant_id, mode, mode_change_id, known_services)
       select ${t}, 'auto', id, array['drain-cleaning'] from social_posting_mode_changes where tenant_id = ${t};
     insert into blog_posts (tenant_id, slug, title, body, publish_on, created_by)
       values (${t}, 'spring-tune-up', 'Spring tune-up', 'Book a spring tune-up.', '2026-11-13', ${q(`owner-${tag}`)});
     insert into social_posts (tenant_id, channel, source, source_id, source_version, text)
       values (${t}, 'facebook', 'service', 'drain-cleaning', 'v1', 'Drain cleaning, same day.');`,
  );
  const [row] = await s.sql<{ id: string }>(`select id from social_posting_mode_changes where tenant_id = ${t}`);
  return row!.id;
}

async function fails(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return String(error);
  }
  throw new Error("expected a refusal");
}

describe.skipIf(!config)("scratch Postgres: tenant isolation for 0065", () => {
  const stack = useScratchStack(config);

  async function world() {
    const s = stack();
    const a = await tenant(s, "alpha-plumbing");
    const b = await tenant(s, "bravo-plumbing");
    const changeA = await seed(s, a, "a");
    const changeB = await seed(s, b, "b");
    return { s, a, b, changeA, changeB };
  }

  it("anon and authenticated are refused on every 0065 table, reads and writes", async () => {
    const { s, a } = await world();
    for (const role of ["anon", "authenticated"]) {
      for (const table of TABLES) {
        expect(await fails(() => s.sqlAs(role, `select 1 from ${table} limit 1;`))).toMatch(/permission denied/);
        expect(await fails(() => s.sqlAs(role, `delete from ${table} where true;`))).toMatch(/permission denied/);
      }
      expect(
        await fails(() =>
          s.sqlAs(role, `insert into blog_posts (tenant_id, slug, title, body, publish_on, created_by) values (${q(a)}, 'x', 'X', 'X', '2026-11-13', 'x');`),
        ),
      ).toMatch(/permission denied/);
    }
  });

  it("anon through PostgREST, with no key, reads none of any tenant's rows", async () => {
    const { s } = await world();
    for (const table of TABLES) {
      const res = await fetch(`${s.restEnv.SUPABASE_URL}/rest/v1/${table}?select=*`);
      expect(res.status, table).toBeGreaterThanOrEqual(400);
      const body = await res.text();
      expect(body, table).not.toMatch(/bravo|alpha|drain-cleaning|spring-tune-up/);
    }
  });

  it("a stray grant to authenticated still shows the owner of A no row of A or B (RLS on, no policy)", async () => {
    const { s, a } = await world();
    const [owner] = await s.sql<{ id: string }>(`select gen_random_uuid() as id`);
    // Inside one transaction that is rolled back: the grant never outlives the check.
    await s.sqlAs(
      "postgres",
      `begin;
       insert into auth.users (id) values (${q(owner!.id)});
       grant select, insert, update, delete on ${TABLES.join(", ")} to authenticated;
       select set_config('request.jwt.claim.sub', ${q(owner!.id)}, true);
       set local role authenticated;
       do $$
       declare n int; t text;
       begin
         foreach t in array array[${TABLES.map(q).join(", ")}] loop
           execute format('select count(*) from public.%I', t) into n;
           if n <> 0 then raise exception '0065 isolation: authenticated saw % rows in %', n, t; end if;
           execute format('update public.%I set tenant_id = tenant_id', t);
           get diagnostics n = row_count;
           if n <> 0 then raise exception '0065 isolation: authenticated updated % rows in %', n, t; end if;
         end loop;
       end $$;
       rollback;`,
    );
    // Nothing changed, and A still has exactly its own rows.
    for (const table of TABLES) {
      const [row] = await s.sql<{ n: number }>(`select count(*)::int as n from ${table} where tenant_id = ${q(a)}`);
      expect(row!.n, table).toBe(1);
    }
  });

  it("the service role over PostgREST returns only A's rows when it reads by A, and none of B's", async () => {
    const { s, a, b } = await world();
    // The app's own service-role client (ADR-0005: client.ts is the only supabase-js importer).
    const client = createDbClient({ env: s.restEnv, logger: silentDbLogger, maxAttempts: 1 });
    for (const table of TABLES) {
      const { data, error } = await client.from(table).select("tenant_id").eq("tenant_id", a);
      expect(error, table).toBeNull();
      expect((data ?? []).map((r: { tenant_id: string }) => r.tenant_id), table).toEqual([a]);
      expect((data ?? []).some((r: { tenant_id: string }) => r.tenant_id === b), table).toBe(false);
    }
  });

  it("a setting cannot name another tenant's mode switch, and a switch cannot be updated or deleted by the service role", async () => {
    const { s, a, changeB } = await world();
    expect(
      await fails(() => s.sqlAs("postgres", `update social_posting_settings set mode_change_id = ${q(changeB)} where tenant_id = ${q(a)};`)),
    ).toMatch(/foreign key/);
    expect(await fails(() => s.sqlAs("service_role", `update social_posting_mode_changes set tenant_id = ${q(a)} where id = ${q(changeB)};`))).toMatch(
      /permission denied/,
    );
    expect(await fails(() => s.sqlAs("service_role", `delete from social_posting_mode_changes where id = ${q(changeB)};`))).toMatch(/permission denied/);
  });

  // The adapters over the scratch stack's service-role key, the same path the
  // app takes (createDbClient). reset() runs before each case, so the two
  // tenants are inserted fresh every time.
  defineSocialIsolationSuite("postgres adapters, scratch", async () => {
    const s = stack();
    await tenant(s, "alpha-plumbing");
    await tenant(s, "bravo-plumbing");
    const options = { env: s.restEnv, logger: silentDbLogger, maxAttempts: 1 };
    return { social: postgresSocialPostsStore(options), blog: postgresBlogStore(options), a: "alpha-plumbing", b: "bravo-plumbing" };
  });

  // ---------------------------------------------------------------- issue #216

  async function adapters() {
    const s = stack();
    const a = await tenant(s, "alpha-plumbing");
    const b = await tenant(s, "bravo-plumbing");
    const social = postgresSocialPostsStore({ env: s.restEnv, logger: silentDbLogger, maxAttempts: 1 });
    return { s, a, b, social };
  }

  /** `n` due social_post jobs for the slug, oldest first, through the adapter. Returns their post ids in age order. */
  async function dueJobs(social: ReturnType<typeof postgresSocialPostsStore>, slug: string, n: number): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const postId = randomUUID();
      await social.enqueue(slug, postId, new Date(Date.now() - (60 - i) * 60_000));
      ids.push(postId);
    }
    return ids;
  }

  it("#216: anon and authenticated cannot run either function, in SQL or through PostgREST with no key", async () => {
    const { s, a } = await adapters();
    for (const role of ["anon", "authenticated"]) {
      for (const rpc of RPCS) expect(await fails(() => s.sqlAs(role, `${rpc.call(a)};`)), `${role} ${rpc.name}`).toMatch(/permission denied/);
    }
    const bodies: Record<string, object> = {
      social_set_posting_mode: { p_tenant_id: a, p_mode: "approve", p_changed_by: "x", p_changed_by_kind: "operator", p_at: new Date().toISOString() },
      social_claim_due_posts: { p_now: new Date().toISOString(), p_limit: 10 },
    };
    for (const rpc of RPCS) {
      const res = await fetch(`${s.restEnv.SUPABASE_URL}/rest/v1/rpc/${rpc.name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(bodies[rpc.name]) });
      expect(res.status, rpc.name).toBeGreaterThanOrEqual(400);
      expect(await res.text(), rpc.name).toMatch(/permission denied/);
    }
    const [row] = await s.sql<{ n: number }>(`select count(*)::int as n from social_posting_mode_changes`);
    expect(row!.n).toBe(0);
  });

  it("#216 setPostingMode: a failure after the switch row is written leaves no switch row and no moved setting", async () => {
    const { s, a, social } = await adapters();
    // A failure injected on the settings write, the second statement the old two-step path ran.
    await s.sqlAs(
      "postgres",
      `create function inject_settings_failure() returns trigger language plpgsql as $f$ begin raise exception 'injected failure'; end $f$;
       create trigger zz_inject_failure before insert or update on social_posting_settings for each row execute function inject_settings_failure();`,
    );
    try {
      await expect(social.setPostingMode("alpha-plumbing", "auto", OWNER, new Date())).rejects.toThrow();
    } finally {
      await s.sqlAs("postgres", `drop trigger zz_inject_failure on social_posting_settings; drop function inject_settings_failure();`);
    }
    const [changes] = await s.sql<{ n: number }>(`select count(*)::int as n from social_posting_mode_changes where tenant_id = ${q(a)}`);
    expect(changes!.n).toBe(0);
    expect(await social.postingMode("alpha-plumbing")).toEqual({ mode: "approve", changeId: null, changedAt: null });
    // And the same switch, with nothing in the way, lands whole.
    const change = await social.setPostingMode("alpha-plumbing", "auto", OWNER, new Date());
    expect(change).toMatchObject({ fromMode: "approve", toMode: "auto", changedBy: OWNER.id, changedByKind: "owner" });
    expect((await social.postingMode("alpha-plumbing")).changeId).toBe(change!.id);
  });

  it("#216 setPostingMode: two concurrent switches to auto leave one winner, one switch row and a setting that names it", async () => {
    const { social } = await adapters();
    const at = new Date();
    const results = await Promise.all([social.setPostingMode("alpha-plumbing", "auto", OWNER, at), social.setPostingMode("alpha-plumbing", "auto", OWNER, at)]);
    const won = results.filter((r) => r !== null);
    expect(won).toHaveLength(1);
    const changes = await social.modeChanges("alpha-plumbing");
    expect(changes.map((c) => c.id)).toEqual([won[0]!.id]);
    expect(await social.postingMode("alpha-plumbing")).toMatchObject({ mode: "auto", changeId: won[0]!.id });
  });

  it("#216 setPostingMode: racing switches both ways serialize to one chain, every row a switch that took effect, the setting naming the last", async () => {
    const { s, a, social } = await adapters();
    const calls = [OWNER, OPERATOR, OWNER, OPERATOR, OWNER, OPERATOR].map((by, i) =>
      social.setPostingMode("alpha-plumbing", by.kind === "owner" ? "auto" : "approve", by, new Date(Date.now() + i)),
    );
    const results = await Promise.all(calls);
    const won = results.filter((r) => r !== null);
    const rows = await s.sql<{ id: string; from_mode: string; to_mode: string }>(
      `select id, from_mode, to_mode from social_posting_mode_changes where tenant_id = ${q(a)}`,
    );
    // No orphan: every switch row is one a call reported as taking effect, and the reverse.
    expect(new Set(rows.map((r) => r.id))).toEqual(new Set(won.map((c) => c!.id)));
    // One chain: each switch moves from the mode the one before it left (the counts alternate).
    const toAuto = rows.filter((r) => r.to_mode === "auto").length;
    const toApprove = rows.filter((r) => r.to_mode === "approve").length;
    expect(toAuto - toApprove).toBeGreaterThanOrEqual(0);
    expect(toAuto - toApprove).toBeLessThanOrEqual(1);
    const state = await social.postingMode("alpha-plumbing");
    expect(state.mode).toBe(toAuto > toApprove ? "auto" : "approve");
    if (rows.length > 0) expect(rows.find((r) => r.id === state.changeId)?.to_mode).toBe(state.mode);
    // An operator still cannot turn auto-post on, and nothing is written when it tries.
    await expect(social.setPostingMode("alpha-plumbing", "auto", OPERATOR, new Date())).rejects.toThrow(/only the owner/);
    const [after] = await s.sql<{ n: number }>(`select count(*)::int as n from social_posting_mode_changes where tenant_id = ${q(a)}`);
    expect(after!.n).toBe(rows.length);
  });

  it("#216 claimDue: a job another session holds is passed over without waiting, and the limit is still filled", async () => {
    const { s, social } = await adapters();
    const ids = await dueJobs(social, "alpha-plumbing", 5);
    // Another run holds the two oldest jobs' rows for two seconds.
    const holder = s.sqlAs(
      "postgres",
      `begin; select id from jobs where type = 'social_post' and period in (${q(ids[0]!)}, ${q(ids[1]!)}) for update; select pg_sleep(2); commit;`,
    );
    await sleep(500);
    const started = Date.now();
    const leased = await social.claimDue(new Date(), 3);
    const took = Date.now() - started;
    await holder;
    expect(leased.map((j) => j.postId)).toEqual(ids.slice(2));
    expect(took).toBeLessThan(1_500);
    for (const j of leased) expect(j).toMatchObject({ status: "running", attempts: 1, tenantSlug: "alpha-plumbing" });
    // Released, the two held jobs are leased next, and nothing is leased twice.
    expect((await social.claimDue(new Date(), 10)).map((j) => j.postId)).toEqual(ids.slice(0, 2));
    expect(await social.claimDue(new Date(), 10)).toEqual([]);
  });

  it("#216 claimDue: two concurrent claimers never lease one job twice, and each fills its limit", async () => {
    const { social } = await adapters();
    await dueJobs(social, "alpha-plumbing", 4);
    await dueJobs(social, "bravo-plumbing", 4);
    const now = new Date();
    const [first, second] = await Promise.all([social.claimDue(now, 4), social.claimDue(now, 4)]);
    expect(first).toHaveLength(4);
    expect(second).toHaveLength(4);
    const all = [...first!, ...second!].map((j) => j.id);
    expect(new Set(all).size).toBe(8);
    expect(await social.claimDue(now, 10)).toEqual([]);
  });

  it("#216 N2: each claimed job carries its tenant's mode and switch, read at the claim; another tenant's mode never leaks", async () => {
    const { social } = await adapters();
    const change = await social.setPostingMode("alpha-plumbing", "auto", OWNER, new Date());
    await dueJobs(social, "alpha-plumbing", 1);
    await dueJobs(social, "bravo-plumbing", 1);
    const leased = await social.claimDue(new Date(), 10);
    const bySlug = Object.fromEntries(leased.map((j) => [j.tenantSlug, j.postingMode]));
    expect(bySlug["alpha-plumbing"]).toMatchObject({ mode: "auto", changeId: change!.id });
    expect(bySlug["alpha-plumbing"]!.changedAt?.getTime()).toBe(change!.changedAt.getTime());
    expect(bySlug["bravo-plumbing"]).toEqual({ mode: "approve", changeId: null, changedAt: null });
  });

  it("#216 N2: a switch to approve-first in flight when the claim runs is waited for, and the claim returns its result", async () => {
    const { s, a, social } = await adapters();
    await social.setPostingMode("alpha-plumbing", "auto", OWNER, new Date());
    await dueJobs(social, "alpha-plumbing", 1);
    // The switch holds the settings row for two seconds before it commits.
    const holder = s.sqlAs(
      "service_role",
      `begin; select * from social_set_posting_mode(${q(a)}, 'approve', 'op_7', 'operator', now()); select pg_sleep(2); commit;`,
    );
    await sleep(500);
    const started = Date.now();
    const [job] = await social.claimDue(new Date(), 10);
    const took = Date.now() - started;
    await holder;
    const now = await social.postingMode("alpha-plumbing");
    expect(now.mode).toBe("approve");
    expect(job!.postingMode).toMatchObject({ mode: "approve", changeId: now.changeId });
    expect(took).toBeGreaterThanOrEqual(800);
  });

  it("#216 N2 re-check: the publisher over the postgres adapter does not send an auto post whose mode flipped after the claim", async () => {
    const s = stack();
    await tenant(s, HARNESS_SLUG);
    const social = postgresSocialPostsStore({ env: s.restEnv, logger: silentDbLogger, maxAttempts: 1 });
    // Facebook only and no photo: the scratch database has no media rows for a photo to reference.
    const h = await postsHarness({ google: false, instagram: false, posts: social });
    await switchPostingMode(HARNESS_SLUG, { mode: "auto", by: { id: HARNESS_OWNER, kind: "owner" } }, h.deps);
    const product = { id: "7d1e2c55-1111-4a2b-9c3d-0000000000f1", name: "Drain snake rental", photos: [], hidden: false } as const;
    expect(await onProductCreated(HARNESS_SLUG, product, h.deps)).toEqual({ kind: "drafted", created: 1, autoApproved: 1 });
    const [post] = await social.list(HARNESS_SLUG);
    expect(post).toMatchObject({ status: "approved", approvalKind: "auto" });

    // The owner turns auto-post off after the claim (RPC) and after the publishing save, before the send.
    let claimedMode: string | null = null;
    let switched = false;
    const watched = {
      ...social,
      claimDue: async (now: Date, limit: number) => {
        const jobs = await social.claimDue(now, limit);
        claimedMode ??= jobs[0]?.postingMode.mode ?? null;
        return jobs;
      },
    };
    const origin = async (slug: string) => {
      if (!switched && (await social.get(HARNESS_SLUG, post!.id))!.status === "publishing") {
        switched = true;
        const out = await switchPostingMode(HARNESS_SLUG, { mode: "approve", by: { id: HARNESS_OWNER, kind: "owner" } }, h.deps);
        expect(out).toMatchObject({ ok: true, change: { toMode: "approve" } });
      }
      return h.publisher.origin(slug);
    };
    expect(await runSocialPublishing({ ...h.publisher, posts: watched, origin })).toMatchObject({ published: 0, skipped: 1, failed: 0, retrying: 0 });
    expect(claimedMode).toBe("auto");
    expect(switched).toBe(true);

    // Nothing sent, no action_log row, the post back to the owner as a draft, the job done.
    expect(h.meta.posts).toEqual([]);
    expect(h.meta.calls.filter((c) => c.startsWith("publish"))).toEqual([]);
    expect((await h.gbp.actions(HARNESS_SLUG)).filter((a) => a.class === "posts")).toEqual([]);
    expect(await social.get(HARNESS_SLUG, post!.id)).toMatchObject({ status: "drafted", approvalKind: null, approvedBy: null, sendStartedAt: null, publishKey: null, externalId: null });
    const [job] = await social.jobs(HARNESS_SLUG);
    expect(job).toMatchObject({ status: "done", lastError: null });
    expect(await social.postingMode(HARNESS_SLUG)).toMatchObject({ mode: "approve" });
  });
});
