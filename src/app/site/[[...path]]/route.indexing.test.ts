import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite, unpublishTenant } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { publishOutreach } from "@/app/_lib/publish/outreach";
import { OUTREACH_NOTICE_COPY } from "@/app/_lib/publish/outreach-notice";
import { paidPlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { approveIndexing, indexApproval, revokeIndexing } from "@/app/_lib/indexing/approve";
import { indexingStore } from "@/app/_lib/indexing/store";
import { PROSPECT_SITES_PUBLIC } from "@/app/_lib/indexing/flag";
import { prospectNoticeText } from "@/app/_lib/indexing/prospect-notice";
import { submitTakedown } from "@/app/_lib/takedown/store";
import { installMemoryTakedownRequestsForTests, memoryTakedownRequests } from "@/app/_lib/takedown/memory";
import { handleBillingEvent } from "@/app/_lib/billing/webhook";
import type { BillingEvent } from "@/lib/providers/billing";
import { filesIndexingStore } from "@/app/_lib/indexing/store";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { setStorefrontDepsForTests } from "@/app/_lib/shop/storefront-serve";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { sitemapPaths } from "@/app/_lib/crawl";
import type { ProofFeed } from "@/lib/schemas/site";
import type { TenantDomainRow } from "@/lib/providers/db/types";
import { GET } from "./route";

/**
 * Issue #41, ADR-0055, at the renderer, files mode end to end: Brendan's
 * per-site index approval decides robots, the canonical, robots.txt and
 * sitemap.xml on a published host. The custom domain host is reached by
 * stubbing the two domain reads the route makes (files mode has no domain
 * table); everything else runs through the real stores.
 */

const domain = vi.hoisted(() => ({ row: null as TenantDomainRow | null, serves: "serve" as "serve" | "refuse" }));
// Listing needs the switch, flipped here only.
vi.mock("@/app/control/_components/launch-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/control/_components/launch-flags")>()),
  PUBLIC_SITES_INDEXABLE: true,
}));
// A listed site is a paying customer's real build; the test build is a fixture replay, which is never listed.
vi.mock("@/app/_lib/publish/pages", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/publish/pages")>();
  return {
    ...real,
    readPublishable: async (...args: Parameters<typeof real.readPublishable>) => {
      const read = await real.readPublishable(...args);
      return read.ok ? { ok: true as const, site: { ...read.site, channel: "api" } } : read;
    },
  };
});
vi.mock("@/app/_lib/domains/serving", () => ({ customDomainStillServes: async () => domain.serves }));
vi.mock("@/app/_lib/ops/domains", () => ({ tenantDomainForOps: async () => domain.row, listTenantDomains: async () => null }));

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const CUSTOM = "alpharoofing.example";
const AT = new Date("2026-11-10T20:00:00.000Z");
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-indexing-route-"));
  for (const [k, d] of [
    ["NORTHLIGHT_PROSPECTS_DIR", "prospects"],
    ["NORTHLIGHT_SITES_DIR", "sites"],
    ["NORTHLIGHT_SUBSCRIPTIONS_DIR", "subscriptions"],
    ["NORTHLIGHT_PUBLISH_DIR", "publish"],
    ["NORTHLIGHT_INDEXING_DIR", "indexing"],
  ] as const) {
    process.env[k] = join(dir, d);
  }
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  domain.row = null;
  domain.serves = "serve";
  installMemoryTakedownRequestsForTests(null);
  useFixtureModels();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR", "PREVIEW_SHARE_SECRET"]) {
    delete process.env[k];
  }
  installMemoryTakedownRequestsForTests(null);
  setStorefrontDepsForTests(undefined);
});

function request(path: string, host = HOST, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://${host}${path}`), {
    headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": SLUG, [INDEXABLE_HEADER]: "1", ...headers }),
  });
}

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
const published = (path: string, host = HOST) => GET(request(path, host), params(path));

async function seedOwned(): Promise<void> {
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  await GET(new NextRequest(new URL(`http://${HOST}/`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG }) }), params("/"));
  await overwriteSubscription(paidPlan(SLUG));
  expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  expect(await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
}

async function seedProspect(): Promise<void> {
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed });
  await GET(new NextRequest(new URL(`http://${HOST}/`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG }) }), params("/"));
  expect(await publishOutreach(SLUG, "operator:op1", { live: true, now: () => AT })).toMatchObject({ ok: true });
}

const NOINDEX_META = '<meta name="robots" content="noindex, nofollow">';

async function expectNoindex(path: string, host = HOST): Promise<string> {
  const res = await published(path, host);
  expect(res.status, `${host}${path}`).toBe(200);
  expect(res.headers.get("x-robots-tag"), `${host}${path}`).toBe("noindex, nofollow");
  const html = await res.text();
  expect(html).toContain(NOINDEX_META);
  expect(html).not.toContain('rel="canonical"');
  return html;
}

