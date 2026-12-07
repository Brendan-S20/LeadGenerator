import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { readPublishable } from "@/app/_lib/publish/pages";
import { getsShareCard } from "@/app/_lib/share-card/paying";
import { emptySubscription, loadSubscription, overwriteSubscription, type ReceiptLine, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { publishSite, unpublishTenant } from "@/app/_lib/publish/publish";
import { SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { GET } from "./route";

/** Issue #485: the share card is served for a published, paying site, to anyone, and for no other. */

vi.mock("@/app/control/_components/launch-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/control/_components/launch-flags")>()),
  PUBLISH_LIVE: true,
}));

// The test build is a fixture replay, which never gets a card. Each test names the channel it serves as.
const served = vi.hoisted(() => ({ channel: "api" }));
vi.mock("@/app/_lib/publish/pages", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/publish/pages")>();
  return {
    ...real,
    readPublishable: vi.fn(async (...args: Parameters<typeof real.readPublishable>) => {
      const read = await real.readPublishable(...args);
      return read.ok ? { ok: true as const, site: { ...read.site, channel: served.channel } } : read;
    }),
  };
});
vi.mock("@/app/_lib/billing/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/billing/store")>();
  return { ...real, loadSubscription: vi.fn(real.loadSubscription) };
});

const invoice = (patch: Partial<Extract<ReceiptLine, { type: "invoice.paid" }>> = {}): ReceiptLine => ({
  key: "invoice.paid:in_1",
  type: "invoice.paid",
  at: "2026-12-01T12:00:00.000Z",
  invoiceId: "in_1",
  amountPaidCents: 4900,
  currency: "usd",
  tier: "foundation",
  live: true,
  ...patch,
});
const payingPlan = (patch: Partial<SubscriptionRecord> = {}): SubscriptionRecord => activePlan(SLUG, { receipts: [invoice()], ...patch });

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const CARD = "_share-card.png";
const ENV = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"];
let dir: string;

beforeEach(() => {
  served.channel = "api";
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
  await overwriteSubscription(payingPlan());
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

/** The site is published and serving; only what makes it a paying customer's differs. */
describe("only a paying customer's site has a card", () => {
  async function expectNoCard(label: string): Promise<void> {
    expect((await get(CARD, true)).status, label).toBe(404);
    for (const path of ["", "roof-repair", "privacy"]) {
      const res = await get(path, true);
      expect(res.status, `${label} /${path}`).toBe(200);
      expect(await res.text(), `${label} /${path}`).not.toMatch(/og:image|twitter:image|twitter:card|_share-card/);
    }
  }

  it("past due while Stripe retries is still paying", async () => {
    await publish();
    await overwriteSubscription(payingPlan({ state: "past_due" }));
    expect((await get(CARD, true)).status).toBe(200);
    expect(await (await get("", true)).text()).toContain('property="og:image"');
  });

  const notPaying: ReadonlyArray<readonly [string, () => SubscriptionRecord]> = [
    ["outreach, no subscription", () => emptySubscription(SLUG)],
    ["claimed, not bought", () => payingPlan({ state: "claimed" })],
    ["canceled", () => payingPlan({ state: "canceled" })],
    ["unclaimed", () => payingPlan({ accountId: null })],
    ["trial: active with no invoice", () => payingPlan({ receipts: [] })],
    ["trial: a zero invoice", () => payingPlan({ receipts: [invoice({ amountPaidCents: 0 })] })],
    ["Stripe test mode", () => payingPlan({ live: false, receipts: [invoice({ live: false })] })],
    ["mode unknown", () => payingPlan({ live: null })],
  ];

  it.each(notPaying)("%s: no card, no tags", async (label, plan) => {
    await publish();
    await overwriteSubscription(plan());
    await expectNoCard(label);
  });

  it("a replayed fixture site has none, paid or not", async () => {
    await publish();
    served.channel = "fixture-replay";
    await expectNoCard("fixture-replay");
  });

  it("a paused site is off the public host, card included", async () => {
    await publish();
    expect(await unpublishTenant(SLUG, "paused", "billing")).toBe("unpublished");
    for (const path of [CARD, ""]) {
      const res = await get(path, true);
      expect(res.status, path).toBe(404);
      expect(await res.text()).not.toMatch(/og:image|twitter:image/);
    }
  });

  it("a sample or test tenant never counts, whatever its record says", async () => {
    await publish();
    const read = await readPublishable(SLUG);
    if (!read.ok) throw new Error(read.reason);
    const real = await vi.importActual<typeof import("@/app/_lib/billing/store")>("@/app/_lib/billing/store");
    vi.mocked(loadSubscription).mockResolvedValue(payingPlan());
    try {
      expect(await getsShareCard(SLUG, read.site)).toBe(true);
      expect(await getsShareCard("cr-test-roofing", read.site)).toBe(false);
      expect(await getsShareCard(SAMPLE_FIXTURES[0].slug, read.site)).toBe(false);
      const sample = { ...read.site, record: { ...read.site.record, facts: { ...read.site.record.facts, sample: true } } };
      expect(await getsShareCard(SLUG, sample)).toBe(false);
    } finally {
      vi.mocked(loadSubscription).mockImplementation(real.loadSubscription);
    }
  });

  it("a subscription that cannot be read fails closed", async () => {
    await publish();
    const real = await vi.importActual<typeof import("@/app/_lib/billing/store")>("@/app/_lib/billing/store");
    vi.mocked(loadSubscription).mockRejectedValue(new Error("store down"));
    try {
      await expectNoCard("store error");
    } finally {
      vi.mocked(loadSubscription).mockImplementation(real.loadSubscription);
    }
  });
});
