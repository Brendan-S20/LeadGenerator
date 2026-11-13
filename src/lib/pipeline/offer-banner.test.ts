import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import {
  checkOfferBanner,
  foldOfferText,
  isAllowedPriceForm,
  isOfferReason,
  missingOfferAttestation,
  OFFER_ATTEST_LABEL,
  OFFER_ATTEST_OFF_LABEL,
  OFFER_REASONS,
  offerTakesAmountOff,
} from "./offer-banner";

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Heating LLC",
  displayName: "Test Heating",
  phone: "(313) 555-0100",
  city: "Dearborn",
  services: [{ name: "Furnace tune-up" }],
  financing: "84 monthly payments of $16.46 per $1,000 borrowed, 0% down, 9.99% APR",
});

const NOW = new Date("2026-10-27T12:00:00.000Z");
const check = (offerText: string, terms: string | null = null) => checkOfferBanner({ offerText, terms }, FACTS, "trades_emergency", NOW);
const refused = (offerText: string, terms: string | null = null) => {
  const out = check(offerText, terms);
  return out.ok ? [] : out.reasons;
};

describe("checkOfferBanner", () => {
  it("passes a plain offer with a stated amount and a written condition", () => {
    expect(check("$50 off a furnace tune-up")).toEqual({ ok: true });
    expect(check("15% off any furnace tune-up", "One per household. Not with other discounts.")).toEqual({ ok: true });
  });

  it('refuses "up to" with a plain reason', () => {
    expect(refused("Up to $200 off a new furnace")).toEqual(["up_to"]);
  });

  it("refuses an unstated condition, an asterisk included", () => {
    for (const text of ["$50 off a tune-up*", "$50 off a tune-up. Restrictions apply.", "$50 off. See store for details", "$50 off, call for details"]) {
      expect(refused(text)).toContain("condition");
    }
  });

  it("refuses financing in the banner even with financing on record (Reg Z triggering terms)", () => {
    for (const text of ["0% APR on a new furnace", "New furnace for $89 a month", "No money down on a new furnace", "Financing available this month"]) {
      expect(refused(text)).toEqual(["financing"]);
    }
  });

  it("refuses a free offer the record does not carry, and the banned phrases and ratings page copy refuses", () => {
    expect(refused("Free inspection with any repair")).toEqual(["record"]);
    expect(refused("Competitive pricing on every tune-up")).toEqual(["phrase"]);
    expect(refused("Best prices in town on tune-ups")).toEqual(["phrase"]);
    expect(refused("5-star tune-ups for $79")).toContain("rating");
    expect(refused(`$50 off ${String.fromCharCode(0x2014)} this month only`)).toContain("dash");
  });

  it("gives every reason a plain sentence with no dash and no quoted owner text", () => {
    for (const [code, text] of Object.entries(OFFER_REASONS)) {
      expect(isOfferReason(code)).toBe(true);
      expect(text).not.toContain(String.fromCharCode(0x2014));
      expect(text.length).toBeLessThan(220);
    }
    expect(isOfferReason("toString")).toBe(false);
  });

  it("reads the terms line too", () => {
    expect(refused("$50 off a furnace tune-up", "Up to two units. Restrictions apply.")).toEqual(["up_to", "condition"]);
  });
});

/*
 * Ruling 2026-11-12 (#67, #196): the compliance review's probe list. Every
 * string below passed `checkOfferBanner` at 7b6783f8.
 */
const priced = (price: string, offerText = "Furnace tune-up", terms: string | null = null) => {
  const out = checkOfferBanner({ offerText, terms, price }, FACTS, "trades_emergency", NOW);
  return out.ok ? [] : out.reasons;
};

const FREE_ESTIMATE_FACTS = BusinessFacts.parse({
  ...FACTS,
  freeOffers: [{ kind: "estimate", terms: "In-home estimate for a new furnace or boiler." }],
});

describe("ruling 2026-11-12: the amount line", () => {
  it("accepts only $N, from $N, $N off and N% off", () => {
    for (const ok of ["$189", "from $189", "From $189.50", "$50 off", "$1,200 off", "15% off", "50% off", "90% off", "$99999"]) {
      expect(isAllowedPriceForm(ok), ok).toBe(true);
      expect(priced(ok), ok).toEqual([]);
    }
  });

  it("refuses every other form, $0, 0% off and free", () => {
    for (const bad of ["$0", "0% off", "91% off", "$100000", "Free", "FREE", "Save $80", "Half price", "Sale $99", "$189 and up", "189", "$0.99"]) {
      expect(isAllowedPriceForm(bad), bad).toBe(false);
      expect(priced(bad), bad).toContain("price_form");
    }
  });

  it("refuses the probe strings from the review, each with its reason", () => {
    const cases: Array<[string, string]> = [
      ["Half price", "comparison"],
      ["Save $80", "price_form"],
      ["Was $269, now $189", "comparison"],
      ["Reg. $269", "comparison"],
      ["$269 value", "comparison"],
      ["Compare at $300", "comparison"],
      ["40% off list", "comparison"],
      ["Sale $99", "price_form"],
      ["Buy one get one", "comparison"],
      ["$0", "record"],
      ["Free", "record"],
      ["Today only", "urgency"],
    ];
    for (const [price, reason] of cases) expect(priced(price), price).toContain(reason);
  });
});

