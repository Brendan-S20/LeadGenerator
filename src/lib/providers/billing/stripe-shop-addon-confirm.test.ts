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

const change = (on: boolean) => ({ sessionId: SESSION, on, prorationDate: NOW, ...(on ? {} : { shownCreditCents: 4100 }) });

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
    expect(await add.subs.previewShopAddon({ sessionId: SESSION, on: true })).toEqual({ on: true, amountCents: 3000, due: "card", currency: "usd", prorationDate: NOW, test: true });
    const remove = setup([PRICES.growth, ADDON]);
    expect(await remove.subs.previewShopAddon({ sessionId: SESSION, on: false })).toMatchObject({ on: false, amountCents: 4100 });
    expect([...add.s.writes, ...remove.s.writes]).toEqual([]);
  });

  it("is null when the plan already is as asked", async () => {
    expect(await setup().subs.previewShopAddon({ sessionId: SESSION, on: false })).toBeNull();
  });

  it("refuses a preview holding anything but the proration", async () => {
    const { s, subs } = setup();
    s.preview = { livemode: false, currency: "usd", total: 7900, amount_due: 7900, starting_balance: 0, lines: { data: [{ amount: 7900, parent: { subscription_item_details: { proration: false } } }], has_more: false } };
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

  it("an old preview is certain, and nothing is written", async () => {
    const { s, subs } = setup();
    const then = new Date(NOW.getTime() - 31 * 60_000);
    expect(await outcome(subs.setShopAddon({ sessionId: SESSION, on: true, prorationDate: then }))).toBe("certain");
    expect(s.writes).toEqual([]);
  });

  it("cannot be sure when a read before the change fails: another request may be making it", async () => {
    const { s, subs } = setup();
    s.readFails = true;
    expect(await outcome(subs.setShopAddon(change(true)))).toBe("unsure");
    expect(s.writes).toEqual([]);
  });

  it("charges with the preview's proration date", async () => {
    const { s, subs } = setup();
    const shown = new Date(NOW.getTime() - 5 * 60_000);
    await subs.setShopAddon({ sessionId: SESSION, on: true, prorationDate: shown });
    expect(s.writes[0]!.get("proration_date")).toBe(String(shown.getTime() / 1000));
  });
});

describe("two requests at once", () => {
  /** The first request is sent and held while charging; the second runs from start to end meanwhile. */
  async function race(on: boolean, secondDate: Date) {
    const { s, subs } = setup(on ? [PRICES.growth] : [PRICES.growth, ADDON]);
    let release!: () => void;
    s.hold = new Promise<void>((resolve) => (release = resolve));
    const first = outcome(subs.setShopAddon(change(on)));
    while (s.writes.length === 0) await new Promise((r) => setTimeout(r, 0));
    const second = await outcome(subs.setShopAddon({ ...change(on), prorationDate: secondDate }));
    release();
    return { s, first: await first, second };
  }
  const later = new Date(NOW.getTime() - 1000);

  it.each<[string, boolean, Date]>([
    ["two adds, the same form", true, NOW],
    ["two adds, two forms", true, later],
    ["two removes, the same form", false, NOW],
    ["two removes, two forms", false, later],
  ])("%s: the one that cannot tell never says nothing changed", async (_name, on, date) => {
    const { s, first, second } = await race(on, date);
    expect(first).toBe("done");
    expect(second).toBe("unsure");
    expect(s.items()).toEqual(on ? [PRICES.growth, ADDON] : [PRICES.growth]);
  });

  it.each([true, false])("sent together (add: %s), neither says nothing changed", async (on) => {
    const { subs } = setup(on ? [PRICES.growth] : [PRICES.growth, ADDON]);
    const both = await Promise.all([outcome(subs.setShopAddon(change(on))), outcome(subs.setShopAddon(change(on)))]);
    for (const got of both) expect(["done", "unsure"]).toContain(got);
    expect(both).toContain("done");
  });

  it("a refusal that arrives after the other request's change reads it as done", async () => {
    const { s, subs } = setup([PRICES.growth, ADDON]);
    const real = s.fetch;
    let raced = false;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!raced && init?.method === "POST" && String(input).includes("/v1/subscriptions/")) {
        raced = true;
        // The other request lands first; this one then names an item that is gone.
        await real(input, { ...init, headers: { ...(init.headers as Record<string, string>), "Idempotency-Key": "other" } });
      }
      return real(input, init);
    }) as typeof fetch;
    const late = stripeBillingProvider({ env: ENV, fetchImpl, logger: () => {}, sleep: async () => {}, now: () => NOW }).subscriptions;
    expect(await outcome(late.setShopAddon(change(false)))).toBe("done");
    expect(await outcome(subs.setShopAddon(change(false)))).toBe("done");
  });
});

describe("what the add preview says happens today", () => {
  const preview = (amount_due: number, starting_balance = 0, total = 7900) => ({
    livemode: false,
    currency: "usd",
    total,
    amount_due,
    starting_balance,
    lines: { data: [{ amount: total, parent: { subscription_item_details: { proration: true } } }], has_more: false },
  });

  it.each<[string, number, number, number, string]>([
    ["charged", 7900, 0, 7900, "card"],
    ["at the minimum", 50, 0, 50, "card"],
    ["partly covered by credit", 6900, -1000, 7900, "card"],
    ["covered by credit", 0, -10000, 7900, "credit"],
    ["too small to charge", 2, 0, 2, "next_bill"],
    ["just under the minimum", 49, 0, 49, "next_bill"],
  ])("%s", async (_name, due, balance, total, expected) => {
    const { s, subs } = setup();
    s.preview = preview(due, balance, total);
    expect(await subs.previewShopAddon({ sessionId: SESSION, on: true })).toMatchObject({ amountCents: due, due: expected });
  });

  it("shows no amount when a balance already owed is inside it", async () => {
    const { s, subs } = setup();
    s.preview = preview(8400, 500);
    await expect(subs.previewShopAddon({ sessionId: SESSION, on: true })).rejects.toSatisfy(isBillingError);
  });
});