async function expectIndex(path: string, host = HOST): Promise<string> {
  const res = await published(path, host);
  expect(res.status, `${host}${path}`).toBe(200);
  expect(res.headers.get("x-robots-tag"), `${host}${path}`).toBe("index, follow");
  const html = await res.text();
  expect(html).not.toContain('name="robots"');
  expect(html).toContain(`<link rel="canonical" href="https://${host}${path === "/" ? "" : path}">`);
  return html;
}

describe("the committed flags", () => {
  it("PUBLIC_SITES_INDEXABLE is false and untouched; PROSPECT_SITES_PUBLIC ships off", async () => {
    const { PUBLIC_SITES_INDEXABLE } = await vi.importActual<typeof import("@/app/control/_components/launch-flags")>("@/app/control/_components/launch-flags");
    expect(PUBLIC_SITES_INDEXABLE).toBe(false);
    expect(PROSPECT_SITES_PUBLIC).toBe(false);
  });
});

describe("an owned (paid, owner-reviewed) site", () => {
  it("unapproved stays noindex on the subdomain and on a custom domain, with no canonical", async () => {
    await seedOwned();
    for (const path of ["/", "/roof-repair"]) {
      await expectNoindex(path, HOST);
      await expectNoindex(path, CUSTOM);
    }
    const robots = await published("/robots.txt");
    expect(robots.headers.get("content-type")).toContain("text/plain");
    expect(await robots.text()).toBe("User-agent: *\nAllow: /\n");
    expect((await published("/sitemap.xml")).status).toBe(404);
  });

  it("approve gives index on both hosts, a canonical on the served host, robots.txt allows and sitemap.xml lists the pages", async () => {
    await seedOwned();
    const out = await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT });
    expect(out).toMatchObject({ ok: true, at: AT.toISOString() });
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: AT.toISOString(), approvedBy: "owner:acct_alpha" });
    for (const path of ["/", "/roof-repair"]) {
      await expectIndex(path, HOST);
      await expectIndex(path, CUSTOM);
    }
    expect(await (await published("/robots.txt")).text()).toBe(`User-agent: *\nAllow: /\n\nSitemap: https://${HOST}/sitemap.xml\n`);
    const sitemap = await published("/sitemap.xml");
    expect(sitemap.status).toBe(200);
    expect(sitemap.headers.get("content-type")).toContain("application/xml");
    const xml = await sitemap.text();
    expect(xml).toContain(`<loc>https://${HOST}</loc>`);
    expect(xml).toContain(`<loc>https://${HOST}/roof-repair</loc>`);
    // Issue #478 (S2, S3): the linked privacy page is listed, with no lastmod
    // of its own; the site's pages carry the publish date. /terms only while
    // texting is on, which it is not here.
    expect(xml).toContain(`<url><loc>https://${HOST}/privacy</loc></url>`);
    expect(xml).not.toContain("/terms");
    expect(xml).toMatch(new RegExp(`<loc>https://${HOST}/roof-repair</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`));
    const paths = (out as { paths: readonly string[] }).paths;
    expect(paths).toContain("/");
    expect(paths).toContain("/roof-repair");
  });

  it("revoke returns to noindex within one request, and the ledger holds both rows", async () => {
    await seedOwned();
    expect(await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    await expectIndex("/");
    expect(await revokeIndexing(SLUG, "operator:op_1", "operator", { now: () => AT })).toBe("revoked");
    await expectNoindex("/");
    await expectNoindex("/", CUSTOM);
    expect(await (await published("/robots.txt")).text()).toBe("User-agent: *\nAllow: /\n");
    expect((await published("/sitemap.xml")).status).toBe(404);
    expect(await revokeIndexing(SLUG, "operator:op_1", "operator")).toBe("not_approved");
    expect((await indexingStore().events(SLUG)).map((e) => [e.action, e.actor, e.reason])).toEqual([
      ["approve", "owner:acct_alpha", null],
      ["revoke", "operator:op_1", "operator"],
    ]);
  });

  it("approve refuses a site that is not live, and writes nothing", async () => {
    await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
    await GET(new NextRequest(new URL(`http://${HOST}/`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG }) }), params("/"));
    expect(await approveIndexing(SLUG, "owner:acct_alpha")).toEqual({ ok: false, reason: "not_live", rules: [] });
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
  });

  it("once a custom domain is verified it is canonical: the approved subdomain 301s to it and the sitemap names it", async () => {
    await seedOwned();
    domain.row = { slug: SLUG, domain: CUSTOM, status: "verified", records: [], lastCheckedAt: null, verifiedAt: AT.toISOString(), createdAt: AT.toISOString(), ssl: "issued" };
    // Unapproved: the subdomain still serves, noindex, no redirect.
    await expectNoindex("/roof-repair");
    expect(await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    const moved = await GET(request("/roof-repair?x=1"), params("/roof-repair"));
    expect(moved.status).toBe(301);
    expect(moved.headers.get("location")).toBe(`https://${CUSTOM}/roof-repair?x=1`);
    const onDomain = await expectIndex("/roof-repair", CUSTOM);
    expect(onDomain).toContain(`<link rel="canonical" href="https://${CUSTOM}/roof-repair">`);
    // The structured data follows the canonical host: LocalBusiness url and the breadcrumb items.
    const scripts = [...onDomain.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1] as string);
    expect(scripts.length).toBeGreaterThan(1);
    for (const script of scripts) expect(script).not.toContain(HOST);
    expect(scripts[0]).toContain(`"url":"https://${CUSTOM}"`);
    expect(await (await published("/sitemap.xml", CUSTOM)).text()).toContain(`<loc>https://${CUSTOM}/roof-repair</loc>`);
  });

  it("a verified domain with no issued certificate is not canonical: the subdomain keeps serving, no redirect", async () => {
    await seedOwned();
    expect(await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    for (const ssl of [null, "pending", "failed"] as const) {
      domain.row = { slug: SLUG, domain: CUSTOM, status: "verified", records: [], lastCheckedAt: null, verifiedAt: AT.toISOString(), createdAt: AT.toISOString(), ssl };
      const res = await GET(request("/roof-repair"), params("/roof-repair"));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("LocalBusiness JSON-LD on an approved page is built from the confirmed facts and nothing else", async () => {
    await seedOwned();
    expect(await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    const html = await expectIndex("/");
    const facts = vandenbergFacts();
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1] as string) as Record<string, unknown>);
    const business = scripts.find((s) => s["name"] === facts.displayName);
    expect(business).toBeDefined();
    expect(business?.["telephone"]).toBe(facts.phone);
    expect(business?.["address"]).toMatchObject({ streetAddress: facts.street, addressLocality: facts.city, addressRegion: facts.region });
    expect((business?.["areaServed"] as Array<{ name: string }>).map((a) => a.name)).toEqual(facts.serviceArea);
  });

  it("the root sitemap never lists a tenant host, approved or not", () => {
    expect(sitemapPaths().every((p) => p.startsWith("/") && !p.includes("customerready.app"))).toBe(true);
  });
});

