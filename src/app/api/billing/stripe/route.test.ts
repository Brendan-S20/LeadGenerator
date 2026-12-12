import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { stripeSignatureHeader } from "@/lib/providers/billing";
import { emptySubscription, loadSubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import * as subscriptions from "@/app/_lib/billing/store";
import { storeDb } from "@/app/_lib/data-backend";
import { ensureTenant, TEST_BACKEND, useStoreBackend } from "@/app/_lib/testing/store-backend";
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
const ENV_KEYS = [
  "BILLING_TEST_TIERS_OPEN",
  "NORTHLIGHT_SUBSCRIPTIONS_DIR",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_SECRET_KEY",
  "STRIPE_PRICE_FOUNDATION",
  "STRIPE_PRICE_GROWTH",
  "BILLING_LIVE_ENABLED",
  "OPS_ALERT_TO",
  "NORTHLIGHT_OUTBOX_DIR",
  "PREVIEW_SHARE_SECRET",
  "DATA_BACKEND",
] as const;
/** A stand-in for the support inbox: the real address is spelled only where issue #26's scan allows. */
const OPS_INBOX = "ops@thenorth.example";
const OWNER = "owner@acme.test";

let dir: string;
let calls: string[];
let warn: { mock: { calls: unknown[][] } };

/** The billing log lines ops reads (`console.warn`, one JSON record each). */
const logged = (): Array<{ reason?: string; webhook?: string; sessionId?: string; eventId?: string }> => warn.mock.calls.map((c) => JSON.parse(String(c[0])));
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

useStoreBackend();

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A second purchase for the same tenant: its own session and subscription. */
const DUP_SESSION = "cs_test_route2duplicate";
const DUP_SUB = "sub_1TESTduplicate";

/** The line price each completed checkout sold, by session. */
let linePrices: Record<string, string>;

/** Stripe's API, scripted: the session list behind a subscription, a checkout's line items, and the paid invoices. */
function scriptedStripe(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = new URL(String(input));
  calls.push(`${(init?.method ?? "GET").toUpperCase()} ${url.pathname}`);
  if (url.hostname !== "api.stripe.com") throw new Error(`unexpected host ${url.hostname}`);
  const sub = url.searchParams.get("subscription");
  if (url.pathname === "/v1/checkout/sessions" && (sub === SUB || sub === DUP_SUB)) {
    return json({ object: "list", data: [{ id: sub === SUB ? SESSION : DUP_SESSION, object: "checkout.session", livemode: false, client_reference_id: SLUG }], has_more: false });
  }
  const lines = /^\/v1\/checkout\/sessions\/([A-Za-z0-9_]+)\/line_items$/.exec(url.pathname);
  if (lines) return json({ object: "list", data: [{ id: "li_1", object: "item", price: { id: linePrices[lines[1]!] ?? PRICE } }], has_more: false });
  if (url.pathname === `/v1/checkout/sessions/${LIVE_SESSION}`) return json(liveSessionBody());
  if (url.pathname === `/v1/invoices/${LIVE_INVOICE}`) return json(LIVE_FIRST_INVOICE);
  if (url.pathname === "/v1/invoices/in_1TESTrenewal") return json(PAID_INVOICE);
  if (url.pathname === "/v1/invoices/in_1TESTdupPaid") return json({ ...PAID_INVOICE, id: "in_1TESTdupPaid", parent: { subscription_details: { subscription: DUP_SUB } } });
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

/**
 * Issue #38's live receipt. No live key is used anywhere: the key stays the
 * test one and BILLING_LIVE_ENABLED is set only inside those tests, while the
 * scripted Stripe answers with live-mode objects, which is all the code reads.
 */
const LIVE_SESSION = "cs_live_route1session";
const LIVE_SUB = "sub_1LIVEroute";
const LIVE_INVOICE = "in_1LIVEfirst";
/** 03:30 UTC on Nov 17: still Monday, November 16 in the business's zone (Eastern, no state on file). */
const LIVE_PERIOD_END = Date.UTC(2026, 10, 17, 3, 30) / 1000;
const LIVE_PAID_AT = Date.UTC(2026, 9, 17, 15, 0) / 1000;

const liveSessionBody = () => ({
  id: LIVE_SESSION,
  object: "checkout.session",
  livemode: true,
  status: "complete",
  payment_status: "paid",
  invoice: LIVE_INVOICE,
  customer: "cus_PRIVATE",
  subscription: {
    id: LIVE_SUB,
    object: "subscription",
    livemode: true,
    status: "active",
    cancel_at: null,
    cancel_at_period_end: false,
    pause_collection: null,
    items: { data: [{ current_period_end: LIVE_PERIOD_END }] },
  },
});

/** The amount actually paid differs from the tier's $149 list price, so the receipt can only have read it from Stripe. */
const LIVE_FIRST_INVOICE = {
  ...paidInvoiceBase(),
  id: LIVE_INVOICE,
  livemode: true,
  amount_paid: 12345,
  billing_reason: "subscription_create",
  status_transitions: { paid_at: LIVE_PAID_AT },
  parent: { subscription_details: { subscription: LIVE_SUB } },
};

function paidInvoiceBase() {
  return {
    object: "invoice",
    status: "paid",
    currency: "usd",
    lines: { data: [{ parent: { type: "subscription_item_details" }, pricing: { price_details: { price: PRICE } } }], has_more: false },
  };
}

const liveCheckoutCompleted = (id = "evt_live_checkout") => {
  const event = checkoutCompleted(id, LIVE_SESSION, LIVE_SUB);
  return { ...event, livemode: true, data: { object: { ...event.data.object, livemode: true } } };
};

function stripeEvent(id: string, type: string, object: Record<string, unknown>, created = nowSeconds()) {
  return { id, object: "event", type, livemode: false, created, data: { object } };
}

const checkoutCompleted = (id = "evt_test_checkout", session = SESSION, sub = SUB, tier = "foundation") =>
  stripeEvent(id, "checkout.session.completed", {
    id: session,
    object: "checkout.session",
    livemode: false,
    mode: "subscription",
    status: "complete",
    payment_status: "paid",
    client_reference_id: SLUG,
    metadata: { slug: SLUG, tier },
    subscription: sub,
  });

const paymentFailed = (id = "evt_test_failed", sub = SUB) =>
  stripeEvent(id, "invoice.payment_failed", {
    id: "in_1TESTfailed",
    object: "invoice",
    livemode: false,
    parent: { subscription_details: { subscription: sub, metadata: { slug: SLUG, tier: "foundation" } } },
  });

const subscriptionDeleted = (id = "evt_test_deleted", sub = SUB) =>
  stripeEvent(id, "customer.subscription.deleted", {
    id: sub,
    object: "subscription",
    livemode: false,
    status: "canceled",
    ended_at: nowSeconds() - 5,
    canceled_at: nowSeconds() - 5,
    metadata: { slug: SLUG, tier: "foundation" },
  });

/** Issue #81: a plan switch in Stripe, read from the subscription's one price. */
const GROWTH_PRICE = "price_1TESTgrowth299";
const subscriptionUpdated = (id = "evt_test_updated", price = GROWTH_PRICE) =>
  stripeEvent(id, "customer.subscription.updated", {
    id: SUB,
    object: "subscription",
    livemode: false,
    status: "active",
    cancel_at: null,
    cancel_at_period_end: false,
    canceled_at: null,
    ended_at: null,
    pause_collection: null,
    pending_update: null,
    customer: "cus_PRIVATE",
    metadata: { slug: SLUG, tier: "foundation" },
    items: { object: "list", data: [{ id: "si_1", price: { id: price }, current_period_end: nowSeconds() + 20 * 86_400 }], has_more: false },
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
  // The ops inbox and the files-mode outbox the fake sender writes to (no SMTP here).
  process.env.OPS_ALERT_TO = OPS_INBOX;
  process.env.NORTHLIGHT_OUTBOX_DIR = join(dir, "outbox");
  process.env.PREVIEW_SHARE_SECRET = "route-test-preview-secret-0123456789abcdef";
  // The stores chose their backend at load; this only lets the email
  // selector use the outbox fake on a postgres-backend run too (with no SMTP
  // it returns no sender there, which the 500 tests below cover by other means).
  process.env.DATA_BACKEND = "files";
  calls = [];
  linePrices = {};
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => scriptedStripe(input, init)));
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await ensureTenant(SLUG);
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: OWNER, claimedAt: "2026-10-01T00:00:00.000Z" });
});

