import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";
import { publishSite, unpublishTenant } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { publishOutreach } from "@/app/_lib/publish/outreach";
import { OUTREACH_NOTICE_COPY } from "@/app/_lib/publish/outreach-notice";
import type { ProofFeed } from "@/lib/schemas/site";
import { PUBLISHED_PAGE_CACHE_CONTROL } from "@/app/_lib/tenant-cache";
import { GET } from "./route";

/**
 * ADR-0034 at the renderer, files mode end to end: a site generated on
 * request, reviewed and published through the real stores, then served on
 * the published branch with the committed flags (noindex). The indexable
 * flip is `route.publish-indexable.test.ts`, under vi.mock.
 */

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const AT = new Date("2026-10-17T21:00:00.000Z");
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-publish-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  useFixtureModels();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR"]) delete process.env[k];
});

function request(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://${HOST}${path}`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG, ...headers }) });
}

const params = (segments: string[]) => ({ params: Promise.resolve({ path: segments.length ? segments : undefined }) });

/** Seeds the record, generates the preview through the route, and puts the plan on active. */
async function seedBuilt(): Promise<string> {
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  const first = await GET(request("/"), params([]));
  const body = await first.text();
  expect(body).toContain("CustomerReady Preview");
  await overwriteSubscription(activePlan(SLUG));
  return body;
}

async function publish(): Promise<void> {
  expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  expect(await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
}

describe("/site on a published host", () => {
  it("the committed flag keeps a published site noindex", () => {
    expect(PUBLIC_SITES_INDEXABLE).toBe(false);
  });

  it("serves the publish render: 200, no banner, no claim block, noindex in the header and the meta, edge-cacheable and tagged by tenant (#283)", async () => {
    await seedBuilt();
    await publish();
    for (const path of ["/", "/roof-repair"]) {
      const res = await GET(request(path, { [INDEXABLE_HEADER]: "1" }), params(path === "/" ? [] : [path.slice(1)]));
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).not.toContain("CustomerReady Preview");
      expect(html).not.toContain("/claim/");
      expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("cache-control")).toBe(PUBLISHED_PAGE_CACHE_CONTROL);
      expect(res.headers.get("cache-control")).toContain("s-maxage");
      expect(res.headers.get("vercel-cache-tag")).toBe(`tenant:${SLUG}`);
    }
  });

  it("a refusal, the page 404 and the retry page on a published host are never edge-cacheable (#283)", async () => {
    await seedBuilt();
    const never = await GET(request("/", { [INDEXABLE_HEADER]: "1" }), params([]));
    expect(never.status).toBe(404);
    expect(never.headers.get("cache-control")).toBe("no-store, private");
    expect(never.headers.get("vercel-cache-tag")).toBeNull();
    await publish();
    const missing = await GET(request("/nope", { [INDEXABLE_HEADER]: "1" }), params(["nope"]));
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store, private");
    expect(missing.headers.get("vercel-cache-tag")).toBeNull();
  });

  it("an unknown page on a published site is the page 404", async () => {
    await seedBuilt();
    await publish();
    // Issue #811: on the published host and in the owner's review, with a link to the home page.
    for (const req of [request("/nope", { [INDEXABLE_HEADER]: "1" }), request("/nope?view=publish")]) {
      const res = await GET(req, params(["nope"]));
      expect(res.status).toBe(404);
      expect(await res.text()).toContain('<a href="/">Back to the site</a>');
    }
  });

  it("never published, or unpublished, the published branch is the 404 within one request", async () => {
    await seedBuilt();
    expect((await GET(request("/", { [INDEXABLE_HEADER]: "1" }), params([]))).status).toBe(404);
    await publish();
    expect((await GET(request("/", { [INDEXABLE_HEADER]: "1" }), params([]))).status).toBe(200);
    expect(await unpublishTenant(SLUG, "paused", "ops:op1")).toBe("unpublished");
    const res = await GET(request("/", { [INDEXABLE_HEADER]: "1" }), params([]));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("the preview host itself is unchanged after publish: banner on, noindex", async () => {
    const before = await seedBuilt();
    await publish();
    const res = await GET(request("/"), params([]));
    const html = await res.text();
    expect(html).toBe(before);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    // #283: a token-gated preview stays no-store, private, with no cache tag.
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("vercel-cache-tag")).toBeNull();
  });
});

describe("/site?view=publish, the owner's review", () => {
  it("shows a page as it will publish, on the preview host, noindex, for an active plan", async () => {
    await seedBuilt();
    const res = await GET(request("/?view=publish"), params([]));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain("CustomerReady Preview");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("an unsold prospect's preview always keeps its banner", async () => {
    await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
    await GET(request("/"), params([]));
    const html = await (await GET(request("/?view=publish"), params([]))).text();
    expect(html).toContain("CustomerReady Preview");
  });
});

describe("/site on an outreach host (issue #98)", () => {
  it("an outreach site carries the take-down notice on every page; once the owner pays it does not", async () => {
    await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed });
    await GET(request("/"), params([]));
    expect(await publishOutreach(SLUG, "operator:op1", { live: true, now: () => AT })).toMatchObject({ ok: true });
    for (const path of ["/", "/roof-repair"]) {
      const res = await GET(request(path, { [INDEXABLE_HEADER]: "1" }), params(path === "/" ? [] : [path.slice(1)]));
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain('<aside class="outreach-note"');
      expect(html).toContain(`/takedown/${SLUG}"`);
      expect(html).toContain(OUTREACH_NOTICE_COPY.ask);
      expect(html).not.toContain("CustomerReady Preview");
    }
    await overwriteSubscription(activePlan(SLUG));
    const paid = await (await GET(request("/", { [INDEXABLE_HEADER]: "1" }), params([]))).text();
    expect(paid).not.toContain('<aside class="outreach-note"');
  });
});
