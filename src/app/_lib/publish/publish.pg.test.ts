import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { clearPublishedCache, resolvePublishedTenant } from "@/lib/domains/published";
import { dbPublishStore } from "./store";
import { unpublishTenant } from "./publish";

/**
 * Migration 0032 on scratch Postgres (ADR-0034): the serving rule, RLS,
 * grants, the append-only triggers, the real adapter, and 0027's custom
 * domain rule serving a tenant published through the publish store.
 */

const config = requireScratchOrAnnounceSkip("publish/publish.pg.test.ts");
const stack = useScratchStack(config);
const AT = new Date("2026-10-17T21:00:00.000Z");

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string, opts: { status?: string; published?: boolean; state?: string; live?: boolean | null } = {}) {
  await s.sqlAs(
    "postgres",
    `insert into tenants (org_id, slug, status, published_at) select id, '${slug}', '${opts.status ?? "preview"}', ${opts.published ? "now()" : "null"} from organizations where name = 'The North';
     insert into subscriptions (tenant_id, state, tier, live) select id, '${opts.state ?? "active"}', 'foundation', ${opts.live === undefined ? "true" : String(opts.live)} from tenants where slug = '${slug}';`,
  );
}

async function mode(s: ScratchStack, slug: string): Promise<string | null> {
  const rows = await s.sql<{ r: string | null }>(`select resolve_published_tenant('${slug}') as r`);
  return rows[0]?.r ?? null;
}

describe.skipIf(!config)("0032 publishing on scratch Postgres", () => {
  it("serves only a live, published tenant on an active plan, and names the plan's mode", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing", { status: "live", published: true });
    await tenant(s, "test-roofing", { status: "live", published: true, live: false });
    await tenant(s, "unpub-roofing", { status: "live" });
    await tenant(s, "paused-roofing", { status: "paused", published: true });
    await tenant(s, "due-roofing", { status: "live", published: true, state: "past_due" });
    await tenant(s, "prev-roofing");
    expect(await mode(s, "alpha-roofing")).toBe("live");
    expect(await mode(s, "ALPHA-roofing")).toBe("live");
    expect(await mode(s, "test-roofing")).toBe("test");
    // 0035 (issue #52): a past due plan keeps serving while Stripe retries.
    expect(await mode(s, "due-roofing")).toBe("live");
    for (const slug of ["unpub-roofing", "paused-roofing", "prev-roofing", "nobody-roofing"]) expect(await mode(s, slug)).toBeNull();
  });

  it("the adapter publishes and unpublishes through tenants, and both SQL rules follow on the next call", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await s.sqlAs("postgres", `insert into accounts (id, email) values ('acct_alpha', 'owner@alpha.example')`);
    const store = dbPublishStore(s.db);
    await store.recordReview("alpha-roofing", { accountId: "acct_alpha", ownerEmail: "owner@alpha.example", siteRef: "v1", pagesSha256: "c".repeat(64), paths: ["/"], confirmedAt: AT });
    await store.setState("alpha-roofing", { status: "publishing" });
    await store.setState("alpha-roofing", { status: "live", publishedAt: AT.toISOString() });
    await store.logEvent("alpha-roofing", { action: "publish", result: "live", actor: "owner:acct_alpha", siteRef: "v1", rules: [], at: AT });
    await s.db.tenantDomains.insert("alpha-roofing", "alpha.com", AT);
    await s.db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "verified", records: [], at: AT });

    expect(await mode(s, "alpha-roofing")).toBe("live");
    expect((await s.sql<{ r: string | null }>(`select resolve_custom_domain('alpha.com') as r`))[0]?.r).toBe("alpha-roofing");
    expect(await store.latestReview("alpha-roofing")).toMatchObject({ accountId: "acct_alpha", siteRef: "v1" });
    expect(await store.latestEvent("alpha-roofing", "publish")).toMatchObject({ siteRef: "v1" });

    // The edge lookup through PostgREST as the service role.
    clearPublishedCache();
    const env = { DATA_BACKEND: "postgres", ...s.restEnv, SUPABASE_URL: s.restEnv.SUPABASE_URL.replace(/^http:/, "https:") };
    const local = (url: string, init?: RequestInit) => fetch(url.replace(/^https:/, "http:"), init);
    expect(await resolvePublishedTenant("alpha-roofing", { env, fetch: local as typeof fetch })).toBe("live");

    expect(await unpublishTenant("alpha-roofing", "canceled", "billing", { store })).toBe("unpublished");
    expect(await mode(s, "alpha-roofing")).toBeNull();
    expect((await s.sql<{ r: string | null }>(`select resolve_custom_domain('alpha.com') as r`))[0]?.r ?? null).toBeNull();
    expect(await resolvePublishedTenant("alpha-roofing", { env, fetch: local as typeof fetch })).toBeNull();
    // 0019: never back to preview.
    expect(await rejects(() => store.setState("alpha-roofing", { status: "preview" }))).toMatch(/preview|refused|constraint/i);
  });

  it("RLS is on with no policy, anon and authenticated get nothing, and both tables are append-only", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await s.sqlAs("postgres", `insert into accounts (id, email) values ('acct_alpha', 'owner@alpha.example')`);
    await s.db.publishing.recordReview("alpha-roofing", { accountId: "acct_alpha", ownerEmail: "owner@alpha.example", siteRef: "v1", pagesSha256: "c".repeat(64), paths: ["/"], confirmedAt: AT });
    await s.db.publishing.logEvent("alpha-roofing", { action: "refused", result: "qa_blocked", actor: "owner:acct_alpha", siteRef: null, rules: ["INV-11 state-unknown"], at: AT });
    const rls = await s.sql<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relname in ('publish_reviews','publish_events') order by relname`,
    );
    expect(rls).toEqual([
      { relname: "publish_events", relrowsecurity: true },
      { relname: "publish_reviews", relrowsecurity: true },
    ]);
    expect(await s.sql(`select 1 from pg_policies where tablename in ('publish_reviews','publish_events')`)).toEqual([]);
    for (const role of ["anon", "authenticated"]) {
      expect(await rejects(() => s.sqlAs(role, `select * from publish_reviews`))).toMatch(/permission denied/);
      expect(await rejects(() => s.sqlAs(role, `select * from publish_events`))).toMatch(/permission denied/);
      expect(await rejects(() => s.sqlAs(role, `select resolve_published_tenant('alpha-roofing')`))).toMatch(/permission denied/);
    }
    expect(await rejects(() => s.sqlAs("service_role", `update publish_reviews set owner_email = 'x@y.z'`))).toMatch(/permission denied|append-only/);
    expect(await rejects(() => s.sqlAs("service_role", `delete from publish_events`))).toMatch(/permission denied|append-only/);
    expect(await rejects(() => s.sqlAs("postgres", `update publish_events set result = 'live'`))).toMatch(/append-only/);
    expect(await rejects(() => s.sqlAs("postgres", `delete from publish_reviews`))).toMatch(/append-only/);
    expect(await rejects(() => s.sqlAs("postgres", `insert into publish_events (tenant_id, action, result, actor) select id, 'publish', 'live', 'x' from tenants where slug = 'alpha-roofing'`))).toMatch(/publish_has_ref|check/i);
    expect(await rejects(() => s.sqlAs("postgres", `insert into publish_events (tenant_id, action, result, actor) select id, 'refused', 'Free Text', 'x' from tenants where slug = 'alpha-roofing'`))).toMatch(/check/i);
    expect((await s.db.publishing.latestEvent("alpha-roofing"))?.rules).toEqual(["INV-11 state-unknown"]);
  });
});
