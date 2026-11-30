import { describe, expect, it } from "vitest";
import { loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { checkOfferBanner, isAllowedPriceForm, offerTakesAmountOff } from "@/lib/pipeline/offer-banner";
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
    // The window ends in the next calendar year, so the year is printed.
    expect(home).toContain('<p class="coupon-end">Ends Jan 31, 2027.</p>');
    expect(home).not.toContain("Ends Jan 31.");
    for (const [path, html] of Object.entries(built.pages)) {
      if (path !== "/") expect(html, path).not.toContain('class="coupon"');
    }
  });

  it("prints a price on every service card, air conditioning repair at the published $129 weekday call", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    const card = /<h3>(?:<svg[\s\S]*?<\/svg>)?Air conditioning repair(<span class="meta">[^<]*<\/span>)?<\/h3>/.exec(home);
    expect(card, "air conditioning card").not.toBeNull();
    expect(card![1]).toBe('<span class="meta">From $129</span>');
    expect(facts.priceRanges?.some((r) => r.low === 129)).toBe(true);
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

/*
 * Ruling 2026-11-12, change 7: /samples is built once per deploy, so a
 * made-up coupon past its last day keeps showing until the next build. This
 * holds every entry at least 30 days past the build date this commit was
 * written against. The date is fixed here, not read from the clock: when the
 * sample's window is moved, move this date with it.
 */
const SAMPLE_BUILD_DATE = "2026-11-13";
const MIN_DAYS_LEFT = 30;

describe("the sample offer's expiry against the build date", () => {
  it(`ends at least ${MIN_DAYS_LEFT} days after ${SAMPLE_BUILD_DATE}`, () => {
    const floor = new Date(`${SAMPLE_BUILD_DATE}T00:00:00.000Z`);
    floor.setUTCDate(floor.getUTCDate() + MIN_DAYS_LEFT);
    const floorDay = floor.toISOString().slice(0, 10);
    for (const [slug, offer] of Object.entries(SAMPLE_OFFERS)) {
      expect(offer!.endsOn >= floorDay, `${slug} ends ${offer!.endsOn}, before ${floorDay}`).toBe(true);
      expect(offer!.startsOn <= SAMPLE_BUILD_DATE, `${slug} starts after the build date`).toBe(true);
    }
  });

  it("uses an allowed amount form with no amount off, so it needs no regular-price attestation", () => {
    for (const offer of Object.values(SAMPLE_OFFERS)) {
      expect(isAllowedPriceForm(offer!.price ?? "")).toBe(true);
      expect(offerTakesAmountOff({ offerText: offer!.offerText, price: offer!.price })).toBe(false);
    }
  });
});

describe("the Halvernook tune-ups page price", () => {
  const slug = "halvernook-heating-cooling";
  const entry = sampleRegistry().find((e) => e.slug === slug)!;

  it("keeps $189 to $269 on the furnace or boiler, not a heat pump check", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const page = built.pages["/tune-ups"]!;
    expect(page).toContain("Furnace or boiler tune-up: $189 to $269.");
    expect(page).toContain("No price is listed for a heat pump check.");
    expect(page).toContain("What does a furnace or boiler tune-up include?");
    expect(page).not.toContain("Tune-up: $189 to $269.");
    expect(page).not.toContain("Heat pump checks in spring.");
    expect(page).not.toContain("is not that price");
    const tune = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Furnace or boiler tune-up");
    expect([tune?.low, tune?.high]).toEqual([189, 269]);
    expect(tune?.includes).toBe("Cleaning, new nozzle and filter, and a safety check");
  });
});

describe("the Halvernook demo's heat pump price", () => {
  const slug = "halvernook-heating-cooling";
  const entry = sampleRegistry().find((e) => e.slug === slug)!;

  it("scopes $4,200 to $6,500 to putting one in for one room, not a repair", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    const card = /<h3>(?:<svg[\s\S]*?<\/svg>)?Heat pumps(<span class="meta">[^<]*<\/span>)?<\/h3>/.exec(home);
    expect(card, "heat pump card").not.toBeNull();
    expect(card![1]).toBe('<span class="meta">$4,200 to $6,500 one room, put in</span>');
    expect(home).toContain("A ductless heat pump put in for one room, with the indoor and outdoor units, the line set, and startup. No price is listed for a repair.");
    expect(home).not.toContain("Ductless heat pumps put in, and ones that stop heating or cooling repaired.");
    const page = built.pages["/heat-pumps"]!;
    expect(page).toContain("Putting one in for one room runs $4,200 to $6,500.");
    expect(page).not.toContain("One room runs $4,200 to $6,500.");
    const installed = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Ductless heat pump put in, one room");
    expect([installed?.low, installed?.high, installed?.includes]).toEqual([4200, 6500, "Indoor and outdoor units, line set, and startup"]);
  });
});

describe("the Cobbanridge gutters page price", () => {
  const slug = "cobbanridge-roofing";
  const entry = sampleRegistry().find((e) => e.slug === slug)!;

  it("keeps $9 to $15 per foot on gutters put up and sealed, not on taking the old ones down", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const page = built.pages["/gutters"]!;
    expect(page).toContain("$9 to $15 per foot.");
    expect(page).toContain("Gutters and downspouts, put up and sealed.");
    expect(page).toContain("No price is listed for taking old gutters down.");
    expect(page).not.toContain("Old gutters taken down.");
    expect(page).not.toContain("and take the old ones down. It runs $9 to $15 per foot.");
    expect(page).not.toContain("$9 to $15 per foot, and old gutters taken down.");
    const gutters = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Seamless gutters");
    expect([gutters?.low, gutters?.high, gutters?.unit, gutters?.includes]).toEqual([9, 15, "per foot", "Gutters and downspouts, put up and sealed"]);
  });
});

