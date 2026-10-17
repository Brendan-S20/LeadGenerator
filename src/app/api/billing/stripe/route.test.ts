import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { stripeSignatureHeader } from "@/lib/providers/billing";
import { emptySubscription, loadSubscription, saveSubscription } from "@/app/_lib/billing/store";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { POST } from "./route";

/**
 * The signed Stripe webhook route end to end (ADR-0031, issue #25): signed
 * payloads with a fixed test secret, a scripted `fetch` standing in for
 * Stripe's API (no request leaves the process), and the real handler and
 * store, so each test reads the subscription record the account page reads.
 *
 * Required by #25: a bad Stripe signature is refused, and a good signed
 * checkout.session.completed moves a subscription to active in test mode.
 */

const SECRET = "whsec_test_route_fixed_secret";
const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const PRICE = "price_1TESTfoundation149";
const SLUG = "acme-hvac";
const SESSION = "cs_test_route1session";
const SUB = "sub_1TESTroute";
const ENV_KEYS = ["NORTHLIGHT_SUBSCRIPTIONS_DIR", "STRIPE_WEBHOOK_SECRET", "STRIPE_SECRET_KEY", "STRIPE_PRICE_FOUNDATION", "BILLING_LIVE_ENABLED"] as const;

let dir: string;
let calls: string[];
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

useStoreBackend();

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Stripe's API, scripted: the session list behind a subscription, and the one paid invoice. */
function scriptedStripe(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = new URL(String(input));
  calls.push(`${(init?.method ?? "GET").toUpperCase()} ${url.pathname}`);
  if (url.hostname !== "api.stripe.com") throw new Error(`unexpected host ${url.hostname}`);
  if (url.pathname === "/v1/checkout/sessions" && url.searchParams.get("subscription") === SUB) {
    return json({ object: "list", data: [{ id: SESSION, object: "checkout.session", livemode: false, client_reference_id: SLUG }], has_more: false });
  }
  if (url.pathname === "/v1/invoices/in_1TESTrenewal") return json(PAID_INVOICE);
  return json({ error: { type: "invalid_request_error", code: "resource_missing" } }, 404);
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

const PAID_INVOICE = {
  id: "in_1TESTrenewal",
  object: "invoice",
  livemode: false,
  status: "paid",
  amount_paid: 14900,
  currency: "usd",
  billing_reason: "subscription_cycle",
  status_transitions: { paid_at: 1_760_000_000 },
  parent: { subscription_details: { subscription: SUB } },
  lines: { data: [{ parent: { type: "subscription_item_details" }, pricing: { price_details: { price: PRICE } } }], has_more: false },
};

function stripeEvent(id: string, type: string, object: Record<string, unknown>, created = nowSeconds()) {
  return { id, object: "event", type, livemode: false, created, data: { object } };
}

const checkoutCompleted = (id = "evt_test_checkout") =>
  stripeEvent(id, "checkout.session.completed", {
    id: SESSION,
    object: "checkout.session",
    livemode: false,
    mode: "subscription",
    status: "complete",
    payment_status: "paid",
    client_reference_id: SLUG,
    metadata: { slug: SLUG, tier: "foundation" },
    subscription: SUB,
  });

const paymentFailed = (id = "evt_test_failed") =>
  stripeEvent(id, "invoice.payment_failed", {
    id: "in_1TESTfailed",
    object: "invoice",
    livemode: false,
    parent: { subscription_details: { subscription: SUB, metadata: { slug: SLUG, tier: "foundation" } } },
  });

const subscriptionDeleted = (id = "evt_test_deleted") =>
  stripeEvent(id, "customer.subscription.deleted", {
    id: SUB,
    object: "subscription",
    livemode: false,
    status: "canceled",
    ended_at: nowSeconds() - 5,
    canceled_at: nowSeconds() - 5,
    metadata: { slug: SLUG, tier: "foundation" },
  });

const invoicePaid = (id = "evt_test_paid") => stripeEvent(id, "invoice.paid", { id: "in_1TESTrenewal", object: "invoice", livemode: false });

function request(body: string, signature: string | null): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== null) headers["stripe-signature"] = signature;
  return new NextRequest(new URL("https://customerready.app/api/billing/stripe"), { method: "POST", headers, body });
}

/** A delivery as Stripe would make it: the body, signed now with the endpoint's secret. */
function delivery(event: unknown, secret = SECRET): NextRequest {
  const body = JSON.stringify(event);
  return request(body, stripeSignatureHeader(body, secret, nowSeconds()));
}

async function deliver(event: unknown): Promise<number> {
  return (await POST(delivery(event))).status;
}

