import { describe, expect, it } from "vitest";
import { loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { checkOfferBanner } from "@/lib/pipeline/offer-banner";
import { OFFER_SLOT_HTML } from "@/lib/render/directions";
import { SAMPLE_COUPON_TAG } from "@/app/_lib/site-offers/coupon";
import { buildSample } from "./build";
import { SAMPLE_OFFERS, sampleOfferFor } from "./offers";
import { sampleRegistry } from "./registry";

/**
 * Issue #196: the demo's made-up offer, drawn through the same coupon as an
 * owner's row and gated the same way: its window in the business's own zone
 * and the claims check against the sample's facts.
 */

const SLUG = "halvernook-heating-cooling";
const { facts, plan } = loadSampleFixture(SLUG);
const IN_WINDOW = new Date("2026-12-01T17:00:00.000Z");

describe("the sample offer", () => {
  it("is one entry, on the offer-hero demo only, tagged made up by the coupon", () => {
    expect(Object.keys(SAMPLE_OFFERS)).toEqual([SLUG]);
    const offer = SAMPLE_OFFERS[SLUG]!;
    expect(offer.offerText.length).toBeLessThanOrEqual(90);
    expect(offer.price!.length).toBeLessThanOrEqual(24);
    expect(offer.terms!.length).toBeLessThanOrEqual(160);
    expect(offer.startsOn < offer.endsOn).toBe(true);
  });

  it("shows inside its window, and is hidden before the first day, after the last day, and on any other demo", () => {
    expect(sampleOfferFor(SLUG, facts, plan.pack, IN_WINDOW)).toEqual(SAMPLE_OFFERS[SLUG]);
    expect(sampleOfferFor(SLUG, facts, plan.pack, new Date("2026-10-15T17:00:00.000Z"))).toBeNull();
    expect(sampleOfferFor(SLUG, facts, plan.pack, new Date("2027-02-02T17:00:00.000Z"))).toBeNull();
    expect(sampleOfferFor("tessaloma-plumbing", facts, plan.pack, IN_WINDOW)).toBeNull();
  });

  it("passes the same claims check an owner's row passes, against the sample's own facts", () => {
    const offer = SAMPLE_OFFERS[SLUG]!;
    expect(checkOfferBanner({ offerText: offer.offerText, terms: offer.terms, price: offer.price }, facts, plan.pack, IN_WINDOW)).toEqual({ ok: true });
    // The same words with a top figure would be refused, and the demo would draw no coupon.
    expect(checkOfferBanner({ offerText: offer.offerText, terms: offer.terms, price: "up to $100 off" }, facts, plan.pack, IN_WINDOW).ok).toBe(false);
  });
});

describe("the demo's home page", () => {
  const entry = sampleRegistry().find((e) => e.slug === SLUG)!;

  it("carries the coupon in the hero slot inside the window, on the home page only", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    expect(home).toContain(`<p class="coupon-tag">${SAMPLE_COUPON_TAG}</p>`);
    expect(home).toContain('<p class="coupon-price">from $189</p>');
    expect(home).toContain("Ends Jan 31.");
    for (const [path, html] of Object.entries(built.pages)) {
      if (path !== "/") expect(html, path).not.toContain('class="coupon"');
    }
  });

  it("holds its layout with the slot empty once the window has closed", () => {
    const built = buildSample(entry, "https://customerready.app", new Date("2027-02-02T17:00:00.000Z"));
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    expect(home).not.toContain('class="coupon"');
    expect(home).toContain(OFFER_SLOT_HTML);
  });

  it("the other two demos never draw a coupon or a slot", () => {
    for (const slug of ["tessaloma-plumbing", "cobbanridge-roofing"]) {
      const other = buildSample(sampleRegistry().find((e) => e.slug === slug)!, "https://customerready.app", IN_WINDOW);
      expect(other.status).toBe("ready");
      if (other.status !== "ready") continue;
      expect(other.pages["/"]).not.toContain('class="coupon"');
      expect(other.pages["/"]).not.toContain("data-offer-slot");
    }
  });
});
