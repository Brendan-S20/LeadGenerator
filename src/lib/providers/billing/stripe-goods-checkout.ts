/**
 * Hosted Stripe Checkout for goods on a connected account (issue #177, Shop
 * 4 of 8, ADR-0051 decision 2). A Checkout Session in payment mode, created
 * with the `Stripe-Account` header, so the charge, Stripe's fees, the refund
 * and any dispute all live on the business's own account: the business is
 * the merchant of record. Plain `fetch` through `connectRequest`, no SDK
 * (ADR-0005), under the same test-only gate as the rest of Connect.
 *
 * WHAT IS SENT. One `price_data` line per cart line, in whole cents, named
 * from the catalog at the moment of checkout; never a price from a cookie or
 * a form. Up to two flat-rate `shipping_options` and US address collection,
 * only when the buyer chose shipping. `automatic_tax[enabled]=true` only when
 * the shop's recorded choice is on (Brendan, Nov 10 2026, 2:37 PM ET: "Let
 * each shop choose Stripe Tax"); Stripe bills the business for Stripe Tax on
 * its own account. `client_reference_id` is the tenant slug, and the metadata
 * carries what the webhook needs to write the order without a second read.
 *
 * CARDS ONLY. An order is recorded when the money is confirmed, so checkout
 * offers only a method that confirms at once. `payment_method_types` is a
 * fixed list set here: what the business switches on in its own Stripe
 * settings does not add to it. Stripe removes this parameter from API version
 * 2026-09-30.endive; a newer STRIPE_API_VERSION needs
 * `allowed_payment_method_types` instead (a test holds the version).
 *
 * WHAT IS NEVER SENT. No `application_fee_amount`, no fee percent, no
 * `transfer_data`: CustomerReady takes no cut of a sale (Brendan, 2:28 PM ET,
 * "no sales cut"; ADR-0051 decision 3). A test reads this file to keep it so.
 *
 * Shapes read against docs.stripe.com/api/checkout/sessions/create as of the
 * knowledge this was written from. Unexercised against Stripe: the first
 * test-mode order is Brendan's run.
 */

import { z } from "zod";
import { BillingError } from "./errors";
import { CONNECTED_ACCOUNT_ID, assertAccountId, connectRequest, type StripeConnectOptions } from "./stripe-connect";

export const CHECKOUT_SESSION_ID_PATTERN = /^cs_test_[A-Za-z0-9_]{1,200}$/;
/** On the PaymentIntent, which Stripe copies to its charge: a refund event can then be told from the business's other charges. */
export const SHOP_CHARGE_METADATA_KEY = "cr_shop";
/** The hosted page's origin. The cart page's CSP lets its form redirect here and nowhere else off the tenant's origin. */
export const STRIPE_CHECKOUT_ORIGIN = "https://checkout.stripe.com";

export const GOODS_CHECKOUT_LIMITS = Object.freeze({
  lines: 12,
  qtyPerLine: 20,
  /** Stripe's limit on a `product_data[name]`. */
  name: 250,
  description: 500,
  shippingOptions: 2,
  shippingLabel: 60,
  metadataKeys: 50,
  metadataValue: 500,
});

export interface GoodsCheckoutLine {
  readonly name: string;
  /** Shown under the name on the hosted page: the size, color and personalization. Null for none. */
  readonly description: string | null;
  readonly unitCents: number;
  readonly qty: number;
}

export interface GoodsShippingOption {
  readonly label: string;
  readonly cents: number;
}

export interface GoodsCheckoutArgs {
  readonly accountId: string;
  readonly tenantSlug: string;
  readonly lines: readonly GoodsCheckoutLine[];
  /** Shipping chosen: collect a US address and offer these flat rates. Pickup: neither. */
  readonly shipping: { readonly kind: "ship"; readonly options: readonly GoodsShippingOption[] } | { readonly kind: "pickup" };
  readonly automaticTax: boolean;
  /** On the tenant's own host. `{CHECKOUT_SESSION_ID}` in the success URL is filled in by Stripe. */
  readonly successUrl: string;
  readonly cancelUrl: string;
  readonly metadata: Readonly<Record<string, string>>;
  readonly idempotencyKey: string;
}

export interface GoodsCheckoutResult {
  readonly sessionId: string;
  readonly url: string;
}

export interface GoodsCheckoutProvider {
  createSession(args: GoodsCheckoutArgs): Promise<GoodsCheckoutResult>;
}

const CreatedSession = z.object({
  id: z.string().regex(CHECKOUT_SESSION_ID_PATTERN),
  object: z.literal("checkout.session"),
  url: z.string().url().startsWith("https://"),
  livemode: z.boolean(),
  client_reference_id: z.string().nullable().optional(),
});

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A return URL on the tenant's own host: https, or http on a local host for a test run. The message never echoes it. */
export function assertTenantReturnUrl(value: unknown, what: string): string {
  const bad = (why: string): never => {
    throw new BillingError("invalid_request", `A goods checkout needs a ${what} URL ${why}.`);
  };
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) return bad("(an absolute URL string)");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return bad("that parses as an absolute URL");
  }
  if (url.username !== "" || url.password !== "") return bad("with no credentials in it");
  const host = url.hostname.toLowerCase();
  const local = LOCAL.has(host) || host.endsWith(".localhost");
  if (url.protocol === "https:") return url.href;
  if (url.protocol === "http:" && local) return url.href;
  return bad("over https");
}

