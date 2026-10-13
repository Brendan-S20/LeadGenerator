/**
 * Sprint hh wave C: the Stripe adapter's checkout status read and its
 * `invoice.paid` mapping, against a scripted `fetch`. Pins the gate on both
 * (key, live id, live answer), that the webhook body contributes nothing but
 * its type and invoice id, the exact reads, the price-to-tier map (null when
 * unmapped, ambiguous or cut short), and that no customer detail reaches the
 * event, a log line or an error.
 */

import { describe, expect, it } from "vitest";
import { tierById } from "./tiers";
import { isBillingError, type BillingError } from "./errors";
import type { BillingLogRecord } from "./log";
import { stripeBillingProvider, type StripeBillingOptions } from "./stripe";
import { billingReasonOf, StripeInvoiceBody, subscriptionPriceOf, tenantSlugOf, tierOfPrice } from "./stripe-invoice";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const LIVE_KEY = "sk_live_51FAKEliveKeyNeverReal0123456789";
const SESSION = "cs_test_a1B2c3D4";
const LIVE_SESSION = "cs_live_a1B2c3D4";
const SUB = "sub_1TESTsubscription";
const INVOICE = "in_1TESTinvoice";
const PAID_AT = Math.floor(new Date("2026-10-27T12:00:04.000Z").getTime() / 1000);
const PRICES = { STRIPE_PRICE_FOUNDATION: "price_F", STRIPE_PRICE_GROWTH: "price_G", STRIPE_PRICE_COMMAND: "price_C" };
const GROWTH_CENTS = tierById("growth").priceUsd * 100;

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function subscriptionLine(price: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "il_1",
    object: "line_item",
    amount: GROWTH_CENTS,
    description: `1 x Growth (at $${tierById("growth").priceUsd}.00 / month)`,
    parent: { type: "subscription_item_details", subscription_item_details: { subscription: SUB, subscription_item: "si_1", proration: false } },
    pricing: { type: "price_details", price_details: { price, product: "prod_1" }, unit_amount_decimal: String(GROWTH_CENTS) },
    ...overrides,
  };
}

function invoice(overrides: Record<string, unknown> = {}) {
  return {
    id: INVOICE,
    object: "invoice",
    livemode: false,
    status: "paid",
    amount_paid: GROWTH_CENTS,
    amount_due: GROWTH_CENTS,
    currency: "usd",
    billing_reason: "subscription_cycle",
    customer: "cus_PRIVATE",
    customer_email: "owner@private.example",
    customer_name: "Owner Name",
    status_transitions: { finalized_at: PAID_AT - 60, paid_at: PAID_AT, voided_at: null, marked_uncollectible_at: null },
    parent: { type: "subscription_details", subscription_details: { subscription: SUB, metadata: {} } },
    lines: { object: "list", data: [subscriptionLine("price_G")], has_more: false },
    ...overrides,
  };
}

function checkoutSession(overrides: Record<string, unknown> = {}) {
  return { id: SESSION, object: "checkout.session", livemode: false, status: "complete", client_reference_id: "acme-hvac", customer_details: { email: "owner@private.example" }, ...overrides };
}

/** The webhook body. Deliberately full of lies: only `type` and `data.object.id` may be read. */
function webhook(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt_1",
    object: "event",
    type: "invoice.paid",
    livemode: false,
    data: { object: invoice({ amount_paid: 1, currency: "eur", status_transitions: { paid_at: 1 }, customer_email: "forged@example.com" }) },
    ...overrides,
  };
}

type Handler = (req: Req) => Response;

function stripeWorld(reads: { invoice?: unknown; sessions?: unknown[]; status?: unknown } = {}): Handler {
  return (req) => {
    if (req.path === `/v1/invoices/${INVOICE}`) return json(reads.invoice ?? invoice());
    if (req.path === "/v1/checkout/sessions") return json({ object: "list", data: reads.sessions ?? [checkoutSession()], has_more: false });
    if (req.path.startsWith("/v1/checkout/sessions/")) return json(reads.status ?? checkoutSession({ id: decodeURIComponent(req.path.split("/").pop() ?? "") }));
    return json({ error: { code: "resource_missing" } }, 404);
  };
}

