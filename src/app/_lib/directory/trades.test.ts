import { describe, expect, it } from "vitest";
import { INTAKE_TRADES } from "@/app/_lib/intake/schema";
import { citySlug, DIRECTORY_TRADE_IDS, tradeForVertical } from "./trades";

describe("directory trades (issue #125, open point 4)", () => {
  it("are the /start form's trades, so one list serves both", () => {
    expect(DIRECTORY_TRADE_IDS).toEqual(INTAKE_TRADES.map((t) => t.id));
  });

  it("suggest a trade only when the free-text vertical plainly names one", () => {
    expect(tradeForVertical("roofing")).toBe("roofing");
    expect(tradeForVertical("Roofing contractor")).toBe("roofing");
    expect(tradeForVertical("Heating and cooling (HVAC)")).toBe("hvac");
    expect(tradeForVertical("trades_replacement")).toBeNull();
    expect(tradeForVertical("bakery")).toBeNull();
    expect(tradeForVertical(null)).toBeNull();
  });

  it("slugs city names", () => {
    expect(citySlug("Ann Arbor")).toBe("ann-arbor");
    expect(citySlug("St. Clair Shores")).toBe("st-clair-shores");
    expect(citySlug("Bad Axe ")).toBe("bad-axe");
  });
});
