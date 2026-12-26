/**
 * Issue #181, ADR-0060: the store add-on on a running plan, against a scripted
 * `fetch`: add, remove, a plan switch that leaves the add-on alone, and the
 * same refusals as before with SHOP_ENABLED off. Nothing leaves the process.
 */

import { describe, expect, it } from "vitest";
import { isBillingError } from "./errors";
import { stripeBillingProvider } from "./stripe";

const ADDON = "price_1TESTshopaddon79";
const PRICES = { foundation: "price_1TESTfoundation149", growth: "price_1TESTgrowth299", command: "price_1TESTcommand549" } as const;
const SESSION = "cs_test_addon1session";
const SUB = "sub_1TESTaddon";
const NOW = new Date("2026-12-01T12:00:00Z");
const ENV = {
  STRIPE_SECRET_KEY: "sk_test_51FAKEkeyForTestsOnly0123456789",
  STRIPE_PRICE_FOUNDATION: PRICES.foundation,
  STRIPE_PRICE_GROWTH: PRICES.growth,
  STRIPE_PRICE_COMMAND: PRICES.command,
  STRIPE_PRICE_SHOP_ADDON: ADDON,
  BILLING_TEST_TIERS_OPEN: "true",
  SHOP_ENABLED: "true",
};

const planItem = (price: string = PRICES.growth) => ({ id: "si_plan", price: { id: price } });
const addonItem = { id: "si_shop", price: { id: ADDON } };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const list = () => json({ object: "list", data: [], has_more: false });

function stripe(items: { id: string; price: { id: string } }[], env: Record<string, string | undefined> = ENV, addonAmount = 7900) {
  let current = [...items];
  const writes: URLSearchParams[] = [];
  const sub = () => ({ id: SUB, livemode: false, status: "active", cancel_at_period_end: false, customer: "cus_PRIVATE", items: { data: current, has_more: false } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === `/v1/checkout/sessions/${SESSION}`) return json({ id: SESSION, livemode: false, subscription: sub(), customer: "cus_PRIVATE" });
    if (url.pathname === `/v1/prices/${ADDON}`) {
      return json({ id: ADDON, object: "price", active: true, livemode: false, currency: "usd", type: "recurring", unit_amount: addonAmount, recurring: { interval: "month", interval_count: 1 } });
    }
    if (url.pathname === "/v1/invoices" || url.pathname === "/v1/invoiceitems") return list();
    // Nothing to credit here: the credit has its own tests.
    if (url.pathname === "/v1/invoices/create_preview") {
      return json({ livemode: false, currency: "usd", total: 0, amount_due: 0, starting_balance: 0, lines: { data: [{ amount: 0, parent: { subscription_item_details: { proration: true } } }], has_more: false } });
    }
    if (url.pathname === `/v1/subscriptions/${SUB}` && init?.method === "GET") return json(sub());
    if (url.pathname === `/v1/subscriptions/${SUB}` && init?.method === "POST") {
      const body = new URLSearchParams(String(init.body));
      writes.push(body);
      const id = body.get("items[0][id]");
      const price = body.get("items[0][price]");
      if (body.get("items[0][deleted]") === "true") current = current.filter((i) => i.id !== id);
      else if (id) current = current.map((i) => (i.id === id ? { id, price: { id: price! } } : i));
      else current = [...current, { id: "si_shop", price: { id: price! } }];
      return json(sub());
    }
    throw new Error(`unexpected request ${url.pathname}`);
  }) as typeof fetch;
  const billing = stripeBillingProvider({ env, fetchImpl, logger: () => {}, sleep: async () => {}, random: () => 0.5, now: () => NOW });
  return { subs: billing.subscriptions, writes, items: () => current.map((i) => i.price.id) };
}

const change = (on: boolean) => ({ sessionId: SESSION, on, prorationDate: NOW, ...(on ? {} : { shownCreditCents: 0 }) });
const refused = (code: string) => (err: unknown) => isBillingError(err) && err.code === code;

describe("the store add-on on a running plan", () => {
  it("adds the add-on as a second item, prorated, and applies nothing if the charge fails", async () => {
    const s = stripe([planItem()]);
    expect(await s.subs.shopAddonState({ sessionId: SESSION })).toBe(false);
    expect(await s.subs.setShopAddon(change(true))).toEqual({ on: true });
    expect(s.items()).toEqual([PRICES.growth, ADDON]);
    expect(s.writes[0]!.get("payment_behavior")).toBe("error_if_incomplete");
    expect(s.writes[0]!.get("proration_behavior")).toBe("always_invoice");
    expect(await s.subs.shopAddonState({ sessionId: SESSION })).toBe(true);
  });

  it("removes only the add-on's item", async () => {
    const s = stripe([planItem(), addonItem]);
    expect(await s.subs.setShopAddon(change(false))).toEqual({ on: false });
    expect(s.items()).toEqual([PRICES.growth]);
  });

  it("writes nothing when the plan already is as asked", async () => {
    const s = stripe([planItem(), addonItem]);
    await s.subs.setShopAddon(change(true));
    expect(s.writes).toEqual([]);
  });

  it("refuses to add a Price that is not $79, with nothing written", async () => {
    const s = stripe([planItem()], ENV, 100);
    await expect(s.subs.setShopAddon(change(true))).rejects.toSatisfy((err: unknown) => isBillingError(err));
    expect(s.writes).toEqual([]);
  });

  it("switches the plan and keeps the add-on, whichever item Stripe lists first", async () => {
    const s = stripe([addonItem, planItem()]);
    await s.subs.changePlan({ sessionId: SESSION, tier: "command", prorationDate: NOW });
    expect(s.writes[0]!.get("items[0][id]")).toBe("si_plan");
    expect(s.items()).toEqual([ADDON, PRICES.command]);
  });

  it("with SHOP_ENABLED off: two items cannot switch and nothing is added, but the add-on can still be removed", async () => {
    const s = stripe([planItem(), addonItem], { ...ENV, SHOP_ENABLED: undefined });
    expect(await s.subs.shopAddonState({ sessionId: SESSION })).toBeNull();
    await expect(s.subs.changePlan({ sessionId: SESSION, tier: "command", prorationDate: NOW })).rejects.toSatisfy(refused("plan_not_changeable"));
    await expect(s.subs.setShopAddon(change(true))).rejects.toSatisfy(refused("plan_not_changeable"));
    expect(s.writes).toEqual([]);
    expect(await s.subs.shopAddonCarried({ sessionId: SESSION })).toBe(true);
    expect(await s.subs.setShopAddon(change(false))).toEqual({ on: false });
    expect(s.items()).toEqual([PRICES.growth]);
  });
});