interface Sent {
  to: string;
  template: string;
  data: Record<string, unknown>;
}

/** Every email the fake sender wrote, oldest first. */
function outbox(): Sent[] {
  const box = join(dir, "outbox");
  if (!existsSync(box)) return [];
  return readdirSync(box)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(box, f), "utf8")) as Sent & { sentAt: string })
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
}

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
    // The checkout carries everything but its line price, read once to hold it to STRIPE_PRICE_FOUNDATION.
    expect(calls).toEqual([`GET /v1/checkout/sessions/${SESSION}/line_items`]);
  });

  it("a signed customer.subscription.updated moves an active plan to the tier of its price, and a replay changes nothing (issue #81)", async () => {
    process.env.STRIPE_PRICE_GROWTH = GROWTH_PRICE;
    // Issue #625: Growth is off sale, so the move runs as test mode sells every tier.
    process.env.BILLING_TEST_TIERS_OPEN = "true";
    expect(await deliver(checkoutCompleted())).toBe(200);
    expect((await loadSubscription(SLUG)).tier).toBe("foundation");
    expect(await deliver(subscriptionUpdated())).toBe(200);
    const moved = await loadSubscription(SLUG);
    expect(moved.state).toBe("active");
    expect(moved.tier).toBe("growth");
    expect(moved.processedEventKeys).toContain("stripe_event:evt_test_updated");
    expect(await deliver(subscriptionUpdated())).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(moved);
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
    expect(calls).toEqual([`GET /v1/checkout/sessions/${SESSION}/line_items`, "GET /v1/checkout/sessions", "GET /v1/invoices/in_1TESTrenewal", "GET /v1/checkout/sessions", "GET /v1/checkout/sessions", "GET /v1/checkout/sessions"]);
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

  it("ADR-0067: an embedded (elements) session activates once, and its replay changes nothing", async () => {
    const base = checkoutCompleted();
    const object = base.data.object as Record<string, unknown>;
    const event = { ...base, data: { ...base.data, object: { ...object, ui_mode: "elements", metadata: { ...(object.metadata as Record<string, string>), terms_embedded: "accepted" } } } };
    expect(await deliver(event)).toBe(200);
    const once = await loadSubscription(SLUG);
    expect(once.state).toBe("active");
    expect(await deliver(event)).toBe(200);
    expect(await deliver({ ...event, created: event.created + 30 })).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(once);
  });

  const embeddedCompleted = () => {
    const base = checkoutCompleted();
    return { ...base, data: { object: { ...base.data.object, ui_mode: "elements", metadata: { ...((base.data.object as Record<string, unknown>).metadata as Record<string, string>), terms_embedded: "accepted" } } } };
  };

  it("ADR-0067 with #298: the same embedded checkout delivered twice at once lands once, with its save token", async () => {
    const event = embeddedCompleted();
    expect(await Promise.all([deliver(event), deliver(event)])).toEqual([200, 200]);
    const record = await loadSubscription(SLUG);
    expect(record.state).toBe("active");
    expect(record.processedEventKeys.filter((k) => k === `stripe_event:${event.id}`)).toHaveLength(1);
    // A loaded record hides its save tokens, so read what is stored: one winning save, one token.
    const stored = TEST_BACKEND === "postgres" ? (await storeDb().subscriptions.getBySlug(SLUG))!.processedEventKeys : (JSON.parse(readFileSync(join(dir, `${SLUG}.json`), "utf8")) as { processedEventKeys: string[] }).processedEventKeys;
    expect(stored.filter((k) => k.startsWith(subscriptions.SAVE_TOKEN_PREFIX))).toHaveLength(1);
  });

  it("ADR-0067 with #298: on an embedded plan, a failed payment and a plan change at once both land, and a cancel records its steps", async () => {
    process.env.STRIPE_PRICE_GROWTH = GROWTH_PRICE;
    process.env.BILLING_TEST_TIERS_OPEN = "true";
    expect(await deliver(embeddedCompleted())).toBe(200);
    expect(await Promise.all([deliver(paymentFailed()), deliver(subscriptionUpdated())])).toEqual([200, 200]);
    const both = await loadSubscription(SLUG);
    expect([both.state, both.tier]).toEqual(["past_due", "growth"]);
    expect(both.processedEventKeys).toEqual(expect.arrayContaining(["stripe_event:evt_test_failed", "stripe_event:evt_test_updated"]));

    expect(await deliver(subscriptionDeleted())).toBe(200);
    const ended = await loadSubscription(SLUG);
    expect(ended.state).toBe("canceled");
    expect(ended.processedEventKeys).toEqual(expect.arrayContaining(["steps_pending:cancel:stripe_event:evt_test_deleted", "steps_done:stripe_event:evt_test_deleted"]));
  });

  it("ADR-0067 with #298: an embedded checkout that loses every save answers 500 and stays unapplied", async () => {
    const save = vi.spyOn(subscriptions, "saveSubscription").mockRejectedValue(new subscriptions.SubscriptionConflictError(SLUG));
    expect(await deliver(embeddedCompleted())).toBe(500);
    expect(save).toHaveBeenCalledTimes(5);
    expect((await loadSubscription(SLUG)).state).toBe("claimed");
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

  it("a save that loses to another writer on every attempt answers 500 with no body, so Stripe retries (issue #298)", async () => {
    const save = vi.spyOn(subscriptions, "saveSubscription").mockRejectedValue(new subscriptions.SubscriptionConflictError(SLUG));
    const res = await POST(delivery(checkoutCompleted()));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("");
    expect(save).toHaveBeenCalledTimes(5);
    expect((await loadSubscription(SLUG)).state).toBe("claimed");
  });
});

/** Keeper's copy QA on PR #28, item 5: the failed-payment path the Terms now describe, end to end through the signed route. */
describe("POST /api/billing/stripe: a failed payment and its recovery", () => {
  it("failed payment: a signed invoice.payment_failed moves an active plan to past_due, its replay changes nothing, and a later signed invoice.paid returns it to active", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    expect((await loadSubscription(SLUG)).state).toBe("active");

    const failed = paymentFailed("evt_test_failed_once");
    expect(await deliver(failed)).toBe(200);
    const pastDue = await loadSubscription(SLUG);
    expect(pastDue.state).toBe("past_due");
    expect(pastDue.activeSessionId).toBe(SESSION);
    expect(pastDue.processedEventKeys).toContain("stripe_event:evt_test_failed_once");

    // The same event again, and Stripe's re-signed retry of it: nothing moves.
    expect(await deliver(failed)).toBe(200);
    expect(await deliver({ ...failed, created: failed.created + 60 })).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(pastDue);

    expect(await deliver(invoicePaid("evt_test_paid_after_fail"))).toBe(200);
    const recovered = await loadSubscription(SLUG);
    expect(recovered.state).toBe("active");
    expect(recovered.activeSessionId).toBe(SESSION);
  });
});

/**
 * Keeper item 6 and the product review's blocker 1: a second purchase for the
 * same tenant. Its checkout never replaces the first plan, and its own cancel,
 * failed charge or paid invoice never moves the real plan. Each is logged by
 * name for ops and answered 200.
 */
describe("POST /api/billing/stripe: a duplicate subscription never moves the real plan", () => {
  async function activeOnFirstSession() {
    expect(await deliver(checkoutCompleted())).toBe(200);
    return loadSubscription(SLUG);
  }

  it("a second completed checkout for an active slug leaves the record on the first session, logged duplicate_checkout", async () => {
    const first = await activeOnFirstSession();
    expect(await deliver(checkoutCompleted("evt_test_checkout_dup", DUP_SESSION, DUP_SUB))).toBe(200);
    const after = await loadSubscription(SLUG);
    // The plan is untouched; the ledger gains only the ops alert's marker (issue #38).
    expect(after).toEqual({ ...first, processedEventKeys: [...first.processedEventKeys, `ops_alert:duplicate_checkout:${DUP_SESSION}`] });
    expect(after.activeSessionId).toBe(SESSION);
    expect(logged()).toContainEqual(expect.objectContaining({ webhook: "ignored", reason: "duplicate_checkout", sessionId: DUP_SESSION, eventId: "evt_test_checkout_dup" }));
  });

  it("canceling the duplicate in Stripe leaves the real plan active, logged foreign_subscription_event", async () => {
    const first = await activeOnFirstSession();
    expect(await deliver(subscriptionDeleted("evt_test_deleted_dup", DUP_SUB))).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(first);
    expect(first.state).toBe("active");
    expect(logged()).toContainEqual(expect.objectContaining({ reason: "foreign_subscription_event", sessionId: DUP_SESSION }));
  });

  it("a failed charge on the duplicate does not mark the real plan past due", async () => {
    const first = await activeOnFirstSession();
    expect(await deliver(paymentFailed("evt_test_failed_dup", DUP_SUB))).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(first);
    expect(logged()).toContainEqual(expect.objectContaining({ reason: "foreign_subscription_event", sessionId: DUP_SESSION }));
  });

  it("a paid duplicate invoice does not flip a past-due plan back to active, and writes no receipt", async () => {
    await activeOnFirstSession();
    expect(await deliver(paymentFailed())).toBe(200);
    const pastDue = await loadSubscription(SLUG);
    expect(pastDue.state).toBe("past_due");
    expect(await deliver(stripeEvent("evt_test_paid_dup", "invoice.paid", { id: "in_1TESTdupPaid", object: "invoice", livemode: false }))).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(pastDue);
    expect(logged()).toContainEqual(expect.objectContaining({ reason: "foreign_subscription_event", sessionId: DUP_SESSION }));
  });

  it("the real plan's own events still move it after a duplicate was refused", async () => {
    await activeOnFirstSession();
    expect(await deliver(checkoutCompleted("evt_test_checkout_dup", DUP_SESSION, DUP_SUB))).toBe(200);
    expect(await deliver(subscriptionDeleted())).toBe(200);
    expect((await loadSubscription(SLUG)).state).toBe("canceled");
  });
});

/**
 * Issue #38: a paid duplicate reaches ops by email from the webhook delivery
 * itself (so well inside 15 minutes), once, naming the tenant and both
 * checkout sessions. Nothing about the plan changes.
 */
describe("POST /api/billing/stripe: a paid duplicate sends one ops alert", () => {
  const alerts = () => outbox().filter((m) => m.template === "ops_alert");

  it("sends one ops_alert to OPS_ALERT_TO naming the tenant, the plan's session and the duplicate's", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    expect(outbox()).toEqual([]);
    expect(await deliver(checkoutCompleted("evt_test_checkout_dup", DUP_SESSION, DUP_SUB))).toBe(200);
    const sent = alerts();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(OPS_INBOX);
    expect(sent[0]!.data).toMatchObject({ kind: "duplicate_checkout", slug: SLUG, planSessionId: SESSION, duplicateSessionId: DUP_SESSION, eventId: "evt_test_checkout_dup", live: false });
    const record = await loadSubscription(SLUG);
    expect(record.activeSessionId).toBe(SESSION);
    expect(record.processedEventKeys).toContain(`ops_alert:duplicate_checkout:${DUP_SESSION}`);
  });

  it("a replay, Stripe's re-signed retry and a second event for the same duplicate send nothing more", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    const dup = checkoutCompleted("evt_test_checkout_dup", DUP_SESSION, DUP_SUB);
    expect(await deliver(dup)).toBe(200);
    expect(await deliver(dup)).toBe(200);
    expect(await deliver({ ...dup, created: dup.created + 60 })).toBe(200);
    expect(await deliver(checkoutCompleted("evt_test_checkout_dup_again", DUP_SESSION, DUP_SUB))).toBe(200);
    expect(alerts()).toHaveLength(1);
    // The duplicate's own later events are logged as before and send nothing.
    expect(await deliver(subscriptionDeleted("evt_test_deleted_dup", DUP_SUB))).toBe(200);
    expect(alerts()).toHaveLength(1);
  });

  it("an alert that cannot go (OPS_ALERT_TO unset) answers 500 so Stripe retries, and the retry sends it once", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    const before = await loadSubscription(SLUG);
    delete process.env.OPS_ALERT_TO;
    const dup = checkoutCompleted("evt_test_checkout_dup", DUP_SESSION, DUP_SUB);
    expect(await deliver(dup)).toBe(500);
    expect(alerts()).toEqual([]);
    expect(await loadSubscription(SLUG)).toEqual(before);

    process.env.OPS_ALERT_TO = OPS_INBOX;
    expect(await deliver({ ...dup, created: dup.created + 60 })).toBe(200);
    expect(alerts()).toHaveLength(1);
  });

  it("a duplicate for a past-due plan alerts too", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    expect(await deliver(paymentFailed())).toBe(200);
    expect(await deliver(checkoutCompleted("evt_test_checkout_dup", DUP_SESSION, DUP_SUB))).toBe(200);
    expect(alerts()).toHaveLength(1);
    expect((await loadSubscription(SLUG)).state).toBe("past_due");
  });
});

