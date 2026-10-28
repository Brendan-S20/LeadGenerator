/**
 * Which billing provider a control uses (console slice 6, "build now,
 * gated"). The same posture as `transactionalEmailFromEnv`: a fake is never
 * handed out where a real customer could be on the other end.
 *
 * The fake is allowed only where `checkoutFakeAllowed` says so: local
 * development and the test suite (DATA_BACKEND is not postgres, VERCEL and
 * VERCEL_ENV are unset, NODE_ENV is not production). Everywhere else the
 * answer is Stripe or a refusal by name, never the in-memory fake.
 *
 * Subscription lifecycle and card update portal:
 *
 *   STRIPE_SECRET_KEY set (any value)   the Stripe adapter. Its gate then
 *                                       decides per call: a test key works, a
 *                                       live key refuses `live_disabled` until
 *                                       BILLING_LIVE_ENABLED=true, anything
 *                                       else refuses `not_configured`.
 *   unset, fake not allowed             the Stripe adapter anyway, which
 *                                       refuses every call `not_configured`.
 *                                       So production pause and cancel refuse,
 *                                       by name, until a key exists, and never
 *                                       "succeed" against an in-memory fake.
 *   unset, fake allowed                 `devFallback()`: files-mode dev and
 *                                       tests. Pass the registry's fake
 *                                       (`currentFakeBilling().subscriptions`),
 *                                       whose sessions the fake checkout
 *                                       created; a fresh fake would know none.
 *
 * Checkout reads `checkoutUsesStripe` first, then `checkoutFakeAllowed`. When
 * both are false the caller refuses before it installs or calls any provider.
 *
 * Synchronous and throw-free: building the adapter reads nothing. The key is
 * read, and the gate applied, when a call is made.
 */

import type { BillingEnv, SubscriptionControls } from "./lifecycle";
import { billingGateOf, STRIPE_SECRET_KEY_ENV, tierSaleOf } from "./lifecycle";
import type { SubscriptionPlanChange } from "./plan-change";
import type { SubscriptionPortal } from "./portal";
import type { TierSale } from "./tiers";
import { stripeBillingProvider, type StripeBillingOptions } from "./stripe";

/**
 * Which provider opens a customer's checkout (the account's Choose
 * Foundation), decided at call time:
 *
 *   DATA_BACKEND=postgres and STRIPE_SECRET_KEY is a Stripe key   Stripe. Its
 *       gate then decides: a test key opens a test session; a live key
 *       refuses `live_disabled` until BILLING_LIVE_ENABLED=true. A live key
 *       never falls back to the fake.
 *   anything else (files mode, or no usable key)                  false. The
 *       fake opens the checkout only if `checkoutFakeAllowed` is also true;
 *       otherwise checkout refuses `checkout_not_open` (issue #32). Files
 *       mode never uses Stripe even with a key set, so local development and
 *       the test suite never reach Stripe by accident.
 */
export function checkoutUsesStripe(env: BillingEnv = process.env): boolean {
  return env.DATA_BACKEND?.trim() === "postgres" && billingGateOf(env) !== "unconfigured";
}

/**
 * True only for local development and the test suite: DATA_BACKEND is not
 * postgres, VERCEL and VERCEL_ENV are unset (empty counts as unset), and
 * NODE_ENV is not production. The one rule for whether the in-memory fake may
 * open, settle, cancel or read a checkout. False anywhere a real customer
 * could be on the other end, so a deployment with no Stripe key refuses
 * checkout instead of selling through the fake (issue #32). `next start` sets
 * NODE_ENV=production, so a local production build gets no fake either.
 */
export function checkoutFakeAllowed(env: BillingEnv = process.env): boolean {
  const set = (name: string) => (env[name]?.trim() ?? "") !== "";
  if (env.DATA_BACKEND?.trim() === "postgres") return false;
  if (set("VERCEL") || set("VERCEL_ENV")) return false;
  return env.NODE_ENV?.trim() !== "production";
}

/**
 * True for a session the fake opened (`cs_test_fake_...`). The customer's
 * cancel goes back to whichever provider started the subscription: a fake
 * session to the fake, any other to Stripe, whatever is configured now.
 */
export function sessionOpenedByFake(sessionId: string): boolean {
  return sessionId.startsWith("cs_test_fake_");
}

/** Stripe when a key is set, or wherever the fake is not allowed (where no key refuses `not_configured`, by name). */
function useStripe(env: BillingEnv): boolean {
  return (env[STRIPE_SECRET_KEY_ENV]?.trim() ?? "") !== "" || !checkoutFakeAllowed(env);
}

export function subscriptionLifecycleFromEnv(
  env: BillingEnv = process.env,
  devFallback: () => SubscriptionControls,
  stripeOptions: Omit<StripeBillingOptions, "env"> = {},
): SubscriptionControls {
  if (useStripe(env)) return stripeBillingProvider({ ...stripeOptions, env }).subscriptions;
  return devFallback();
}

/**
 * Which card update portal the account page uses (INV-28 L10-gg5), chosen
 * exactly as `subscriptionLifecycleFromEnv` chooses: Stripe when a key is set
 * or wherever `checkoutFakeAllowed` is false (where no key refuses
 * `not_configured`, by name), else `devFallback()`, the registry's fake
 * (`currentFakeBilling().subscriptions`). Synchronous and throw-free.
 */
export function billingPortalFromEnv(
  env: BillingEnv = process.env,
  devFallback: () => SubscriptionPortal,
  stripeOptions: Omit<StripeBillingOptions, "env"> = {},
): SubscriptionPortal {
  if (useStripe(env)) return stripeBillingProvider({ ...stripeOptions, env }).subscriptions;
  return devFallback();
}

/**
 * Plan switching (issue #62), chosen exactly as the portal is: Stripe when a
 * key is set or wherever the fake is not allowed, else `devFallback()`.
 */
export function billingPlanChangeFromEnv(
  env: BillingEnv = process.env,
  devFallback: () => SubscriptionPlanChange,
  stripeOptions: Omit<StripeBillingOptions, "env"> = {},
): SubscriptionPlanChange {
  if (useStripe(env)) return stripeBillingProvider({ ...stripeOptions, env }).subscriptions;
  return devFallback();
}

/**
 * Which tiers the account page offers for a new checkout (issue #62,
 * ADR-0037), decided as checkout itself decides: on Stripe, by the key's
 * gate (a test key with BILLING_TEST_TIERS_OPEN=true sells every tier, a live
 * key only an available one); on the fake, which only runs in local
 * development and tests, every tier; with neither, only an available tier
 * (checkout then refuses `checkout_not_open` anyway). The adapters hold the
 * same rule on their own, so the page is never the only check.
 */
export function checkoutTierSale(env: BillingEnv = process.env): TierSale {
  if (checkoutUsesStripe(env)) return billingGateOf(env) === "test" ? tierSaleOf(env, "test") : "available_only";
  return checkoutFakeAllowed(env) ? "every_tier" : "available_only";
}

/** Which tiers a running plan may move to: by the session's own mode, a fake session's always every tier. */
export function planChangeTierSale(sessionId: string, env: BillingEnv = process.env): TierSale {
  if (sessionOpenedByFake(sessionId)) return checkoutFakeAllowed(env) ? "every_tier" : "available_only";
  return sessionId.startsWith("cs_test_") ? tierSaleOf(env, "test") : "available_only";
}