describe("billing pause and cancel (Brendan, Nov 11 2026: revoke on billing unpublish)", () => {
  const approve = async () => {
    expect(await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    await expectIndex("/");
  };
  const resume = async () => {
    // The site comes back through the owner's publish path: the review still matches the version.
    expect(await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
    const res = await published("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await (await published("/robots.txt")).text()).toBe("User-agent: *\nAllow: /\n");
    expect((await published("/sitemap.xml")).status).toBe(404);
  };

  it("a pause revokes the approval with reason billing_unpublish; resuming stays noindex until Brendan approves again", async () => {
    await seedOwned();
    await approve();
    expect(await unpublishTenant(SLUG, "paused", "billing", { now: () => AT })).toBe("unpublished");
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    expect((await indexingStore().events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: "billing", reason: "billing_unpublish", paths: [] });
    await resume();
    await approve();
  });

  it("a cancel from the billing webhook revokes the approval the same way, and nothing restores it on its own", async () => {
    await seedOwned();
    await approve();
    const event = { type: "subscription.canceled", sessionId: "cs_live_alpha", tenantSlug: SLUG, tier: "foundation", occurredAt: AT, test: false } as BillingEvent;
    expect((await handleBillingEvent(event)).record.state).toBe("canceled");
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    expect((await indexingStore().events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: "billing", reason: "billing_unpublish" });
    expect((await published("/")).status).toBe(404);
    // Bought again: an active plan and a fresh publish still serve noindex.
    await overwriteSubscription(paidPlan(SLUG));
    await resume();
  });

  it("an unpublish of a site that was never approved writes no revoke row", async () => {
    await seedOwned();
    expect(await unpublishTenant(SLUG, "paused", "billing", { now: () => AT })).toBe("unpublished");
    expect(await indexingStore().events(SLUG)).toEqual([]);
  });

  it("a cancel whose revoke FAILS, then a resume: the site comes back noindex, robots.txt names no sitemap and the sitemap is the 404", async () => {
    await seedOwned();
    await approve();
    const real = filesIndexingStore({ indexingRoot: process.env.NORTHLIGHT_INDEXING_DIR as string });
    const broken = { ...real, revoke: async () => Promise.reject(new Error("down")) };
    const reported: string[] = [];
    expect(await unpublishTenant(SLUG, "canceled", "billing", { indexing: broken, now: () => AT, onIndexRevoke: (o) => reported.push(o) })).toBe("unpublished");
    expect(reported).toEqual(["failed"]);
    // The old approval is still on the record: that is the gap the resume must close.
    expect(await indexApproval(SLUG)).toMatchObject({ approvedBy: "owner:acct_alpha" });
    expect((await published("/")).status).toBe(404);
    await overwriteSubscription(paidPlan(SLUG));
    await resume();
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    expect((await indexingStore().events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: "owner:acct_alpha", reason: "republish" });
    await approve();
  });
});

describe("the shop through the per-site approval (issue #176 and #41, this PR lands after #184)", () => {
  const shopOn = async () => {
    const store = memoryCatalogStore();
    const hoodie = await store.saveProduct(SLUG, hoodieDraft(), { by: "owner:test", at: AT });
    setStorefrontDepsForTests({ enabled: true, store, secret: "c".repeat(40), business: async () => "Alpha Shirts" });
    return hoodie;
  };

  it("unapproved: the shop pages serve noindex with no canonical, and the sitemap is the 404", async () => {
    await seedOwned();
    await shopOn();
    await expectNoindex("/shop");
    await expectNoindex("/cart");
    expect((await published("/sitemap.xml")).status).toBe(404);
  });

  it("approved: the shop pages index on the canonical origin, the cart never does, and the sitemap lists the shop beside the site's pages", async () => {
    await seedOwned();
    const hoodie = await shopOn();
    expect(await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    const shop = await expectIndex("/shop");
    expect(shop).toContain(hoodie.name);
    const product = await expectIndex(`/shop/p/${hoodie.id}`);
    expect(product).toContain(`<link rel="canonical" href="https://${HOST}/shop/p/${hoodie.id}">`);
    const cart = await published("/cart");
    expect(cart.status).toBe(200);
    expect(cart.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const xml = await (await published("/sitemap.xml")).text();
    expect(xml).toContain(`<loc>https://${HOST}/roof-repair</loc>`);
    expect(xml).toContain(`<loc>https://${HOST}/shop</loc>`);
    expect(xml).toContain(`<loc>https://${HOST}/shop/p/${hoodie.id}</loc>`);
    expect(xml).not.toContain("/cart");
    // With the shop off, the same sitemap lists the site's pages only.
    setStorefrontDepsForTests({ enabled: false, store: null, secret: null, business: async () => null });
    const plain = await (await published("/sitemap.xml")).text();
    expect(plain).toContain(`<loc>https://${HOST}/roof-repair</loc>`);
    expect(plain).not.toContain("/shop");
  });
});

describe("a prospect (unclaimed, outreach) site", () => {
  it("cannot be approved, and an approval forced into the record still lists nothing: noindex with the take-down note at the bottom", async () => {
    await seedProspect();
    expect(await approveIndexing(SLUG, "operator:op_1", { now: () => AT })).toEqual({ ok: false, reason: "not_paying", rules: [] });
    await indexingStore().approve(SLUG, { actor: "operator:op_1", paths: ["/"], at: AT });
    const html = await expectNoindex("/");
    expect(html).toContain('<aside class="outreach-note"');
    expect(html).toContain(OUTREACH_NOTICE_COPY.ask);
    expect(html).not.toContain("cr-prospect-note");
    expect(await (await published("/robots.txt")).text()).toBe("User-agent: *\nAllow: /\n");
    // Every page: the legal pages carry the note too.
    const privacy = await published("/privacy");
    expect(privacy.status).toBe(200);
    expect(await privacy.text()).toContain('<aside class="outreach-note"');
  });

  it("a logged take-down request makes the site noindex at once; Take offline then removes it (404)", async () => {
    await seedProspect();
    await indexingStore().approve(SLUG, { actor: "operator:op_1", paths: ["/"], at: AT });
    const form = new FormData();
    form.set("name", "Pat Alpha");
    form.set("email", "pat@alpha.example");
    form.set("relationship", "owner");
    expect(
      await submitTakedown(SLUG, form, { store: memoryTakedownRequests, throttle: async () => ({ ok: true }), client: "203.0.113.9", known: async () => true, now: AT }),
    ).toEqual({ status: "sent", scope: "site" });
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    const requestId = (await memoryTakedownRequests().listForOps())[0]?.id;
    expect((await indexingStore().events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: `takedown:${requestId}`, reason: "takedown_request" });
    await expectNoindex("/");
    expect(await unpublishTenant(SLUG, "owner_takedown_request", "operator:op_1", { now: () => AT })).toBe("unpublished");
    const gone = await published("/");
    expect(gone.status).toBe(404);
    expect(gone.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});
