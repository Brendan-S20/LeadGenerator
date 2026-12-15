/**
 * Issue #62 on the Stripe adapter, against a scripted `fetch`: Growth and
 * Command checkout in test mode, the webhook activating the matching tier,
 * `customer.subscription.updated` mapped to the tier of the subscription's
 * price, and plan switching (the preview, the change, and every refusal
 * before a write). Nothing leaves the process; the keys are fixed fakes.
 */

import { describe, expect, it } from "vitest";
import type { BillingEvent } from "./events";
import { isBillingError } from "./errors";
import { stripeBillingProvider, type StripeBillingOptions } from "./stripe";
import { stripeSignatureHeader } from "./webhook-signature";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const LIVE_KEY = "sk_live_51FAKEliveKeyNeverReal0123456789";
const SECRET = "whsec_test_fixed_webhook_secret";
const PRICES = { foundation: "price_1TESTfoundation149", growth: "price_1TESTgrowth299", command: "price_1TESTcommand549" } as const;
const SESSION = "cs_test_plan1session";
const SUB = "sub_1TESTplan";
const SLUG = "woodward-plumbing";
const CREATED = 1_760_000_000;
const NOW = new Date((CREATED + 5) * 1000);

const BASE_ENV = {
  STRIPE_SECRET_KEY: TEST_KEY,
  STRIPE_WEBHOOK_SECRET: SECRET,
  STRIPE_PRICE_FOUNDATION: PRICES.foundation,
  STRIPE_PRICE_GROWTH: PRICES.growth,
  STRIPE_PRICE_COMMAND: PRICES.command,
  BILLING_TEST_TIERS_OPEN: "true",
};

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  body: URLSearchParams;
  idempotencyKey: string | null;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const list = (data: unknown[] = []) => json({ object: "list", data, has_more: false });

function subscription(overrides: Record<string, unknown> = {}, price: string = PRICES.foundation) {
  return {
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
    items: { object: "list", data: [{ id: "si_1", price: { id: price }, current_period_end: CREATED + 20 * 86_400 }], has_more: false },
    ...overrides,
  };
}

interface Script {
  sub?: Record<string, unknown>;
  openInvoices?: unknown[];
  drafts?: unknown[];
  pending?: unknown[];
  previewLines?: unknown[];
  updated?: Record<string, unknown>;
  lineItemPrice?: string;
}

function stripe(script: Script = {}, options: Partial<StripeBillingOptions> = {}) {
  const requests: Req[] = [];
  const delivered: BillingEvent[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const req = { method, path: url.pathname, query: url.searchParams, body: new URLSearchParams(typeof init?.body === "string" ? init.body : ""), idempotencyKey: headers.get("idempotency-key") };
    requests.push(req);
    if (method === "POST" && url.pathname === "/v1/checkout/sessions") {
      return json({ id: SESSION, object: "checkout.session", livemode: false, mode: "subscription", url: `https://checkout.stripe.com/c/pay/${SESSION}`, client_reference_id: req.body.get("client_reference_id") });
    }
    if (method === "GET" && url.pathname === `/v1/checkout/sessions/${SESSION}/line_items`) {
      return list([{ id: "li_1", object: "item", price: { id: script.lineItemPrice ?? PRICES.growth } }]);
    }
    if (method === "GET" && url.pathname === `/v1/checkout/sessions/${SESSION}`) {
      return json({ id: SESSION, livemode: false, subscription: subscription(script.sub ?? {}), customer: "cus_PRIVATE" });
    }
    if (method === "GET" && url.pathname === "/v1/checkout/sessions") return list([{ id: SESSION, object: "checkout.session", livemode: false, client_reference_id: SLUG }]);
    if (method === "GET" && url.pathname === "/v1/invoices") return list(url.searchParams.get("status") === "draft" ? (script.drafts ?? []) : (script.openInvoices ?? []));
    if (method === "GET" && url.pathname === "/v1/invoiceitems") return list(script.pending ?? []);
    if (method === "POST" && url.pathname === "/v1/invoices/create_preview") {
      return json({
        object: "invoice",
        livemode: false,
        currency: "usd",
        amount_due: 0,
        customer_email: "owner@private.example",
        lines: { object: "list", data: script.previewLines ?? [], has_more: false },
      });
    }
    if (method === "POST" && url.pathname === `/v1/subscriptions/${SUB}`) {
      return json(subscription(script.updated ?? {}, req.body.get("items[0][price]") ?? PRICES.foundation));
    }
    return json({ error: { type: "invalid_request_error", code: "resource_missing" } }, 404);
  }) as typeof fetch;
  const billing = stripeBillingProvider({ env: BASE_ENV, fetchImpl, logger: () => {}, sleep: async () => {}, random: () => 0.5, now: () => NOW, ...options });
  billing.onEvent((event) => void delivered.push(event));
  return { billing, requests, delivered };
}

