import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

/**
 * Migration 0013, `promote_site`, on scratch Postgres (the stack applies every
 * migration in order, 0013 included): the one-transaction swap of a served
 * site (ADR-0019 decision 6). Proven by attempt, as the service role:
 * the happy swap, the stale refusal, the payload refusals, the privileges,
 * no moment with zero ready rows seen by a concurrent poller (with a control
 * showing the poller does see the gap the non-atomic path leaves), two racing
 * promotes landing exactly one, and the reversal plus re-apply.
 */

const config = requireScratchOrAnnounceSkip("sites/promote.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0013_promote_site.sql"), "utf8");
const SLUG = "promote-roofing";
const FN = "public.promote_site(text,uuid,jsonb,jsonb)";

function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

const SITE = {
  plan_json: { schema: 1, pagePaths: ["/"] },
  channel: "promote",
  gen_cost_usd: 0,
  gen_ms: 12,
  started_at: "2026-09-25T12:00:00.000Z",
  finished_at: "2026-09-25T12:00:00.012Z",
  qa_report: { passed: true, metrics: { words: 1, readingGrade: 1, sections: 1 }, findings: [] },
};
const pages = (marker: string) => [
  { path: "/", title: "Home", sections: { path: "/" }, rendered_html: `<html>${marker}</html>` },
  { path: "/about", title: "About", meta: {}, sections: { path: "/about" }, rendered_html: `<html>${marker} about</html>` },
];
const j = (value: unknown) => `$j$${JSON.stringify(value)}$j$::jsonb`;
const call = (replaces: string, site: unknown = SITE, pageList: unknown = pages("promoted"), slug = SLUG) =>
  `select public.promote_site('${slug}', '${replaces}', ${j(site)}, ${j(pageList)});`;

async function servedTenant(s: ScratchStack): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${SLUG}' from organizations limit 1;`);
  const { site } = await s.db.sites.insertGeneration(SLUG, {
    planJson: {},
    channel: "fixture-replay",
    costUsd: 0,
    ms: 1,
    startedAt: "2026-09-25T11:00:00.000Z",
    finishedAt: "2026-09-25T11:00:00.001Z",
    qaReport: { passed: true },
    pages: [{ path: "/", title: "Home", sections: [], renderedHtml: "<html>generated</html>" }],
  });
  return site.id;
}

async function readyRows(s: ScratchStack): Promise<{ id: string; version: number; channel: string }[]> {
  return s.sql(`select s.id, s.version, s.channel from sites s join tenants t on t.id = s.tenant_id where t.slug = '${SLUG}' and s.status = 'ready'`);
}

/** A test-only poller: every loop is its own statement, so its own snapshot, the way a preview request reads. */
const POLLER = `
create or replace function nl_test_poll(p_slug text, p_ms int)
returns table (min_ready int, max_ready int, samples int)
language plpgsql volatile as $p$
declare c int; lo int := 1000; hi int := -1; n int := 0; stop_at timestamptz := clock_timestamp() + make_interval(secs => p_ms / 1000.0);
begin
  while clock_timestamp() < stop_at loop
    select count(*) into c from sites s join tenants t on t.id = s.tenant_id where t.slug = p_slug and s.status = 'ready';
    lo := least(lo, c); hi := greatest(hi, c); n := n + 1;
  end loop;
  return query select lo, hi, n;
end $p$;`;

