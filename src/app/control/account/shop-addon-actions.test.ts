import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";

/**
 * Issue #181: the account page's Choose action and the $79 a month store
 * add-on box. The harness is stripe-actions.test.ts's: the real Stripe
 * adapter against a scripted `fetch`, nothing leaves the process, the key is
 * a fixed fake, and the add-on Price is only read, never created.
 *
 *   SHOP_ENABLED off  the box's field is ignored and the Stripe request is
 *                     the one-line body it was before #181.
 *   SHOP_ENABLED on   in test mode with BILLING_TEST_TIERS_OPEN, a ticked box
 *                     sends the add-on as line 1, after reading its Price and
 *                     proving it is $79 a month.
 */

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const LIVE_KEY = "sk_live_51FAKEliveKeyNeverReal0123456789";
const PRICE = "price_1TESTfoundation149";
const ADDON = "price_1TESTshopaddon79";
const SLUG = "alpha-roofing";
const STRIPE_SESSION = "cs_test_a1B2realStripe";
const SUB = "sub_1TESTcancel";
const ENDED_AT = 1_760_000_000;

interface Call {
  method: string;
  path: string;
  body: string | null;
}

const state = vi.hoisted(() => ({
  stripe: false,
  env: {} as Record<string, string | undefined>,
  calls: [] as Call[],
  records: {} as Record<string, unknown>,
  handled: [] as unknown[],
  handlerError: null as Error | null,
  fakeCanceled: [] as string[],
  /** Issue #52: the fake's `subscriptions.cancel` calls, and a refusal it should throw. */
  fakeScheduled: [] as { sessionId: string; timing: string }[],
  fakeRefusal: null as Error | null,
  /** Pending invoice items Stripe reports for the customer (L6). */
  pendingItems: [] as { id: string }[],
  /** Whether Stripe already has the subscription set to cancel at period end. */
  cancelAtPeriodEnd: false,
  fakeCreated: [] as string[],
  contextsSaved: [] as string[],
  /** What Stripe's session list answers: this tenant's recent sessions. */
  recent: [] as unknown[],
}));

