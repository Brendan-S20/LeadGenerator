import { describe, expect, it } from "vitest";
import { fakeBillingProvider } from "./fake";
import { isBillingError } from "./errors";
import { TIER_PAGE_CAPS, TIERS, isAvailableTierId, isTierId, pageCapsForTier, tierById, tierIdOrDefault } from "./tiers";

describe("TIERS", () => {
  it("is the full ladder at approved prices, all month to month with no setup fee", () => {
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

  it("marks only Foundation as available for checkout", () => {
    expect(TIERS.map((t) => [t.id, t.available])).toEqual([
      ["foundation", true],
      ["growth", false],
      ["command", false],
    ]);
    expect(isAvailableTierId("foundation")).toBe(true);
    expect(isAvailableTierId("growth")).toBe(false);
    expect(isAvailableTierId("command")).toBe(false);
  });

  it("tierById returns the matching row", () => {
    expect(tierById("command").priceUsd).toBe(549);
    expect(tierById("growth").priceUsd).toBe(299);
    // The Growth price no longer moves: no tier carries a second price.
    expect(tierById("growth")).not.toHaveProperty("futurePriceUsd");
  });

  it("keeps page caps beside the tier definitions", () => {
    expect(TIER_PAGE_CAPS).toEqual({
      foundation: { servicePages: 5, townPages: 3 },
      growth: { servicePages: 10, townPages: 8 },
      command: { servicePages: 15, townPages: 15 },
    });
    expect(pageCapsForTier("enterprise")).toEqual(TIER_PAGE_CAPS.foundation);
    expect(tierIdOrDefault("enterprise")).toBe("foundation");
  });

  it("checkout creation refuses an unavailable tier", async () => {
    await expect(
      fakeBillingProvider().createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "growth" }),
    ).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "invalid_request");
  });
});