describe.skipIf(!config)("0013 promote_site, on scratch Postgres", () => {
  const stack = useScratchStack(config);

  it("is executable by service_role only", async () => {
    const s = stack();
    const [acl] = await s.sql<Record<string, boolean>>(`select
      has_function_privilege('public', '${FN}', 'execute') as public,
      has_function_privilege('anon', '${FN}', 'execute') as anon,
      has_function_privilege('authenticated', '${FN}', 'execute') as authenticated,
      has_function_privilege('service_role', '${FN}', 'execute') as service_role,
      (select prosecdef from pg_proc where oid = '${FN}'::regprocedure) as security_definer`);
    expect(acl).toEqual({ public: false, anon: false, authenticated: false, service_role: true, security_definer: false });
    const old = await servedTenant(s);
    for (const role of ["anon", "authenticated"]) {
      expect(await rejects(() => s.sqlAs(role, call(old)))).toContain("permission denied for function promote_site");
    }
    expect(await readyRows(s)).toEqual([expect.objectContaining({ id: old })]);
  });

  it("the happy swap: old superseded, new ready at the next version with its pages, in one call", async () => {
    const s = stack();
    const old = await servedTenant(s);
    await s.sqlAs("service_role", call(old));
    const ready = await readyRows(s);
    expect(ready).toHaveLength(1);
    expect(ready[0]).toMatchObject({ version: 2, channel: "promote" });
    const [oldRow] = await s.sql<{ status: string }>(`select status from sites where id = '${old}'`);
    expect(oldRow!.status).toBe("superseded");
    const stored = await s.sql<{ path: string; rendered_html: string; sections: unknown; meta: unknown }>(
      `select path, rendered_html, sections, meta from site_pages where site_id = '${ready[0]!.id}' order by path`,
    );
    expect(stored).toEqual([
      { path: "/", rendered_html: "<html>promoted</html>", sections: { path: "/" }, meta: {} },
      { path: "/about", rendered_html: "<html>promoted about</html>", sections: { path: "/about" }, meta: {} },
    ]);
    const [site] = await s.sql<{ plan_json: unknown; qa_report: unknown; gen_ms: number }>(`select plan_json, qa_report, gen_ms from sites where id = '${ready[0]!.id}'`);
    expect(site).toEqual({ plan_json: SITE.plan_json, qa_report: SITE.qa_report, gen_ms: 12 });
    // The adapter's reader serves the new version.
    expect((await s.db.sites.getReady(SLUG))?.id).toBe(ready[0]!.id);
    // And the function returns that id.
    const [returned] = await s.sql<{ id: string }>(`select public.promote_site('${SLUG}', '${ready[0]!.id}', ${j(SITE)}, ${j(pages("third"))}) as id`);
    expect((await readyRows(s))[0]!.id).toBe(returned!.id);
  });

  it("a stale replaces is refused as NL409 and nothing changes: a superseded id, a stranger's id, nothing served", async () => {
    const s = stack();
    const old = await servedTenant(s);
    await s.sqlAs("service_role", call(old));
    const before = await s.sql(`select id, status, version from sites order by version`);
    for (const replaces of [old, "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a"]) {
      const message = await rejects(() => s.sqlAs("service_role", call(replaces)));
      expect(message).toContain("not the tenant's current ready site");
    }
    expect(await s.sql(`select id, status, version from sites order by version`)).toEqual(before);
    await s.sqlAs("postgres", `update sites set status = 'superseded' where status = 'ready';`);
    expect(await rejects(() => s.sqlAs("service_role", call(old)))).toContain("not the tenant's current ready site");
  });

  it("errors carry the contract's SQLSTATEs: NL409 stale, NL404 unknown slug, 22023 malformed", async () => {
    const s = stack();
    const old = await servedTenant(s);
    // The SQLSTATE, surfaced through a wrapper that re-raises it in the message.
    const stateOf = (sql: string) =>
      rejects(() =>
        s.sqlAs(
          "service_role",
          `do $d$ begin perform ${sql.replace(/^select /, "").replace(/;$/, "")}; exception when others then raise exception 'SQLSTATE=%', sqlstate; end $d$;`,
        ),
      );
    expect(await stateOf(call("9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a"))).toContain("SQLSTATE=NL409");
    expect(await stateOf(call(old, SITE, pages("x"), "no-such-tenant"))).toContain("SQLSTATE=NL404");
    const malformed: [unknown, unknown][] = [
      [{ ...SITE, extra: 1 }, pages("x")],
      [{ ...SITE, plan_json: "not an object" }, pages("x")],
      [{ ...SITE, gen_cost_usd: "free" }, pages("x")],
      [{ ...SITE, gen_ms: 1.5 }, pages("x")],
      [{ ...SITE, started_at: "yesterday" }, pages("x")],
      [{ ...SITE, finished_at: "2026-13-45T99:99:00.000Z" }, pages("x")],
      [{ ...SITE, channel: "" }, pages("x")],
      [SITE, []],
      [SITE, [{ path: "no-slash", title: "t", sections: {}, rendered_html: "<html></html>" }]],
      [SITE, [{ path: "/", title: "t", sections: {}, rendered_html: "" }]],
      [SITE, [{ path: "/", title: "t", rendered_html: "<html></html>" }]],
      [SITE, [{ path: "/", title: "t", sections: {}, rendered_html: "<html></html>", script: "x" }]],
    ];
    for (const [site, pageList] of malformed) {
      expect(await stateOf(call(old, site, pageList)), JSON.stringify([site, pageList]).slice(0, 120)).toContain("SQLSTATE=22023");
    }
    expect((await readyRows(s))[0]!.id).toBe(old);
  });

  it("two promotes racing on the same served site: the second waits on the first's lock, then is refused as stale", async () => {
    const s = stack();
    const old = await servedTenant(s);
    // The first holds its transaction open for a second after the swap, so
    // the second certainly starts while the first is uncommitted.
    const first = s.sqlAs("service_role", `begin;\n${call(old, SITE, pages("a"))}\nselect pg_sleep(1);\ncommit;`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const second = s.sqlAs("service_role", call(old, SITE, pages("b")));
    const outcomes = await Promise.allSettled([first, second]);
    expect(outcomes[0]!.status).toBe("fulfilled");
    expect(outcomes[1]!.status).toBe("rejected");
    expect(String((outcomes[1] as PromiseRejectedResult).reason)).toContain("not the tenant's current ready site");
    const ready = await readyRows(s);
    expect(ready).toHaveLength(1);
    const [home] = await s.sql<{ rendered_html: string }>(`select rendered_html from site_pages where site_id = '${ready[0]!.id}' and path = '/'`);
    expect(home!.rendered_html).toBe("<html>a</html>");
  });

  it("a concurrent poller never sees zero ready rows during promotes; the same poller does see the gap the non-atomic path leaves", async () => {
    const s = stack();
    let current = await servedTenant(s);
    await s.sqlAs("postgres", POLLER);
    const poll = s.sql<{ min_ready: number; max_ready: number; samples: number }>(`select * from nl_test_poll('${SLUG}', 4000)`);
    const promoted: string[] = [];
    await new Promise((resolve) => setTimeout(resolve, 300));
    for (let i = 0; i < 12; i += 1) {
      await s.sqlAs("service_role", call(current, SITE, pages(`v${i}`)));
      current = (await readyRows(s))[0]!.id;
      promoted.push(current);
    }
    const [seen] = await poll;
    expect(promoted).toHaveLength(12);
    expect(seen!.samples).toBeGreaterThan(1000);
    expect(seen).toMatchObject({ min_ready: 1, max_ready: 1 });

    // Control: supersede and insert as two separate commits, with a pause
    // between, as three PostgREST calls would. The poller must see zero.
    const control = s.sql<{ min_ready: number; max_ready: number }>(`select * from nl_test_poll('${SLUG}', 2500)`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await s.sqlAs("service_role", `update sites set status = 'superseded' where id = '${current}';`);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await s.sqlAs(
      "service_role",
      `insert into sites (tenant_id, version, status, plan_json) select tenant_id, 100, 'ready', '{}' from sites where id = '${current}';`,
    );
    const [gap] = await control;
    expect(gap!.min_ready).toBe(0);
  }, 30_000);

  it("the reverse block drops the function and nothing else, and 0013 applies again after it", async () => {
    const s = stack();
    const old = await servedTenant(s);
    await s.sqlAs("postgres", reverseSql());
    const [gone] = await s.sql<{ fn: string | null; ready: number }>(
      `select to_regprocedure('${FN}')::text as fn, (select count(*)::int from sites where status = 'ready') as ready`,
    );
    expect(gone).toEqual({ fn: null, ready: 1 });
    expect((await readyRows(s))[0]!.id).toBe(old);
    await s.sqlAs("postgres", MIGRATION);
    const [back] = await s.sql<{ fn: string | null; anon: boolean; sr: boolean }>(
      `select to_regprocedure('${FN}')::text as fn, has_function_privilege('anon', '${FN}', 'execute') as anon, has_function_privilege('service_role', '${FN}', 'execute') as sr`,
    );
    expect(back).toEqual({ fn: "promote_site(text,uuid,jsonb,jsonb)", anon: false, sr: true });
  });
});
