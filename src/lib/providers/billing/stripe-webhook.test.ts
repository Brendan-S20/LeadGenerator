/**
 * `receiveWebhook` against signed payloads and a scripted `fetch` (ADR-0031).
 * Fixed secrets and bodies; nothing leaves the process. Pins: every
 * verification problem refuses before a read and before the handler; a live
 * event refuses while BILLING_LIVE_ENABLED is off; an unknown type is ignored
 * without a read; each of the four types maps to our event with the fields
 * named in `./stripe-webhook.ts`, `occurredAt` fixed by the event, and
 * Stripe's event id carried; the session behind a subscription comes from
 * Stripe's own list read.
 */

import { describe, expect, it } from "vitest";
import type { BillingEvent } from "./events";
import { isBillingError } from "./errors";
import type { BillingLogRecord } from "./log";
import { stripeBillingProvider, type StripeBillingOptions } from "./stripe";
import { stripeSignatureHeader } from "./webhook-signature";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const SECRET = "whsec_test_fixed_webhook_secret";
const PRICE = "price_1TESTfoundation149";
const SESSION = "cs_test_hook1session";
const SUB = "sub_1TESThook";
const SLUG = "woodward-plumbing";
const CREATED = 1_760_000_000;
const NOW = new Date((CREATED + 5) * 1000);

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function stripeEvent(type: string, object: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return { id: "evt_test_hook1", object: "event", api_version: "2026-08-26.dahlia", type, livemode: false, created: CREATED, data: { object }, ...overrides };
}

const completedSession = (overrides: Record<string, unknown> = {}) => ({
  id: SESSION,
  object: "checkout.session",
  livemode: false,
  mode: "subscription",
  status: "complete",
  payment_status: "paid",
  client_reference_id: SLUG,
  metadata: { slug: SLUG, tier: "foundation" },
  customer_details: { email: "owner@private.example", name: "Owner Name" },
  subscription: SUB,
  ...overrides,
});

const deletedSubscription = (overrides: Record<string, unknown> = {}) => ({
  id: SUB,
  object: "subscription",
  livemode: false,
  status: "canceled",
  ended_at: CREATED - 60,
  canceled_at: CREATED - 60,
  metadata: { slug: SLUG, tier: "foundation" },
  items: { object: "list", data: [{ id: "si_1", price: { id: PRICE } }], has_more: false },
  ...overrides,
});

const failedInvoice = (overrides: Record<string, unknown> = {}) => ({
  id: "in_1TESTfailed",
  object: "invoice",
  livemode: false,
  status: "open",
  customer_email: "owner@private.example",
  parent: { type: "subscription_details", subscription_details: { subscription: SUB, metadata: { slug: SLUG, tier: "foundation" } } },
  lines: { object: "list", data: [{ parent: { type: "subscription_item_details" }, pricing: { price_details: { price: PRICE } } }], has_more: false },
  ...overrides,
});

const sessionList = (data: unknown[] = [{ id: SESSION, object: "checkout.session", livemode: false, client_reference_id: SLUG }]) => json({ object: "list", data, has_more: false });

const lineItems = (prices: string[] = [PRICE]) => json({ object: "list", data: prices.map((price, i) => ({ id: `li_${i}`, object: "item", price: { id: price } })), has_more: false });

/** Stripe's API, scripted: a completed checkout's line items, else the session list behind a subscription. */
const defaultHandler = (req: Req) => (req.path.endsWith("/line_items") ? lineItems() : sessionList());

function stripe(handler: (req: Req) => Response = defaultHandler, options: Partial<StripeBillingOptions> = {}) {
  const requests: Req[] = [];
  const logs: BillingLogRecord[] = [];
  const delivered: BillingEvent[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, query: url.searchParams };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const billing = stripeBillingProvider({
    env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_PRICE_FOUNDATION: PRICE },
    fetchImpl,
    logger: (r) => logs.push(r),
    sleep: async () => {},
    random: () => 0.5,
    now: () => NOW,
    ...options,
  });
  billing.onEvent((event) => void delivered.push(event));
  return { billing, requests, logs, delivered };
}

