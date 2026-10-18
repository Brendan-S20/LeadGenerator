/**
 * Issue #38, the Stripe adapter's two additions, against a scripted `fetch`.
 * Nothing leaves the process and no key is real (a test key throughout;
 * live-mode objects are scripted answers, with BILLING_LIVE_ENABLED set only
 * in the env object these tests pass).
 *
 *   checkoutIdempotencyKey / dedupeScope  the create's Idempotency-Key is
 *        derived from every input that shapes the request and a 10 minute
 *        window, so identical requests share it and any difference splits it.
 *   checkoutReceiptFacts  what a completed checkout charged, read from the
 *        session, its invoice and its subscription, never from a webhook body.
 */

import { describe, expect, it } from "vitest";
import { isBillingError, type BillingError } from "./errors";
import { CHECKOUT_DEDUPE_WINDOW_S, checkoutIdempotencyKey, stripeBillingProvider, type StripeBillingOptions } from "./stripe";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const PRICE = "price_1TESTfoundation149";
const SLUG = "woodward-plumbing";
const RETURN = "https://customerready.app/account";
const SESSION = "cs_test_r1receipt";
const INVOICE = "in_1TESTfirst";
const SUB = "sub_1TESTreceipt";
const PERIOD_END = 1_763_000_000;
const PAID_AT = 1_760_400_000;
const AT = new Date("2026-10-17T21:03:00.000Z");

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response, options: Partial<StripeBillingOptions> = {}) {
  const requests: Req[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, query: url.searchParams, headers: new Headers(init?.headers) };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const billing = stripeBillingProvider({
    env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_PRICE_FOUNDATION: PRICE },
    fetchImpl,
    logger: () => {},
    sleep: async () => {},
    random: () => 0.5,
    idempotencyKey: () => "idem-random",
    now: () => AT,
    ...options,
  });
  return { billing, requests };
}

async function caught(promise: Promise<unknown>): Promise<BillingError> {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(isBillingError(error)).toBe(true);
  return error as BillingError;
}

describe("checkoutIdempotencyKey", () => {
  const base = { tenantSlug: SLUG, tier: "foundation" as const, price: PRICE, returnUrl: RETURN, scope: "none", at: AT };

  it("is the same for the same inputs inside one window, and Stripe-sized", () => {
    const key = checkoutIdempotencyKey(base);
    expect(key).toMatch(/^cr_checkout_[0-9a-f]{64}$/);
    expect(key.length).toBeLessThanOrEqual(255);
    const windowStart = Math.floor(AT.getTime() / 1000 / CHECKOUT_DEDUPE_WINDOW_S) * CHECKOUT_DEDUPE_WINDOW_S * 1000;
    expect(checkoutIdempotencyKey({ ...base, at: new Date(windowStart) })).toBe(key);
    expect(checkoutIdempotencyKey({ ...base, at: new Date(windowStart + CHECKOUT_DEDUPE_WINDOW_S * 1000 - 1) })).toBe(key);
  });

  it("changes with the window, the tenant, the price, the return URL and the scope", () => {
    const key = checkoutIdempotencyKey(base);
    const variants = [
      { ...base, at: new Date(AT.getTime() + CHECKOUT_DEDUPE_WINDOW_S * 1000) },
      { ...base, tenantSlug: "other-plumbing" },
      { ...base, price: "price_1TESTother" },
      { ...base, returnUrl: "http://localhost:3000/account" },
      { ...base, scope: "cs_test_lastPlan" },
    ];
    for (const v of variants) expect(checkoutIdempotencyKey(v)).not.toBe(key);
  });
});

describe("createCheckoutSession with dedupeScope", () => {
  const createdBody = (req: Req) =>
    req.method === "POST" ? json({ id: "cs_test_made1", object: "checkout.session", livemode: false, mode: "subscription", url: "https://checkout.stripe.com/c/pay/cs_test_made1", client_reference_id: SLUG }) : json({}, 404);

  it("sends the derived key when a scope is given, and a fresh one otherwise", async () => {
    const h = harness(createdBody);
    await h.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN, dedupeScope: "none" });
    await h.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });
    expect(h.requests.map((r) => r.headers.get("idempotency-key"))).toEqual([
      checkoutIdempotencyKey({ tenantSlug: SLUG, tier: "foundation", price: PRICE, returnUrl: RETURN, scope: "none", at: AT }),
      "idem-random",
    ]);
  });

  it("reuses the derived key on a retry after a 409 (a concurrent request on the same key)", async () => {
    let n = 0;
    const h = harness((req) => {
      n += 1;
      return n === 1 ? json({ error: { type: "idempotency_error", code: "idempotency_key_in_use" } }, 409) : createdBody(req);
    });
    const result = await h.billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN, dedupeScope: "none" });
    expect(result.sessionId).toBe("cs_test_made1");
    const keys = h.requests.map((r) => r.headers.get("idempotency-key"));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });
});