function harness(handler: Handler, options: Partial<StripeBillingOptions> = {}) {
  const requests: Req[] = [];
  const logs: BillingLogRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, query: url.searchParams });
    return handler(requests[requests.length - 1]!);
  }) as typeof fetch;
  const billing = stripeBillingProvider({
    env: { STRIPE_SECRET_KEY: TEST_KEY, ...PRICES },
    fetchImpl,
    logger: (r) => logs.push(r),
    sleep: async () => undefined,
    random: () => 0.5,
    ...options,
  });
  return { billing, requests, logs };
}

async function refusal(run: () => Promise<unknown>): Promise<BillingError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(isBillingError(error)).toBe(true);
  return error as BillingError;
}

describe("checkoutSessionStatus", () => {
  it("one GET of the session, no expand, no write; answers open, complete or expired", async () => {
    for (const status of ["open", "complete", "expired"] as const) {
      const { billing, requests } = harness(stripeWorld({ status: checkoutSession({ status }) }));
      expect(await billing.checkoutSessionStatus(SESSION)).toBe(status);
      expect(requests.map((r) => `${r.method} ${r.path}?${r.query.toString()}`)).toEqual([`GET /v1/checkout/sessions/${SESSION}?`]);
    }
  });

  it("a null or unknown status, or an answer for another session, is malformed_response, never a guess", async () => {
    for (const status of [checkoutSession({ status: null }), checkoutSession({ status: "processing" }), checkoutSession({ id: "cs_test_other" })]) {
      const { billing } = harness(stripeWorld({ status }));
      expect((await refusal(() => billing.checkoutSessionStatus(SESSION))).kind).toBe("malformed_response");
    }
  });

  it("the gate: no key, a live key without BILLING_LIVE_ENABLED, or a live session id refuse before any request", async () => {
    const cases: Array<[Partial<StripeBillingOptions>, string, string]> = [
      [{ env: {} }, SESSION, "not_configured"],
      [{ env: { STRIPE_SECRET_KEY: LIVE_KEY } }, SESSION, "live_disabled"],
      [{}, LIVE_SESSION, "live_disabled"],
      [{}, "cs_bogus", "invalid_request"],
    ];
    for (const [options, id, kind] of cases) {
      const { billing, requests } = harness(stripeWorld(), options);
      expect((await refusal(() => billing.checkoutSessionStatus(id))).kind).toBe(kind);
      expect(requests).toEqual([]);
    }
  });

  it("a live-mode answer under a test key is live_disabled; with the flag on it is read", async () => {
    const live = checkoutSession({ id: LIVE_SESSION, livemode: true, status: "open" });
    const off = harness(stripeWorld({ status: checkoutSession({ livemode: true }) }));
    expect((await refusal(() => off.billing.checkoutSessionStatus(SESSION))).kind).toBe("live_disabled");
    const on = harness(stripeWorld({ status: live }), { env: { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: "true" } });
    expect(await on.billing.checkoutSessionStatus(LIVE_SESSION)).toBe("open");
  });

  it("a session Stripe does not know is unknown_session", async () => {
    const { billing } = harness(() => json({ error: { code: "resource_missing" } }, 404));
    expect((await refusal(() => billing.checkoutSessionStatus(SESSION))).kind).toBe("unknown_session");
  });
});

