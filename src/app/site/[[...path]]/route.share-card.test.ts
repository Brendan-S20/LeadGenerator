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
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { GET } from "./route";

/** Issue #485: the share card is served for a published site, to anyone, and for no other. */

vi.mock("@/app/control/_components/launch-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/control/_components/launch-flags")>()),
  PUBLISH_LIVE: true,
}));

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const CARD = "_share-card.png";
const ENV = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"];
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-share-card-"));
  for (const k of ENV) process.env[k] = join(dir, k);
  useFixtureModels();
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  for (const k of ENV) delete process.env[k];
});

/** No cookie and no token on any request. */
function get(path: string, published: boolean, slug = SLUG): Promise<Response> {
  const headers = new Headers({ host: HOST, "x-northlight-slug": slug, ...(published ? { [INDEXABLE_HEADER]: "1" } : {}) });
  const url = new URL(`http://${HOST}/${path}`);
  const segments = url.pathname.split("/").filter(Boolean);
  return GET(new NextRequest(url, { headers }), { params: Promise.resolve(segments.length ? { path: segments } : {}) });
}

async function generate(): Promise<void> {
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  await get("", false);
}

async function publish(): Promise<void> {
  await generate();
  await overwriteSubscription(activePlan(SLUG));
  await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" });
  expect(await publishSite(SLUG, "owner:acct_alpha", { factsGate: async () => ({ kind: "off" }), pause: async () => null })).toMatchObject({ ok: true });
}

describe("a published site's share card", () => {
  it("every page names it, on the page's own origin", async () => {
    await publish();
    for (const path of ["", "roof-repair"]) {
      const res = await get(path, true);
      expect(res.status, path).toBe(200);
      const html = await res.text();
      const image = /<meta property="og:image" content="([^"]*)">/.exec(html)?.[1];
      expect(image).toBe(`https://${HOST}/${CARD}`);
      expect(html).toContain(`<meta name="twitter:image" content="${image}">`);
      expect(html).toContain('<meta property="og:image:width" content="1200">');
      expect(html).toContain('<meta property="og:image:height" content="630">');
      expect(html).toMatch(/<meta property="og:image:alt" content="Vandenberg Roofing[^"]*">/);
    }
  });

  it("is a 1200x630 PNG, drawn without any outbound request, whatever the query says", async () => {
    await publish();
    const outbound = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", outbound);
    const res = await get(CARD, true);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    const png = Buffer.from(await res.arrayBuffer());
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    const asked = Buffer.from(await (await get(`${CARD}?name=Someone+Else&trade=Casino`, true)).arrayBuffer());
    expect(asked.equals(png)).toBe(true);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("an unpublished site has no card, and its preview pages name none", async () => {
    await generate();
    expect((await get(CARD, true)).status).toBe(404);
    expect((await get(CARD, false)).status).toBe(404);
    expect(await (await get("", false)).text()).not.toMatch(/og:image|twitter:image/);
  });

  it("an unknown site has no card", async () => {
    expect((await get(CARD, true, "nobody-here")).status).toBe(404);
    expect((await get(CARD, false, "nobody-here")).status).toBe(404);
  });
});