/**
 * Issue #38: the owner's receipt after a live checkout. One email, with the
 * amount Stripe reports was paid, the plan, the next charge in the business's
 * zone and the cancel line; a replay sends none. A test checkout sends none.
 */
describe("POST /api/billing/stripe: the live checkout receipt", () => {
  const receipts = () => outbox().filter((m) => m.template === "receipt");

  beforeEach(() => {
    process.env.BILLING_LIVE_ENABLED = "true";
  });

  it("sends one receipt to the owner: the amount actually paid, the plan, the next charge date and the cancel line", async () => {
    expect(await deliver(liveCheckoutCompleted())).toBe(200);
    const record = await loadSubscription(SLUG);
    expect(record.state).toBe("active");
    expect(record.live).toBe(true);
    expect(record.processedEventKeys).toContain(`receipt_email:${LIVE_SESSION}`);

    const sent = receipts();
    expect(sent).toHaveLength(1);
    const data = sent[0]!.data;
    expect(sent[0]!.to).toBe(OWNER);
    expect(data).toMatchObject({ tenantSlug: SLUG, tierName: "Foundation", amountUsd: 123.45, test: false });
    expect(data.nextChargeAt).toBe(new Date(LIVE_PERIOD_END * 1000).toISOString());
    const text = String(data.text);
    expect(text).toContain("Paid $123.45 on Saturday, October 17.");
    expect(text).toContain("Next charge: Monday, November 16.");
    expect(text).toContain("Cancel any time from your account page. No fee, no notice period.");
    expect(text).toContain("Foundation");
    expect(text).not.toContain("test mode");
    expect(String(data.subject)).toBe("Your CustomerReady receipt");
    expect(calls).toEqual([`GET /v1/checkout/sessions/${LIVE_SESSION}/line_items`, `GET /v1/checkout/sessions/${LIVE_SESSION}`, `GET /v1/invoices/${LIVE_INVOICE}`]);
  });

  it("a replay of the delivery, and Stripe's re-signed retry, send no second email and read nothing more", async () => {
    const event = liveCheckoutCompleted();
    expect(await deliver(event)).toBe(200);
    const readsAfterFirst = calls.length;
    expect(await deliver(event)).toBe(200);
    expect(await deliver({ ...event, created: event.created + 30 })).toBe(200);
    expect(receipts()).toHaveLength(1);
    // The checkout's price check runs per delivery; the receipt reads never again.
    expect(calls.slice(readsAfterFirst).every((c) => c.endsWith("/line_items"))).toBe(true);
  });

  it("a send that fails answers 500 with the plan already active, and Stripe's retry sends the one receipt", async () => {
    // A file where the outbox directory should be: the fake sender's write throws.
    writeFileSync(join(dir, "blocker"), "");
    process.env.NORTHLIGHT_OUTBOX_DIR = join(dir, "blocker", "outbox");
    const event = liveCheckoutCompleted();
    expect(await deliver(event)).toBe(500);
    const after = await loadSubscription(SLUG);
    expect(after.state).toBe("active");
    expect(after.processedEventKeys).not.toContain(`receipt_email:${LIVE_SESSION}`);

    process.env.NORTHLIGHT_OUTBOX_DIR = join(dir, "outbox");
    expect(await deliver({ ...event, created: event.created + 60 })).toBe(200);
    expect(receipts()).toHaveLength(1);
  });

  it("a test-mode checkout sends no receipt from the webhook", async () => {
    expect(await deliver(checkoutCompleted())).toBe(200);
    expect(receipts()).toEqual([]);
  });
});

/** Product review on PR #28, item 8: the webhook side refuses what checkout never sells. */
describe("POST /api/billing/stripe: the webhook side tier and price check", () => {
  it("issue #625: a completed checkout for Growth is refused while it is off sale: 200, logged tier_not_for_sale, the record still claimed", async () => {
    const before = await loadSubscription(SLUG);
    expect(await deliver(checkoutCompleted("evt_test_checkout_growth", SESSION, SUB, "growth"))).toBe(200);
    expect(logged()).toContainEqual(expect.objectContaining({ webhook: "ignored", reason: "tier_not_for_sale" }));
    expect(await loadSubscription(SLUG)).toEqual(before);
  });

  it("a completed checkout whose line price is not STRIPE_PRICE_FOUNDATION is refused: 200, logged price_mismatch, the record still claimed", async () => {
    linePrices[SESSION] = "price_1TESTsomethingElse";
    const before = await loadSubscription(SLUG);
    expect(await deliver(checkoutCompleted())).toBe(200);
    expect(await loadSubscription(SLUG)).toEqual(before);
    expect(logged()).toContainEqual(expect.objectContaining({ webhook: "ignored", reason: "price_mismatch" }));
  });
});
