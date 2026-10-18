import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { saveSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { GET } from "./route";

/** ADR-0034: with PUBLIC_SITES_INDEXABLE flipped here only (never in committed code), a published page indexes. */

vi.mock("@/app/control/_components/launch-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/control/_components/launch-flags")>()),
  PUBLIC_SITES_INDEXABLE: true,
  PUBLISH_LIVE: true,
}));

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-publish-index-"));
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

describe("PUBLIC_SITES_INDEXABLE on", () => {
  it("a published page sends index, follow and no robots meta; the preview and the review stay noindex", async () => {
    await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
    await GET(request("/"), { params: Promise.resolve({}) });
    await saveSubscription(activePlan(SLUG));
    await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" });
    // PUBLISH_LIVE is mocked on, so the committed default path is the one that publishes.
    expect(await publishSite(SLUG, "owner:acct_alpha", { factsGate: async () => ({ kind: "off" }), pause: async () => null })).toMatchObject({ ok: true });

    const live = await GET(request("/", { [INDEXABLE_HEADER]: "1" }), { params: Promise.resolve({}) });
    expect(live.status).toBe(200);
    expect(live.headers.get("x-robots-tag")).toBe("index, follow");
    expect(await live.text()).not.toContain('name="robots"');

    const preview = await GET(request("/"), { params: Promise.resolve({}) });
    expect(preview.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const review = await GET(request("/?view=publish"), { params: Promise.resolve({}) });
    expect(review.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await review.text()).toContain('<meta name="robots" content="noindex, nofollow">');
  });
});
