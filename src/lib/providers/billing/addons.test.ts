import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SHOP_ADDON, SHOP_ADDON_BILLED, shopAddonPriceLine } from "./addons";

/** Brendan, Nov 10 2026: "$79 a month for the store add-on", "store is an add-on on any plan, no sales cut". */
describe("the store add-on", () => {
  it("is $79 a month on any tier with no share of sales, and is not billed yet", () => {
    expect(SHOP_ADDON).toEqual({ id: "shop", name: "Store", priceUsd: 79, cadence: "month_to_month", onAnyTier: true, salesCutPercent: 0 });
    expect(shopAddonPriceLine()).toBe("$79 a month");
    expect(SHOP_ADDON_BILLED).toBe(false);
  });

  it("no goods checkout code path names an application fee, a fee percent or a transfer", () => {
    for (const file of ["stripe-goods-checkout.ts", "stripe-connect.ts"]) {
      const source = readFileSync(join(process.cwd(), "src/lib/providers/billing", file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(source, file).not.toMatch(/application_fee|fee_percent|transfer_data|on_behalf_of/);
    }
  });
});
