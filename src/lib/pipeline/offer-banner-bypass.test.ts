import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { checkOfferBanner, offerTakesAmountOff, type OfferReason } from "./offer-banner";

/*
 * PR #207, CR Product review 5884993796 at e49579dc: every offer-line and
 * terms-line bypass the review found. Each returned {ok:true} at e49579dc
 * (or, for the amount-off forms, needed no attest_off) and is refused now.
 * This file imports only what existed at e49579dc, so it runs against that
 * head unchanged. The record carries no free offers.
 */

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Heating LLC",
  displayName: "Test Heating",
  phone: "(313) 555-0100",
  city: "Dearborn",
  services: [{ name: "Furnace tune-up" }],
});
const NOW = new Date("2026-10-27T12:00:00.000Z");
const reasonsFor = (offerText: string, terms: string | null = null): OfferReason[] => {
  const out = checkOfferBanner({ offerText, terms, price: null }, FACTS, "trades_emergency", NOW);
  return out.ok ? [] : out.reasons;
};

const ZWSP = "​";
const STRIKE = (s: string) => [...s].map((c) => `${c}̶`).join("");

/** [label, offer line, terms line, a reason it must carry] */
const REFUSED: ReadonlyArray<readonly [string, string, string | null, OfferReason]> = [
  // Look-alike letters, invisible characters, strikethrough.
  ["Cyrillic a in was", "Tune-up, wаs $269", null, "comparison"],
  ["zero-width space in was", `Tune-up, w${ZWSP}as $269`, null, "comparison"],
  ["fullwidth was", "Tune-up, ｗａｓ $269", null, "comparison"],
  ["fullwidth Free", "Ｆｒｅｅ tune-up", null, "record"],
  ["Cyrillic e in Free", "Frее tune-up", null, "record"],
  ["zero-width space in Free", `Fr${ZWSP}ee tune-up`, null, "record"],
  ["U+0336 strikethrough price", `Tune-up, $${STRIKE("269")} $189`, null, "comparison"],
  ["accented limited time", "Tune-up, lìmited time", null, "urgency"],
  // Comparison.
  ["orig.", "Tune-up, orig. $269", null, "comparison"],
  ["usually", "Tune-up, usually $269", null, "comparison"],
  ["normally", "Tune-up, normally $269", null, "comparison"],
  ["compare-at", "Tune-up, compare-at $300", null, "comparison"],
  ["arrow between amounts", "Tune-up $269 → $189", null, "comparison"],
  ["markdown strikethrough", "Tune-up ~~$269~~ $189", null, "comparison"],
  ["on sale", "Tune-ups on sale", null, "comparison"],
  ["SALE", "SALE on tune-ups", null, "comparison"],
  ["discounted", "Discounted furnace tune-up", null, "comparison"],
  ["2 for 1", "2 for 1 furnace tune-ups", null, "comparison"],
  // Urgency.
  ["today-only", "Today-only tune-up", null, "urgency"],
  ["this weekend only", "Tune-up, this weekend only", null, "urgency"],
  ["act now", "Act now on a fall tune-up", null, "urgency"],
  ["don't miss out", "Don't miss out on a fall tune-up", null, "urgency"],
  ["only 3 left", "Fall tune-up, only 3 left", null, "urgency"],
  ["ends Friday", "Fall tune-up", "Ends Friday.", "urgency"],
  // Free wording.
  ["on the house", "Filter on the house with a tune-up", null, "record"],
  ["Gratis", "Furnace tune-up", "Gratis filter.", "record"],
  ["zero dollars", "Zero dollars for the filter", null, "record"],
  ["Freebie", "Freebie with tune-up", null, "record"],
  ["F-R-E-E", "F-R-E-E tune-up", null, "record"],
];

describe("PR #207 review: offer and terms line bypasses are refused", () => {
  it.each(REFUSED)("%s", (_label, offerText, terms, reason) => {
    expect(reasonsFor(offerText, terms)).toContain(reason);
  });
});

/** Amount-off wording the review found needed no attest_off at e49579dc. */
const TAKES_OFF: ReadonlyArray<readonly [string, string]> = [
  ["50 percent off", "50 percent off a furnace tune-up"],
  ["half off", "Half off a furnace tune-up"],
  ["$80 savings", "$80 savings on a furnace tune-up"],
];

describe("PR #207 review: amount-off wording needs the attest_off box", () => {
  it.each(TAKES_OFF)("%s", (_label, offerText) => {
    expect(offerTakesAmountOff({ offerText, price: null })).toBe(true);
  });
});

/*
 * PR #207, CR Product review 5885735513 at 36c14a01: the second round. Each
 * case below fails at 36c14a01 and passes now: the refusals were accepted
 * there, the amount-off forms needed no attest_off, and the accepted offers
 * were refused.
 */
