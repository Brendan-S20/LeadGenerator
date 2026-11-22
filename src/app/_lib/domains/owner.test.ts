import { beforeEach, describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db/fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { DomainProviderError, fakeDomainProvider, type DomainProvider } from "@/lib/providers/domains";
import type { PublishState } from "@/app/_lib/publish/store";
import { clearDomainCache, resolveCustomDomain } from "@/lib/domains/resolve";
import type { TenantDomainRow } from "@/lib/providers/db";
import {
  ATTACH_LIMIT_PER_HOUR,
  checkOwnerDomain,
  connectOwnerDomain,
  domainDisplay,
  domainsAvailable,
  liveDomainOf,
  ownerDomainView,
  removeTenantDomain,
  type DomainDeps,
} from "./owner";

const live = { state: "active" as const, live: true };
const env = { CONTROL_DOMAIN: "customerready.app", TENANT_ROOT_DOMAIN: "customerready.app" };
const NOW = new Date("2026-10-13T20:00:00.000Z");
const now = () => NOW;
const PUBLISHED: PublishState = { status: "live", publishedAt: "2026-10-01T00:00:00.000Z" };

let db: ReturnType<typeof fakeDb>;
let provider: ReturnType<typeof fakeDomainProvider>;
let publish: PublishState;
let served: Record<string, string>;
let purged: string[];
const deps = (): DomainDeps => ({
  table: db.tenantDomains,
  provider,
  now,
  env,
  publishState: async () => publish,
  resolve: async (d) => served[d] ?? null,
  purge: async (slug) => {
    purged.push(slug);
  },
});

beforeEach(async () => {
  db = fakeDb();
  provider = fakeDomainProvider();
  publish = PUBLISHED;
  served = {};
  purged = [];
  await ensureTenant("alpha-roofing", db);
  await ensureTenant("bravo-roofing", db);
});

describe("owner domains", () => {
  it("is offered on a published, live site with an active live-mode plan, from the #44 publish state", () => {
    expect(domainsAvailable(live, PUBLISHED)).toBe(true);
    expect(domainsAvailable(live, { status: "preview", publishedAt: null })).toBe(false);
    expect(domainsAvailable(live, { status: "paused", publishedAt: PUBLISHED.publishedAt })).toBe(false);
    expect(domainsAvailable(live, { status: "live", publishedAt: null })).toBe(false);
    // Issue #52 (0035): a past due site is still served while Stripe retries, so the gate matches.
    expect(domainsAvailable({ ...live, state: "past_due" }, PUBLISHED)).toBe(true);
    expect(domainsAvailable({ ...live, state: "canceled" }, PUBLISHED)).toBe(false);
    expect(domainsAvailable({ ...live, live: false }, PUBLISHED)).toBe(false);
    expect(domainsAvailable({ ...live, live: null }, PUBLISHED)).toBe(false);
  });

  it("is not offered before the site is live; a live site on a test-mode plan is told Coming soon, never 'once your site is live'", async () => {
    publish = { status: "preview", publishedAt: null };
    expect(await ownerDomainView("alpha-roofing", { state: "claimed", live: true }, deps())).toEqual({ kind: "not_yet", reason: "not_live" });
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "a.com", deps())).toEqual({ ok: false, reason: "not_yet" });
    publish = PUBLISHED;
    // A test-mode subscription never serves a custom domain, so it is not offered one.
    expect(await ownerDomainView("alpha-roofing", { ...live, live: false }, deps())).toEqual({ kind: "not_yet", reason: "plan" });
    expect(await connectOwnerDomain("alpha-roofing", "acct", { ...live, live: false }, "a.com", deps())).toEqual({ ok: false, reason: "not_yet" });
  });

  it("an unreadable publish state closes the form", async () => {
    const failing = { ...deps(), publishState: async () => Promise.reject(new Error("db down")) };
    expect(await ownerDomainView("alpha-roofing", live, failing)).toEqual({ kind: "not_yet", reason: "not_live" });
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "a.com", failing)).toEqual({ ok: false, reason: "not_yet" });
  });

  it("connects, stores the apex, and shows the records", async () => {
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "https://www.Alpha.com/", deps())).toEqual({ ok: true });
    const view = await ownerDomainView("alpha-roofing", live, deps());
    expect(view.kind).toBe("connected");
    if (view.kind !== "connected") return;
    expect(view.row.domain).toBe("alpha.com");
    expect(view.row.status).toBe("pending");
    expect(view.row.records.map((r) => r.type)).toEqual(["A", "CNAME"]);
    expect(provider.has("alpha.com")).toBe(true);
  });

  it("another tenant's domain and our own domains get the same answer", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    const taken = await connectOwnerDomain("bravo-roofing", "acct", live, "www.alpha.com", deps());
    const ours = await connectOwnerDomain("bravo-roofing", "acct", live, "bravo.customerready.app", deps());
    expect(taken).toEqual({ ok: false, reason: "unavailable" });
    expect(ours).toEqual(taken);
    expect(await db.tenantDomains.getForTenant("bravo-roofing")).toBeNull();
  });

  it("a provider refusal leaves no row behind", async () => {
    const refusing: DomainProvider = {
      attach: async () => {
        throw new DomainProviderError("taken", "domains.attach", "x");
      },
      check: async () => {
        throw new Error("unused");
      },
      remove: async () => undefined,
    };
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", { ...deps(), provider: refusing })).toEqual({ ok: false, reason: "unavailable" });
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).toBeNull();
  });

  it("rate-limits attach per tenant", async () => {
    const failing: DomainProvider = { ...provider, attach: async () => { throw new DomainProviderError("unavailable", "x", "x"); } };
    for (let i = 0; i < ATTACH_LIMIT_PER_HOUR; i++) {
      await connectOwnerDomain("alpha-roofing", "acct", live, `a${i}.com`, { ...deps(), provider: failing });
    }
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps())).toEqual({ ok: false, reason: "rate_limited" });
    expect(await connectOwnerDomain("bravo-roofing", "acct", live, "bravo.com", deps())).toEqual({ ok: true });
  });

  it("check writes what the provider reports, SSL included; remove detaches first", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    expect((await db.tenantDomains.getForTenant("alpha-roofing"))?.ssl).toBe("pending");
    provider.setStatus("alpha.com", "verified");
    provider.setSsl("alpha.com", "issued");
    expect(await checkOwnerDomain("alpha-roofing", "acct", live, deps())).toEqual({ ok: true });
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).toMatchObject({ status: "verified", ssl: "issued" });
    expect(await removeTenantDomain("alpha-roofing", "acct", "remove", deps())).toEqual({ ok: true });
    expect(provider.has("alpha.com")).toBe(false);
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).toBeNull();
    expect(await db.tenantDomains.countEventsSince("alpha-roofing", "remove", new Date(0))).toBe(1);
  });

  it("says live with SSL only when the cert is issued and the resolver serves this tenant", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    const view = async () => {
      const v = await ownerDomainView("alpha-roofing", live, deps());
      if (v.kind !== "connected") throw new Error(`expected connected, got ${v.kind}`);
      return { display: domainDisplay(v.row, v.serving), live: liveDomainOf(v) };
    };
    expect(await view()).toEqual({ display: "pending", live: null });

    provider.setStatus("alpha.com", "verifying");
    await checkOwnerDomain("alpha-roofing", "acct", live, deps());
    expect((await view()).display).toBe("verifying");

    provider.setStatus("alpha.com", "misconfigured");
    await checkOwnerDomain("alpha-roofing", "acct", live, deps());
    expect((await view()).display).toBe("misconfigured");

    // Verified, but Vercel has no cert yet: pending, even though the resolver would serve it.
    served["alpha.com"] = "alpha-roofing";
    provider.setStatus("alpha.com", "verified");
    await checkOwnerDomain("alpha-roofing", "acct", live, deps());
    expect(await view()).toEqual({ display: "ssl_pending", live: null });

    provider.setSsl("alpha.com", "failed");
    await checkOwnerDomain("alpha-roofing", "acct", live, deps());
    expect(await view()).toEqual({ display: "ssl_failed", live: null });

    // Issued, but the resolver does not answer this tenant (for example, another slug or a miss).
    provider.setSsl("alpha.com", "issued");
    await checkOwnerDomain("alpha-roofing", "acct", live, deps());
    served["alpha.com"] = "bravo-roofing";
    expect(await view()).toEqual({ display: "not_serving", live: null });
    delete served["alpha.com"];
    expect(await view()).toEqual({ display: "not_serving", live: null });

    served["alpha.com"] = "alpha-roofing";
    expect(await view()).toEqual({ display: "live", live: "alpha.com" });
  });

  it("the resolver is not asked until the cert is issued, and a resolver error is not serving", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    provider.setStatus("alpha.com", "verified");
    await checkOwnerDomain("alpha-roofing", "acct", live, deps());
    let asked = 0;
    const counting = { ...deps(), resolve: async () => (asked++, "alpha-roofing") };
    expect((await ownerDomainView("alpha-roofing", live, counting)) as { serving: boolean }).toMatchObject({ serving: false });
    expect(asked).toBe(0);
    provider.setSsl("alpha.com", "issued");
    await checkOwnerDomain("alpha-roofing", "acct", live, deps());
    const throwing = { ...deps(), resolve: async () => Promise.reject(new Error("timeout")) };
    expect(await ownerDomainView("alpha-roofing", live, throwing)).toMatchObject({ kind: "connected", serving: false });
  });

  it("a row from before 0033 reads as SSL pending, never live, whatever the resolver says", () => {
    const row = (ssl: TenantDomainRow["ssl"]): TenantDomainRow => ({
      slug: "alpha-roofing",
      domain: "alpha.com",
      status: "verified",
      records: [],
      lastCheckedAt: null,
      verifiedAt: "2026-10-01T00:00:00.000Z",
      createdAt: "2026-10-01T00:00:00.000Z",
      ssl,
    });
    expect(domainDisplay(row(null), true)).toBe("ssl_pending");
    expect(liveDomainOf({ kind: "connected", row: row(null), serving: true })).toBeNull();
    expect(domainDisplay(row("issued"), true)).toBe("live");
  });

  it("remove drops this isolate's cached resolver answer (ADR-0001)", async () => {
    clearDomainCache();
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    const rpcEnv = { DATA_BACKEND: "postgres", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-key" };
    let calls = 0;
    const rpc = (async () => (calls++, new Response(JSON.stringify("alpha-roofing"), { status: 200 }))) as unknown as typeof fetch;
    expect(await resolveCustomDomain("alpha.com", { env: rpcEnv, fetch: rpc })).toBe("alpha-roofing");
    expect(await resolveCustomDomain("alpha.com", { env: rpcEnv, fetch: rpc })).toBe("alpha-roofing");
    expect(calls).toBe(1);
    expect(await removeTenantDomain("alpha-roofing", "acct", "remove", deps())).toEqual({ ok: true });
    await resolveCustomDomain("alpha.com", { env: rpcEnv, fetch: rpc });
    expect(calls).toBe(2);
    clearDomainCache();
  });

  it("one tenant cannot touch another's domain", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    expect(await removeTenantDomain("bravo-roofing", "acct", "remove", deps())).toEqual({ ok: false, reason: "none" });
    expect(await db.tenantDomains.remove("bravo-roofing", "alpha.com")).toBe(false);
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).not.toBeNull();
  });
});

