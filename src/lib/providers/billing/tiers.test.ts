import { describe, expect, it } from "vitest";
import { TIERS, isTierId, tierById } from "./tiers";

describe("TIERS", () => {
  it("is the full ladder: foundation 149, growth 299, command 549, all month to month with no setup fee", () => {
    expect(TIERS.map((t) => [t.id, t.priceUsd])).toEqual([
      ["foundation", 149],
      ["growth", 299],
      ["command", 549],
    ]);
    for (const tier of TIERS) {
      expect(tier.cadence).toBe("month_to_month");
      expect(tier.setupFeeUsd).toBe(0);
    }
  });

  it("highlights exactly one tier: growth, per business case 4.3", () => {
    const highlighted = TIERS.filter((t) => t.highlighted);
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]?.id).toBe("growth");
  });

  it("isTierId recognizes the three ids and nothing else", () => {
    expect(isTierId("foundation")).toBe(true);
    expect(isTierId("growth")).toBe(true);
    expect(isTierId("command")).toBe(true);
    expect(isTierId("enterprise")).toBe(false);
    expect(isTierId("")).toBe(false);
  });

  it("tierById returns the matching row", () => {
    expect(tierById("command").priceUsd).toBe(549);
  });
});
