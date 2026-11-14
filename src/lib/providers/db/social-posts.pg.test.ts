import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { postgresBlogStore } from "./blog-posts-postgres";
import { createDbClient } from "./client";
import { silentDbLogger } from "./index";
import { postgresSocialPostsStore } from "./social-posts-postgres";
import { defineSocialIsolationSuite } from "./social-posts.isolation";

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

const config = requireScratchOrAnnounceSkip("providers/db/social-posts.pg.test.ts");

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
});
