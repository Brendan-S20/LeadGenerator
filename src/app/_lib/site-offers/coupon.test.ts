import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { OFFER_SLOT_HTML } from "@/lib/render/directions";
import { BusinessFacts } from "@/lib/schemas/site";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { activeOfferFor, serveWithOfferBanner, withOfferBanner, type OfferServeDeps } from "./banner";
import { COUPON_TAG, hasOfferSlot, offerCouponHtml, offerDayLabel, SAMPLE_COUPON_TAG, withOfferCoupon } from "./coupon";
import { dayIn, saveOwnerOffer } from "./store";

/**
 * Issue #196: the hero coupon. It renders only from the owner's own offer row
 * (the #67 row, ADR-0037), in the slot a direction's offer hero leaves; it is
 * hidden when there is no row, when the row's window has not opened or has
 * closed, and when the page has no slot; and one tenant's row never reaches
 * another tenant's page.
 */

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000bb",
  legalName: "Test Heating LLC",
  displayName: "Test Heating",
  phone: "(313) 555-0100",
  city: "Dearborn",
  region: "MI",
  services: [{ name: "Furnace tune-up" }],
  priceRanges: [{ label: "Furnace tune-up", low: 189, high: 269 }],
});

/** A page whose hero leaves the coupon slot, the way the offer hero renders it. */
const SLOT_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>body{}</style>
</head>
<body data-theme="bulletin">
<header><div class="wrap hbar">Test Heating</div></header>
<main id="main"><section class="hero offer"><div class="wrap grid"><div class="hero-copy"><h1>No heat?</h1></div><div class="vis-wrap"><div class="visual photo"></div>${OFFER_SLOT_HTML}</div></div></section></main>
</body>
</html>`;

const PLAIN_PAGE = SLOT_PAGE.replace(OFFER_SLOT_HTML, "");

const OFFER = { offerText: "Fall furnace tune-up", price: "from $189", terms: "One per household.", endsOn: "2026-11-30" };

type Plan = Pick<SubscriptionRecord, "state" | "tier">;
const GROWTH: Plan = { state: "active", tier: "growth" };
// 18:00 UTC on Nov 10 is 1 pm in Detroit.
const TODAY = new Date("2026-11-10T18:00:00.000Z");
const at = (iso: string) => new Date(iso);

async function setup() {
  const db = fakeDb();
  await ensureTenant("test-heating", db);
  await ensureTenant("other-heating", db);
  const deps: OfferServeDeps = {
    store: () => db.siteOffers,
    subscription: async () => GROWTH,
    record: async () => ({ facts: FACTS, packId: "trades_emergency" }),
  };
  return { db, deps };
}

describe("the coupon markup", () => {
  it("renders the owner's words, the amount, the terms and the last day, escaped, under the Offer tag", () => {
    const html = offerCouponHtml({ ...OFFER, offerText: '<b>$50</b> "off"', terms: "A & B" });
    expect(html).toContain(`<p class="coupon-tag">${COUPON_TAG}</p>`);
    expect(html).toContain('<p class="coupon-title">&lt;b&gt;$50&lt;/b&gt; &quot;off&quot;</p>');
    expect(html).toContain('<p class="coupon-price">from $189</p>');
    expect(html).toContain('<p class="coupon-terms">A &amp; B</p>');
    expect(html).toContain('<p class="coupon-end">Ends Nov 30.</p>');
    expect(html).not.toMatch(/<a\b|<form\b|<script/);
  });

  it("prints the year only when the last day falls in a later calendar year than the render clock", () => {
    expect(offerDayLabel("2026-11-30", TODAY)).toBe("Nov 30");
    expect(offerDayLabel("2026-12-31", TODAY)).toBe("Dec 31");
    expect(offerDayLabel("2027-01-31", TODAY)).toBe("Jan 31, 2027");
    expect(offerDayLabel("2027-01-31", new Date("2027-01-10T18:00:00.000Z"))).toBe("Jan 31");
    expect(offerDayLabel("2027-01-31")).toBe("Jan 31");
    expect(offerCouponHtml({ ...OFFER, endsOn: "2027-01-31" }, { now: TODAY })).toContain('<p class="coupon-end">Ends Jan 31, 2027.</p>');
    expect(offerCouponHtml(OFFER, { now: TODAY })).toContain('<p class="coupon-end">Ends Nov 30.</p>');
    expect(withOfferBanner(PLAIN_PAGE, { ...OFFER, endsOn: "2027-01-31" }, TODAY)).toContain('<span class="offerbar-end">Ends Jan 31, 2027.</span>');
    expect(withOfferBanner(SLOT_PAGE, { ...OFFER, endsOn: "2027-01-31" }, TODAY)).toContain('<p class="coupon-end">Ends Jan 31, 2027.</p>');
  });

  it("draws no amount line and no terms line when the row has neither, and the sample tag on a sample", () => {
    const html = offerCouponHtml({ ...OFFER, price: null, terms: null }, { sample: true });
    expect(html).not.toContain("coupon-price");
    expect(html).not.toContain("coupon-terms");
    expect(html).toContain(`<p class="coupon-tag">${SAMPLE_COUPON_TAG}</p>`);
    expect(SAMPLE_COUPON_TAG).toBe("Sample offer · made up");
  });

  it("fills the slot and adds its rules to the head; a page with no slot is returned as it came", () => {
    const filled = withOfferCoupon(SLOT_PAGE, OFFER);
    expect(hasOfferSlot(SLOT_PAGE)).toBe(true);
    expect(filled).toContain(`<div class="offer-slot" data-offer-slot><aside class="coupon" aria-label="Current offer">`);
    expect(filled.indexOf(".coupon{")).toBeLessThan(filled.indexOf("</head>"));
    expect(filled.split('class="coupon"')).toHaveLength(2);
    expect(hasOfferSlot(PLAIN_PAGE)).toBe(false);
    expect(withOfferCoupon(PLAIN_PAGE, OFFER)).toBe(PLAIN_PAGE);
  });

  it("the serve path draws the coupon in the slot and the banner where there is none, never both", () => {
    const slot = withOfferBanner(SLOT_PAGE, OFFER);
    expect(slot).toContain('class="coupon"');
    expect(slot).not.toContain("offerbar");
    const plain = withOfferBanner(PLAIN_PAGE, OFFER);
    expect(plain).toContain('class="offerbar"');
    expect(plain).not.toContain('class="coupon"');
    // The banner leads with the amount when the owner typed one.
    expect(plain).toContain("<strong>from $189: Fall furnace tune-up</strong>");
  });
});

describe("the coupon renders only from the owner's own row", () => {
  it("shows while the row's window is open, with the amount the owner typed", async () => {
    const { db, deps } = await setup();
    const saved = await saveOwnerOffer(
      "test-heating",
      GROWTH,
      { offerText: "Fall furnace tune-up", price: "from $189", terms: "One per household.", startsOn: "2026-11-01", endsOn: "2026-11-30", setBy: "acct_1" },
      { facts: FACTS, packId: "trades_emergency", today: dayIn("America/Detroit", TODAY), now: TODAY, store: db.siteOffers },
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.row.price).toBe("from $189");
    const html = await serveWithOfferBanner(SLOT_PAGE, "test-heating", TODAY, deps);
    expect(html).toContain('<p class="coupon-title">Fall furnace tune-up</p>');
    expect(html).toContain('<p class="coupon-price">from $189</p>');
    expect(html).toContain('<p class="coupon-end">Ends Nov 30.</p>');
  });

  it("is hidden when the owner has entered nothing: the slot stays empty and the page is otherwise unchanged", async () => {
    const { deps } = await setup();
    expect(await activeOfferFor("test-heating", TODAY, deps)).toBeNull();
    expect(await serveWithOfferBanner(SLOT_PAGE, "test-heating", TODAY, deps)).toBe(SLOT_PAGE);
    expect(SLOT_PAGE).toContain(OFFER_SLOT_HTML);
  });

  it("is hidden once the last day has passed, in the business's own zone, with no regenerate, and before the first day", async () => {
    const { db, deps } = await setup();
    await saveOwnerOffer(
      "test-heating",
      GROWTH,
      { offerText: "Fall furnace tune-up", price: "from $189", terms: "", startsOn: "2026-11-10", endsOn: "2026-11-11", setBy: "acct_1" },
      { facts: FACTS, packId: "trades_emergency", today: dayIn("America/Detroit", TODAY), now: TODAY, store: db.siteOffers },
    );
    // 11 pm in Detroit on Nov 11 is still the last day; 1 am on Nov 12 is not.
    expect(await serveWithOfferBanner(SLOT_PAGE, "test-heating", at("2026-11-12T04:00:00.000Z"), deps)).toContain('class="coupon"');
    expect(await serveWithOfferBanner(SLOT_PAGE, "test-heating", at("2026-11-12T06:00:00.000Z"), deps)).toBe(SLOT_PAGE);
    // The day before the first day, the row exists and draws nothing.
    expect(await serveWithOfferBanner(SLOT_PAGE, "test-heating", at("2026-11-09T18:00:00.000Z"), deps)).toBe(SLOT_PAGE);
  });

  it("is owner-only: one tenant's row never reaches another tenant's page", async () => {
    const { db, deps } = await setup();
    await saveOwnerOffer(
      "other-heating",
      GROWTH,
      { offerText: "Fall furnace tune-up", price: "from $189", terms: "", startsOn: "2026-11-01", endsOn: "2026-11-30", setBy: "acct_2" },
      { facts: FACTS, packId: "trades_emergency", today: dayIn("America/Detroit", TODAY), now: TODAY, store: db.siteOffers },
    );
    expect(await activeOfferFor("other-heating", TODAY, deps)).not.toBeNull();
    expect(await activeOfferFor("test-heating", TODAY, deps)).toBeNull();
    expect(await serveWithOfferBanner(SLOT_PAGE, "test-heating", TODAY, deps)).toBe(SLOT_PAGE);
  });

  it("refuses an amount line that breaks the banner's rules, like the text and the terms", async () => {
    const { db } = await setup();
    const result = await saveOwnerOffer(
      "test-heating",
      GROWTH,
      { offerText: "Fall furnace tune-up", price: "up to $200 off", terms: "", startsOn: "2026-11-01", endsOn: "2026-11-30", setBy: "acct_1" },
      { facts: FACTS, packId: "trades_emergency", today: dayIn("America/Detroit", TODAY), now: TODAY, store: db.siteOffers },
    );
    expect(result).toEqual({ ok: false, reason: "claims", reasons: ["up_to", "price_form"] });
    const long = await saveOwnerOffer(
      "test-heating",
      GROWTH,
      { offerText: "Fall furnace tune-up", price: "x".repeat(25), terms: "", startsOn: "2026-11-01", endsOn: "2026-11-30", setBy: "acct_1" },
      { facts: FACTS, packId: "trades_emergency", today: dayIn("America/Detroit", TODAY), now: TODAY, store: db.siteOffers },
    );
    expect(long).toEqual({ ok: false, reason: "length" });
  });
});