function signed(body: unknown, opts: { secret?: string; t?: number } = {}) {
  const rawBody = typeof body === "string" ? body : JSON.stringify(body);
  return { rawBody, signature: stripeSignatureHeader(rawBody, opts.secret ?? SECRET, opts.t ?? CREATED) };
}

describe("receiveWebhook: verification and the gate", () => {
  it("a bad signature is refused before any read and before the handler", async () => {
    const { billing, requests, delivered } = stripe();
    const good = signed(stripeEvent("checkout.session.completed", completedSession()));
    const cases = [
      { ...good, signature: null },
      { ...good, signature: "garbage" },
      { ...good, signature: stripeSignatureHeader(good.rawBody, "whsec_test_wrong", CREATED) },
      { ...good, rawBody: good.rawBody.replace(SLUG, "someone-else") },
      signed(stripeEvent("checkout.session.completed", completedSession()), { t: CREATED - 400 }),
    ];
    for (const delivery of cases) expect((await billing.receiveWebhook(delivery)).outcome).toBe("refused");
    expect(requests).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("no STRIPE_WEBHOOK_SECRET refuses every delivery", async () => {
    const { billing, delivered } = stripe(undefined, { env: { STRIPE_SECRET_KEY: TEST_KEY } });
    expect(await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession())))).toEqual({ outcome: "refused", reason: "no_secret" });
    expect(delivered).toEqual([]);
  });

  it("a signed body that is not a Stripe event is refused", async () => {
    const { billing, delivered } = stripe();
    for (const body of ["not json", "[]", JSON.stringify({ type: "checkout.session.completed" }), JSON.stringify(stripeEvent("x", {}, { id: "nope" }))]) {
      expect((await billing.receiveWebhook(signed(body))).outcome, body).toBe("refused");
    }
    expect(delivered).toEqual([]);
  });

  it("a live-mode event is refused while BILLING_LIVE_ENABLED is off, even signed and under a test key", async () => {
    const { billing, requests, delivered } = stripe();
    const live = stripeEvent("checkout.session.completed", completedSession({ id: "cs_live_x1", livemode: true }), { livemode: true });
    expect(await billing.receiveWebhook(signed(live))).toEqual({ outcome: "refused", reason: "live_disabled" });
    expect(requests).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("an event type this app does not act on is ignored: no read, no handler", async () => {
    const { billing, requests, delivered } = stripe();
    const outcome = await billing.receiveWebhook(signed(stripeEvent("customer.created", { id: "cus_1", object: "customer", livemode: false, email: "x@private.example" })));
    expect(outcome).toEqual({ outcome: "ignored", eventId: "evt_test_hook1", type: "customer.created", reason: "unhandled_type" });
    expect(requests).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("with no handler registered, a mapped event throws not_configured (the route answers 500, Stripe retries)", async () => {
    const billing = stripeBillingProvider({ env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_WEBHOOK_SECRET: SECRET }, now: () => NOW, logger: () => {} });
    await expect(billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession())))).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "not_configured");
  });
});

