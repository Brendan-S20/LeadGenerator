import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { renderSite } from "@/lib/render/html";
import { GBP_REVIEW_SOURCE } from "@/lib/render/review-source";
import { finishConnect } from "./connect";
import { liveProofFeed } from "./feed";
import { memoryGbpStore } from "./store";
import { syncReviews } from "./sync";
import { OAUTH, REF, SLUG, fakeGbp, googleAuth, tokenKey } from "./testing";

const NOW = new Date("2026-11-09T15:00:00Z");

async function synced() {
  const store = memoryGbpStore();
  const r = await finishConnect(
    { tenantSlug: SLUG, grantedBy: "acct_owner", code: "4/code", ref: REF, classes: ["site_reviews"], allowDraftCopy: true },
    { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl, now: () => NOW },
  );
  if (!r.ok) throw new Error(r.reason);
  await syncReviews(r.connection, { enabled: true, store, gbp: fakeGbp(), now: () => NOW });
  const [connection] = await store.connections(SLUG);
  return { connection: connection!, reviews: await store.reviews(connection!.id) };
}

const facts = BusinessFacts.parse({
  tenantId: "11111111-1111-4111-8111-111111111111",
  legalName: "Woodward Plumbing LLC",
  displayName: "Woodward Plumbing",
  phone: "(313) 555-0142",
  city: "Detroit",
  region: "MI",
  services: [{ name: "Water heaters" }],
});
const plan = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [{ path: "/", title: "Plumbing in Detroit", navLabel: "Home", purpose: "Home", sections: ["hero", "reviews"] }],
});
const pages = [
  SitePage.parse({
    path: "/",
    title: "Plumbing in Detroit",
    metaDescription: "Plumbing repair and water heaters in Detroit, Michigan, from a local crew.",
    sections: [
      { kind: "hero", heading: "Plumbing in Detroit" },
      { kind: "reviews", heading: "What customers say" },
    ],
  }),
];

describe("live Google reviews on the tenant site (issue #64)", () => {
  it("is off with the flag off", async () => {
    const { connection, reviews } = await synced();
    expect(liveProofFeed({ tier: "growth", connection, reviews, now: NOW })).toBeUndefined();
  });

  it("shows nothing on Foundation, and the published Foundation site draws no reviews block", async () => {
    const { connection, reviews } = await synced();
    const proof = liveProofFeed({ tier: "foundation", connection, reviews, now: NOW, enabled: true });
    expect(proof).toBeUndefined();
    const html = renderSite({ facts, plan, pages, activePath: "/", siteUrl: "https://woodward.customerready.app", ...(proof ? { proof } : {}) });
    expect(html).not.toContain('class="reviews"');
    expect(html).not.toContain(GBP_REVIEW_SOURCE);
  });

  it("renders real Google reviews on Growth with Google's attribution, newest first, whole or not at all", async () => {
    const { connection, reviews } = await synced();
    const proof = liveProofFeed({ tier: "growth", connection, reviews, now: NOW, enabled: true })!;
    expect(proof.reviews.map((r) => r.author)).toEqual(["Dana K.", "A Google user"]);
    expect(proof.profileUrl).toBe(connection.mapsUri);
    expect(proof.reviews.every((r) => r.provenance === "gbp_live")).toBe(true);
    expect(proof.aggregateProvenance).toBe("gbp_live");
    const html = renderSite({ facts, plan, pages, activePath: "/", siteUrl: "https://woodward.customerready.app", proof });
    expect(html).toContain("from 4 Google reviews");
    expect(html).toContain("Read them on Google");
    expect(html).toContain(`${GBP_REVIEW_SOURCE} &middot; Nov 2026`);
    expect(html).toContain("Late by an hour, but the work was fine.");
    expect(html).toContain("Thanks, Dana.");
    expect(html).not.toContain("x".repeat(901));
  });

  it("keeps a low rating: selection is by date, never by stars (INV-4)", async () => {
    const { connection, reviews } = await synced();
    const proof = liveProofFeed({ tier: "command", connection, reviews, now: NOW, enabled: true })!;
    expect(proof.reviews.some((r) => r.rating === 2)).toBe(true);
  });

  it("never reaches back past a review it leaves off: fewer cards, not older ones (finding 9)", async () => {
    const { connection, reviews } = await synced();
    // Seven newest with text, the newest too long to show whole; one older, favourable, beyond the window.
    const at = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
    const base = { connectionId: connection.id, fetchedAt: NOW, author: "Pat", rating: 5 as const };
    const list = [
      { ...base, id: "long", rating: 1 as const, comment: "y".repeat(901), createdAt: at(1) },
      ...[2, 3, 4, 5, 6].map((d) => ({ ...base, id: `n${d}`, comment: `Review ${d}`, createdAt: at(d) })),
      { ...base, id: "older", comment: "Older and glowing.", createdAt: at(20) },
    ];
    const proof = liveProofFeed({ tier: "growth", connection, reviews: list, now: NOW, enabled: true })!;
    expect(proof.reviews).toHaveLength(5);
    expect(proof.reviews.map((r) => r.body)).not.toContain("Older and glowing.");
    expect(reviews.length).toBeGreaterThan(0);
  });

  it("shows no live review without the link back to Google (ruling e)", async () => {
    const { connection, reviews } = await synced();
    expect(liveProofFeed({ tier: "growth", connection: { ...connection, mapsUri: null }, reviews, now: NOW, enabled: true })).toBeUndefined();
  });

  it("drops everything fetched more than 29 days ago, and a revoked connection", async () => {
    const { connection, reviews } = await synced();
    expect(liveProofFeed({ tier: "growth", connection, reviews, now: new Date(NOW.getTime() + 28 * 86_400_000), enabled: true })).toBeDefined();
    expect(liveProofFeed({ tier: "growth", connection, reviews, now: new Date(NOW.getTime() + 29 * 86_400_000 + 60_000), enabled: true })).toBeUndefined();
    expect(liveProofFeed({ tier: "growth", connection: { ...connection, revokedAt: NOW }, reviews, now: NOW, enabled: true })).toBeUndefined();
  });
});