beforeEach(async () => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  dir = mkdtempSync(join(tmpdir(), "northlight-stripe-route-"));
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = dir;
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.STRIPE_SECRET_KEY = TEST_KEY;
  process.env.STRIPE_PRICE_FOUNDATION = PRICE;
  delete process.env.BILLING_LIVE_ENABLED;
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => scriptedStripe(input, init)));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await ensureTenant(SLUG);
  await saveSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: "owner@acme.test", claimedAt: "2026-10-01T00:00:00.000Z" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("POST /api/billing/stripe: verification fails closed", () => {
  it("a bad Stripe signature is refused 400 with no body, and the subscription does not move", async () => {
    const before = await loadSubscription(SLUG);
    const body = JSON.stringify(checkoutCompleted());
    const bad = [
      request(body, null),
      request(body, ""),
      request(body, "t=abc,v1=zz"),
      request(body, stripeSignatureHeader(body, "whsec_test_not_the_endpoint_secret", nowSeconds())),
      request(body.replace("foundation", "growth"), stripeSignatureHeader(body, SECRET, nowSeconds())),
      request(body, stripeSignatureHeader(body, SECRET, nowSeconds() - 301)),
    ];
    for (const req of bad) {
      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("");
    }
    expect(await loadSubscription(SLUG)).toEqual(before);
    expect(calls).toEqual([]);
  });

  it("no STRIPE_WEBHOOK_SECRET in the environment refuses even a correctly signed delivery", async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    const res = await POST(delivery(checkoutCompleted()));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("");
    expect((await loadSubscription(SLUG)).state).toBe("claimed");
  });

  it("a live-mode event is refused 400 while BILLING_LIVE_ENABLED is off", async () => {
    const live = { ...checkoutCompleted(), livemode: true, data: { object: { ...checkoutCompleted().data.object, id: "cs_live_route1", livemode: true } } };
    const res = await POST(delivery(live));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("");
    expect((await loadSubscription(SLUG)).state).toBe("claimed");
  });

  it("a signed body that is not a Stripe event is refused 400", async () => {
    const body = "not json";
    expect((await POST(request(body, stripeSignatureHeader(body, SECRET, nowSeconds())))).status).toBe(400);
  });
});

describe("POST /api/billing/stripe: the state machine moves", () => {
  it("a good signed checkout.session.completed moves a claimed subscription to active, in test mode", async () => {
    const res = await POST(delivery(checkoutCompleted()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });

    const record = await loadSubscription(SLUG);
    expect(record.state).toBe("active");
    expect(record.tier).toBe("foundation");
    expect(record.activeSessionId).toBe(SESSION);
    expect(record.live).toBe(false);
    expect(record.processedEventKeys).toContain("stripe_event:evt_test_checkout");
    expect(record.receipts).toHaveLength(1);
    // The checkout carries everything: no read was needed.
    expect(calls).toEqual([]);
  });

  it("the full path: claimed, active, past_due, active again on a paid invoice, then canceled", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    expect((await loadSubscription(SLUG)).state).toBe("active");

    expect(await deliver(paymentFailed())).toBe(200);
    expect((await loadSubscription(SLUG)).state).toBe("past_due");

    expect(await deliver(invoicePaid())).toBe(200);
    const recovered = await loadSubscription(SLUG);
    expect(recovered.state).toBe("active");
    expect(recovered.receipts.map((r) => r.type)).toEqual(["checkout.completed", "invoice.paid"]);

    expect(await deliver(paymentFailed("evt_test_failed_2"))).toBe(200);
    expect((await loadSubscription(SLUG)).state).toBe("past_due");

    expect(await deliver(subscriptionDeleted())).toBe(200);
    const ended = await loadSubscription(SLUG);
    expect(ended.state).toBe("canceled");
    expect(ended.canceledAt).not.toBeNull();
    expect(calls).toEqual(["GET /v1/checkout/sessions", "GET /v1/invoices/in_1TESTrenewal", "GET /v1/checkout/sessions", "GET /v1/checkout/sessions", "GET /v1/checkout/sessions"]);
  });

  it("a replay changes nothing: the identical delivery, and the same event id re-signed later", async () => {
    const event = checkoutCompleted();
    expect(await deliver(event)).toBe(200);
    const once = await loadSubscription(SLUG);

    expect(await deliver(event)).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(once);

    // Stripe re-signs each retry with a new timestamp: still the same event.
    expect(await deliver({ ...event, created: event.created + 30 })).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(once);

    // After a cancel, a replayed checkout does not reactivate the plan.
    expect(await deliver(subscriptionDeleted())).toBe(200);
    const canceled = await loadSubscription(SLUG);
    expect(canceled.state).toBe("canceled");
    expect(await deliver(event)).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(canceled);
  });

  it("an event the state machine refuses answers 200 and changes nothing (a failed payment before any checkout)", async () => {
    const before = await loadSubscription(SLUG);
    expect(await deliver(paymentFailed())).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(before);
  });

  it("an unknown event type answers 200 and does nothing, with no read", async () => {
    const before = await loadSubscription(SLUG);
    expect(await deliver(stripeEvent("evt_test_other", "customer.updated", { id: "cus_1", object: "customer", livemode: false }))).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(before);
    expect(calls).toEqual([]);
  });

  it("a Stripe read that fails answers 500 with no body, so Stripe retries; nothing moves", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { type: "api_error" } }, 500)));
    const res = await POST(delivery(subscriptionDeleted()));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("");
    expect((await loadSubscription(SLUG)).state).toBe("active");
  });
});