// Issue #54's phone gate passes here; no-phone-refusal.test.ts covers the refusal.
vi.mock("@/app/_lib/accounts/phone-gate", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/phone-gate")>()),
  tenantHasPhone: async () => true,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: SLUG, accountId: "acct_a", email: "owner@alpha.test" }) }));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async (slug: string) => state.records[slug],
}));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/sites/store", () => ({ loadProspect: async () => null }));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  saveCheckoutContext: (ctx: { sessionId: string }) => void state.contextsSaved.push(ctx.sessionId),
}));
vi.mock("@/app/_lib/billing/webhook", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/webhook")>()),
  handleBillingEvent: async (event: BillingEvent) => {
    state.handled.push(event);
    if (state.handlerError) throw state.handlerError;
    return { applied: true, record: state.records[event.tenantSlug] };
  },
}));
vi.mock("@/app/_lib/billing/bootstrap", () => {
  const fake = {
    async createCheckoutSession(args: { tenantSlug: string }) {
      state.fakeCreated.push(args.tenantSlug);
      return { sessionId: "cs_test_fake_new1", redirectPath: "/checkout/fake/cs_test_fake_new1", live: false };
    },
    async cancelSubscription(sessionId: string) {
      state.fakeCanceled.push(sessionId);
    },
    subscriptions: {
      async cancel(args: { sessionId: string; timing: string }) {
        if (state.fakeRefusal) throw state.fakeRefusal;
        state.fakeScheduled.push(args);
        return { sessionId: args.sessionId, timing: args.timing, effectiveAt: new Date((ENDED_AT + 86_400) * 1000), voidedInvoices: 0, changed: true, test: true };
      },
    },
    onEvent() {},
  };
  return { ensureBillingProvider: () => {}, currentFakeBilling: () => fake, __fake: fake };
});
vi.mock("@/lib/providers", async (orig) => {
  const bootstrap = (await import("@/app/_lib/billing/bootstrap")) as unknown as { __fake: unknown };
  return { ...(await orig<typeof import("@/lib/providers")>()), providers: () => ({ billing: bootstrap.__fake }) };
});
vi.mock("@/lib/providers/billing", async (orig) => {
  const real = await orig<typeof import("@/lib/providers/billing")>();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const subscription = (overrides: Record<string, unknown> = {}) => ({
    id: SUB,
    object: "subscription",
    livemode: false,
    status: "active",
    cancel_at: null,
    cancel_at_period_end: false,
    canceled_at: null,
    ended_at: null,
    pause_collection: null,
    customer: "cus_PRIVATE",
    items: { object: "list", data: [{ id: "si_1", current_period_end: ENDED_AT + 86_400 }] },
    ...overrides,
  });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    state.calls.push({ method, path: url.pathname, body: typeof init?.body === "string" ? init.body : null });
    if (method === "POST" && url.pathname === "/v1/checkout/sessions") {
      const sent = new URLSearchParams(String(init?.body ?? ""));
      return json({ id: STRIPE_SESSION, object: "checkout.session", livemode: false, mode: "subscription", url: `https://checkout.stripe.com/c/pay/${STRIPE_SESSION}`, client_reference_id: sent.get("client_reference_id") });
    }
    if (method === "GET" && url.pathname === "/v1/checkout/sessions" && url.searchParams.has("created[gte]")) return json({ object: "list", data: state.recent, has_more: false });
    if (method === "GET" && url.pathname === `/v1/checkout/sessions/${STRIPE_SESSION}`)
      return json({ id: STRIPE_SESSION, livemode: false, subscription: subscription({ cancel_at_period_end: state.cancelAtPeriodEnd }), customer: "cus_PRIVATE" });
    if (method === "GET" && url.pathname === `/v1/prices/${ADDON}`)
      return json({ id: ADDON, object: "price", livemode: false, active: true, currency: "usd", unit_amount: 7900, type: "recurring", recurring: { interval: "month", interval_count: 1 } });
    if (method === "GET" && url.pathname === "/v1/invoiceitems") return json({ object: "list", data: state.pendingItems, has_more: false });
    if (method === "POST" && url.pathname === `/v1/subscriptions/${SUB}`) return json(subscription({ cancel_at_period_end: true }));
    if (method === "DELETE" && url.pathname === `/v1/subscriptions/${SUB}`) return json(subscription({ status: "canceled", ended_at: ENDED_AT, canceled_at: ENDED_AT }));
    if (method === "GET" && url.pathname === "/v1/invoices") return json({ object: "list", data: [], has_more: false });
    return json({ error: { type: "invalid_request_error", code: "resource_missing" } }, 404);
  }) as typeof fetch;
  return {
    ...real,
    checkoutUsesStripe: () => state.stripe,
    // The real rule, on this suite's env: Stripe reads the key's gate, files mode the fake's every tier.
    checkoutTierSale: () => real.checkoutTierSale(state.stripe ? { ...state.env, DATA_BACKEND: "postgres" } : state.env),
    stripeBillingProvider: (opts: Parameters<typeof real.stripeBillingProvider>[0] = {}) =>
      real.stripeBillingProvider({ ...opts, env: state.env, fetchImpl, logger: () => {}, sleep: async () => {} }),
  };
});

const { chooseTierAction } = await import("./actions");
const { emptySubscription } = await import("@/app/_lib/billing/store");

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (to) return to;
    throw err;
  }
  throw new Error("the action did not redirect");
}

const choose = (ticked: boolean) => {
  const form = new FormData();
  form.set("tier", "foundation");
  if (ticked) form.set("shop_addon", "yes");
  return form;
};

const sentBody = () => {
  const post = state.calls.find((c) => c.method === "POST" && c.path === "/v1/checkout/sessions");
  return [...new URLSearchParams(post?.body ?? "")];
};

