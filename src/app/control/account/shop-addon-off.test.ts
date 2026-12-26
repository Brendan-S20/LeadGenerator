import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADDON, ENV, PRICES, SESSION, scriptedStripe } from "@/lib/providers/billing/shop-addon.test-helper";

/**
 * Issue #181: with SHOP_ENABLED off, an owner who has the store add-on can
 * still remove it, and nobody else's plan is touched.
 */

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: "alpha-roofing", accountId: "acct_a", email: "owner@alpha.test" }) }));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async () => ({ state: "active", activeSessionId: SESSION, tier: "growth" }),
}));

import { shopAddonLeftOn } from "@/app/_lib/billing/shop-addon-off";
import { shopAddonAction } from "./actions";

let s: ReturnType<typeof scriptedStripe>;

function use(start: readonly string[] = [PRICES.growth, ADDON]) {
  s = scriptedStripe(start);
  vi.stubGlobal("fetch", s.fetch);
}

beforeEach(() => {
  for (const [name, value] of Object.entries({ ...ENV, DATA_BACKEND: "postgres", SHOP_ENABLED: "" })) vi.stubEnv(name, value);
  use();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function submit(addon: "add" | "remove"): Promise<string> {
  const data = new FormData();
  data.set("addon", addon);
  data.set("prorationDate", new Date(Math.floor(Date.now() / 1000) * 1000).toISOString());
  data.set("shop_addon", "yes");
  if (addon === "remove") data.set("credit", "4100");
  try {
    await shopAddonAction(data);
  } catch (err) {
    const target = (err as { to?: string }).to;
    if (target !== undefined) return target.replace("http://localhost:3000", "");
    throw err;
  }
  return "no redirect";
}

describe("the add-on with the shop off", () => {
  it("is removed by the owner who has it", async () => {
    expect(await submit("remove")).toBe("/account?addon=removed");
    expect(s.items()).toEqual([PRICES.growth]);
  });

  it("cannot be added", async () => {
    use([PRICES.growth]);
    expect(await submit("add")).toBe("/account?addon=failed");
    expect(s.requests).toEqual([]);
  });

  it("removal writes nothing to a plan without it", async () => {
    use([PRICES.growth]);
    await submit("remove");
    expect(s.writes).toEqual([]);
  });

  it("is found with one request", async () => {
    expect(await shopAddonLeftOn(SESSION)).toBe(true);
    expect(s.requests).toEqual([`GET /v1/checkout/sessions/${SESSION}`]);
  });

  it("asks nothing when no add-on Price is configured", async () => {
    vi.stubEnv("STRIPE_PRICE_SHOP_ADDON", "");
    expect(await shopAddonLeftOn(SESSION)).toBeNull();
    expect(s.requests).toEqual([]);
  });

  it("gives up, once, when Stripe fails or never answers", async () => {
    s.readFails = true;
    expect(await shopAddonLeftOn(SESSION)).toBeNull();
    expect(s.requests).toHaveLength(1);
    vi.stubGlobal("fetch", (() => new Promise<Response>(() => {})) as typeof fetch);
    const started = Date.now();
    expect(await shopAddonLeftOn(SESSION, 100)).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("two removals at once with the shop off", () => {
  it("neither says nothing changed", async () => {
    const landed = await Promise.all([submit("remove"), submit("remove")]);
    for (const at of landed) expect(["/account?addon=removed", "/account?addon=unsure"]).toContain(at);
    expect(s.items()).toEqual([PRICES.growth]);
  });
});
