import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { resolveCustomDomain, clearDomainCache } from "@/lib/domains/resolve";

/** Migration 0027 on scratch Postgres (ADR-0030): the serving rule, RLS, grants and the real adapter. */

const config = requireScratchOrAnnounceSkip("domains/tenant-domains.pg.test.ts");
const stack = useScratchStack(config);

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
    `insert into tenants (org_id, slug, status, published_at) select id, '${slug}', '${opts.status ?? "live"}', ${opts.published === false ? "null" : "now()"} from organizations where name = 'The North';
     insert into subscriptions (tenant_id, state, tier, live) select id, '${opts.state ?? "active"}', 'foundation', ${opts.live === undefined ? "true" : String(opts.live)} from tenants where slug = '${slug}';`,
  );
}

async function resolve(s: ScratchStack, domain: string): Promise<string | null> {
  const rows = await s.sql<{ r: string | null }>(`select resolve_custom_domain('${domain}') as r`);
  return rows[0]?.r ?? null;
}

describe.skipIf(!config)("0027 tenant_domains on scratch Postgres", () => {
  it("serves only a verified domain on a live, published, live-mode tenant that is active or past_due", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await tenant(s, "unpub-roofing", { published: false });
    await tenant(s, "paused-roofing", { status: "paused" });
    await tenant(s, "due-roofing", { state: "past_due" });
    await tenant(s, "test-roofing", { live: false });
    await tenant(s, "gone-roofing", { state: "canceled" });
    for (const [slug, domain] of [
      ["alpha-roofing", "alpha.com"],
      ["unpub-roofing", "unpub.com"],
      ["paused-roofing", "paused.com"],
      ["due-roofing", "due.com"],
      ["test-roofing", "testmode.com"],
      ["gone-roofing", "gone.com"],
    ] as const) {
      await s.db.tenantDomains.insert(slug, domain, new Date());
      await s.db.tenantDomains.updateState(slug, domain, { status: "verified", records: [], at: new Date() });
    }
    expect(await resolve(s, "alpha.com")).toBe("alpha-roofing");
    expect(await resolve(s, "ALPHA.com")).toBe("alpha-roofing");
    // 0035 (#52): a past_due site keeps serving.
    expect(await resolve(s, "due.com")).toBe("due-roofing");
    for (const d of ["unpub.com", "paused.com", "testmode.com", "gone.com", "unknown.com"]) expect(await resolve(s, d)).toBeNull();

    await s.db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "misconfigured", records: [], at: new Date() });
    expect(await resolve(s, "alpha.com")).toBeNull();
  });

  it("the edge resolver reaches the function through PostgREST as the service role", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await s.db.tenantDomains.insert("alpha-roofing", "alpha.com", new Date());
    await s.db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "verified", records: [], at: new Date() });
    clearDomainCache();
    const env = { DATA_BACKEND: "postgres", ...s.restEnv, SUPABASE_URL: s.restEnv.SUPABASE_URL.replace(/^http:/, "https:") };
    // The resolver insists on https; the scratch proxy is http, so route the call back to it.
    const local = (url: string, init?: RequestInit) => fetch(url.replace(/^https:/, "http:"), init);
    expect(await resolveCustomDomain("alpha.com", { env, fetch: local as typeof fetch })).toBe("alpha-roofing");
    clearDomainCache();
    expect(await resolveCustomDomain("nobody.com", { env, fetch: local as typeof fetch })).toBeNull();
  });

  it("refuses our own domains, bad shapes, a second domain per tenant and a taken domain", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await tenant(s, "bravo-roofing");
    for (const bad of ["customerready.app", "x.customerready.app", "y.vercel.app", "www.alpha.com", "Alpha.com", "nodot"]) {
      expect(await rejects(() => s.sqlAs("postgres", `insert into tenant_domains (tenant_id, domain) select id, '${bad}' from tenants where slug = 'alpha-roofing'`))).toMatch(/check/i);
    }
    await s.db.tenantDomains.insert("alpha-roofing", "alpha.com", new Date());
    await expect(s.db.tenantDomains.insert("alpha-roofing", "alpha2.com", new Date())).rejects.toMatchObject({ kind: "conflict" });
    await expect(s.db.tenantDomains.insert("bravo-roofing", "alpha.com", new Date())).rejects.toMatchObject({ kind: "conflict" });
  });

  it("RLS is on, anon and authenticated get nothing, service_role cannot rewrite identity or the event log", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await s.db.tenantDomains.insert("alpha-roofing", "alpha.com", new Date());
    await s.db.tenantDomains.logEvent("alpha-roofing", { domain: "alpha.com", action: "attach", actor: "acct", result: "pending", at: new Date() });
    const rls = await s.sql<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relname in ('tenant_domains','tenant_domain_events') order by relname`,
    );
    expect(rls).toEqual([
      { relname: "tenant_domain_events", relrowsecurity: true },
      { relname: "tenant_domains", relrowsecurity: true },
    ]);
    for (const role of ["anon", "authenticated"]) {
      expect(await rejects(() => s.sqlAs(role, `select * from tenant_domains`))).toMatch(/permission denied/);
      expect(await rejects(() => s.sqlAs(role, `select resolve_custom_domain('alpha.com')`))).toMatch(/permission denied/);
    }
    expect(await rejects(() => s.sqlAs("service_role", `update tenant_domains set domain = 'other.com'`))).toMatch(/permission denied|immutable/);
    expect(await rejects(() => s.sqlAs("service_role", `delete from tenant_domain_events`))).toMatch(/permission denied|append-only/);
    expect(await rejects(() => s.sqlAs("postgres", `update tenant_domain_events set result = 'x'`))).toMatch(/append-only/);
    expect((await s.db.tenantDomains.listForOps()).map((r) => r.domain)).toEqual(["alpha.com"]);
    expect(await s.db.tenantDomains.countEventsSince("alpha-roofing", "attach", new Date(0))).toBe(1);
    expect(await s.db.tenantDomains.remove("alpha-roofing", "alpha.com")).toBe(true);
    expect(await s.db.tenantDomains.getForTenant("alpha-roofing")).toBeNull();
  });

  it("0033: ssl_status starts null, round-trips through the adapter, refuses other values and does not change serving", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await s.db.tenantDomains.insert("alpha-roofing", "alpha.com", new Date());
    expect((await s.db.tenantDomains.getForTenant("alpha-roofing"))?.ssl).toBeNull();
    await s.db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "verified", records: [], at: new Date(), ssl: "pending" });
    expect((await s.db.tenantDomains.getForTenant("alpha-roofing"))?.ssl).toBe("pending");
    // A patch with no SSL state leaves the stored one alone.
    await s.db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "verified", records: [], at: new Date() });
    expect((await s.db.tenantDomains.getForTenant("alpha-roofing"))?.ssl).toBe("pending");
    await s.db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "verified", records: [], at: new Date(), ssl: "issued" });
    expect((await s.db.tenantDomains.getForTenant("alpha-roofing"))?.ssl).toBe("issued");
    expect(await rejects(() => s.sqlAs("postgres", `update tenant_domains set ssl_status = 'maybe'`))).toMatch(/check/i);
    // The serving rule reads verification only, as before 0033.
    await s.db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "verified", records: [], at: new Date(), ssl: "failed" });
    expect(await resolve(s, "alpha.com")).toBe("alpha-roofing");
  });
});