beforeEach(() => {
  vi.unstubAllEnvs();
  state.stripe = true;
  state.env = { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE, BILLING_TEST_TIERS_OPEN: "true", STRIPE_PRICE_SHOP_ADDON: ADDON };
  state.calls = [];
  state.recent = [];
  state.records = { [SLUG]: { ...emptySubscription(SLUG), state: "claimed" } };
});

describe("chooseTierAction and the store add-on box", () => {
  it("SHOP_ENABLED off: a ticked box is ignored, no Price is read, and the request is the one-line body", async () => {
    vi.stubEnv("SHOP_ENABLED", "");
    expect(await redirectOf(() => chooseTierAction(choose(true)))).toBe(`/checkout/${STRIPE_SESSION}`);
    expect(state.calls.some((c) => c.path.startsWith("/v1/prices"))).toBe(false);
    const body = sentBody();
    expect(body.filter(([k]) => k.startsWith("line_items"))).toEqual([
      ["line_items[0][price]", PRICE],
      ["line_items[0][quantity]", "1"],
    ]);
    expect(body.some(([k]) => k.includes("addon"))).toBe(false);
  });

  it("SHOP_ENABLED on in test mode: a ticked box sends the $79 add-on as the second line item", async () => {
    vi.stubEnv("SHOP_ENABLED", "true");
    state.env = { ...state.env, SHOP_ENABLED: "true" };
    expect(await redirectOf(() => chooseTierAction(choose(true)))).toBe(`/checkout/${STRIPE_SESSION}`);
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toContain(`GET /v1/prices/${ADDON}`);
    const body = sentBody();
    expect(body.filter(([k]) => k.startsWith("line_items"))).toEqual([
      ["line_items[0][price]", PRICE],
      ["line_items[0][quantity]", "1"],
      ["line_items[1][price]", ADDON],
      ["line_items[1][quantity]", "1"],
    ]);
    expect(body).toContainEqual(["subscription_data[metadata][addon]", "shop"]);
  });

  it("SHOP_ENABLED on, box left unticked: the one-line body, no Price read", async () => {
    vi.stubEnv("SHOP_ENABLED", "true");
    state.env = { ...state.env, SHOP_ENABLED: "true" };
    await redirectOf(() => chooseTierAction(choose(false)));
    expect(state.calls.some((c) => c.path.startsWith("/v1/prices"))).toBe(false);
    expect(sentBody().filter(([k]) => k.startsWith("line_items"))).toHaveLength(2);
  });

  it("SHOP_ENABLED on but live-only sale (no BILLING_TEST_TIERS_OPEN): the add-on is not sellable while unavailable, so the box is ignored", async () => {
    vi.stubEnv("SHOP_ENABLED", "true");
    state.env = { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE, STRIPE_PRICE_SHOP_ADDON: ADDON, SHOP_ENABLED: "true" };
    await redirectOf(() => chooseTierAction(choose(true)));
    expect(state.calls.some((c) => c.path.startsWith("/v1/prices"))).toBe(false);
    expect(sentBody().some(([k]) => k.startsWith("line_items[1]"))).toBe(false);
  });

  it("an open session is not reused for a ticked box: it cannot carry a line the owner just added", async () => {
    vi.stubEnv("SHOP_ENABLED", "true");
    state.env = { ...state.env, SHOP_ENABLED: "true" };
    state.recent = [
      { id: "cs_test_open1", object: "checkout.session", livemode: false, status: "open", payment_status: "unpaid", client_reference_id: SLUG, metadata: { slug: SLUG, tier: "foundation" }, url: "https://checkout.stripe.com/c/pay/cs_test_open1", created: 1_760_000_000 },
    ];
    expect(await redirectOf(() => chooseTierAction(choose(true)))).toBe("/account?error=checkout_open");
    expect(state.calls.some((c) => c.method === "POST")).toBe(false);
  });
});