describe("checkoutReceiptFacts", () => {
  const subscription = (overrides: Record<string, unknown> = {}) => ({
    id: SUB,
    object: "subscription",
    livemode: false,
    status: "active",
    cancel_at: null,
    cancel_at_period_end: false,
    pause_collection: null,
    customer: "cus_PRIVATE",
    items: { data: [{ current_period_end: PERIOD_END }] },
    ...overrides,
  });
  const session = (overrides: Record<string, unknown> = {}) => ({
    id: SESSION,
    object: "checkout.session",
    livemode: false,
    status: "complete",
    payment_status: "paid",
    invoice: INVOICE,
    customer_details: { email: "private@example.com", name: "Private Person" },
    subscription: subscription(),
    ...overrides,
  });
  const invoice = (overrides: Record<string, unknown> = {}) => ({
    id: INVOICE,
    object: "invoice",
    livemode: false,
    status: "paid",
    amount_paid: 12345,
    currency: "usd",
    billing_reason: "subscription_create",
    status_transitions: { paid_at: PAID_AT },
    customer_email: "private@example.com",
    lines: { data: [], has_more: false },
    ...overrides,
  });
  const stripe = (s: () => unknown, i: () => unknown, sub: () => unknown = () => subscription()) =>
    harness((req) => {
      if (req.path === `/v1/checkout/sessions/${SESSION}`) return json(s());
      if (req.path === `/v1/invoices/${INVOICE}`) return json(i());
      if (req.path === `/v1/subscriptions/${SUB}`) return json(sub());
      return json({ error: { type: "invalid_request_error", code: "resource_missing" } }, 404);
    });

  it("reads the amount actually paid, the paid time and the next charge, and keeps no customer field", async () => {
    const h = stripe(() => session(), () => invoice());
    const facts = await h.billing.checkoutReceiptFacts(SESSION);
    expect(facts).toEqual({
      sessionId: SESSION,
      live: false,
      invoiceId: INVOICE,
      amountPaidCents: 12345,
      currency: "usd",
      paidAt: new Date(PAID_AT * 1000),
      nextChargeAt: new Date(PERIOD_END * 1000),
    });
    expect(JSON.stringify(facts)).not.toContain("private");
    expect(h.requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /v1/checkout/sessions/${SESSION}`, `GET /v1/invoices/${INVOICE}`]);
    expect(h.requests[0]!.query.getAll("expand[]")).toEqual(["subscription"]);
  });

  it("reads the subscription by id when the expand did not come back", async () => {
    const h = stripe(() => session({ subscription: SUB }), () => invoice());
    expect((await h.billing.checkoutReceiptFacts(SESSION)).nextChargeAt).toEqual(new Date(PERIOD_END * 1000));
    expect(h.requests.map((r) => r.path)).toContain(`/v1/subscriptions/${SUB}`);
  });

  it("names no next charge for a paused, cancel-scheduled or canceled subscription", async () => {
    for (const sub of [subscription({ pause_collection: { behavior: "void" } }), subscription({ cancel_at_period_end: true }), subscription({ status: "canceled" })]) {
      const h = stripe(() => session({ subscription: sub }), () => invoice());
      expect((await h.billing.checkoutReceiptFacts(SESSION)).nextChargeAt).toBeNull();
    }
  });

  it("refuses a checkout that is not complete and paid, or names no invoice, before reading one", async () => {
    for (const [s, code] of [
      [session({ status: "open", payment_status: "unpaid" }), "not_paid"],
      [session({ invoice: null }), "no_invoice"],
    ] as const) {
      const h = stripe(() => s, () => invoice());
      const err = await caught(h.billing.checkoutReceiptFacts(SESSION));
      expect(err.code).toBe(code);
      expect(h.requests).toHaveLength(1);
    }
  });

  it("refuses an invoice that is not paid, or answers that disagree on mode", async () => {
    for (const [s, i] of [
      [session(), invoice({ status: "open" })],
      [session(), invoice({ livemode: true })],
      [session({ subscription: subscription({ livemode: true }) }), invoice()],
    ] as const) {
      const err = await caught(stripe(() => s, () => i).billing.checkoutReceiptFacts(SESSION));
      expect(err.kind).toBe("malformed_response");
    }
  });

  it("a live session while live billing is off is refused before any request", async () => {
    const h = stripe(() => session(), () => invoice());
    const err = await caught(h.billing.checkoutReceiptFacts("cs_live_r1receipt"));
    expect(err.kind).toBe("live_disabled");
    expect(h.requests).toEqual([]);
  });
});
