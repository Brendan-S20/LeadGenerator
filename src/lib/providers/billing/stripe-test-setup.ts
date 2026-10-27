/**
 * Each tier's product and monthly price, created in Stripe TEST mode for
 * `scripts/stripe-test-setup.ts` (docs/12-go-live.md, 5a; issue #62 added
 * Growth at $299 and Command at $549 beside Foundation at $149). Here, not in
 * the script, so the Stripe requests stay inside `src/lib/providers` and are
 * tested against a scripted `fetch`.
 *
 * Refuses anything but a test-mode secret or restricted key (`sk_test_`,
 * `rk_test_`): a live key is refused by name before any request, whatever
 * BILLING_LIVE_ENABLED says. Every answer must say `livemode: false`.
 *
 * Issue #62: `ensureAllTierTestPrices` reads `GET /v1/account` first and
 * stops, with nothing created, unless the key belongs to the account named
 * (the CustomerReady sandbox, `STRIPE_SANDBOX_ACCOUNT_ID`). A test key of any
 * other account, a live account included, creates nothing.
 *
 * Safe to run twice. The price carries a fixed `lookup_key`; when an active
 * price with it exists and matches the ladder (the tier's `priceUsd` in USD
 * cents, monthly), it is reused and nothing is created. One that does not
 * match is refused, never edited: archive it in the Dashboard and run again.
 *
 *   GET  /v1/account   (all tiers only: the id must be the sandbox's)
 *   GET  /v1/prices?lookup_keys[]=customerready_<tier>_monthly&active=true&limit=1
 *   POST /v1/products  name=CustomerReady <Tier>, metadata[tier]=<tier>
 *   POST /v1/prices    product, unit_amount, currency=usd,
 *                      recurring[interval]=month, lookup_key, metadata[tier]
 *
 * The key is never printed or put in an error.
 */

import { z } from "zod";
import { STRIPE_API_VERSION } from "./stripe";
import { STRIPE_PRICE_ENV } from "./stripe-invoice";
import { TIERS, tierById, type TierId } from "./tiers";

/** The CustomerReady Stripe sandbox (issue #62, Brendan 2026-10-24): the one account this setup may create prices in. */
export const STRIPE_SANDBOX_ACCOUNT_ID = "acct_1UKhfyHgpa5ZYxD4";

export function tierLookupKey(tier: TierId): string {
  return `customerready_${tier}_monthly`;
}

export const FOUNDATION_LOOKUP_KEY = tierLookupKey("foundation");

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
const AccountBody = z.object({ id: z.string().regex(/^acct_[A-Za-z0-9]+$/) });

export interface TierTestPrice {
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

/** Kept for the name the go-live doc used: Foundation only. */
export type FoundationTestPrice = TierTestPrice;

export function ensureFoundationTestPrice(options: TestSetupOptions): Promise<FoundationTestPrice> {
  return ensureTierTestPrice("foundation", options);
}

export type AllTierTestPrices = Readonly<Record<TierId, TierTestPrice>>;

/**
 * Issue #62: all three tiers, in ladder order, after checking the key's
 * account is `expectAccount`. Stops at the first failure; tiers before it may
 * exist and are reused on the next run.
 */
export async function ensureAllTierTestPrices(options: TestSetupOptions & { readonly expectAccount: string }): Promise<AllTierTestPrices> {
  const key = testKeyOf(options.secretKey);
  const doFetch = options.fetchImpl ?? fetch;
  const res = await doFetch("https://api.stripe.com/v1/account", { method: "GET", headers: { Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_API_VERSION }, cache: "no-store" });
  if (!res.ok) throw new StripeTestSetupError(`Stripe answered ${res.status} to GET /v1/account. Nothing was created.`);
  const account = AccountBody.safeParse(await res.json());
  if (!account.success) throw new StripeTestSetupError("Stripe's answer to GET /v1/account was not the shape expected. Nothing was created.");
  if (account.data.id !== options.expectAccount) {
    throw new StripeTestSetupError(`STRIPE_SECRET_KEY belongs to a Stripe account other than ${options.expectAccount}. Nothing was created.`);
  }
  const out: Partial<Record<TierId, TierTestPrice>> = {};
  for (const tier of TIERS) out[tier.id] = await ensureTierTestPrice(tier.id, options);
  return out as AllTierTestPrices;
}

export async function ensureTierTestPrice(tierId: TierId, options: TestSetupOptions): Promise<TierTestPrice> {
  const key = testKeyOf(options.secretKey);
  const doFetch = options.fetchImpl ?? fetch;
  const newKey = options.idempotencyKey ?? (() => globalThis.crypto.randomUUID());
  const tier = tierById(tierId);
  const cents = tier.priceUsd * 100;
  const lookupKey = tierLookupKey(tier.id);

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
      ["lookup_keys[]", lookupKey],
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
        `A test price with lookup key ${lookupKey} exists but is not $${tier.priceUsd} a month in USD. Archive it in the Stripe Dashboard (test mode) and run again.`,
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
      ["lookup_key", lookupKey],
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

/** All three tiers' lines, in ladder order. Ids only. */
export function allTierEnvLines(results: AllTierTestPrices): string[] {
  return TIERS.map((tier) => `${STRIPE_PRICE_ENV[tier.id]}=${results[tier.id].priceId}`);
}