const reasonsWithPrice = (offerText: string, price: string | null, terms: string | null = null): OfferReason[] => {
  const out = checkOfferBanner({ offerText, terms, price }, FACTS, "trades_emergency", NOW);
  return out.ok ? [] : out.reasons;
};

const REFUSED_ROUND_2: ReadonlyArray<readonly [string, string, string | null, OfferReason]> = [
  // A. Free in other words (16 CFR 251.1).
  ["gift", "Gift filter with a tune-up", null, "record"],
  ["bonus", "Bonus filter with a tune-up", null, "record"],
  ["no extra charge", "Tune-up", "No extra charge for the filter.", "record"],
  ["on us", "Filter on us with a tune-up", null, "record"],
  ["for nothing", "Filter for nothing with a tune-up", null, "record"],
  ["costs nothing", "Tune-up", "The filter costs nothing.", "record"],
  ["100% off", "100% off filter with a tune-up", null, "record"],
  // A. Bargain offers (16 CFR 251.1, 233.4).
  ["buy 1 get 1", "Buy 1 get 1 filters", null, "comparison"],
  ["two for one", "Two for one tune-ups", null, "comparison"],
  ["2-for-1", "2-for-1 tune-ups", null, "comparison"],
  ["BOGO50", "BOGO50 filters", null, "comparison"],
  // A. Former-price words (16 CFR 233.1).
  ["reduced", "Reduced tune-up", null, "comparison"],
  ["markdown", "Markdown on tune-ups", null, "comparison"],
  ["clearance", "Clearance on filters", null, "comparison"],
  ["price drop", "Price drop on tune-ups", null, "comparison"],
  ["special price", "Special price on tune-ups", null, "comparison"],
  ["from N to N without $", "Tune-up cut from 269 to 189", null, "comparison"],
  // C. Urgency.
  ["offer expires Friday", "Fall tune-up", "Offer expires Friday.", "urgency"],
  ["expires soon", "Fall tune-up, expires soon", null, "urgency"],
  ["book by Friday", "Fall tune-up", "Book by Friday.", "urgency"],
  ["last day Friday", "Fall tune-up, last day Friday", null, "urgency"],
  ["24 hours only", "Fall tune-up, 24 hours only", null, "urgency"],
  ["few spots left", "Fall tune-up, few spots left", null, "urgency"],
  ["limited spots", "Limited spots for fall tune-ups", null, "urgency"],
  ["going fast", "Fall tune-ups going fast", null, "urgency"],
  ["now or never", "Now or never on a fall tune-up", null, "urgency"],
];

describe("PR #207 review 5885735513: refused", () => {
  it.each(REFUSED_ROUND_2)("%s", (_label, offerText, terms, reason) => {
    expect(reasonsFor(offerText, terms)).toContain(reason);
  });

  it("still refuses two different dollar amounts in one field", () => {
    expect(reasonsWithPrice("Tune-up $269 $189", null)).toContain("comparison");
  });
});

/** B. Amount off in words, in the offer or the terms line. */
const TAKES_OFF_ROUND_2: ReadonlyArray<readonly [string, string, string | null]> = [
  ["quarter off", "Quarter off a furnace tune-up", null],
  ["1/2 off", "1/2 off a furnace tune-up", null],
  ["fifty dollars off", "Fifty dollars off a furnace tune-up", null],
  ["terms: Twenty percent off.", "Furnace tune-up", "Twenty percent off."],
];

describe("PR #207 review 5885735513: amount-off words need the attest_off box", () => {
  it.each(TAKES_OFF_ROUND_2)("%s", (_label, offerText, terms) => {
    expect(offerTakesAmountOff({ offerText, price: null, terms })).toBe(true);
  });
});

/** D and the advisory list: legitimate offers that must save. [label, offer line, amount, terms line] */
const ACCEPTED: ReadonlyArray<readonly [string, string, string | null, string | null]> = [
  ["freezer", "Furnace and freezer tune-up", "from $189", null],
  ["freeze protection", "Freeze protection check", "$89", null],
  ["same amount in the offer line and the Amount field", "Furnace tune-up for $189", "$189", null],
  ["an add-on price in the terms", "Furnace tune-up", "$189", "Add a filter for $20."],
  ["normal wear", "Furnace tune-up", "$189", "Covers normal wear parts."],
  ["we were", "We were here first. Furnace tune-up", "$189", null],
  ["list of findings", "Furnace tune-up", "$189", "Includes a list of findings."],
  ["hands-free", "Hands-free thermostat install", "$149", null],
];

describe("PR #207 review 5885735513: legitimate offers are accepted", () => {
  it.each(ACCEPTED)("%s", (_label, offerText, price, terms) => {
    expect(reasonsWithPrice(offerText, price, terms)).toEqual([]);
  });
});
