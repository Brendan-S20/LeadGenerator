/**
 * Issue #181: another tab's change between a change and its confirming read, an
 * old removal form, a removal against an amount still owed, and an add-on Price
 * that is also a plan's Price.
 */

import { describe, expect, it } from "vitest";
import { isBillingError, leftNothingChanged } from "./errors";
import { stripeBillingProvider } from "./stripe";
import { ADDON, ENV, PRICES, SESSION, scriptedStripe } from "./shop-addon.test-helper";

const NOW = new Date("2026-12-01T12:00:00Z");
const EARLIER = new Date(NOW.getTime() - 5000);

function setup(start: readonly string[] = [PRICES.growth], env: Record<string, string> = {}) {
  const s = scriptedStripe(start);
  const billing = stripeBillingProvider({ env: { ...ENV, ...env }, fetchImpl: s.fetch, logger: () => {}, sleep: async () => {}, random: () => 0.5, now: () => NOW });
  return { s, subs: billing.subscriptions };
}

const change = (on: boolean, prorationDate: Date = NOW) => ({ sessionId: SESSION, on, prorationDate, requestedAt: NOW, ...(on ? {} : { shownCreditCents: 4100 }) });

async function outcome(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "done";
  } catch (err) {
    if (!isBillingError(err)) throw err;
    if (err.code === "addon_out_of_date") return "stale";
    return leftNothingChanged(err) ? "certain" : "unsure";
  }
}

describe("another change lands before the confirming read", () => {
  it.each([true, false])("a fresh change (add: %s) that is then undone is unsure, never out of date", async (on) => {
    const { s, subs } = setup(on ? [PRICES.growth] : [PRICES.growth, ADDON]);
    s.between = () => s.setItems(on ? [PRICES.growth] : [PRICES.growth, ADDON]);
    expect(await outcome(subs.setShopAddon(change(on)))).toBe("unsure");
  });
});

describe("an old removal form sent again after Shop was added back", () => {
  it("is out of date, and removes nothing", async () => {
    const { s, subs } = setup([PRICES.growth, ADDON]);
    expect(await outcome(subs.setShopAddon(change(false, EARLIER)))).toBe("done");
    expect(await outcome(subs.setShopAddon(change(true)))).toBe("done");
    expect(await outcome(subs.setShopAddon(change(false, EARLIER)))).toBe("stale");
    expect(s.items()).toEqual([PRICES.growth, ADDON]);
  });
});

describe("a removal while an amount is still owed", () => {
  const preview = (starting_balance: number) => ({
    livemode: false,
    currency: "usd",
    total: -4100,
    amount_due: 0,
    starting_balance,
    lines: { data: [{ amount: -4100, parent: { subscription_item_details: { proration: true } } }], has_more: false },
  });

  it.each<[number, string | undefined]>([
    [5000, "next_bill"],
    [4100, "next_bill"],
    [4099, undefined],
    [0, undefined],
    [-500, undefined],
  ])("balance %s: due %s", async (balance, due) => {
    const { s, subs } = setup([PRICES.growth, ADDON]);
    s.preview = preview(balance);
    expect((await subs.previewShopAddon({ sessionId: SESSION, on: false }))?.due).toBe(due);
  });
});

describe("the add-on set to a plan's own Price", () => {
  const cases: [string, readonly string[]][] = [
    ["two plan items", [PRICES.foundation, PRICES.growth]],
    ["the plan's item alone", [PRICES.foundation]],
  ];

  it.each(cases)("removes and previews nothing (%s)", async (_name, start) => {
    const { s, subs } = setup(start, { STRIPE_PRICE_SHOP_ADDON: PRICES.foundation });
    expect(await outcome(subs.setShopAddon(change(false)))).toBe("certain");
    await expect(subs.previewShopAddon({ sessionId: SESSION, on: false })).rejects.toSatisfy(isBillingError);
    expect(await subs.shopAddonState({ sessionId: SESSION })).toBeNull();
    expect(s.writes).toEqual([]);
    expect(s.items()).toEqual(start);
  });

  it("adds nothing", async () => {
    const { s, subs } = setup([PRICES.growth], { STRIPE_PRICE_SHOP_ADDON: PRICES.foundation });
    expect(await outcome(subs.setShopAddon(change(true)))).toBe("certain");
    await expect(subs.previewShopAddon({ sessionId: SESSION, on: true })).rejects.toSatisfy(isBillingError);
    expect(s.writes).toEqual([]);
  });

  it("never removes a subscription's only item", async () => {
    const { s, subs } = setup([ADDON]);
    expect(await outcome(subs.setShopAddon(change(false)))).toBe("certain");
    expect(s.writes).toEqual([]);
    expect(s.items()).toEqual([ADDON]);
  });
});

describe("the add-on set to a plan's own Price, with the shop off", () => {
  it("still removes nothing and offers no removal", async () => {
    const { s, subs } = setup([PRICES.foundation, PRICES.growth], { SHOP_ENABLED: "false", STRIPE_PRICE_SHOP_ADDON: PRICES.foundation });
    expect(await outcome(subs.setShopAddon(change(false)))).toBe("certain");
    expect(await subs.shopAddonCarried({ sessionId: SESSION })).toBeNull();
    expect(s.writes).toEqual([]);
  });
});