describe("ruling 2026-11-12: comparison, urgency and free wording in every field", () => {
  it("refuses a comparison in the offer line and the terms line", () => {
    for (const text of ["Was $269, now $189 tune-up", "Tune-up, regularly $269", "Tune-up, a $269 value", "Buy one, get one filter", "BOGO filters", "MSRP $300 furnace", "Half-price tune-up", "Sale price tune-up"]) {
      expect(refused(text), text).toContain("comparison");
    }
    expect(refused("Furnace tune-up", "Compared to retail. One per household.")).toContain("comparison");
  });

  it("refuses urgency wording in any field", () => {
    for (const text of ["Tune-up, today only", "Limited time tune-up", "Hurry, tune-ups $50 off", "Last chance for a fall tune-up", "Tune-up special, ends soon", "Tune-ups while they last"]) {
      expect(refused(text), text).toContain("urgency");
    }
    expect(refused("Furnace tune-up", "This week only.")).toContain("urgency");
  });

  it("refuses a free offer the record does not carry, in any wording", () => {
    for (const text of ["Free tune-up", "Free furnace tune-up", "Complimentary filter with a tune-up", "No-cost safety check", "$0 inspection"]) {
      expect(refused(text), text).toContain("record");
    }
    expect(priced("$189", "Furnace tune-up", "Free filter included.")).toContain("record");
  });

  it("still passes a free offer the record carries, and nothing else free beside it", () => {
    const ok = checkOfferBanner({ offerText: "Free estimate on a new furnace", terms: null, price: null }, FREE_ESTIMATE_FACTS, "trades_emergency", NOW);
    expect(ok).toEqual({ ok: true });
    const extra = checkOfferBanner({ offerText: "Free estimate and a free tune-up", terms: null, price: null }, FREE_ESTIMATE_FACTS, "trades_emergency", NOW);
    expect(extra.ok ? [] : extra.reasons).toContain("record");
  });
});

describe("ruling 2026-11-12: the owner attestation", () => {
  it("pins both labels verbatim", () => {
    expect(OFFER_ATTEST_LABEL).toBe("This is my offer and it is true. I will honor it for every customer through the last day.");
    expect(OFFER_ATTEST_OFF_LABEL).toBe("The amount off is from the price I normally charge for this work, and I have charged that price recently.");
  });

  it("needs the amount-off box for an off amount or an amount off in the offer line", () => {
    expect(offerTakesAmountOff({ offerText: "Furnace tune-up", price: "$50 off" })).toBe(true);
    expect(offerTakesAmountOff({ offerText: "Furnace tune-up", price: "15% off" })).toBe(true);
    expect(offerTakesAmountOff({ offerText: "$50 off a furnace tune-up", price: null })).toBe(true);
    expect(offerTakesAmountOff({ offerText: "Save $40 on a tune-up", price: "" })).toBe(true);
    expect(offerTakesAmountOff({ offerText: "Fall furnace tune-up", price: "from $189" })).toBe(false);
  });

  it("refuses a save without the attestation, and an off amount without the second box", () => {
    const plain = { offerText: "Fall furnace tune-up", price: "from $189" };
    const off = { offerText: "Furnace tune-up", price: "$50 off" };
    expect(missingOfferAttestation(plain, { attest: false, attestOff: false })).toBe("attest");
    expect(missingOfferAttestation(plain, { attest: true, attestOff: false })).toBeNull();
    expect(missingOfferAttestation(off, { attest: false, attestOff: true })).toBe("attest");
    expect(missingOfferAttestation(off, { attest: true, attestOff: false })).toBe("attest_off");
    expect(missingOfferAttestation(off, { attest: true, attestOff: true })).toBeNull();
  });
});

describe("PR #207 review: folding, and what still passes", () => {
  it("folds compatibility forms, format characters, combining marks and look-alike letters before any rule reads the text", () => {
    expect(foldOfferText("\uff57\uff41\uff53")).toBe("was");
    expect(foldOfferText("w\u200bas")).toBe("was");
    expect(foldOfferText("Fr\u0435\u0435")).toBe("Free");
    expect(foldOfferText("f\u0336r\u0336o\u0336m\u0336 $189")).toBe("from $189");
    expect(foldOfferText("  l\u00ecmited \u00a0 time ")).toBe("limited time");
  });

  it("keeps refusing every amount-field probe the review tried", () => {
    const probes = [
      "$189 (was $269)", "WAS $269 NOW $189", "reg $269", "orig $269", "compare at $300", "50 percent off",
      "\uff04189", "$\uff1189", "$189\u200b", "f\u0336r\u0336o\u0336m\u0336 $189", "~~$269~~ $189", "$269 $189",
      "FREE", "\u03dcree", "$0.00", "$00", "$5O off",
    ];
    for (const price of probes) expect(priced(price), JSON.stringify(price)).not.toEqual([]);
  });

  it("refuses disguised characters with their own reason, in any field", () => {
    expect(refused("Fall tune-up\u200b")).toContain("characters");
    expect(refused("Fall \u0442une-up")).toContain("characters");
    expect(refused("Fall tune-up", "One per household \uff01")).toContain("characters");
    expect(priced("\uff04189")).toContain("characters");
  });

  it("still passes plain offers, accented Latin, a curly apostrophe and a no-stacking condition", () => {
    expect(priced("from $189", "Fall furnace tune-up", "One per household. Not with other discounts.")).toEqual([]);
    expect(priced("$189", "Caf\u00e9-area furnace tune-up", "We\u2019ll book it by the end date.")).toEqual([]);
    expect(offerTakesAmountOff({ offerText: "Fall furnace tune-up", price: "from $189", terms: "Not with other discounts." })).toBe(false);
  });
});