describe("invoicePaidEvent: Stripe's invoice.paid mapped to ours", () => {
  it("reads the invoice by id and the session by subscription, and takes every field from those reads, none from the body", async () => {
    const { billing, requests } = harness(stripeWorld());
    const event = await billing.invoicePaidEvent(webhook());
    expect(event).toEqual({
      type: "invoice.paid",
      sessionId: SESSION,
      tenantSlug: "acme-hvac",
      invoiceId: INVOICE,
      amountPaidCents: GROWTH_CENTS,
      currency: "usd",
      tier: "growth",
      billingReason: "subscription_cycle",
      occurredAt: new Date(PAID_AT * 1000),
      test: true,
    });
    expect(requests.map((r) => `${r.method} ${r.path}?${r.query.toString()}`)).toEqual([
      `GET /v1/invoices/${INVOICE}?`,
      `GET /v1/checkout/sessions?subscription=${SUB}&limit=1`,
    ]);
    expect(JSON.stringify(event)).not.toMatch(/private|Owner Name|forged|cus_/);
  });

  it("the tier is the invoice's own price's: another tier's price maps to that tier, an unmapped, ambiguous or partial line list is null", async () => {
    const tierFor = async (inv: unknown, env: Record<string, string> = PRICES) => {
      const { billing } = harness(stripeWorld({ invoice: inv }), { env: { STRIPE_SECRET_KEY: TEST_KEY, ...env } });
      return (await billing.invoicePaidEvent(webhook())).tier;
    };
    expect(await tierFor(invoice({ lines: { data: [subscriptionLine("price_C")], has_more: false } }))).toBe("command");
    expect(await tierFor(invoice({ lines: { data: [subscriptionLine("price_UNKNOWN")], has_more: false } }))).toBeNull();
    expect(await tierFor(invoice({ lines: { data: [subscriptionLine("price_G"), subscriptionLine("price_C")], has_more: false } }))).toBeNull();
    expect(await tierFor(invoice({ lines: { data: [subscriptionLine("price_G")], has_more: true } }))).toBeNull();
    expect(await tierFor(invoice({ lines: { data: [], has_more: false } }))).toBeNull();
    expect(await tierFor(invoice(), { STRIPE_PRICE_GROWTH: "price_G", STRIPE_PRICE_COMMAND: "price_G" })).toBeNull();
    expect(await tierFor(invoice(), {})).toBeNull();
    // A proration line's price is not the plan's: only subscription item lines count.
    const proration = subscriptionLine("price_C", { parent: { type: "invoice_item_details", invoice_item_details: { proration: true } } });
    expect(await tierFor(invoice({ lines: { data: [subscriptionLine("price_G"), proration], has_more: false } }))).toBe("growth");
  });

  it("billing_reason folds to subscription_create, subscription_cycle or other", async () => {
    for (const [reason, want] of [["subscription_create", "subscription_create"], ["subscription_cycle", "subscription_cycle"], ["subscription_update", "other"], [null, "other"]] as const) {
      const { billing } = harness(stripeWorld({ invoice: invoice({ billing_reason: reason }) }));
      expect((await billing.invoicePaidEvent(webhook())).billingReason).toBe(want);
    }
  });

  it("a body that is not an invoice.paid event with an invoice id is invalid_request before any request", async () => {
    for (const body of [null, "invoice.paid", webhook({ type: "invoice.payment_failed" }), webhook({ data: { object: { id: "cs_test_1" } } }), { type: "invoice.paid" }]) {
      const { billing, requests } = harness(stripeWorld());
      expect((await refusal(() => billing.invoicePaidEvent(body))).kind).toBe("invalid_request");
      expect(requests).toEqual([]);
    }
  });

  it("the gate: no key or a live key without the flag refuses before any request; a live-mode body refuses before any request too", async () => {
    for (const [options, body, kind] of [
      [{ env: {} }, webhook(), "not_configured"],
      [{ env: { STRIPE_SECRET_KEY: LIVE_KEY } }, webhook(), "live_disabled"],
      [{}, webhook({ livemode: true }), "live_disabled"],
    ] as const) {
      const { billing, requests } = harness(stripeWorld(), options);
      expect((await refusal(() => billing.invoicePaidEvent(body))).kind).toBe(kind);
      expect(requests).toEqual([]);
    }
  });

  it("a live invoice or session under a test key is live_disabled even when the body says test; a mode mismatch is malformed", async () => {
    const liveInvoice = harness(stripeWorld({ invoice: invoice({ livemode: true }) }));
    expect((await refusal(() => liveInvoice.billing.invoicePaidEvent(webhook()))).kind).toBe("live_disabled");
    expect(liveInvoice.requests).toHaveLength(1);
    const liveSession = harness(stripeWorld({ sessions: [checkoutSession({ livemode: true })] }));
    expect((await refusal(() => liveSession.billing.invoicePaidEvent(webhook()))).kind).toBe("live_disabled");
    const on = { env: { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: "true", ...PRICES } };
    const mismatch = harness(stripeWorld({ invoice: invoice({ livemode: true }) }), on);
    expect((await refusal(() => mismatch.billing.invoicePaidEvent(webhook()))).kind).toBe("malformed_response");
    const live = harness(stripeWorld({ invoice: invoice({ livemode: true }), sessions: [checkoutSession({ id: LIVE_SESSION, livemode: true })] }), on);
    const event = await live.billing.invoicePaidEvent(webhook({ livemode: true }));
    expect(event).toMatchObject({ test: false, sessionId: LIVE_SESSION, tier: "growth" });
  });

  it("an invoice Stripe does not report paid, or that no subscription generated, makes no event and no session read", async () => {
    for (const status of ["open", "void", "draft", "uncollectible", null]) {
      const { billing, requests } = harness(stripeWorld({ invoice: invoice({ status }) }));
      expect((await refusal(() => billing.invoicePaidEvent(webhook()))).kind).toBe("invalid_request");
      expect(requests).toHaveLength(1);
    }
    for (const parent of [null, { type: "quote_details", quote_details: { quote: "qt_1" } }]) {
      const { billing, requests } = harness(stripeWorld({ invoice: invoice({ parent }) }));
      const error = await refusal(() => billing.invoicePaidEvent(webhook()));
      expect([error.kind, error.code]).toEqual(["invalid_request", "no_subscription"]);
      expect(requests).toHaveLength(1);
    }
  });

  it("a paid invoice with no paid time, or an answer for another invoice, is malformed_response", async () => {
    for (const inv of [invoice({ status_transitions: { paid_at: null } }), invoice({ id: "in_other" })]) {
      const { billing } = harness(stripeWorld({ invoice: inv }));
      expect((await refusal(() => billing.invoicePaidEvent(webhook()))).kind).toBe("malformed_response");
    }
  });

  it("no session of ours behind the subscription, or one naming no tenant slug, is unknown_session", async () => {
    for (const sessions of [[], [checkoutSession({ client_reference_id: null })], [checkoutSession({ client_reference_id: "Owner Name <owner@private.example>" })]]) {
      const { billing } = harness(stripeWorld({ sessions }));
      const error = await refusal(() => billing.invoicePaidEvent(webhook()));
      expect(error.kind).toBe("unknown_session");
      expect(error.message).not.toMatch(/private|Owner/);
    }
  });

  it("the invoice read is retried on 5xx; no key, customer detail or invoice body reaches a log line", async () => {
    let calls = 0;
    const world = stripeWorld();
    const { billing, logs } = harness((req) => (req.path === `/v1/invoices/${INVOICE}` && (calls += 1) === 1 ? json({ error: { code: "api_error", message: "owner@private.example" } }, 500) : world(req)));
    expect((await billing.invoicePaidEvent(webhook())).amountPaidCents).toBe(GROWTH_CENTS);
    expect(logs.map((l) => `${l.event}:${l.op}`)).toEqual(["billing.retry:retrieveInvoice", "billing.ok:retrieveInvoice", "billing.ok:findCheckoutSession"]);
    expect(JSON.stringify(logs)).not.toMatch(/sk_test|private|Owner|cus_/);
    expect(JSON.stringify(logs)).not.toContain(String(GROWTH_CENTS));
  });
});