describe("the Cobbanridge demo's home page", () => {
  const slug = "cobbanridge-roofing";
  const entry = sampleRegistry().find((e) => e.slug === slug)!;

  it("scopes the gutters card's per-foot price to gutters put up and sealed, not taking the old ones down", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    const card = /<h3>(?:<svg[\s\S]*?<\/svg>)?Gutters(<span class="meta">[^<]*<\/span>)?<\/h3>/.exec(home);
    expect(card, "gutters card").not.toBeNull();
    expect(card![1]).toBe('<span class="meta">$9 to $15 per foot, put up and sealed</span>');
    expect(home).toContain("No price is listed for taking old gutters down.");
    expect(home).not.toContain("and old ones taken down.");
    const gutters = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Seamless gutters");
    expect([gutters?.low, gutters?.high, gutters?.unit, gutters?.includes]).toEqual([9, 15, "per foot", "Gutters and downspouts, put up and sealed"]);
  });
});

describe("the Halvernook demo's home page", () => {
  const slug = "halvernook-heating-cooling";
  const entry = sampleRegistry().find((e) => e.slug === slug)!;

  it("scopes the tune-up card's range to the published furnace or boiler price, not a heat pump check", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    const card = /<h3>(?:<svg[\s\S]*?<\/svg>)?Yearly tune-ups(<span class="meta">[^<]*<\/span>)?<\/h3>/.exec(home);
    expect(card, "tune-ups card").not.toBeNull();
    expect(card![1]).toBe('<span class="meta">$189 to $269 furnace or boiler</span>');
    const tune = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Furnace or boiler tune-up");
    expect([tune?.low, tune?.high]).toEqual([189, 269]);
  });

  it("keeps the tune-ups card sentence to the furnace or boiler job, with the heat pump check unpriced", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    expect(home).toContain("Furnace and boiler cleaning before winter, with a new nozzle and filter and a safety check. No price is listed for a heat pump check.");
    expect(home).not.toContain("and heat pump checks in spring.");
    const tune = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Furnace or boiler tune-up");
    expect([tune?.low, tune?.high, tune?.includes]).toEqual([189, 269, "Cleaning, new nozzle and filter, and a safety check"]);
  });
});

describe("the Tessaloma demo's home page", () => {
  const slug = "tessaloma-plumbing";
  const entry = sampleRegistry().find((e) => e.slug === slug)!;

  it("scopes the water heater card's range to the published new 40 gallon price, not a repair", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    const card = /<h3>(?:<svg[\s\S]*?<\/svg>)?Water heaters(<span class="meta">[^<]*<\/span>)?<\/h3>/.exec(home);
    expect(card, "water heaters card").not.toBeNull();
    expect(card![1]).toBe('<span class="meta">$1,350 to $2,400 new 40 gallon</span>');
    expect(home).toContain("A new 40 gallon tank heater, gas or electric, with the connections and haul-away. No price is listed for a repair.");
    expect(home).not.toContain("Repair, or a new tank heater, gas or electric.");
    const replaced = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Water heater replaced, 40 gallon");
    expect([replaced?.low, replaced?.high, replaced?.includes]).toEqual([1350, 2400, "Heater, connections, and haul-away of the old one"]);
  });

  it("scopes the water-heaters page's hero and key points to a new 40 gallon heater, with repair unpriced", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const page = built.pages["/water-heaters"]!;
    expect(page, "water-heaters page").toBeDefined();
    expect(page).toContain("No hot water? A new 40 gallon tank heater, gas or electric.");
    expect(page).toContain("A new 40 gallon tank heater, gas or electric: $1,350 to $2,400.");
    expect(page).toContain("That price includes the connections and haul-away of the old one.");
    expect(page).toContain("No price is listed for a repair.");
    expect(page).not.toContain("We repair or replace tank heaters.");
    expect(page).not.toContain("Repair or replacement, gas or electric.");
    const replaced = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Water heater replaced, 40 gallon");
    expect([replaced?.low, replaced?.high, replaced?.includes]).toEqual([1350, 2400, "Heater, connections, and haul-away of the old one"]);
  });

  it("scopes the toilets card's range to a new toilet, not a faucet or shutoff valve repair", () => {
    const built = buildSample(entry, "https://customerready.app", IN_WINDOW);
    expect(built.status).toBe("ready");
    if (built.status !== "ready") return;
    const home = built.pages["/"]!;
    const card = /<h3>(?:<svg[\s\S]*?<\/svg>)?Toilets and faucets(<span class="meta">[^<]*<\/span>)?<\/h3>/.exec(home);
    expect(card, "toilets card").not.toBeNull();
    expect(card![1]).toBe('<span class="meta">$325 to $650 new toilet</span>');
    expect(home).toContain("No price is listed for a dripping faucet or a stuck shutoff valve.");
    expect(home).not.toContain("Running toilets, dripping faucets and stuck shutoff valves.");
    const toilet = loadSampleFixture(slug).facts.priceRanges?.find((r) => r.label === "Toilet replaced");
    expect([toilet?.low, toilet?.high, toilet?.includes]).toEqual([325, 650, "Toilet, wax ring, supply line, and haul-away"]);
  });
});
