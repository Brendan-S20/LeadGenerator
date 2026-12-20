/**
 * Issue #181: the $79 a month store add-on as a second checkout line, against
 * a scripted `fetch`. Nothing leaves the process, no key is real, and no
 * Stripe Price is created: the add-on Price is only read, and only when the
 * owner ticked the box with SHOP_ENABLED on in a mode that sells it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SHOP_ENABLED_ENV } from "@/app/_lib/shop/flag";
import { isBillingError, type BillingError } from "./errors";
import type { BillingEvent } from "./events";
import { checkoutIdempotencyKey, SHOP_ENABLED_ENV_NAME, STRIPE_PRICE_SHOP_ADDON_ENV, stripeBillingProvider, type StripeBillingOptions } from "./stripe";
import { SHOP_ADDON_PLAN, SHOP_ADDON_UNIT_AMOUNT_CENTS, shopAddonPriceLine, shopAddonSellable, SOCIAL_POSTING_BY_TIER, TIERS } from "./tiers";
import { stripeSignatureHeader } from "./webhook-signature";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const PRICE = "price_1TESTfoundation149";
const ADDON = "price_1TESTshopaddon79";
const SESSION = "cs_test_b1C2d3E4checkout";
const HOSTED = "https://checkout.stripe.com/c/pay/cs_test_b1C2d3E4checkout#secretFragment";
const SLUG = "woodward-plumbing";
const RETURN = "https://customerready.app/account";
const SECRET = "whsec_test_fixed_webhook_secret";
const CREATED = 1_760_000_000;

interface Req {
  method: string;
  path: string;
  headers: Headers;
  body: string | null;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const created = () => ({ id: SESSION, object: "checkout.session", livemode: false, mode: "subscription", status: "open", url: HOSTED, client_reference_id: SLUG });

const addonPrice = (overrides: Record<string, unknown> = {}) => ({
  id: ADDON,
  object: "price",
  livemode: false,
  active: true,
  currency: "usd",
  unit_amount: 7900,
  type: "recurring",
  recurring: { interval: "month", interval_count: 1 },
  ...overrides,
});

/** Test mode, every tier sold (BILLING_TEST_TIERS_OPEN), the add-on Price set; SHOP_ENABLED as given. */
const envWith = (extra: Record<string, string | undefined> = {}) => ({
  STRIPE_SECRET_KEY: TEST_KEY,
  STRIPE_PRICE_FOUNDATION: PRICE,
  BILLING_TEST_TIERS_OPEN: "true",
  [STRIPE_PRICE_SHOP_ADDON_ENV]: ADDON,
  ...extra,
});
const SHOP_ON = { [SHOP_ENABLED_ENV_NAME]: "true" };

function harness(handler: (req: Req) => Response, options: Partial<StripeBillingOptions> = {}) {
  const requests: Req[] = [];
  const delivered: BillingEvent[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : null };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  let keys = 0;
  const billing = stripeBillingProvider({
    env: envWith(),
    fetchImpl,
    logger: () => {},
    sleep: async () => {},
    random: () => 0.5,
    idempotencyKey: () => `idem-${(keys += 1)}`,
    now: () => new Date((CREATED + 5) * 1000),
    ...options,
  });
  billing.onEvent((event) => void delivered.push(event));
  return { billing, requests, delivered };
}

const stripeApi = (overrides: Record<string, unknown> = {}) => (req: Req) =>
  req.method === "GET" && req.path === `/v1/prices/${ADDON}` ? json(addonPrice(overrides)) : json(created());