describe("receiveWebhook: the mapping", () => {
  it("checkout.session.completed is checkout.completed from the signed object, at the event's created time, after one read of its line price", async () => {
    const { billing, requests, delivered } = stripe();
    const outcome = await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession())));
    const expected: BillingEvent = {
      type: "checkout.completed",
      sessionId: SESSION,
      tenantSlug: SLUG,
      tier: "foundation",
      occurredAt: new Date(CREATED * 1000),
      test: true,
      providerEventId: "evt_test_hook1",
      // Issue #55: the session asked for no Terms box.
      termsOfService: null,
    };
    expect(outcome).toEqual({ outcome: "delivered", eventId: "evt_test_hook1", type: "checkout.session.completed", event: expected });
    expect(delivered).toEqual([expected]);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /v1/checkout/sessions/${SESSION}/line_items`]);
    // No customer field rides on the event.
    expect(JSON.stringify(delivered)).not.toContain("private.example");
  });

  it("issue #55: Stripe's consent.terms_of_service rides on the event as accepted, and anything else as null", async () => {
    for (const [consent, expected] of [
      [{ terms_of_service: "accepted", promotions: null }, "accepted"],
      [{ terms_of_service: null }, null],
      [null, null],
      [{ terms_of_service: "something_new" }, null],
    ] as const) {
      const { billing, delivered } = stripe();
      await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession({ consent }))));
      expect(delivered[0], JSON.stringify(consent)).toMatchObject({ type: "checkout.completed", termsOfService: expected });
    }
  });

  it("ADR-0067: the embedded Terms stamp (metadata terms_embedded=accepted) rides as accepted; any other value is null", async () => {
    for (const [stamp, expected] of [["accepted", "accepted"], ["yes", null], [undefined, null]] as const) {
      const { billing, delivered } = stripe();
      const metadata = { slug: SLUG, tier: "foundation", ...(stamp ? { terms_embedded: stamp } : {}) };
      await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession({ metadata, ui_mode: "elements" }))));
      expect(delivered[0], String(stamp)).toMatchObject({ type: "checkout.completed", termsOfService: expected });
    }
  });

  it("the webhook side tier check passes Growth and Command now that they are available (issue #129): with no price set for them, no read, delivered", async () => {
    const { billing, requests, delivered } = stripe();
    for (const tier of ["growth", "command"]) {
      const outcome = await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession({ metadata: { slug: SLUG, tier } }))));
      expect(outcome.outcome, tier).toBe("delivered");
    }
    expect(requests).toEqual([]);
    expect(delivered.map((event) => (event as { tier?: string }).tier)).toEqual(["growth", "command"]);
  });

  it("a session whose line price is not STRIPE_PRICE_FOUNDATION is ignored: another price, two lines, or none", async () => {
    for (const prices of [["price_1OTHERprice"], [PRICE, PRICE], []]) {
      const { billing, delivered } = stripe((req) => (req.path.endsWith("/line_items") ? lineItems(prices) : sessionList()));
      const outcome = await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession())));
      expect(outcome, prices.join(",")).toMatchObject({ outcome: "ignored", reason: "price_mismatch" });
      expect(delivered).toEqual([]);
    }
  });

  it("with STRIPE_PRICE_FOUNDATION unset there is no price to hold the session to: no read, delivered", async () => {
    const { billing, requests, delivered } = stripe(undefined, { env: { STRIPE_SECRET_KEY: TEST_KEY, STRIPE_WEBHOOK_SECRET: SECRET } });
    expect((await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession())))).outcome).toBe("delivered");
    expect(requests).toEqual([]);
    expect(delivered).toHaveLength(1);
  });

  it("an unpaid or non-subscription checkout, or one naming no tenant of ours, is ignored", async () => {
    const { billing, delivered } = stripe();
    for (const [overrides, reason] of [
      [{ payment_status: "unpaid" }, "not_paid"],
      [{ mode: "payment" }, "not_paid"],
      [{ client_reference_id: null, metadata: {} }, "not_ours"],
    ] as const) {
      const outcome = await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession(overrides))));
      expect(outcome).toMatchObject({ outcome: "ignored", reason });
    }
    expect(delivered).toEqual([]);
  });

  it("a checkout of ours with no tier, metadata naming another tenant, or an object in the other mode throws (500, Stripe retries)", async () => {
    const { billing, delivered } = stripe();
    for (const object of [completedSession({ metadata: { slug: SLUG } }), completedSession({ metadata: { slug: "someone-else", tier: "foundation" } }), completedSession({ livemode: true })]) {
      await expect(billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", object)))).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "malformed_response");
    }
    expect(delivered).toEqual([]);
  });

  it("customer.subscription.deleted is subscription.canceled at the subscription's own end, with the session from Stripe's list read", async () => {
    const { billing, requests, delivered } = stripe();
    await billing.receiveWebhook(signed(stripeEvent("customer.subscription.deleted", deletedSubscription())));
    expect(delivered).toEqual([
      { type: "subscription.canceled", sessionId: SESSION, tenantSlug: SLUG, tier: "foundation", occurredAt: new Date((CREATED - 60) * 1000), test: true, providerEventId: "evt_test_hook1" },
    ]);
    expect(requests.map((r) => `${r.method} ${r.path}?${r.query.toString()}`)).toEqual([`GET /v1/checkout/sessions?subscription=${SUB}&limit=1`]);
  });

  it("a deleted subscription with no tier metadata takes the tier of its one item price; none of ours is ignored", async () => {
    const byPrice = stripe();
    await byPrice.billing.receiveWebhook(signed(stripeEvent("customer.subscription.deleted", deletedSubscription({ metadata: {} }))));
    expect(byPrice.delivered[0]).toMatchObject({ type: "subscription.canceled", tier: "foundation" });

    const notOurs = stripe(() => sessionList([]));
    expect(await notOurs.billing.receiveWebhook(signed(stripeEvent("customer.subscription.deleted", deletedSubscription())))).toMatchObject({ outcome: "ignored", reason: "not_ours" });
    expect(notOurs.delivered).toEqual([]);
  });

  it("invoice.payment_failed is payment.failed at the event's created time", async () => {
    const { billing, requests, delivered } = stripe();
    await billing.receiveWebhook(signed(stripeEvent("invoice.payment_failed", failedInvoice())));
    expect(delivered).toEqual([{ type: "payment.failed", sessionId: SESSION, tenantSlug: SLUG, tier: "foundation", occurredAt: new Date(CREATED * 1000), test: true, providerEventId: "evt_test_hook1" }]);
    expect(requests.map((r) => r.path)).toEqual(["/v1/checkout/sessions"]);
  });

  it("a failed invoice no subscription generated is ignored without a read", async () => {
    const { billing, requests, delivered } = stripe();
    expect(await billing.receiveWebhook(signed(stripeEvent("invoice.payment_failed", failedInvoice({ parent: null }))))).toMatchObject({ outcome: "ignored", reason: "no_subscription" });
    expect(requests).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("invoice.paid hands only the envelope on: the invoice and its session are re-read under our key", async () => {
    const paid = {
      id: "in_1TESTpaid",
      object: "invoice",
      livemode: false,
      status: "paid",
      amount_paid: 14900,
      currency: "usd",
      billing_reason: "subscription_cycle",
      status_transitions: { paid_at: CREATED - 10 },
      parent: { subscription_details: { subscription: SUB } },
      lines: { data: [{ parent: { type: "subscription_item_details" }, pricing: { price_details: { price: PRICE } } }], has_more: false },
    };
    const { billing, requests, delivered } = stripe((req) => (req.path === "/v1/invoices/in_1TESTpaid" ? json(paid) : sessionList()));
    // The signed body claims a different amount; it is never read.
    await billing.receiveWebhook(signed(stripeEvent("invoice.paid", { ...paid, amount_paid: 1 })));
    expect(delivered).toEqual([
      {
        type: "invoice.paid",
        sessionId: SESSION,
        tenantSlug: SLUG,
        invoiceId: "in_1TESTpaid",
        amountPaidCents: 14900,
        currency: "usd",
        tier: "foundation",
        billingReason: "subscription_cycle",
        occurredAt: new Date((CREATED - 10) * 1000),
        test: true,
        providerEventId: "evt_test_hook1",
      },
    ]);
    expect(requests.map((r) => r.path)).toEqual(["/v1/invoices/in_1TESTpaid", "/v1/checkout/sessions"]);
  });

  it("a read that fails throws (500, Stripe retries); nothing is delivered", async () => {
    const { billing, delivered } = stripe(() => json({ error: { type: "api_error" } }, 500));
    await expect(billing.receiveWebhook(signed(stripeEvent("customer.subscription.deleted", deletedSubscription())))).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "upstream");
    expect(delivered).toEqual([]);
  });

  it("log lines carry the outcome, the event id and type, never the secret, the key or a body field", async () => {
    const { billing, logs } = stripe();
    await billing.receiveWebhook(signed(stripeEvent("checkout.session.completed", completedSession())));
    await billing.receiveWebhook({ ...signed(stripeEvent("checkout.session.completed", completedSession())), signature: "t=1,v1=00" });
    const text = JSON.stringify(logs);
    expect(logs.filter((l) => l.op === "receiveWebhook").map((l) => [l.webhook, l.reason])).toEqual([
      ["delivered", "applied"],
      ["refused", "no_v1"],
    ]);
    for (const secret of [SECRET, TEST_KEY, "private.example", "Owner Name"]) expect(text).not.toContain(secret);
  });
});