const invalid = (why: string): never => {
  throw new BillingError("invalid_request", `A goods checkout ${why}.`);
};

const oneLine = (s: string, max: number) => s.trim().length >= 1 && s.length <= max && !/[\r\n\0]/.test(s);

/** The form body for `POST /v1/checkout/sessions`, every rule above applied. Exported so a test can read it without a request. */
export function goodsCheckoutParams(args: GoodsCheckoutArgs): URLSearchParams {
  assertAccountId(args.accountId);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(args.tenantSlug)) invalid("needs a tenant slug");
  if (args.lines.length < 1 || args.lines.length > GOODS_CHECKOUT_LIMITS.lines) invalid(`carries 1 to ${GOODS_CHECKOUT_LIMITS.lines} lines`);
  if (!/^[A-Za-z0-9:_-]{8,200}$/.test(args.idempotencyKey)) invalid("needs a stable idempotency key");
  const params = new URLSearchParams();
  params.append("mode", "payment");
  params.append("payment_method_types[0]", "card");
  params.append("client_reference_id", args.tenantSlug);
  args.lines.forEach((line, i) => {
    if (!oneLine(line.name, GOODS_CHECKOUT_LIMITS.name)) invalid("needs a one-line name on every line");
    if (line.description !== null && !oneLine(line.description, GOODS_CHECKOUT_LIMITS.description)) invalid("needs a one-line description or none");
    if (!Number.isInteger(line.unitCents) || line.unitCents < 0 || line.unitCents > 10_000_000) invalid("needs whole-cent prices");
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > GOODS_CHECKOUT_LIMITS.qtyPerLine) invalid(`needs a quantity from 1 to ${GOODS_CHECKOUT_LIMITS.qtyPerLine}`);
    params.append(`line_items[${i}][price_data][currency]`, "usd");
    params.append(`line_items[${i}][price_data][unit_amount]`, String(line.unitCents));
    params.append(`line_items[${i}][price_data][product_data][name]`, line.name.trim());
    if (line.description !== null) params.append(`line_items[${i}][price_data][product_data][description]`, line.description.trim());
    params.append(`line_items[${i}][quantity]`, String(line.qty));
  });
  if (args.shipping.kind === "ship") {
    const options = args.shipping.options;
    if (options.length < 1 || options.length > GOODS_CHECKOUT_LIMITS.shippingOptions) invalid("with shipping needs one or two flat rates");
    params.append("shipping_address_collection[allowed_countries][0]", "US");
    options.forEach((o, i) => {
      if (!oneLine(o.label, GOODS_CHECKOUT_LIMITS.shippingLabel)) invalid("needs a one-line label on every shipping option");
      if (!Number.isInteger(o.cents) || o.cents < 0 || o.cents > 50_000) invalid("needs whole-cent shipping prices");
      params.append(`shipping_options[${i}][shipping_rate_data][type]`, "fixed_amount");
      params.append(`shipping_options[${i}][shipping_rate_data][display_name]`, o.label.trim());
      params.append(`shipping_options[${i}][shipping_rate_data][fixed_amount][amount]`, String(o.cents));
      params.append(`shipping_options[${i}][shipping_rate_data][fixed_amount][currency]`, "usd");
    });
  }
  if (args.automaticTax) params.append("automatic_tax[enabled]", "true");
  const keys = Object.keys(args.metadata);
  if (keys.length > GOODS_CHECKOUT_LIMITS.metadataKeys) invalid("carries too much metadata");
  for (const key of keys) {
    const value = args.metadata[key] as string;
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key) || value.length > GOODS_CHECKOUT_LIMITS.metadataValue) invalid("carries metadata outside Stripe's limits");
    params.append(`metadata[${key}]`, value);
  }
  params.append(`payment_intent_data[metadata][${SHOP_CHARGE_METADATA_KEY}]`, args.tenantSlug);
  params.append("success_url", assertTenantReturnUrl(args.successUrl, "success"));
  params.append("cancel_url", assertTenantReturnUrl(args.cancelUrl, "cancel"));
  return params;
}

export function stripeGoodsCheckoutProvider(options: StripeConnectOptions = {}): GoodsCheckoutProvider {
  return {
    async createSession(args) {
      const params = goodsCheckoutParams(args);
      const session = await connectRequest(
        options,
        "goods.createCheckoutSession",
        { method: "POST", path: "/v1/checkout/sessions", params, account: args.accountId, idempotencyKey: args.idempotencyKey },
        CreatedSession,
      );
      if (session.livemode) throw new BillingError("malformed_response", "Stripe opened a live-mode checkout under a test key.");
      if (session.client_reference_id !== args.tenantSlug) throw new BillingError("malformed_response", "Stripe opened a checkout for a different tenant reference.");
      const url = new URL(session.url);
      if (url.username !== "" || url.password !== "") throw new BillingError("malformed_response", "Stripe returned a checkout URL that is not plain https.");
      return { sessionId: session.id, url: url.href };
    },
  };
}

export { CONNECTED_ACCOUNT_ID };
