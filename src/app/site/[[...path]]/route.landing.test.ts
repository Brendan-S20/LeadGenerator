import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { paidPlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { approveIndexing } from "@/app/_lib/indexing/approve";
import { installMemoryCommandServiceForTests, memoryCommandService } from "@/app/_lib/command-service/memory";
import { GET } from "./route";

/**
 * Issue #70, acceptance 2, at the renderer, files mode end to end: an ad
 * landing page answers at its /go/ path on the preview host and on a
 * published host, is in no menu, and is noindex even with public indexing
 * on. The flag and the indexing switch are flipped here under vi.mock; the
 * committed values are false (flag.test.ts).
 */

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
vi.mock("@/app/_lib/command-service/flag", () => ({ COMMAND_SERVICE_ENABLED: true }));
vi.mock("@/app/control/_components/launch-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/control/_components/launch-flags")>()),
  PUBLIC_SITES_INDEXABLE: true,
  CONTACT_INBOX_LIVE: true,
  PUBLISH_LIVE: true,
}));

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const AT = new Date("2026-10-17T21:00:00.000Z");
const PATH = "/go/roof-repair-st-clair-shores";
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-landing-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  process.env.NORTHLIGHT_INDEXING_DIR = join(dir, "indexing");
  installMemoryCommandServiceForTests(null);
  useFixtureModels();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"]) delete process.env[k];
});

function request(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://${HOST}${path}`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG, ...headers }) });
}

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });

async function seed(tier: "command" | "growth" = "command"): Promise<void> {
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  await (await GET(request("/"), params("/"))).text();
  await overwriteSubscription(paidPlan(SLUG, { tier }));
  await memoryCommandService().addLandingPage(SLUG, { path: PATH, serviceName: "Roof repair", areaName: "St. Clair Shores", requestNote: "Spring ads", by: "ops:1", at: AT });
}

describe("/site: an ad landing page", () => {
  it("answers at its path on the preview host, noindex, with no menu link to it on any page", async () => {
    await seed();
    const res = await GET(request(PATH), params(PATH));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Roof repair in St. Clair Shores");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    for (const page of ["/", "/roof-repair", "/about", PATH]) {
      const body = await (await GET(request(page), params(page))).text();
      expect(body).not.toContain(`href="${PATH}"`);
    }
  });

  it("on a published host it serves the publish render and stays noindex while the site is index-approved (issue #41)", async () => {
    await seed();
    expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
    expect(await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
    expect(await approveIndexing(SLUG, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    const home = await GET(request("/", { [INDEXABLE_HEADER]: "1" }), params("/"));
    expect(home.headers.get("x-robots-tag")).toBe("index, follow");
    const res = await GET(request(PATH, { [INDEXABLE_HEADER]: "1" }), params(PATH));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain("CustomerReady Preview");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("is a 404 for a path with no landing page, on a Growth plan, and in the sitemap's place", async () => {
    await seed("growth");
    expect((await GET(request(PATH), params(PATH))).status).toBe(404);
    expect((await GET(request("/go/gutters-roseville"), params("/go/gutters-roseville"))).status).toBe(404);
    // No tenant sitemap is served: the path answers the page 404, so it lists nothing.
    expect((await GET(request("/sitemap.xml"), params("/sitemap.xml"))).status).toBe(404);
  });
});