function signedEvent(type: string, object: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  const rawBody = JSON.stringify({ id: "evt_test_plan1", object: "event", type, livemode: false, created: CREATED, data: { object }, ...overrides });
  return { rawBody, signature: stripeSignatureHeader(rawBody, SECRET, CREATED) };
}

const prorationLine = (amount: number) => ({ amount, parent: { type: "subscription_item_details", subscription_item_details: { proration: true } } });
const cycleLine = (amount: number) => ({ amount, parent: { type: "subscription_item_details", subscription_item_details: { proration: false } } });

describe("checkout: Growth and Command in test mode (issue #62)", () => {
  for (const tier of ["growth", "command"] as const) {
    it(`a test key with BILLING_TEST_TIERS_OPEN opens a ${tier} session at its own price`, async () => {
      const { billing, requests } = stripe();
      await billing.createCheckoutSession({ tenantSlug: SLUG, tier });
      const sent = requests.find((r) => r.method === "POST")!.body;
      expect(sent.get("line_items[0][price]")).toBe(PRICES[tier]);
      expect(sent.get("metadata[tier]")).toBe(tier);
      expect(sent.get("subscription_data[metadata][tier]")).toBe(tier);
    });
  }

  it("issue #625: without BILLING_TEST_TIERS_OPEN, Growth and Command are refused before any request: they are off sale", async () => {
    const { billing, requests } = stripe({}, { env: { ...BASE_ENV, BILLING_TEST_TIERS_OPEN: undefined } });
    for (const tier of ["growth", "command"] as const) {
      await expect(billing.createCheckoutSession({ tenantSlug: SLUG, tier })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "tier_not_for_sale");
    }
    expect(requests).toEqual([]);
  });

  it("issue #625: a live key refuses Growth and Command even with BILLING_TEST_TIERS_OPEN=true, before any request", async () => {
    const { billing, requests } = stripe({}, { env: { ...BASE_ENV, STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: "true", BILLING_TEST_TIERS_OPEN: "true" } });
    for (const tier of ["growth", "command"] as const) {
      await expect(billing.createCheckoutSession({ tenantSlug: SLUG, tier })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "tier_not_for_sale");
    }
    expect(requests).toEqual([]);
  });

  it("a live key sells only an available tier whatever BILLING_TEST_TIERS_OPEN says: a tier off the ladder is refused before any request", async () => {
    const { billing, requests } = stripe({}, { env: { ...BASE_ENV, STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: "true" } });
    await expect(billing.createCheckoutSession({ tenantSlug: SLUG, tier: "enterprise" as "command" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "tier_not_for_sale");
    expect(requests).toEqual([]);
  });
});

describe("webhook: a completed Growth or Command checkout activates that tier (issue #62)", () => {
  const completed = (tier: string) => ({
    id: SESSION,
    object: "checkout.session",
    livemode: false,
    mode: "subscription",
    status: "complete",
    payment_status: "paid",
    client_reference_id: SLUG,
    metadata: { slug: SLUG, tier },
  });

  it("a test Growth checkout at the Growth price is delivered as checkout.completed for growth", async () => {
    const { billing, delivered } = stripe({ lineItemPrice: PRICES.growth });
    const outcome = await billing.receiveWebhook(signedEvent("checkout.session.completed", completed("growth")));
    expect(outcome.outcome).toBe("delivered");
    expect(delivered).toMatchObject([{ type: "checkout.completed", tier: "growth", tenantSlug: SLUG, test: true }]);
  });

  it("a test Command checkout at the Command price activates command", async () => {
    const { billing, delivered } = stripe({ lineItemPrice: PRICES.command });
    await billing.receiveWebhook(signedEvent("checkout.session.completed", completed("command")));
    expect(delivered).toMatchObject([{ type: "checkout.completed", tier: "command" }]);
  });

  it("a Growth checkout that sold another price is ignored (price_mismatch)", async () => {
    const { billing, delivered } = stripe({ lineItemPrice: PRICES.foundation });
    const outcome = await billing.receiveWebhook(signedEvent("checkout.session.completed", completed("growth")));
    expect(outcome).toMatchObject({ outcome: "ignored", reason: "price_mismatch" });
    expect(delivered).toEqual([]);
  });

  it("issue #625: without BILLING_TEST_TIERS_OPEN a Growth checkout is ignored (tier_not_for_sale): it is off sale", async () => {
    const { billing, delivered } = stripe({ lineItemPrice: PRICES.growth }, { env: { ...BASE_ENV, BILLING_TEST_TIERS_OPEN: undefined } });
    const outcome = await billing.receiveWebhook(signedEvent("checkout.session.completed", completed("growth")));
    expect(outcome).toMatchObject({ outcome: "ignored", reason: "tier_not_for_sale" });
    expect(delivered).toEqual([]);
  });
});

describe("webhook: customer.subscription.updated (issue #62)", () => {
  it("maps to subscription.updated with the tier of the subscription's one price, its session and Stripe's event id", async () => {
    const { billing, delivered } = stripe();
    const outcome = await billing.receiveWebhook(signedEvent("customer.subscription.updated", subscription({}, PRICES.command)));
    expect(outcome.outcome).toBe("delivered");
    expect(delivered).toEqual([
      { type: "subscription.updated", sessionId: SESSION, tenantSlug: SLUG, tier: "command", occurredAt: new Date(CREATED * 1000), test: true, providerEventId: "evt_test_plan1", paused: false },
    ]);
  });

  it("issue #251: carries whether collection is paused, from pause_collection, and says nothing when the field is absent", async () => {
    const paused = stripe();
    await paused.billing.receiveWebhook(signedEvent("customer.subscription.updated", subscription({ pause_collection: { behavior: "void", resumes_at: null } }, PRICES.growth)));
    expect(paused.delivered[0]).toMatchObject({ type: "subscription.updated", tier: "growth", paused: true });

    const running = stripe();
    await running.billing.receiveWebhook(signedEvent("customer.subscription.updated", subscription({ pause_collection: null }, PRICES.growth)));
    expect(running.delivered[0]).toMatchObject({ type: "subscription.updated", paused: false });

    const silent = stripe();
    const body = subscription({}, PRICES.growth) as Record<string, unknown>;
    delete body.pause_collection;
    await silent.billing.receiveWebhook(signedEvent("customer.subscription.updated", body));
    expect(silent.delivered[0]).toBeDefined();
    expect(silent.delivered[0]).not.toHaveProperty("paused");
  });

  it("the price wins over the checkout's stale metadata tier", async () => {
    const { billing, delivered } = stripe();
    await billing.receiveWebhook(signedEvent("customer.subscription.updated", subscription({ metadata: { slug: SLUG, tier: "foundation" } }, PRICES.growth)));
    expect(delivered[0]).toMatchObject({ tier: "growth" });
  });

  it("a change still waiting on its payment is ignored, with no read", async () => {
    const { billing, requests, delivered } = stripe();
    const outcome = await billing.receiveWebhook(signedEvent("customer.subscription.updated", subscription({ pending_update: { expires_at: CREATED + 3600 } }, PRICES.growth)));
    expect(outcome).toMatchObject({ outcome: "ignored", reason: "pending_update" });
    expect(requests).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("a price that maps to no tier is ignored", async () => {
    const { billing, delivered } = stripe();
    const outcome = await billing.receiveWebhook(signedEvent("customer.subscription.updated", subscription({}, "price_1SOMETHINGelse")));
    expect(outcome).toMatchObject({ outcome: "ignored", reason: "price_unmapped" });
    expect(delivered).toEqual([]);
  });

  it("a deleted subscription after a plan change names the tier of its price, not the checkout's metadata", async () => {
    const { billing, delivered } = stripe();
    await billing.receiveWebhook(signedEvent("customer.subscription.deleted", subscription({ status: "canceled", ended_at: CREATED - 60 }, PRICES.growth)));
    expect(delivered[0]).toMatchObject({ type: "subscription.canceled", tier: "growth" });
  });
});

describe("plan switching: preview (issue #62)", () => {
  it("previews an upgrade: the swapped item, always_invoice, a proration date, and today's charge from the proration lines only", async () => {
    const { billing, requests } = stripe({ previewLines: [prorationLine(-9_700), prorationLine(19_500), cycleLine(29_900)] });
    const preview = await billing.subscriptions.previewPlanChange({ sessionId: SESSION, tier: "growth" });
    expect(preview).toEqual({
      sessionId: SESSION,
      fromTier: "foundation",
      toTier: "growth",
      direction: "upgrade",
      chargeNowCents: 9_800,
      creditCents: 0,
      currency: "usd",
      prorationDate: new Date(Math.floor(NOW.getTime() / 1000) * 1000),
      test: true,
    });
    const call = requests.find((r) => r.path === "/v1/invoices/create_preview")!;
    expect(Object.fromEntries(call.body)).toEqual({
      subscription: SUB,
      "subscription_details[items][0][id]": "si_1",
      "subscription_details[items][0][price]": PRICES.growth,
      "subscription_details[proration_behavior]": "always_invoice",
      "subscription_details[proration_date]": String(Math.floor(NOW.getTime() / 1000)),
    });
    // The preview writes nothing at Stripe: the only POST is the preview itself.
    expect(requests.filter((r) => r.method === "POST").map((r) => r.path)).toEqual(["/v1/invoices/create_preview"]);
  });

  it("previews a downgrade as an account credit", async () => {
    const { billing } = stripe({ sub: { items: { data: [{ id: "si_1", price: PRICES.command, current_period_end: CREATED + 86_400 }] } }, previewLines: [prorationLine(-36_000), prorationLine(10_000)] });
    const preview = await billing.subscriptions.previewPlanChange({ sessionId: SESSION, tier: "foundation" });
    expect(preview).toMatchObject({ fromTier: "command", toTier: "foundation", direction: "downgrade", chargeNowCents: 0, creditCents: 26_000 });
  });

  const refusals: Array<[string, Script, string]> = [
    ["a paused subscription", { sub: { pause_collection: { behavior: "void" } } }, "plan_not_changeable"],
    ["a cancel scheduled", { sub: { cancel_at_period_end: true } }, "plan_not_changeable"],
    ["a past-due subscription", { sub: { status: "past_due" } }, "plan_not_changeable"],
    ["an open invoice", { openInvoices: [{ id: "in_1open", status: "open" }] }, "plan_not_changeable"],
    ["a draft invoice", { drafts: [{ id: "in_1draft", status: "draft" }] }, "plan_not_changeable"],
    ["a pending invoice item", { pending: [{ id: "ii_1pending" }] }, "plan_not_changeable"],
    ["a change already waiting", { sub: { pending_update: { expires_at: CREATED } } }, "plan_not_changeable"],
  ];
  for (const [what, script, code] of refusals) {
    it(`refuses ${what} (${code}) with no preview and no write`, async () => {
      const { billing, requests } = stripe(script);
      await expect(billing.subscriptions.previewPlanChange({ sessionId: SESSION, tier: "growth" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === code);
      expect(requests.filter((r) => r.method === "POST")).toEqual([]);
    });
  }

  it("with usage carried, a pending usage item is allowed and counted in the amount shown (#12)", async () => {
    const usageLine = { amount: 450, parent: { type: "invoice_item_details", invoice_item_details: { proration: false } } };
    const { billing } = stripe(
      { pending: [{ id: "ii_usage", metadata: { ledger_row_id: "row-1" } }], previewLines: [prorationLine(10_000), cycleLine(29_900), usageLine] },
      { carryPendingUsage: true },
    );
    await expect(billing.subscriptions.previewPlanChange({ sessionId: SESSION, tier: "growth" })).resolves.toMatchObject({ chargeNowCents: 10_450 });
  });

  it("refuses the subscription's own tier (same_tier)", async () => {
    const { billing } = stripe();
    await expect(billing.subscriptions.previewPlanChange({ sessionId: SESSION, tier: "foundation" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "same_tier");
  });

  it("issue #625: without BILLING_TEST_TIERS_OPEN, a preview to Growth is refused (tier_not_for_sale), as is a tier off the ladder", async () => {
    const { billing } = stripe({}, { env: { ...BASE_ENV, BILLING_TEST_TIERS_OPEN: undefined } });
    await expect(billing.subscriptions.previewPlanChange({ sessionId: SESSION, tier: "growth" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "tier_not_for_sale");
    await expect(billing.subscriptions.previewPlanChange({ sessionId: SESSION, tier: "enterprise" as "growth" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "tier_not_for_sale");
  });
});

describe("plan switching: change (issue #62)", () => {
  const prorationDate = new Date(Math.floor(NOW.getTime() / 1000) * 1000);

  it("swaps the item's price with always_invoice, the preview's proration date and pending_if_incomplete, under a derived key", async () => {
    const { billing, requests } = stripe();
    const result = await billing.subscriptions.changePlan({ sessionId: SESSION, tier: "command", prorationDate });
    expect(result).toEqual({ sessionId: SESSION, tier: "command", test: true });
    const call = requests.find((r) => r.method === "POST" && r.path === `/v1/subscriptions/${SUB}`)!;
    expect(Object.fromEntries(call.body)).toEqual({
      "items[0][id]": "si_1",
      "items[0][price]": PRICES.command,
      proration_behavior: "always_invoice",
      proration_date: String(prorationDate.getTime() / 1000),
      payment_behavior: "pending_if_incomplete",
    });
    expect(call.idempotencyKey).toMatch(/^cr_plan_[0-9a-f]{64}$/);
    // A double click sends the same key, so Stripe answers both with one change.
    const again = stripe();
    await again.billing.subscriptions.changePlan({ sessionId: SESSION, tier: "command", prorationDate });
    expect(again.requests.find((r) => r.method === "POST")!.idempotencyKey).toBe(call.idempotencyKey);
  });

  it("an upgrade whose charge failed is refused payment_failed: Stripe kept the old price", async () => {
    const { billing } = stripe({ updated: { pending_update: { expires_at: CREATED + 82_800 } } });
    await expect(billing.subscriptions.changePlan({ sessionId: SESSION, tier: "growth", prorationDate })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "payment_failed");
  });

  it("a stale preview is refused before any request", async () => {
    const { billing, requests } = stripe();
    const stale = new Date(NOW.getTime() - 31 * 60 * 1000);
    await expect(billing.subscriptions.changePlan({ sessionId: SESSION, tier: "growth", prorationDate: stale })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "preview_expired");
    expect(requests).toEqual([]);
  });

  it("a refused condition writes nothing", async () => {
    const { billing, requests } = stripe({ openInvoices: [{ id: "in_1open", status: "open" }] });
    await expect(billing.subscriptions.changePlan({ sessionId: SESSION, tier: "growth", prorationDate })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "plan_not_changeable");
    expect(requests.filter((r) => r.method === "POST")).toEqual([]);
  });

  it("a live session is refused live_disabled while live billing is off", async () => {
    const { billing, requests } = stripe();
    await expect(billing.subscriptions.changePlan({ sessionId: "cs_live_a1", tier: "growth", prorationDate })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "live_disabled");
    expect(requests).toEqual([]);
  });
});
