import { beforeAll, describe, expect, it } from "vitest";
import { GBP_REVIEW_SOURCE } from "@/lib/render/review-source";
import { gatePublishable, readPublishable } from "@/app/_lib/publish/pages";
import { builtServed, stubSource, vandenbergFacts, vandenbergProof } from "@/app/_lib/publish/testing";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { liveProofFor } from "./live-proof";
import { syncReviews } from "./sync";
import { LOCATION, SLUG, connectedManager, tradesPack } from "./testing";

const NOW = new Date("2026-11-09T15:00:00Z");
const TENANT = "vandenberg-roofing";

let bare: ProspectRecord;
let growth: ServedSite;
let foundation: ServedSite;

beforeAll(async () => {
  bare = { slug: TENANT, facts: vandenbergFacts(), proof: { reviews: [] } };
  growth = await builtServed(TENANT, bare, "v1", "growth");
  foundation = await builtServed(TENANT, bare, "v1", "foundation");
}, 60_000);

async function connected(at = NOW) {
  const { store, connection: c, gbp } = await connectedManager({ classes: ["site_reviews"], now: at });
  await syncReviews(c, { enabled: true, store, gbp, now: () => at });
  return { store, slug: SLUG, connectionId: (await store.connections(SLUG))[0]!.id };
}

const feedOf = (store: Awaited<ReturnType<typeof connected>>["store"], now = NOW, enabled = true) => (slug: string, tier: ServedSite["inputs"] extends infer I ? (I extends { tier?: infer T } ? T : never) : never) =>
  liveProofFor(SLUG, tier, { enabled, store, now, packOf: tradesPack }).then((p) => (slug ? p : undefined));

async function read(served: ServedSite, feed?: Parameters<typeof readPublishable>[2]) {
  const r = await readPublishable(TENANT, stubSource({ record: bare, served }), feed);
  if (!r.ok) throw new Error(r.reason);
  return r.site;
}

describe("64-C: live Google reviews on the published site", () => {
  it("flag off: bytes are identical to a render with no live feed, and the store is never touched", async () => {
    const { store } = await connected();
    let touched = 0;
    const spy = new Proxy(store, { get: (t, k, r) => { touched += 1; return Reflect.get(t, k, r); } });
    const off = await read(growth, (_s, tier) => liveProofFor(SLUG, tier, { enabled: false, store: spy, now: NOW }));
    const none = await read(growth, async () => undefined);
    const dflt = await read(growth);
    expect(off.pages).toEqual(none.pages);
    expect(off.sha256).toBe(none.sha256);
    expect(dflt.sha256).toBe(none.sha256);
    expect(touched).toBe(0);
    expect(Object.values(off.pages).join("")).not.toContain(GBP_REVIEW_SOURCE);
  });

  it("connected Growth: shows the Google reviews with the link back to Google, and the gate passes", async () => {
    const { store } = await connected();
    const site = await read(growth, (_s, tier) => liveProofFor(SLUG, tier, { enabled: true, store, now: NOW, packOf: tradesPack }));
    const html = Object.values(site.pages).join("\n");
    expect(html).toContain(GBP_REVIEW_SOURCE);
    expect(html).toContain("Fixed our water heater the same day.");
    expect(html).toContain(LOCATION.mapsUri!);
    expect((await gatePublishable(TENANT, site, stubSource({ record: bare, served: growth }))).passed).toBe(true);
  });

  it("Foundation: no reviews", async () => {
    const { store } = await connected();
    const site = await read(foundation, (_s, tier) => liveProofFor(SLUG, tier, { enabled: true, store, now: NOW, packOf: tradesPack }));
    expect(Object.values(site.pages).join("")).not.toContain(GBP_REVIEW_SOURCE);
    expect(site.sha256).toBe((await read(foundation, async () => undefined)).sha256);
  });

  it("revoked connection: no reviews", async () => {
    const { store, connectionId } = await connected();
    await store.revokeConnection(connectionId, NOW);
    const site = await read(growth, (_s, tier) => liveProofFor(SLUG, tier, { enabled: true, store, now: NOW, packOf: tradesPack }));
    expect(Object.values(site.pages).join("")).not.toContain(GBP_REVIEW_SOURCE);
  });

  it("data older than 29 days: no reviews", async () => {
    const { store } = await connected();
    const later = new Date(NOW.getTime() + 30 * 86_400_000);
    const site = await read(growth, (_s, tier) => liveProofFor(SLUG, tier, { enabled: true, store, now: later }));
    expect(Object.values(site.pages).join("")).not.toContain(GBP_REVIEW_SOURCE);
  });

  it("unconnected tenant: no reviews", async () => {
    const { store } = await connected();
    const site = await read(growth, (_s, tier) => liveProofFor("someone-else", tier, { enabled: true, store, now: NOW, packOf: tradesPack }));
    expect(Object.values(site.pages).join("")).not.toContain(GBP_REVIEW_SOURCE);
  });

  it("a tenant with its own reviews keeps them", async () => {
    const own: ProspectRecord = { ...bare, proof: vandenbergProof() };
    const { store } = await connected();
    const r = await readPublishable(TENANT, stubSource({ record: own, served: growth }), (_s, tier) => liveProofFor(SLUG, tier, { enabled: true, store, now: NOW, packOf: tradesPack }));
    if (!r.ok) throw new Error(r.reason);
    expect(Object.values(r.site.pages).join("")).not.toContain(GBP_REVIEW_SOURCE);
  });
});