async function refusal(run: () => Promise<unknown>): Promise<BillingError> {
  try {
    await run();
  } catch (err) {
    if (isBillingError(err)) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

/** The exact body the one-line checkout sent before #181 (stripe-checkout.test.ts pins the same list). */
const ONE_LINE_BODY = [
  ["mode", "subscription"],
  ["line_items[0][price]", PRICE],
  ["line_items[0][quantity]", "1"],
  ["client_reference_id", SLUG],
  ["metadata[slug]", SLUG],
  ["metadata[tier]", "foundation"],
  ["subscription_data[metadata][slug]", SLUG],
  ["subscription_data[metadata][tier]", "foundation"],
  ["success_url", `${RETURN}?checkout_session={CHECKOUT_SESSION_ID}`],
  ["cancel_url", RETURN],
];

describe("the store add-on in the billing config", () => {
  it("is $79 a month on any tier, no sales cut, not yet available, and says so in one wording", () => {
    expect(SHOP_ADDON_PLAN).toEqual({ id: "shop", name: "Store add-on", priceUsd: 79, cadence: "month_to_month", onAnyTier: true, salesCutPercent: 0, available: false });
    expect(SHOP_ADDON_UNIT_AMOUNT_CENTS).toBe(7900);
    expect(shopAddonPriceLine()).toBe("$79 a month");
    // The ladder itself is untouched.
    expect(TIERS.map((t) => [t.id, t.priceUsd, t.available])).toEqual([
      ["foundation", 149, true],
      ["growth", 299, false],
      ["command", 549, false],
    ]);
  });

  it("cannot be bought while `available` is false, except where every tier is sold, and never with SHOP_ENABLED off", () => {
    expect(shopAddonSellable(false, "every_tier")).toBe(false);
    expect(shopAddonSellable(false, "available_only")).toBe(false);
    expect(shopAddonSellable(true, "available_only")).toBe(false);
    expect(shopAddonSellable(true, "every_tier")).toBe(true);
    expect(shopAddonSellable(true, "available_only", { ...SHOP_ADDON_PLAN, available: true })).toBe(true);
  });

  it("social posting sits on Growth and Command, pending Brendan's sign-off", () => {
    expect(SOCIAL_POSTING_BY_TIER).toEqual({ foundation: false, growth: true, command: true });
  });

  it("the adapter reads the same SHOP_ENABLED name as the app's flag", () => {
    expect(SHOP_ENABLED_ENV_NAME).toBe(SHOP_ENABLED_ENV);
  });

  it("no checkout path names an application fee or a transfer: no cut of sales", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/providers/billing/stripe.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(source).not.toMatch(/application_fee|fee_percent|transfer_data|on_behalf_of/);
  });
});

describe("createCheckoutSession with SHOP_ENABLED off (the committed default)", () => {
  it("sends the one-line body, byte for byte, whatever the add-on fields say, and reads no Price", async () => {
    for (const shopAddon of [undefined, false]) {
      const { billing, requests } = harness(stripeApi());
      await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN, ...(shopAddon === undefined ? {} : { shopAddon }) });
      expect(requests).toHaveLength(1);
      expect([...new URLSearchParams(requests[0]!.body ?? "")]).toEqual(ONE_LINE_BODY);
    }
  });

  it("refuses an add-on asked for while the flag is off, before any request", async () => {
    for (const flag of [undefined, "false", "TRUE", "1"]) {
      const { billing, requests } = harness(stripeApi(), { env: envWith({ [SHOP_ENABLED_ENV_NAME]: flag }) });
      const err = await refusal(() => billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN, shopAddon: true }));
      expect(err.kind, String(flag)).toBe("invalid_request");
      expect(err.code).toBe("addon_not_for_sale");
      expect(requests).toEqual([]);
    }
  });

  it("the dedupe key is unchanged without an add-on", () => {
    const at = new Date(0);
    const base = { tenantSlug: SLUG, tier: "foundation" as const, price: PRICE, returnUrl: RETURN, scope: "none", at };
    expect(checkoutIdempotencyKey(base)).toBe(checkoutIdempotencyKey({ ...base }));
    expect(checkoutIdempotencyKey({ ...base, addonPrice: ADDON })).not.toBe(checkoutIdempotencyKey(base));
  });
});

