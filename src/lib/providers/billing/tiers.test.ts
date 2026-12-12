import { describe, expect, it } from "vitest";
import { fakeBillingProvider } from "./fake";
import { isBillingError } from "./errors";
import { tierSaleOf } from "./lifecycle";
import { TIER_PAGE_CAPS, TIERS, isAvailableTierId, isTierId, pageCapsForTier, tierById, tierIdOrDefault, tierRank, tierSellable } from "./tiers";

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

  it("issue #625: only Foundation is available for checkout; Growth and Command reopen as their features go live", () => {
    expect(TIERS.map((t) => [t.id, t.available])).toEqual([
      ["foundation", true],
      ["growth", false],
      ["command", false],
    ]);
    expect(isAvailableTierId("foundation")).toBe(true);
    expect(isAvailableTierId("growth")).toBe(false);
    expect(isAvailableTierId("command")).toBe(false);
    expect(isAvailableTierId("enterprise")).toBe(false);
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

  it("issue #62: live sells only an available tier; every_tier sells all three; tierRank orders the ladder", () => {
    expect(TIERS.filter((t) => tierSellable(t.id, "available_only")).map((t) => t.id)).toEqual(["foundation"]);
    expect(tierSellable("enterprise", "available_only")).toBe(false);
    expect(tierSellable("enterprise", "every_tier")).toBe(false);
    expect(TIERS.filter((t) => tierSellable(t.id, "every_tier")).map((t) => t.id)).toEqual(["foundation", "growth", "command"]);
    expect(tierSellable("enterprise", "every_tier")).toBe(false);
    expect(["foundation", "growth", "command"].map((id) => tierRank(id as "foundation"))).toEqual([0, 1, 2]);
  });

  it("issue #62: tierSaleOf opens every tier only for a test key with BILLING_TEST_TIERS_OPEN exactly true", () => {
    expect(tierSaleOf({}, "test")).toBe("available_only");
    expect(tierSaleOf({ BILLING_TEST_TIERS_OPEN: "1" }, "test")).toBe("available_only");
    expect(tierSaleOf({ BILLING_TEST_TIERS_OPEN: "true" }, "test")).toBe("every_tier");
    expect(tierSaleOf({ BILLING_TEST_TIERS_OPEN: "true" }, "live")).toBe("available_only");
    // Production shares the test key with Preview: the flag is ignored there.
    expect(tierSaleOf({ BILLING_TEST_TIERS_OPEN: "true", VERCEL_ENV: "production" }, "test")).toBe("available_only");
    expect(tierSaleOf({ BILLING_TEST_TIERS_OPEN: "true", VERCEL_ENV: "preview" }, "test")).toBe("every_tier");
  });

  it("the fake's checkout refuses an unknown tier", async () => {
    await expect(
      fakeBillingProvider().createCheckoutSession({ tenantSlug: "alpha-roofing", tier: "enterprise" as never }),
    ).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "unknown_tier");
  });
});
