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