describe("the pure pieces", () => {
  it("tierOfPrice: exact match on one variable only", () => {
    expect(tierOfPrice("price_G", PRICES)).toBe("growth");
    expect(tierOfPrice("price_G ", PRICES)).toBeNull();
    expect(tierOfPrice(null, PRICES)).toBeNull();
    expect(tierOfPrice("price_G", { STRIPE_PRICE_GROWTH: " price_G " })).toBe("growth");
    expect(tierOfPrice("", { STRIPE_PRICE_GROWTH: "" })).toBeNull();
  });

  it("subscriptionPriceOf accepts an expanded price object; billingReasonOf and tenantSlugOf are strict", () => {
    const parsed = StripeInvoiceBody.parse(invoice({ lines: { data: [subscriptionLine("price_G", { pricing: { price_details: { price: { id: "price_G", unit_amount: GROWTH_CENTS } } } })], has_more: false } }));
    expect(subscriptionPriceOf(parsed)).toBe("price_G");
    expect(billingReasonOf(undefined)).toBe("other");
    expect(tenantSlugOf("acme-hvac")).toBe("acme-hvac");
    expect(tenantSlugOf("ACME")).toBeNull();
    expect(tenantSlugOf(undefined)).toBeNull();
  });

  it("the parsed invoice keeps no customer field", () => {
    const parsed = StripeInvoiceBody.parse(invoice());
    expect(JSON.stringify(parsed)).not.toMatch(/private|Owner Name|cus_PRIVATE/);
  });
});
