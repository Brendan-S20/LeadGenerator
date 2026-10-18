/**
 * The Foundation product and its monthly price, created in Stripe TEST mode
 * for `scripts/stripe-test-setup.ts` (docs/12-go-live.md, 5a). Here, not in
 * the script, so the Stripe requests stay inside `src/lib/providers` and are
 * tested against a scripted `fetch`.
 *
 * Refuses anything but a test-mode secret or restricted key (`sk_test_`,
 * `rk_test_`): a live key is refused by name before any request, whatever
 * BILLING_LIVE_ENABLED says. Every answer must say `livemode: false`.
 *
 * Safe to run twice. The price carries a fixed `lookup_key`; when an active
 * price with it exists and matches the ladder (the tier's `priceUsd` in USD
 * cents, monthly), it is reused and nothing is created. One that does not
 * match is refused, never edited: archive it in the Dashboard and run again.
 *
 *   GET  /v1/prices?lookup_keys[]=customerready_foundation_monthly&active=true&limit=1
 *   POST /v1/products  name=CustomerReady Foundation, metadata[tier]=foundation
 *   POST /v1/prices    product, unit_amount, currency=usd,
 *                      recurring[interval]=month, lookup_key, metadata[tier]
 *
 * The key is never printed or put in an error.
 */

import { z } from "zod";
import { STRIPE_API_VERSION } from "./stripe";
import { STRIPE_PRICE_ENV } from "./stripe-invoice";
import { tierById } from "./tiers";

export const FOUNDATION_LOOKUP_KEY = "customerready_foundation_monthly";

const PriceBody = z.object({
  id: z.string().regex(/^price_[A-Za-z0-9_]+$/),
  livemode: z.boolean(),
  active: z.boolean(),
  currency: z.string(),
  unit_amount: z.number().int().nullable(),
  recurring: z.object({ interval: z.string(), interval_count: z.number().int() }).nullable(),
  product: z.union([z.string(), z.object({ id: z.string() })]),
});
const PriceList = z.object({ data: z.array(PriceBody) });
const ProductBody = z.object({ id: z.string().regex(/^prod_[A-Za-z0-9_]+$/), livemode: z.boolean() });

export interface FoundationTestPrice {
  readonly productId: string;
  readonly priceId: string;
  /** True when an existing matching price was found and nothing was created. */
  readonly reused: boolean;
}

export interface TestSetupOptions {
  readonly secretKey: string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly idempotencyKey?: () => string;
}

export class StripeTestSetupError extends Error {
  readonly name = "StripeTestSetupError";
}

function testKeyOf(raw: string | undefined): string {
  const key = raw?.trim() ?? "";
  if (key === "") throw new StripeTestSetupError("STRIPE_SECRET_KEY is not set. Put a test-mode key (sk_test_) in the environment for this run.");
  if (/^(sk|rk)_live_/.test(key)) throw new StripeTestSetupError("STRIPE_SECRET_KEY is a live key. This script runs in test mode only and made no request.");
  if (!/^(sk|rk)_test_[A-Za-z0-9]+/.test(key)) throw new StripeTestSetupError("STRIPE_SECRET_KEY is not a Stripe test-mode secret key (sk_test_). No request was made.");
  return key;
}

export async function ensureFoundationTestPrice(options: TestSetupOptions): Promise<FoundationTestPrice> {
  const key = testKeyOf(options.secretKey);
  const doFetch = options.fetchImpl ?? fetch;
  const newKey = options.idempotencyKey ?? (() => globalThis.crypto.randomUUID());
  const tier = tierById("foundation");
  const cents = tier.priceUsd * 100;

  async function call<T>(method: "GET" | "POST", path: string, params: URLSearchParams, shape: z.ZodType<T>): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_API_VERSION };
    if (method === "POST") {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      headers["Idempotency-Key"] = newKey();
    }
    const url = `https://api.stripe.com${path}${method === "GET" ? `?${params.toString()}` : ""}`;
    const res = await doFetch(url, { method, headers, ...(method === "POST" ? { body: params.toString() } : {}), cache: "no-store" });
    if (!res.ok) throw new StripeTestSetupError(`Stripe answered ${res.status} to ${method} ${path}. Nothing after it was created.`);
    const parsed = shape.safeParse(await res.json());
    if (!parsed.success) throw new StripeTestSetupError(`Stripe's answer to ${method} ${path} was not the shape expected.`);
    if ((parsed.data as { livemode?: unknown }).livemode === true) throw new StripeTestSetupError("Stripe answered in live mode. Stopped.");
    return parsed.data;
  }

  const existing = await call(
    "GET",
    "/v1/prices",
    new URLSearchParams([
      ["lookup_keys[]", FOUNDATION_LOOKUP_KEY],
      ["active", "true"],
      ["limit", "1"],
    ]),
    PriceList,
  );
  const found = existing.data[0];
  if (found) {
    if (found.livemode) throw new StripeTestSetupError("Stripe answered in live mode. Stopped.");
    const matches = found.active && found.currency === "usd" && found.unit_amount === cents && found.recurring?.interval === "month" && found.recurring.interval_count === 1;
    if (!matches) {
      throw new StripeTestSetupError(
        `A test price with lookup key ${FOUNDATION_LOOKUP_KEY} exists but is not $${tier.priceUsd} a month in USD. Archive it in the Stripe Dashboard (test mode) and run again.`,
      );
    }
    return { productId: typeof found.product === "string" ? found.product : found.product.id, priceId: found.id, reused: true };
  }

  const product = await call(
    "POST",
    "/v1/products",
    new URLSearchParams([
      ["name", `CustomerReady ${tier.name}`],
      ["metadata[tier]", tier.id],
    ]),
    ProductBody,
  );
  const price = await call(
    "POST",
    "/v1/prices",
    new URLSearchParams([
      ["product", product.id],
      ["unit_amount", String(cents)],
      ["currency", "usd"],
      ["recurring[interval]", "month"],
      ["lookup_key", FOUNDATION_LOOKUP_KEY],
      ["metadata[tier]", tier.id],
    ]),
    PriceBody,
  );
  return { productId: product.id, priceId: price.id, reused: false };
}

/** The environment lines to set, in order. Ids only: no key, no secret. */
export function testSetupEnvLines(result: FoundationTestPrice): string[] {
  return [`${STRIPE_PRICE_ENV.foundation}=${result.priceId}`];
}
