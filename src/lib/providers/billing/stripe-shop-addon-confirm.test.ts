/**
 * Issue #181: the store add-on's preview, and what `setShopAddon` may claim
 * after a resent form, a declined card or an answer that never arrives.
 */

import { describe, expect, it } from "vitest";
import { isBillingError, leftNothingChanged } from "./errors";
import { stripeBillingProvider } from "./stripe";
import { ADDON, ENV, PRICES, SESSION, scriptedStripe, type Fault } from "./shop-addon.test-helper";

const NOW = new Date("2026-12-01T12:00:00Z");

function setup(start: readonly string[] = [PRICES.growth]) {
  const s = scriptedStripe(start);
  const billing = stripeBillingProvider({ env: ENV, fetchImpl: s.fetch, logger: () => {}, sleep: async () => {}, random: () => 0.5, now: () => NOW });
  return { s, subs: billing.subscriptions };
}

const change = (on: boolean) => ({ sessionId: SESSION, on, prorationDate: NOW, requestedAt: NOW });

/** `certain`: nothing changed. `unsure`: it may have. */
async function outcome(run: Promise<{ on: boolean }>): Promise<string> {
  try {
    await run;
    return "done";
  } catch (err) {
    if (!isBillingError(err)) throw err;
    if (err.code === "addon_out_of_date") return "stale";
    if (err.code === "payment_failed") return leftNothingChanged(err) ? "declined" : "declined but unmarked";
    return leftNothingChanged(err) ? "certain" : "unsure";
  }
}

describe("previewShopAddon", () => {
  it("adding shows what reaches the card, removing shows the credit, and neither writes", async () => {
    const add = setup();
    expect(await add.subs.previewShopAddon({ sessionId: SESSION, on: true })).toEqual({ on: true, amountCents: 3000, currency: "usd", prorationDate: NOW, test: true });
    const remove = setup([PRICES.growth, ADDON]);
    expect(await remove.subs.previewShopAddon({ sessionId: SESSION, on: false })).toMatchObject({ on: false, amountCents: 4100 });
    expect([...add.s.writes, ...remove.s.writes]).toEqual([]);
  });

  it("is null when the plan already is as asked", async () => {
    expect(await setup().subs.previewShopAddon({ sessionId: SESSION, on: false })).toBeNull();
  });

  it("refuses a preview holding anything but the proration", async () => {
    const { s, subs } = setup();
    s.preview = { livemode: false, currency: "usd", total: 7900, amount_due: 7900, lines: { data: [{ amount: 7900, parent: { subscription_item_details: { proration: false } } }], has_more: false } };
    await expect(subs.previewShopAddon({ sessionId: SESSION, on: true })).rejects.toSatisfy(isBillingError);
  });
});

describe("setShopAddon says only what a fresh read shows", () => {
  it("a resent add form after a removal is out of date, not a success", async () => {
    const { s, subs } = setup();
    expect(await outcome(subs.setShopAddon(change(true)))).toBe("done");
    expect(await outcome(subs.setShopAddon({ ...change(false), prorationDate: NOW }))).toBe("done");
    expect(await outcome(subs.setShopAddon(change(true)))).toBe("stale");
    expect(s.items()).toEqual([PRICES.growth]);
  });

  it("a declined card is its own answer, sent once, with nothing changed", async () => {
    const { s, subs } = setup();
    s.fault = "declined";
    expect(await outcome(subs.setShopAddon(change(true)))).toBe("declined");
    expect(s.writes).toHaveLength(1);
    expect(s.items()).toEqual([PRICES.growth]);
  });

  it.each<[Fault, string]>([
    ["refused", "certain"],
    ["dropped", "unsure"],
    ["unapplied500", "unsure"],
    // Charged, and the answer was lost: the one read settles it.
    ["lost", "done"],
    ["lost500", "done"],
    ["garbled", "done"],
  ])("when the change is %s: %s", async (fault, expected) => {
    const { s, subs } = setup();
    s.fault = fault;
    expect(await outcome(subs.setShopAddon(change(true)))).toBe(expected);
  });

  it.each<[Fault]>([["lost"], ["dropped"], ["none"]])("cannot be sure when the change is %s and the read fails too", async (fault) => {
    const { s, subs } = setup();
    s.fault = fault;
    s.readFailsAfterWrite = true;
    expect(await outcome(subs.setShopAddon(change(true)))).toBe("unsure");
  });

  it("reads once, not with retries, when it cannot be sure", async () => {
    const { s, subs } = setup();
    s.fault = "dropped";
    s.readFailsAfterWrite = true;
    await outcome(subs.setShopAddon(change(true)));
    expect(s.requests.filter((r) => r.startsWith("GET /v1/subscriptions/"))).toHaveLength(1);
  });

  it("a removal whose answer was lost is read the same way", async () => {
    const { s, subs } = setup([PRICES.growth, ADDON]);
    s.fault = "lost";
    expect(await outcome(subs.setShopAddon(change(false)))).toBe("done");
  });

  it("a failure before the change is sent is certain, and nothing is written", async () => {
    const down = setup();
    down.s.readFails = true;
    expect(await outcome(down.subs.setShopAddon(change(true)))).toBe("certain");
    const old = setup();
    const then = new Date(NOW.getTime() - 31 * 60_000);
    expect(await outcome(old.subs.setShopAddon({ sessionId: SESSION, on: true, prorationDate: then }))).toBe("certain");
    expect([...down.s.writes, ...old.s.writes]).toEqual([]);
  });

  it("charges with the preview's proration date", async () => {
    const { s, subs } = setup();
    const shown = new Date(NOW.getTime() - 5 * 60_000);
    await subs.setShopAddon({ sessionId: SESSION, on: true, prorationDate: shown });
    expect(s.writes[0]!.get("proration_date")).toBe(String(shown.getTime() / 1000));
  });
});
