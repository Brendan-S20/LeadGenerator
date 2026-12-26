import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ADDON, ENV, PRICES, SESSION, scriptedStripe, type Fault } from "@/lib/providers/billing/shop-addon.test-helper";

/**
 * Issue #181: the store add-on's submit and confirm page, with the real Stripe
 * adapter against a scripted `fetch`. Nothing leaves the process.
 */

const state = vi.hoisted(() => ({ session: true as boolean }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => (state.session ? { slug: "alpha-roofing", accountId: "acct_a", email: "owner@alpha.test" } : null) }));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async () => ({ state: "active", activeSessionId: SESSION, tier: "growth" }),
}));

import { shopAddonAction } from "./actions";
import ShopAddonPage from "./plan/shop/page";

let s: ReturnType<typeof scriptedStripe>;

function use(start?: readonly string[]) {
  s = scriptedStripe(start);
  vi.stubGlobal("fetch", s.fetch);
}

beforeEach(() => {
  state.session = true;
  // The add-on is offered only where checkout uses Stripe (postgres mode).
  for (const [name, value] of Object.entries({ ...ENV, DATA_BACKEND: "postgres" })) vi.stubEnv(name, value);
  use();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const to = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (err) {
    const target = (err as { to?: string }).to;
    if (target !== undefined) return target.replace("http://localhost:3000", "");
    throw err;
  }
  return "rendered";
};

/** The form as it was when `date` was the preview's. */
function form(addon: "add" | "remove", date: Date = new Date(Math.floor(Date.now() / 1000) * 1000)): FormData {
  const data = new FormData();
  data.set("addon", addon);
  data.set("prorationDate", date.toISOString());
  if (addon === "remove") data.set("credit", "4100");
  data.set("shop_addon", "yes");
  return data;
}

describe("the add-on submit", () => {
  it("a resent add form after a removal shows the out-of-date line", async () => {
    const first = form("add", new Date(Math.floor(Date.now() / 1000) * 1000 - 5000));
    expect(await to(() => shopAddonAction(first))).toBe("/account?addon=added");
    expect(await to(() => shopAddonAction(form("remove")))).toBe("/account?addon=removed");
    expect(await to(() => shopAddonAction(first))).toBe("/account?addon=stale");
    expect(s.items()).toEqual([PRICES.growth]);
  });

  it.each<[Fault, string]>([
    ["declined", "declined"],
    ["refused", "failed"],
    ["dropped", "unsure"],
    ["unapplied500", "unsure"],
    ["lost", "added"],
  ])("a change that is %s lands on addon=%s", async (fault, code) => {
    s.fault = fault;
    expect(await to(() => shopAddonAction(form("add")))).toBe(`/account?addon=${code}`);
  });

  it("an old preview goes back to the confirm page with nothing written", async () => {
    expect(await to(() => shopAddonAction(form("add", new Date(Date.now() - 40 * 60_000))))).toBe("/account/plan/shop?do=add&expired=1");
    expect(s.writes).toEqual([]);
  });

  it.each(["add", "remove"] as const)("two simultaneous %ss: neither says nothing changed", async (addon) => {
    use(addon === "add" ? [PRICES.growth] : [PRICES.growth, ADDON]);
    const data = form(addon);
    const landed = await Promise.all([to(() => shopAddonAction(data)), to(() => shopAddonAction(data))]);
    const unsure = addon === "add" ? "/account?addon=unsure" : "/account?addon=unsure_change";
    for (const at of landed) expect([`/account?addon=${addon === "add" ? "added" : "removed"}`, unsure]).toContain(at);
  });

  it.each<["add" | "remove", string | null, string]>([
    ["add", "card", "unsure"],
    ["add", null, "unsure"],
    ["add", "credit", "unsure_change"],
    ["add", "next_bill", "unsure_change"],
    ["remove", null, "unsure_change"],
    ["remove", "next_bill", "unsure_change"],
  ])("an unsure %s with due=%s lands on addon=%s", async (addon, due, code) => {
    use(addon === "add" ? [PRICES.growth] : [PRICES.growth, ADDON]);
    s.fault = "dropped";
    const data = form(addon);
    if (due !== null) data.set("due", due);
    expect(await to(() => shopAddonAction(data))).toBe(`/account?addon=${code}`);
  });

  it("an unticked box adds nothing", async () => {
    const data = form("add");
    data.delete("shop_addon");
    expect(await to(() => shopAddonAction(data))).toBe("/account?addon=failed");
    expect(s.writes).toEqual([]);
  });
});

describe("the add-on confirm page", () => {
  const open = async (q: { do?: string; expired?: string }) => renderToStaticMarkup(createElement("div", null, await ShopAddonPage({ searchParams: Promise.resolve(q) }))).replace(/&#x27;/g, "'");

  it("shows Stripe's amount and sends its proration date, writing nothing", async () => {
    const html = await open({ do: "add" });
    expect(html).toContain("Today we charge $30.00 to your card on file for Shop");
    expect(html).toContain("Add Shop</button>");
    expect(html).toContain('name="prorationDate"');
    expect(html).toContain('name="due" value="card"');
    expect(html).toContain("After that, Shop is $79 a month before any tax or discount, billed with your plan.");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("Go back without changing anything");
    expect(s.writes).toEqual([]);
  });

  it("shows the credit before a removal", async () => {
    use([PRICES.growth, ADDON]);
    const html = await open({ do: "remove" });
    expect(html).toContain("$41.00 for the unused part of this month becomes a credit");
    expect(html).toContain("Remove Shop</button>");
  });

  it("says an amount still owed is reduced, not that credit is left", async () => {
    use([PRICES.growth, ADDON]);
    s.preview = { livemode: false, currency: "usd", total: -4100, amount_due: 0, starting_balance: 5000, lines: { data: [{ amount: -4100, parent: { subscription_item_details: { proration: true } } }], has_more: false } };
    const html = await open({ do: "remove" });
    expect(html).toContain("$41.00 for the unused part of this month comes off your next bill.");
    expect(html).not.toContain("becomes a credit");
  });

  it("has no submit button when Stripe cannot be read", async () => {
    s.readFails = true;
    const html = await open({ do: "add" });
    expect(html).not.toContain("<button");
    expect(html).toContain("We can't show the details of this change right now.");
    expect(html).not.toContain("Nothing changed");
  });

  it("sends the signed out, the already done and a bare address to /account", async () => {
    expect(await to(() => ShopAddonPage({ searchParams: Promise.resolve({ do: "remove" }) }))).toBe("/account?tab=plan#shop-addon");
    expect(await to(() => ShopAddonPage({ searchParams: Promise.resolve({}) }))).toBe("/account");
    state.session = false;
    expect(await to(() => ShopAddonPage({ searchParams: Promise.resolve({ do: "add" }) }))).toBe("/account");
  });
});
