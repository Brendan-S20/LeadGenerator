import { describe, expect, it } from "vitest";
import { STRIPE_API_VERSION } from "./stripe";
import { assertTenantReturnUrl, goodsCheckoutParams, stripeGoodsCheckoutProvider, type GoodsCheckoutArgs } from "./stripe-goods-checkout";

/**
 * The goods checkout adapter against a mocked `fetch` (issue #177). No
 * request leaves the process. Direct charge on the connected account, prices
 * as given in whole cents, shipping and tax only when asked, no fee of any
 * kind, test mode only.
 */

const TEST_ENV = { STRIPE_SECRET_KEY: "sk_test_abc123", CONTROL_DOMAIN: "customerready.app" };
const ACCT = "acct_1TESTalpha";

function args(over: Partial<GoodsCheckoutArgs> = {}): GoodsCheckoutArgs {
  return {
    accountId: ACCT,
    tenantSlug: "alpha-apparel",
    lines: [
      { name: "Club hoodie", description: "Size S, Color Black. Name to embroider: Sam", unitCents: 3800, qty: 2 },
      { name: "Club hoodie", description: "Size XL, Color Navy", unitCents: 4200, qty: 1 },
    ],
    shipping: { kind: "ship", options: [{ label: "Standard", cents: 600 }, { label: "Rush", cents: 1500 }] },
    automaticTax: true,
    successUrl: "https://alpha-apparel.customerready.app/shop/thanks?session={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://alpha-apparel.customerready.app/cart?cart=checkout_canceled",
    metadata: { v: "1", slug: "alpha-apparel", fulfillment: "ship", tax: "on" },
    idempotencyKey: "cr-checkout:alpha-apparel:0001",
    ...over,
  };
}

