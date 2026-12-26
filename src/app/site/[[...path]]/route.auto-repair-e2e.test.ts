import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessFacts } from "@/lib/schemas/site";
import { readServedSite, loadProspect, saveProspect } from "@/app/_lib/sites/store";
import { servedVersionFacts } from "@/app/_lib/sites/published-facts";
import { THORNQUAY, HOURS, TOWN_PATH, townEvidence, autoRepairFacts, detroit, request, seedAutoRepair, setClock, setupDirs, teardownDirs } from "./auto-repair-e2e.testing";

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

/**
 * Issue #487, the auto repair town page end to end: a made-up auto repair
 * tenant with hours, a state and town evidence, built, gated, published and
 * read back through the site route. The "Open now until" line is checked under
 * a controlled clock (only Date is faked). The stored page never carries it.
 */

const SHOP = "dunmore-auto-repair";
const LINE = /Open now until [^<]*\./;
const HOST = `${SHOP}.customerready.app`;
let dir: string;

// One tenant per case that changes what is published; clock cases share the first.
const VARIANTS: Record<string, Parameters<typeof autoRepairFacts>[0]> = {
  "dunmore-auto-repair": {},
  "dunmore-appointment": { hours: { ...HOURS, mon: "by appointment" } },
  "dunmore-up-zip": { postalCode: "49855" },
  "dunmore-no-state": { region: undefined },
  "dunmore-split-state": { region: "TX", postalCode: "75001" },
  // The replay's own order: the primary service is a check engine light diagnosis.
  "dunmore-diagnosis-first": { services: autoRepairFacts().services.slice().sort((a) => (a.name.startsWith("Check") ? -1 : 0)) },
};

beforeAll(async () => {
  dir = setupDirs();
  for (const [slug, patch] of Object.entries(VARIANTS)) await seedAutoRepair(slug, autoRepairFacts(patch));
}, 240_000);
afterAll(() => teardownDirs(dir));

async function town(slug = SHOP, mode: "published" | "preview" = "published") {
  const res = await request(slug, TOWN_PATH, mode);
  return { res, html: await res.text() };
}

describe("the published auto repair town page", () => {
  it("passes the QA gate and is planned, with no blocker findings", async () => {
    const served = await readServedSite(SHOP);
    expect(served?.generation.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    expect(served?.inputs?.plan.pages.map((p) => p.path)).toContain(TOWN_PATH);
  });

  it("reads as an auto repair shop: title, H1, grammar, near-me section", async () => {
    setClock(detroit("20:00"));
    const { res, html } = await town();
    expect(res.status).toBe(200);
    expect(html).toMatch(/<title>Auto repair in Allen Park \| [^<]+<\/title>/);
    expect(html).toMatch(/<h1[^>]*>Auto repair in Allen Park<\/h1>/);
    expect(html).toContain("Auto repair near me? ");
    expect(html).toMatch(/ is an auto repair shop in Allen Park\. Call us to set up a visit\./);
    expect(html).not.toMatch(/ a auto repair/);
    expect(html).not.toMatch(/\u2014/);
  });

  it("has its own canonical, a sitemap entry, and LocalBusiness schema naming the town", async () => {
    const { res, html } = await town();
    expect(res.headers.get("x-robots-tag")).toBe("index, follow");
    expect(html).toContain(`<link rel="canonical" href="https://${HOST}${TOWN_PATH}">`);
    const schema = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
    expect(schema).toMatch(/"@type":\s*"(AutoRepair|LocalBusiness)"/);
    expect(schema).toContain("Allen Park");
    expect(schema).toContain("555-0148");
    const sitemap = await (await request(SHOP, "/sitemap.xml")).text();
    expect(sitemap).toContain(`<loc>https://${HOST}${TOWN_PATH}</loc>`);
  });

  it("loads nothing from another host and keeps the Call bar", async () => {
    const { html } = await town();
    expect(html).not.toMatch(/<(?:script|img|source|iframe)[^>]+src="https?:\/\//);
    expect(html).not.toMatch(/<link[^>]+rel="(?:stylesheet|preload|preconnect)"[^>]+href="https?:\/\//);
    expect(html).toMatch(/<a href="tel:\+1\d{10}">Call/);
    expect(html).not.toContain("sms:");
  });
});

describe("a shop whose first service is a check engine light diagnosis", () => {
  it("keeps the plain town title and shows no open now line, because no trade rule reads that service as auto repair", async () => {
    setClock(detroit("10:30"));
    const { res, html } = await town("dunmore-diagnosis-first");
    expect(res.status).toBe(200);
    expect(html).toMatch(/<title>Allen Park \| [^<]+<\/title>/);
    expect(html).not.toContain("Auto repair near me?");
    expect(html).not.toMatch(LINE);
  });
});

describe("samples", () => {
  it("never reach the tenant store, so no sample serves a town page or the line (SG1, SG5)", async () => {
    const sample = BusinessFacts.parse({ ...JSON.parse(readFileSync(join(THORNQUAY, "facts.json"), "utf8")), townEvidence: [townEvidence()], hours: HOURS });
    expect(sample.sample).toBe(true);
    await expect(saveProspect({ slug: "thornquay-auto-repair", facts: sample })).rejects.toThrow();
    setClock(detroit("10:30"));
    expect((await request("thornquay-auto-repair", TOWN_PATH)).status).toBe(404);
  });
});

describe("Open now until, with a controlled clock", () => {
  it("shows while open, in the shop's own time zone", async () => {
    setClock(detroit("10:30"));
    expect((await town()).html).toContain("Call us to set up a visit. Open now until 6 pm.</p>");
    setClock(detroit("17:55")); // 5 minutes before close, the edge that still shows
    expect((await town()).html).toContain("Open now until 6 pm.");
  });
  it("is absent when closed, before opening, and inside the 5 minute margin", async () => {
    for (const t of ["07:00", "17:56", "18:00", "21:00"]) {
      setClock(detroit(t));
      expect((await town()).html, t).not.toMatch(LINE);
    }
  });
  it("is absent on a closed day, and on a day marked by appointment", async () => {
    setClock(detroit("10:30", "2026-12-27")); // Sunday
    expect((await town()).html).not.toMatch(LINE);
    setClock(detroit("10:30"));
    expect((await town("dunmore-appointment")).html).not.toMatch(LINE);
  });
  it("is absent when the time zone is not certain: Upper Peninsula zip, split state, no state", async () => {
    setClock(detroit("10:30"));
    for (const slug of ["dunmore-up-zip", "dunmore-split-state", "dunmore-no-state"]) {
      const { res, html } = await town(slug);
      expect(res.status, slug).toBe(200);
      expect(html, slug).toContain("near me? ");
      expect(html, slug).not.toMatch(LINE);
    }
  });
  it("is absent on the preview of the same tenant, and the stored page never has it", async () => {
    setClock(detroit("10:30"));
    expect((await town(SHOP, "preview")).html).not.toMatch(LINE);
    const served = await readServedSite(SHOP);
    for (const [path, page] of Object.entries(served?.pages ?? {})) expect(JSON.stringify(page), path).not.toMatch(/Open now/);
    // The facts the line reads are the published ones, with the hours and the state.
    expect(await servedVersionFacts(SHOP)).toMatchObject({ region: "MI", hours: { mon: "7:30-18:00" } });
    expect((await loadProspect(SHOP))?.facts.sample).not.toBe(true);
  });
});