describe("createCheckoutSession with SHOP_ENABLED on, test mode", () => {
  it("reads the add-on Price, proves it is $79 a month, and sends it as line 1 with the add-on in both metadata sets", async () => {
    const { billing, requests } = harness(stripeApi(), { env: envWith(SHOP_ON) });
    const result = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN, shopAddon: true });
    expect(result.sessionId).toBe(SESSION);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /v1/prices/${ADDON}`, "POST /v1/checkout/sessions"]);
    expect([...new URLSearchParams(requests[1]!.body ?? "")]).toEqual([
      ["mode", "subscription"],
      ["line_items[0][price]", PRICE],
      ["line_items[0][quantity]", "1"],
      ["line_items[1][price]", ADDON],
      ["line_items[1][quantity]", "1"],
      ["client_reference_id", SLUG],
      ["metadata[slug]", SLUG],
      ["metadata[tier]", "foundation"],
      ["subscription_data[metadata][slug]", SLUG],
      ["subscription_data[metadata][tier]", "foundation"],
      ["metadata[addon]", "shop"],
      ["subscription_data[metadata][addon]", "shop"],
      ["success_url", `${RETURN}?checkout_session={CHECKOUT_SESSION_ID}`],
      ["cancel_url", RETURN],
    ]);
  });

  it("without the box ticked the request is still the one-line body", async () => {
    const { billing, requests } = harness(stripeApi(), { env: envWith(SHOP_ON) });
    await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN });
    expect(requests).toHaveLength(1);
    expect([...new URLSearchParams(requests[0]!.body ?? "")]).toEqual(ONE_LINE_BODY);
  });

  it("refuses, creating nothing, unless the Price is an active monthly USD $79 Price in test mode", async () => {
    for (const bad of [
      { unit_amount: 7800 },
      { unit_amount: 79 },
      { unit_amount: null },
      { currency: "cad" },
      { active: false },
      { livemode: true },
      { recurring: { interval: "year", interval_count: 1 } },
      { recurring: { interval: "month", interval_count: 2 } },
      { recurring: null },
    ]) {
      const { billing, requests } = harness(stripeApi(bad), { env: envWith(SHOP_ON) });
      const err = await refusal(() => billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN, shopAddon: true }));
      expect(err.kind, JSON.stringify(bad)).toBe("not_configured");
      expect(err.message).toContain("$79 a month");
      expect(requests.filter((r) => r.method === "POST")).toEqual([]);
    }
  });

  it("refuses without STRIPE_PRICE_SHOP_ADDON, or outside a mode that sells every tier, before any request", async () => {
    for (const env of [envWith({ ...SHOP_ON, [STRIPE_PRICE_SHOP_ADDON_ENV]: undefined }), envWith({ ...SHOP_ON, [STRIPE_PRICE_SHOP_ADDON_ENV]: "prod_wrong" }), envWith({ ...SHOP_ON, BILLING_TEST_TIERS_OPEN: undefined })]) {
      const { billing, requests } = harness(stripeApi(), { env });
      const err = await refusal(() => billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation", returnUrl: RETURN, shopAddon: true }));
      expect(["not_configured", "invalid_request"]).toContain(err.kind);
      expect(requests).toEqual([]);
    }
  });
});

describe("checkout.session.completed with the add-on line", () => {
  const completed = (metadata: Record<string, string>) => ({
    id: "evt_test_addon1",
    object: "event",
    api_version: "2026-08-26.dahlia",
    type: "checkout.session.completed",
    livemode: false,
    created: CREATED,
    data: {
      object: { id: SESSION, object: "checkout.session", livemode: false, mode: "subscription", status: "complete", payment_status: "paid", client_reference_id: SLUG, metadata, subscription: "sub_1TESTaddon" },
    },
  });
  const signed = (body: unknown) => {
    const rawBody = JSON.stringify(body);
    return { rawBody, signature: stripeSignatureHeader(rawBody, SECRET, CREATED) };
  };
  const lines = (prices: string[]) => () => json({ object: "list", data: prices.map((price, i) => ({ id: `li_${i}`, object: "item", price: { id: price } })), has_more: false });
  const env = (extra: Record<string, string | undefined> = {}) => envWith({ STRIPE_WEBHOOK_SECRET: SECRET, ...extra });

  it("with SHOP_ENABLED on, the tier's price plus the add-on's activates the plan", async () => {
    const { billing, delivered } = harness(lines([PRICE, ADDON]), { env: env(SHOP_ON) });
    const outcome = await billing.receiveWebhook(signed(completed({ slug: SLUG, tier: "foundation", addon: "shop" })));
    expect(outcome.outcome).toBe("delivered");
    expect(delivered[0]).toMatchObject({ type: "checkout.completed", tenantSlug: SLUG, tier: "foundation" });
  });

  it("with SHOP_ENABLED off, two lines are still a price mismatch, as before #181", async () => {
    const { billing, delivered } = harness(lines([PRICE, ADDON]), { env: env() });
    const outcome = await billing.receiveWebhook(signed(completed({ slug: SLUG, tier: "foundation", addon: "shop" })));
    expect(outcome).toMatchObject({ outcome: "ignored", reason: "price_mismatch" });
    expect(delivered).toEqual([]);
  });

  it("with the flag on, a second line that is not the add-on, or no add-on in the metadata, is a mismatch", async () => {
    for (const [prices, metadata] of [
      [[PRICE, "price_1OTHERprice"], { slug: SLUG, tier: "foundation", addon: "shop" }],
      [[PRICE, ADDON], { slug: SLUG, tier: "foundation" }],
      [[PRICE, PRICE], { slug: SLUG, tier: "foundation", addon: "shop" }],
      [[ADDON], { slug: SLUG, tier: "foundation", addon: "shop" }],
    ] as const) {
      const { billing } = harness(lines([...prices]), { env: env(SHOP_ON) });
      const outcome = await billing.receiveWebhook(signed(completed({ ...metadata })));
      expect(outcome, prices.join(",")).toMatchObject({ outcome: "ignored", reason: "price_mismatch" });
    }
  });
});

describe("subscription events when the plan carries the add-on line (issue #181 follow-up)", () => {
  const SUB = "sub_1TESTaddon";
  const event = (type: string, object: Record<string, unknown>) => ({ id: "evt_test_addon2", object: "event", api_version: "2026-08-26.dahlia", type, livemode: false, created: CREATED, data: { object } });
  const signed = (body: unknown) => {
    const rawBody = JSON.stringify(body);
    return { rawBody, signature: stripeSignatureHeader(rawBody, SECRET, CREATED) };
  };
  const sessions = () => json({ object: "list", data: [{ id: SESSION, object: "checkout.session", livemode: false, client_reference_id: SLUG }], has_more: false });
  const env = (extra: Record<string, string | undefined> = {}) => envWith({ STRIPE_WEBHOOK_SECRET: SECRET, ...extra });
  const items = (prices: string[]) => ({ object: "list", data: prices.map((price, i) => ({ id: `si_${i}`, price: { id: price } })), has_more: false });
  const subscription = (prices: string[], extra: Record<string, unknown> = {}) => ({ id: SUB, object: "subscription", livemode: false, status: "active", metadata: { slug: SLUG, tier: "foundation" }, items: items(prices), ...extra });
  const invoice = (prices: string[]) => ({
    id: "in_1TESTaddonfail",
    object: "invoice",
    livemode: false,
    status: "open",
    parent: { type: "subscription_details", subscription_details: { subscription: SUB, metadata: {} } },
    lines: { object: "list", data: prices.map((price) => ({ parent: { type: "subscription_item_details" }, pricing: { price_details: { price } } })), has_more: false },
  });

  it("customer.subscription.updated reads the tier from the plan's price and skips the add-on's", async () => {
    const { billing, delivered } = harness(sessions, { env: env(SHOP_ON) });
    await billing.receiveWebhook(signed(event("customer.subscription.updated", subscription([PRICE, ADDON]))));
    expect(delivered[0]).toMatchObject({ type: "subscription.updated", tenantSlug: SLUG, tier: "foundation" });
  });

  it("customer.subscription.deleted and invoice.payment_failed read the tier the same way, with no tier metadata to fall back on", async () => {
    const gone = harness(sessions, { env: env(SHOP_ON) });
    await gone.billing.receiveWebhook(signed(event("customer.subscription.deleted", subscription([ADDON, PRICE], { metadata: {}, status: "canceled", ended_at: CREATED - 60 }))));
    expect(gone.delivered[0]).toMatchObject({ type: "subscription.canceled", tier: "foundation" });

    const failed = harness(sessions, { env: env(SHOP_ON) });
    await failed.billing.receiveWebhook(signed(event("invoice.payment_failed", invoice([PRICE, ADDON]))));
    expect(failed.delivered[0]).toMatchObject({ type: "payment.failed", tier: "foundation" });
  });

  it("with STRIPE_PRICE_SHOP_ADDON unset, two prices are still unmapped, as on main", async () => {
    const { billing, delivered } = harness(sessions, { env: envWith({ STRIPE_WEBHOOK_SECRET: SECRET, [STRIPE_PRICE_SHOP_ADDON_ENV]: undefined }) });
    const outcome = await billing.receiveWebhook(signed(event("customer.subscription.updated", subscription([PRICE, ADDON]))));
    expect(outcome).toMatchObject({ outcome: "ignored", reason: "price_unmapped" });
    expect(delivered).toEqual([]);
  });

  it("an add-on line alone, or two plan prices, is still not a plan", async () => {
    for (const prices of [[ADDON], [PRICE, "price_1TESTgrowth299"]]) {
      const { billing, delivered } = harness(sessions, { env: env(SHOP_ON) });
      const outcome = await billing.receiveWebhook(signed(event("customer.subscription.updated", subscription(prices))));
      expect(outcome, prices.join(",")).toMatchObject({ outcome: "ignored", reason: "price_unmapped" });
      expect(delivered).toEqual([]);
    }
  });
});
