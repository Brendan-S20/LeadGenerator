import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { checkOfferBanner, isOfferReason, OFFER_REASONS } from "./offer-banner";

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
