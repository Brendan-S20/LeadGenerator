import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { clearDomainCache } from "@/lib/domains/resolve";
import { clearPublishedCache } from "@/lib/domains/published";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { saveProspect } from "@/app/_lib/sites/store";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { INDEXABLE_HEADER, middleware } from "@/middleware";
import { GET } from "@/app/site/[[...path]]/route";
import { checkOwnerDomain, connectOwnerDomain, domainDisplay, liveDomainOf, ownerDomainView, removeTenantDomain } from "@/app/_lib/domains/owner";
import { fakeDomainProvider } from "@/lib/providers/domains";
import { publishSite, unpublishTenant } from "./publish";
import { confirmReview } from "./review";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "./testing";

// Postgres mode over the fake Db for the whole file (ADR-0017): the stores,
// the publish record and the domain row all live in one in-memory database.
vi.hoisted(() => {
  process.env.DATA_BACKEND = "postgres";
});

/**
 * ADR-0030 and ADR-0034 end to end: a tenant reviewed and published through
 * the real stores, with a verified custom domain, serves on that domain
 * through `resolve_custom_domain` (0027), and its own subdomain through
 * `resolve_published_tenant` (0032). Both functions are stubbed at fetch by
 * a mirror of their SQL over the fake's rows: the SQL itself is the
 * scratch-Postgres suites' job (`publish.pg.test.ts`,
 * `tenant-domains.pg.test.ts`).
 */

const SLUG = "alpha-roofing";
const DOMAIN = "alpharoofing.com";
const AT = new Date("2026-10-17T21:00:00.000Z");
const saved = { ...process.env };
let db: FakeDb;
let dir: string;

