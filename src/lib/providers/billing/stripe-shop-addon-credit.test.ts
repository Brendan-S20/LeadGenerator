/**
 * Removing the store add-on: nothing is invoiced, and the amount shown goes on
 * the customer's balance exactly once, however the two writes are repeated or
 * interrupted. What Stripe then does with a balance was checked in test mode.
 */

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isBillingError, leftNothingChanged } from "./errors";
import { stripeBillingProvider } from "./stripe";
import { ADDON, ENV, PRICES, SESSION, SUB, scriptedStripe } from "./shop-addon.test-helper";

const NOW = new Date("2026-12-01T12:00:00Z");
const SECRET = "whsec_testonly0123456789";
const MARKER = "shop_credit_si_shop";
const removal = { sessionId: SESSION, on: false, prorationDate: NOW, shownCreditCents: 4100 } as const;

function setup(start: readonly string[] = [PRICES.growth, ADDON]) {
  const s = scriptedStripe(start);
  const billing = stripeBillingProvider({ env: ENV, fetchImpl: s.fetch, logger: () => {}, sleep: async () => {}, random: () => 0.5, now: () => NOW, webhookSecret: SECRET });
  return { s, billing, subs: billing.subscriptions };
}

async function code(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "done";
  } catch (err) {
    if (!isBillingError(err)) throw err;
    return err.code ?? err.kind;
  }
}

const amounts = (s: ReturnType<typeof scriptedStripe>) => s.balance.map((entry) => entry.amount);

describe("removing the store add-on", () => {
  it("invoices nothing, records what is owed with the removal, adds it and clears the record", async () => {
    const { s, subs } = setup();
    expect(await code(subs.setShopAddon(removal))).toBe("done");
    expect(s.writes).toHaveLength(1);
    expect(Object.fromEntries(s.writes[0]!)).toEqual({ "items[0][id]": "si_shop", "items[0][deleted]": "true", proration_behavior: "none", [`metadata[${MARKER}]`]: "4100:usd" });
    expect(s.balance).toEqual([{ id: "cbtxn_1", amount: -4100, currency: "usd", metadata: { shop_item: "si_shop", subscription: SUB } }]);
    expect(s.metadata()).toEqual({});
  });

  it.each<[string, number, number]>([
    ["more than the credit is owed", -4100, 5000],
    ["the same is owed", -4100, 4100],
    ["less is owed", -4100, 2000],
    ["nothing is owed", -4100, 0],
    ["the plan is taxed", -4346, 0],
    ["the plan is discounted", -2050, 0],
  ])("credits what the preview's total says when %s", async (_name, total, owed) => {
    const { s, subs } = setup();
    s.preview = { livemode: false, currency: "usd", total, amount_due: Math.max(0, total + owed), starting_balance: owed, lines: { data: [{ amount: total, parent: { subscription_item_details: { proration: true } } }], has_more: false } };
    expect(await code(subs.setShopAddon({ ...removal, shownCreditCents: -total }))).toBe("done");
    expect(amounts(s)).toEqual([total]);
  });

  it.each([4099, undefined])("changes nothing when the amount shown (%s) is not the amount now", async (shownCreditCents) => {
    const { s, subs } = setup();
    const run = subs.setShopAddon({ sessionId: SESSION, on: false, prorationDate: NOW, ...(shownCreditCents === undefined ? {} : { shownCreditCents }) });
    await expect(run).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "preview_expired" && leftNothingChanged(err));
    expect(s.writes).toEqual([]);
    expect(s.balance).toEqual([]);
  });

  it("records and adds nothing when there is nothing to credit", async () => {
    const { s, subs } = setup();
    s.preview = { livemode: false, currency: "usd", total: 0, amount_due: 0, starting_balance: 0, lines: { data: [{ amount: 0, parent: { subscription_item_details: { proration: true } } }], has_more: false } };
    expect(await code(subs.setShopAddon({ ...removal, shownCreditCents: 0 }))).toBe("done");
    expect([...s.writes[0]!.keys()]).not.toContain(`metadata[${MARKER}]`);
    expect(s.balance).toEqual([]);
  });

  it.each(["dropped", "unapplied500"] as const)("says the credit is pending when adding it is %s, and a repeat adds it once", async (fault) => {
    const { s, subs } = setup();
    s.creditFault = fault;
    expect(await code(subs.setShopAddon(removal))).toBe("addon_credit_pending");
    expect(s.items()).toEqual([PRICES.growth]);
    expect(s.metadata()).toEqual({ [MARKER]: "4100:usd" });
    s.creditFault = "none";
    expect(await code(subs.setShopAddon(removal))).toBe("done");
    expect(amounts(s)).toEqual([-4100]);
    expect(s.metadata()).toEqual({});
    expect(s.writes).toHaveLength(1);
  });

  it.each([false, true])("never adds it twice when the answer is lost (saved keys forgotten: %s)", async (forgotten) => {
    const { s, subs } = setup();
    s.creditFault = "lost";
    expect(await code(subs.setShopAddon(removal))).toBe("addon_credit_pending");
    s.creditFault = "none";
    if (forgotten) s.forgetKeys();
    expect(await code(subs.setShopAddon(removal))).toBe("done");
    expect(amounts(s)).toEqual([-4100]);
  });

  it("is done when only clearing the record fails, and adds nothing more later", async () => {
    const { s, subs } = setup();
    s.clearFails = true;
    expect(await code(subs.setShopAddon(removal))).toBe("done");
    s.clearFails = false;
    s.forgetKeys();
    expect(await code(subs.setShopAddon(removal))).toBe("done");
    expect(amounts(s)).toEqual([-4100]);
    expect(s.metadata()).toEqual({});
  });

  it("a double click credits once", async () => {
    const { s, subs } = setup();
    const both = await Promise.all([code(subs.setShopAddon(removal)), code(subs.setShopAddon(removal))]);
    expect(both).toContain("done");
    expect(amounts(s)).toEqual([-4100]);
  });

  it("removing again after adding again is a second credit, for the second item", async () => {
    const { s, subs } = setup();
    await subs.setShopAddon(removal);
    s.setItems([PRICES.growth, ADDON]);
    s.forgetKeys();
    expect(await code(subs.setShopAddon(removal))).toBe("done");
    expect(s.balance.map((entry) => entry.metadata.shop_item)).toEqual(["si_shop1", "si_shop"]);
  });

  it("adding is still prorated and invoiced at once, with no balance write", async () => {
    const { s, subs } = setup([PRICES.growth]);
    await subs.setShopAddon({ sessionId: SESSION, on: true, prorationDate: NOW });
    expect(s.writes[0]!.get("proration_behavior")).toBe("always_invoice");
    expect(s.requests.filter((r) => r.includes("balance_transactions"))).toEqual([]);
  });
});

