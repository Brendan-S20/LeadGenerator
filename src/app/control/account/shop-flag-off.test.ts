import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #174, done-when item: with SHOP_ENABLED off there is no Connect
 * button anywhere. Composed through the real /account `page.tsx` (its other
 * reads mocked as pack-held.test.ts does), the /ops pages, and the connect
 * action. With the flag on, the same page shows the button, so the test
 * proves the flag is what hides it.
 */

const state = vi.hoisted(() => ({ redirects: [] as string[] }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers({ host: "customerready.app" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    state.redirects.push(to);
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "fixture-apparel", accountId: "acct_owner_session", email: "owner@fixture.test" }),
}));
vi.mock("@/app/_lib/ops/require-operator", () => ({ requireOperator: async () => ({ id: "op_1" }) }));
vi.mock("@/app/_lib/sites/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/sites/store")>()),
  loadProspect: async () => ({ slug: "fixture-apparel", facts: { displayName: "Fixture Apparel" } }),
}));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async (slug: string) => {
    const { emptySubscription } = await orig<typeof import("@/app/_lib/billing/store")>();
    return { ...emptySubscription(slug), state: "claimed", ownerEmail: "owner@fixture.test" };
  },
}));
vi.mock("@/app/_lib/accounts/tenant-state", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/tenant-state")>()),
  canceledSiteOf: async () => ({ kind: "up" }),
  profileManagerAccessOf: async () => false,
  tenantDomainOf: async () => ({ kind: "none" }),
}));
vi.mock("@/app/_lib/preview-token", () => ({
  mintPreviewToken: async () => {
    throw new Error("no preview secret here");
  },
}));
vi.mock("@/app/_lib/billing/bootstrap", () => ({ ensureBillingProvider: () => {}, currentFakeBilling: vi.fn() }));
vi.mock("@/app/_lib/billing/sale-hold", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/sale-hold")>()),
  saleHoldOf: async () => ({ held: false }),
}));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));

const { default: AccountPage } = await import("./page");
const { connectStripeAction } = await import("./shop-actions");
const { CONNECT_BUTTON, CONNECT_HEADING } = await import("@/app/_lib/shop/copy");
const { setConnectProviderForTests, setConnectStoreForTests } = await import("@/app/_lib/shop/wiring");
const { memoryConnectStore } = await import("@/lib/providers/db/stripe-connect");
const { ShopConnectOps } = await import("../ops/shop/view");
const { opsConnectView } = await import("@/app/_lib/shop/views");

const touched: string[] = [];
const throwingProvider = {
  createAccount: async () => {
    touched.push("createAccount");
    throw new Error("Stripe called with the flag off");
  },
  createAccountLink: async () => {
    touched.push("createAccountLink");
    throw new Error("Stripe called with the flag off");
  },
  retrieveAccount: async () => {
    touched.push("retrieveAccount");
    throw new Error("Stripe called with the flag off");
  },
};

const BUTTONS = Object.values(CONNECT_BUTTON).filter((b): b is string => b !== null);
let saved: string | undefined;

async function page(q: Record<string, string> = { tab: "site" }): Promise<string> {
  return renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve(q) })).replace(/&#x27;/g, "'");
}

beforeEach(() => {
  saved = process.env.SHOP_ENABLED;
  delete process.env.SHOP_ENABLED;
  touched.length = 0;
  state.redirects.length = 0;
  setConnectStoreForTests(memoryConnectStore());
  setConnectProviderForTests(throwingProvider);
});

afterEach(() => {
  if (saved === undefined) delete process.env.SHOP_ENABLED;
  else process.env.SHOP_ENABLED = saved;
  setConnectStoreForTests(undefined);
  setConnectProviderForTests(null);
});

describe("SHOP_ENABLED off: no Connect button anywhere", () => {
  for (const value of [undefined, "", "false", "TRUE", "1", "yes"]) {
    it(`/account with SHOP_ENABLED=${JSON.stringify(value)} renders no Connect section or button, and calls nothing`, async () => {
      if (value !== undefined) process.env.SHOP_ENABLED = value;
      const html = await page({ shop: "returned" });
      expect(html).not.toContain(CONNECT_HEADING);
      for (const b of BUTTONS) expect(html).not.toContain(b);
      expect(html).not.toContain('id="shop"');
      expect(html).not.toContain("data-connect-button");
      expect(touched).toEqual([]);
    });
  }

  it("the connect action posts nowhere and calls nothing", async () => {
    await expect(connectStripeAction()).rejects.toThrow("NEXT_REDIRECT");
    expect(state.redirects).toEqual(["/account"]);
    expect(touched).toEqual([]);
  });

  it("/ops shows one off line, no rows, and the overview links nowhere", async () => {
    const html = renderToStaticMarkup(ShopConnectOps({ view: await opsConnectView({ store: memoryConnectStore() }) }));
    expect(html).toContain("Off. SHOP_ENABLED is not true");
    expect(html).not.toContain("<table");
    // Issue #169: the shop pages are listed under Businesses only while the flag is on; the layout reads it through navFlags.
    const { navPages } = await import("@/app/control/ops/_components/ops-nav");
    const { navFlags } = await import("@/app/control/ops/_components/nav-flags");
    expect(navPages({ gbp: false, shop: false }).map((p) => p.href)).not.toContain("/ops/shop");
    expect(navPages({ gbp: false, shop: true }).map((p) => p.href)).toEqual(expect.arrayContaining(["/ops/shop", "/ops/shop/catalog"]));
    expect(navFlags({}).shop).toBe(false);
    expect(navFlags({ SHOP_ENABLED: "true" }).shop).toBe(true);
  });

  it("no env file in the repo turns the shop on", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const name of readdirSync(process.cwd()).filter((f) => f.startsWith(".env"))) {
      expect(readFileSync(join(process.cwd(), name), "utf8"), name).not.toMatch(/^\s*SHOP_ENABLED\s*=\s*["']?true/im);
    }
  });
});

describe("SHOP_ENABLED=true: the same page shows the button (the flag is what hides it)", () => {
  it("renders the section with Connect Stripe and the not-connected status, and no account id", async () => {
    process.env.SHOP_ENABLED = "true";
    const html = await page();
    expect(html).toContain(CONNECT_HEADING);
    expect(html).toContain(CONNECT_BUTTON.not_connected!);
    expect(html).toContain('data-connect-status="not_connected"');
    expect(html).not.toMatch(/acct_[A-Za-z0-9]/);
  });
});