describe("owner domains delete the tenant's edge copies (#283)", () => {
  it("removal purges the tenant's cached pages, so a removed domain stops answering from the CDN", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    purged = [];
    expect(await removeTenantDomain("alpha-roofing", "acct", "remove", deps())).toEqual({ ok: true });
    expect(purged).toEqual(["alpha-roofing"]);
  });

  it("an operator removal purges too", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    purged = [];
    expect(await removeTenantDomain("alpha-roofing", "operator:op1", "operator_remove", deps())).toEqual({ ok: true });
    expect(purged).toEqual(["alpha-roofing"]);
  });

  it("a removal Vercel refuses keeps the row and does not purge", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    purged = [];
    const refusing: DomainProvider = { ...provider, remove: async () => Promise.reject(new DomainProviderError("unavailable", "domains.remove", "down")) };
    expect(await removeTenantDomain("alpha-roofing", "acct", "remove", { ...deps(), provider: refusing })).toEqual({ ok: false, reason: "provider" });
    expect(purged).toEqual([]);
  });

  it("an attach and every check that writes a verify state purge, so a subdomain page cached before verify gives way", async () => {
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps())).toEqual({ ok: true });
    expect(purged).toEqual(["alpha-roofing"]);
    purged = [];
    provider.setStatus("alpha.com", "verified");
    expect(await checkOwnerDomain("alpha-roofing", "acct", live, deps())).toEqual({ ok: true });
    expect(purged).toEqual(["alpha-roofing"]);
  });

  it("a refused check writes nothing and does not purge", async () => {
    purged = [];
    expect(await checkOwnerDomain("alpha-roofing", "acct", live, deps())).toEqual({ ok: false, reason: "none" });
    expect(purged).toEqual([]);
  });
});