function mock(answers: Array<{ status?: number; body: unknown }>) {
  const seen: { url: string; method: string; headers: Record<string, string>; body: URLSearchParams }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    seen.push({ url: String(url), method: init?.method ?? "GET", headers: { ...(init?.headers as Record<string, string>) }, body: new URLSearchParams(String(init?.body ?? "")) });
    const next = answers.shift();
    if (!next) throw new Error("unexpected request");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

const session = (over: Record<string, unknown> = {}) => ({
  id: "cs_test_a1b2c3",
  object: "checkout.session",
  url: "https://checkout.stripe.com/c/pay/cs_test_a1b2c3#fid",
  livemode: false,
  client_reference_id: "alpha-apparel",
  customer_details: { email: "buyer@example.test" },
  ...over,
});

describe("the form body", () => {
  it("is payment mode with one price_data line per cart line, in cents, from the catalog's prices only", () => {
    const p = goodsCheckoutParams(args());
    expect(p.get("mode")).toBe("payment");
    expect(p.get("client_reference_id")).toBe("alpha-apparel");
    expect(p.get("line_items[0][price_data][currency]")).toBe("usd");
    expect(p.get("line_items[0][price_data][unit_amount]")).toBe("3800");
    expect(p.get("line_items[0][price_data][product_data][name]")).toBe("Club hoodie");
    expect(p.get("line_items[0][price_data][product_data][description]")).toBe("Size S, Color Black. Name to embroider: Sam");
    expect(p.get("line_items[0][quantity]")).toBe("2");
    expect(p.get("line_items[1][price_data][unit_amount]")).toBe("4200");
    expect(p.get("line_items[1][quantity]")).toBe("1");
    expect(p.has("line_items[2][quantity]")).toBe(false);
    expect([...p.keys()].some((k) => /application_fee|fee_percent|transfer_data|on_behalf_of|subscription/i.test(k))).toBe(false);
  });

  it("cards only, set on the session so the account's own payment method settings cannot add a delayed one", () => {
    const p = goodsCheckoutParams(args());
    expect([...p.entries()].filter(([k]) => k.startsWith("payment_method"))).toEqual([["payment_method_types[0]", "card"]]);
    // From 2026-09-30 Stripe refuses payment_method_types on a session; a version bump must move to allowed_payment_method_types.
    expect(STRIPE_API_VERSION.slice(0, 10) < "2026-09-30").toBe(true);
  });

  it("shipping: US address collection and the flat rates only when shipping was chosen; none for pickup", () => {
    const ship = goodsCheckoutParams(args());
    expect(ship.get("shipping_address_collection[allowed_countries][0]")).toBe("US");
    expect(ship.get("shipping_options[0][shipping_rate_data][type]")).toBe("fixed_amount");
    expect(ship.get("shipping_options[0][shipping_rate_data][display_name]")).toBe("Standard");
    expect(ship.get("shipping_options[0][shipping_rate_data][fixed_amount][amount]")).toBe("600");
    expect(ship.get("shipping_options[0][shipping_rate_data][fixed_amount][currency]")).toBe("usd");
    expect(ship.get("shipping_options[1][shipping_rate_data][fixed_amount][amount]")).toBe("1500");
    const pickup = goodsCheckoutParams(args({ shipping: { kind: "pickup" } }));
    expect([...pickup.keys()].some((k) => k.startsWith("shipping_"))).toBe(false);
  });

  it("Stripe Tax: automatic_tax[enabled] exactly when the shop's choice is on", () => {
    expect(goodsCheckoutParams(args({ automaticTax: true })).get("automatic_tax[enabled]")).toBe("true");
    expect(goodsCheckoutParams(args({ automaticTax: false })).has("automatic_tax[enabled]")).toBe(false);
  });

  it("the return URLs are on the tenant's host over https (http only on a local host), and the metadata rides through", () => {
    const p = goodsCheckoutParams(args());
    expect(p.get("success_url")).toBe("https://alpha-apparel.customerready.app/shop/thanks?session={CHECKOUT_SESSION_ID}");
    expect(p.get("cancel_url")).toBe("https://alpha-apparel.customerready.app/cart?cart=checkout_canceled");
    expect(p.get("metadata[slug]")).toBe("alpha-apparel");
    expect(p.get("metadata[tax]")).toBe("on");
    expect(() => goodsCheckoutParams(args({ successUrl: "http://alpha-apparel.customerready.app/shop/thanks" }))).toThrow(/over https/);
    expect(assertTenantReturnUrl("http://alpha.localhost:3000/shop/thanks", "success")).toBe("http://alpha.localhost:3000/shop/thanks");
    expect(() => assertTenantReturnUrl("https://user:pw@alpha.customerready.app/x", "success")).toThrow(/credentials/);
  });

  it("refuses an empty cart, a bad quantity, a fractional price, a third shipping rate, and metadata past Stripe's limits before any request", () => {
    expect(() => goodsCheckoutParams(args({ lines: [] }))).toThrow(/1 to 12 lines/);
    expect(() => goodsCheckoutParams(args({ lines: [{ name: "x", description: null, unitCents: 100, qty: 21 }] }))).toThrow(/quantity/);
    expect(() => goodsCheckoutParams(args({ lines: [{ name: "x", description: null, unitCents: 10.5, qty: 1 }] }))).toThrow(/whole-cent/);
    expect(() => goodsCheckoutParams(args({ shipping: { kind: "ship", options: [{ label: "a", cents: 1 }, { label: "b", cents: 2 }, { label: "c", cents: 3 }] } }))).toThrow(/one or two flat rates/);
    expect(() => goodsCheckoutParams(args({ metadata: { v: "x".repeat(501) } }))).toThrow(/metadata/);
  });
});

describe("the request", () => {
  it("posts to /v1/checkout/sessions with the Stripe-Account header, the idempotency key and a test key, and returns the session id and URL", async () => {
    const m = mock([{ body: session() }]);
    const out = await stripeGoodsCheckoutProvider({ env: TEST_ENV, fetchImpl: m.fetchImpl }).createSession(args());
    expect(m.seen).toHaveLength(1);
    const req = m.seen[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(req.headers["Stripe-Account"]).toBe(ACCT);
    expect(req.headers["Idempotency-Key"]).toBe("cr-checkout:alpha-apparel:0001");
    expect(req.headers.Authorization).toBe("Bearer sk_test_abc123");
    expect(req.body.get("mode")).toBe("payment");
    expect(out).toEqual({ sessionId: "cs_test_a1b2c3", url: "https://checkout.stripe.com/c/pay/cs_test_a1b2c3#fid" });
    // Nothing of the buyer rides back.
    expect(JSON.stringify(out)).not.toContain("buyer@");
  });

  it("refuses a live key before any request, a live-mode session, and a session for another tenant", async () => {
    const live = mock([]);
    await expect(stripeGoodsCheckoutProvider({ env: { STRIPE_SECRET_KEY: "sk_live_abc", BILLING_LIVE_ENABLED: "true" }, fetchImpl: live.fetchImpl }).createSession(args())).rejects.toMatchObject({ kind: "live_disabled" });
    expect(live.seen).toHaveLength(0);
    const liveMode = mock([{ body: session({ livemode: true }) }]);
    await expect(stripeGoodsCheckoutProvider({ env: TEST_ENV, fetchImpl: liveMode.fetchImpl }).createSession(args())).rejects.toMatchObject({ kind: "malformed_response" });
    const other = mock([{ body: session({ client_reference_id: "bravo-apparel" }) }]);
    await expect(stripeGoodsCheckoutProvider({ env: TEST_ENV, fetchImpl: other.fetchImpl }).createSession(args())).rejects.toMatchObject({ kind: "malformed_response" });
    const bad = mock([{ status: 400, body: { error: { code: "parameter_invalid_empty" } } }]);
    await expect(stripeGoodsCheckoutProvider({ env: TEST_ENV, fetchImpl: bad.fetchImpl }).createSession(args())).rejects.toMatchObject({ kind: "invalid_request" });
  });
});