/** 0027's resolve_custom_domain and 0032's resolve_published_tenant, clause for clause, over the fake. */
async function servingMode(slug: string): Promise<"live" | "test" | null> {
  const t = await db.tenants.getBySlug(slug);
  const s = await db.subscriptions.getBySlug(slug);
  if (!t || !s || t.status !== "live" || t.publishedAt === null || s.state !== "active" || s.live === null) return null;
  return s.live ? "live" : "test";
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-domain-e2e-"));
  process.env.SUPABASE_URL = "https://proj.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  db = fakeDb();
  setStoreDbForTests(db);
  await db.accounts.insert({ id: "acct_alpha", email: "owner@alpha.example" });
  useFixtureModels();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { p_domain?: string; p_slug?: string };
      if (url.endsWith("/rpc/resolve_custom_domain")) {
        const row = (await db.tenantDomains.listForOps()).find((d) => d.domain === body.p_domain?.toLowerCase());
        const ok = row && row.status === "verified" && (await servingMode(row.slug)) === "live";
        return new Response(JSON.stringify(ok ? row.slug : null), { status: 200 });
      }
      if (url.endsWith("/rpc/resolve_published_tenant")) return new Response(JSON.stringify(await servingMode(body.p_slug ?? "")), { status: 200 });
      return new Response("null", { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  setStoreDbForTests(null);
  clearDomainCache();
  clearPublishedCache();
  rmSync(dir, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

/** The middleware, then the renderer with the headers the middleware forwarded, as Next runs them. */
async function visit(host: string, path = "/"): Promise<Response> {
  const req = new NextRequest(new URL(`https://${host}${path}`), { headers: new Headers({ host }) });
  const mw = await middleware(req);
  const rewrite = mw.headers.get("x-middleware-rewrite");
  if (!rewrite) return mw;
  const forwarded = new Headers({ host });
  for (const name of ["x-northlight-slug", "x-northlight-host", INDEXABLE_HEADER]) {
    const v = mw.headers.get(`x-middleware-request-${name}`);
    if (v !== null) forwarded.set(name, v);
  }
  const target = new URL(rewrite);
  const segments = target.pathname.replace(/^\/site\/?/, "").split("/").filter(Boolean);
  return GET(new NextRequest(target, { headers: forwarded }), { params: Promise.resolve(segments.length ? { path: segments } : {}) });
}

async function seedPublished(): Promise<void> {
  await seedPublishedWithoutDomain();
  await db.tenantDomains.insert(SLUG, DOMAIN, AT);
  await db.tenantDomains.updateState(SLUG, DOMAIN, { status: "verified", records: [], at: AT });
}

async function seedPublishedWithoutDomain(): Promise<void> {
  await ensureTenant(SLUG, db);
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  // The first preview request generates the site, through the route.
  await GET(new NextRequest(new URL(`https://${SLUG}.customerready.app/`), { headers: new Headers({ "x-northlight-slug": SLUG }) }), { params: Promise.resolve({}) });
  await overwriteSubscription(activePlan(SLUG));
  expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  const out = await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT });
  expect(out).toMatchObject({ ok: true });
}

describe("a published tenant, end to end on the fake Db", () => {
  it("the tenants row is live with published_at, and the ledger names the version", async () => {
    await seedPublished();
    expect(await db.tenants.getBySlug(SLUG)).toMatchObject({ status: "live", publishedAt: AT.toISOString() });
    expect(await db.publishing.latestEvent(SLUG, "publish")).toMatchObject({ result: "live", actor: "owner:acct_alpha" });
    expect(await db.publishing.latestReview(SLUG)).toMatchObject({ accountId: "acct_alpha", ownerEmail: "owner@alpha.example" });
  });

  it("serves on its verified custom domain through resolve_custom_domain: 200, no banner, noindex while indexing is off", async () => {
    await seedPublished();
    const res = await visit(DOMAIN, "/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain("CustomerReady Preview");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("serves on https://<slug>.customerready.app with no share token", async () => {
    await seedPublished();
    const res = await visit(`${SLUG}.customerready.app`, "/roof-repair");
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("CustomerReady Preview");
  });

  it("a cancel takes both addresses down within one request, the custom domain's cached yes included", async () => {
    await seedPublished();
    expect((await visit(DOMAIN)).status).toBe(200);
    expect(await unpublishTenant(SLUG, "canceled", "billing")).toBe("unpublished");
    // The custom domain's positive answer is still cached in this isolate
    // (ADR-0030, 60 s); the renderer's own status check refuses anyway.
    const domain = await visit(DOMAIN);
    expect(domain.status).toBe(404);
    expect(domain.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    // The subdomain never caches a yes: back to the gate, a 404 with no token.
    const sub = await visit(`${SLUG}.customerready.app`);
    expect(sub.status).toBe(404);
    expect(sub.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("a verified domain on a published, live, paid tenant answers 200 with that tenant's own site", async () => {
    await seedPublished();
    const res = await visit(DOMAIN, "/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Vandenberg Roofing");
  });

  it("www answers 308 to the apex, path and query kept", async () => {
    await seedPublished();
    const res = await visit(`www.${DOMAIN}`, "/roof-repair?x=1");
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe(`https://${DOMAIN}/roof-repair?x=1`);
  });

  it("the owner removes the domain: 404 on the very next request, the cached yes dropped (ADR-0001)", async () => {
    await seedPublished();
    expect((await visit(DOMAIN)).status).toBe(200);
    const provider = fakeDomainProvider();
    await provider.attach(DOMAIN);
    expect(await removeTenantDomain(SLUG, "acct_alpha", "remove", { provider })).toEqual({ ok: true });
    const res = await visit(DOMAIN);
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    // The subdomain is not touched by a domain removal.
    expect((await visit(`${SLUG}.customerready.app`)).status).toBe(200);
  });

  it("a removal another isolate ran (this cache still says yes): the route's domain check refuses on the next request", async () => {
    await seedPublished();
    expect((await visit(DOMAIN)).status).toBe(200);
    // Straight to the row, so this isolate's resolver cache is NOT dropped.
    expect(await db.tenantDomains.remove(SLUG, DOMAIN)).toBe(true);
    expect((await visit(DOMAIN)).status).toBe(404);
  });

  it("a domain that drops out of verified is refused on the next request too", async () => {
    await seedPublished();
    expect((await visit(DOMAIN)).status).toBe(200);
    await db.tenantDomains.updateState(SLUG, DOMAIN, { status: "misconfigured", records: [], at: AT });
    expect((await visit(DOMAIN)).status).toBe(404);
  });

  it("unpublish on pause: 404 on the next request on the domain", async () => {
    await seedPublished();
    expect((await visit(DOMAIN)).status).toBe(200);
    expect(await unpublishTenant(SLUG, "paused", "operator")).toBe("unpublished");
    expect((await visit(DOMAIN)).status).toBe(404);
  });

  it("the owner's card: connect, Check again through each state, and the live SSL line only once Vercel's cert is issued and the domain serves", async () => {
    await seedPublishedWithoutDomain();
    const provider = fakeDomainProvider();
    const sub = activePlan(SLUG);
    const display = async () => {
      const v = await ownerDomainView(SLUG, sub);
      return v.kind === "connected" ? { display: domainDisplay(v.row, v.serving), live: liveDomainOf(v) } : v.kind;
    };
    expect(await display()).toBe("none");
    expect(await connectOwnerDomain(SLUG, "acct_alpha", sub, `https://www.${DOMAIN}/`, { provider })).toEqual({ ok: true });
    expect(await display()).toEqual({ display: "pending", live: null });
    expect((await visit(DOMAIN)).status).toBe(404);

    provider.setStatus(DOMAIN, "verified");
    expect(await checkOwnerDomain(SLUG, "acct_alpha", sub, { provider })).toEqual({ ok: true });
    // The domain serves now, but there is no cert yet: the owner is not told it is live with SSL.
    expect((await visit(DOMAIN)).status).toBe(200);
    expect(await display()).toEqual({ display: "ssl_pending", live: null });

    provider.setSsl(DOMAIN, "issued");
    expect(await checkOwnerDomain(SLUG, "acct_alpha", sub, { provider })).toEqual({ ok: true });
    expect(await display()).toEqual({ display: "live", live: DOMAIN });

    // Unpublished: the card closes and the domain refuses, on the next request.
    expect(await unpublishTenant(SLUG, "canceled", "billing")).toBe("unpublished");
    expect((await visit(DOMAIN)).status).toBe(404);
    expect(await ownerDomainView(SLUG, sub)).toEqual({ kind: "not_yet", reason: "not_live" });
  });

  it("never published, the domain and the subdomain both refuse", async () => {
    await ensureTenant(SLUG, db);
    await overwriteSubscription(activePlan(SLUG));
    await db.tenantDomains.insert(SLUG, DOMAIN, AT);
    await db.tenantDomains.updateState(SLUG, DOMAIN, { status: "verified", records: [], at: AT });
    expect((await visit(DOMAIN)).status).toBe(404);
    expect((await visit(`${SLUG}.customerready.app`)).status).toBe(404);
  });
});
