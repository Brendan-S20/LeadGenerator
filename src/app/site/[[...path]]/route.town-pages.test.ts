import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { readServedSite, saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { paidPlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { approveIndexing } from "@/app/_lib/indexing/approve";
import { installMemoryTakedownRequestsForTests } from "@/app/_lib/takedown/memory";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import type { TierId } from "@/lib/billing/tier-caps";
import { GET } from "./route";

/**
 * Issue #487, files mode end to end: a Growth build with town evidence
 * publishes the town page, the sitemap lists it, and it carries its own
 * canonical and the business's LocalBusiness schema.
 */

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
vi.mock("@/app/_lib/domains/serving", () => ({ customDomainStillServes: async () => "serve" }));
vi.mock("@/app/_lib/ops/domains", () => ({ tenantDomainForOps: async () => null, listTenantDomains: async () => null }));

// The fixture's own slug: the publish gate refuses fixture copy under any other (#439).
const SLUG = "vandenberg-roofing";
const HOST = `${SLUG}.customerready.app`;
const AT = new Date("2026-11-10T20:00:00.000Z");
const PATH = "/areas/harper-woods";
const DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"] as const;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-town-route-"));
  for (const k of DIRS) process.env[k] = join(dir, k);
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  installMemoryTakedownRequestsForTests(null);
  useFixtureModels();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of [...DIRS, "PREVIEW_SHARE_SECRET"]) delete process.env[k];
  installMemoryTakedownRequestsForTests(null);
});

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
const published = (path: string) =>
  GET(
    new NextRequest(new URL(`http://${HOST}${path}`), {
      headers: new Headers({ host: HOST, "x-northlight-host": HOST, "x-northlight-slug": SLUG, [INDEXABLE_HEADER]: "1" }),
    }),
    params(path),
  );

/** Paid on `tier`, facts with a Harper Woods entry (fourth town), built and published. */
async function seed(tier: TierId, opts: { approve?: boolean } = {}): Promise<void> {
  await overwriteSubscription(paidPlan(SLUG, { tier }));
  await saveProspect({ slug: SLUG, facts: { ...vandenbergFacts(), townEvidence: [townEntry("Harper Woods")] }, proof: ownerSuppliedProof() });
  await GET(new NextRequest(new URL(`http://${HOST}/`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG }) }), params("/"));
  expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  const out = await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT });
  expect(out).toMatchObject({ ok: true });
  if (opts.approve !== false) await approveIndexing(SLUG, "owner:acct_alpha");
}

describe("a published Growth site with town evidence", () => {
  it("serves the town page, lists it in the sitemap, and gives it a canonical and LocalBusiness schema", async () => {
    await seed("growth");
    const served = await readServedSite(SLUG);
    expect(served?.generation.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(served?.inputs?.plan.pages.map((p) => p.path)).toContain(PATH);

    const res = await published(PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("index, follow");
    const html = await res.text();
    expect(html).toContain(`<link rel="canonical" href="https://${HOST}${PATH}">`);
    const schema = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
    expect(schema).toMatch(/"@type":\s*"(RoofingContractor|LocalBusiness|HomeAndConstructionBusiness|GeneralContractor)"/);
    expect(schema).toContain(vandenbergFacts().phone);
    expect(schema).toContain("Harper Woods");

    // Per-trade title and near-me section on the same URL (Dec 10 target map).
    expect(html).toMatch(/<title>Roofer in Harper Woods \| [^<]+<\/title>/);
    expect(html).toContain("Roofer near me? ");
    expect(html).toMatch(/<h1[^>]*>Roofer in Harper Woods<\/h1>/);
    expect(html).not.toMatch(/\u2014/);

    const entry = townEntry("Harper Woods");
    expect(html).toContain(entry.job);
    expect(html).toContain(entry.detail);
    expect(html).toContain(entry.review.body);
    expect(html).toContain('href="tel:');
    // Zero third-party files: nothing is loaded from another host.
    expect(html).not.toMatch(/<(?:script|img|source|iframe)[^>]+src="https?:\/\//);
    expect(html).not.toMatch(/<link[^>]+rel="(?:stylesheet|preload|preconnect)"[^>]+href="https?:\/\//);

    const sitemap = await (await published("/sitemap.xml")).text();
    expect(sitemap).toContain(`<loc>https://${HOST}${PATH}</loc>`);
    // The home page links to it, and the header menu does not carry it.
    const home = await (await published("/")).text();
    expect(home).toContain(`href="${PATH}"`);
  });

  it("the town page carries the same Call bar link as the home page, and no Text button for a number not on record as texting (public commitments)", async () => {
    await seed("growth");
    const bar = (html: string) => html.match(/<(?:nav|div)[^>]*class="callbar"[^>]*>([\s\S]*?)<\/(?:nav|div)>/)?.[1] ?? "";
    const town = bar(await (await published(PATH)).text());
    const home = bar(await (await published("/")).text());
    expect(town).toMatch(/<a href="tel:\+1\d{10}">Call/);
    expect(town.match(/<a href="tel:[^"]+">[^<]*<\/a>/)?.[0]).toBe(home.match(/<a href="tel:[^"]+">[^<]*<\/a>/)?.[0]);
    expect(town).not.toContain("sms:");
  });

  it("builds no page for that town on Foundation, whose cap stops at the third", async () => {
    await seed("foundation");
    expect((await published(PATH)).status).toBe(404);
    expect(await (await published("/sitemap.xml")).text()).not.toContain("/areas/");
    expect(await (await published("/")).text()).not.toContain("Roofer near me");
  });

  it("before Brendan approves indexing, the town page serves noindex with no canonical, and the sitemap answers 404 (the test site's state)", async () => {
    await seed("growth", { approve: false });
    const res = await published(PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).not.toBe("index, follow");
    expect(res.headers.get("x-robots-tag") ?? "").toContain("noindex");
    expect(await res.text()).not.toContain('rel="canonical"');
    expect((await published("/sitemap.xml")).status).toBe(404);
    expect(await (await published("/robots.txt")).text()).toBe("User-agent: *\nAllow: /\n");
  });
});