describe("Stripe's subscription event tries an owed credit again", () => {
  function deliver(metadata: Record<string, string>) {
    const { s, billing, subs } = setup();
    const handled: string[] = [];
    billing.onEvent(async (event) => {
      handled.push(event.type);
    });
    const fetchImpl = s.fetch;
    s.fetch = fetchImpl;
    const body = JSON.stringify({
      id: "evt_1",
      object: "event",
      type: "customer.subscription.updated",
      livemode: false,
      created: NOW.getTime() / 1000,
      data: { object: { id: SUB, livemode: false, metadata, items: { data: [{ price: { id: PRICES.growth } }] } } },
    });
    const t = NOW.getTime() / 1000;
    const signature = `t=${t},v1=${createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex")}`;
    return { s, subs, handled, send: () => billing.receiveWebhook({ rawBody: body, signature }) };
  }

  it("adds it, once across redeliveries", async () => {
    const { s, subs, send } = deliver({ [MARKER]: "4100:usd" });
    s.creditFault = "dropped";
    await code(subs.setShopAddon(removal));
    await expect(send()).rejects.toSatisfy(isBillingError);
    s.creditFault = "none";
    await send();
    await send();
    expect(amounts(s)).toEqual([-4100]);
    expect(s.metadata()).toEqual({});
  });

  it("adds a canceled subscription's credit and writes nothing to the subscription", async () => {
    const { s, subs, send } = deliver({ [MARKER]: "4100:usd" });
    s.creditFault = "dropped";
    await code(subs.setShopAddon(removal));
    s.creditFault = "none";
    s.status = "canceled";
    const before = s.requests.length;
    await send();
    expect(amounts(s)).toEqual([-4100]);
    expect(s.requests.slice(before)).not.toContain(`POST /v1/subscriptions/${SUB}`);
    expect(s.metadata()).toEqual({ [MARKER]: "4100:usd" });
  });

  it("asks nothing of an event with nothing owed", async () => {
    const { s, send } = deliver({});
    await send();
    expect(s.requests.filter((r) => r.includes("balance_transactions"))).toEqual([]);
  });
});
