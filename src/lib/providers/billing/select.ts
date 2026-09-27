/**
 * Which subscription lifecycle a console control uses (console slice 6,
 * "build now, gated"). The same posture as `transactionalEmailFromEnv`: a fake
 * is never handed out where a real customer could be on the other end.
 *
 *   STRIPE_SECRET_KEY set (any value)   the Stripe adapter. Its gate then
 *                                       decides per call: a test key works, a
 *                                       live key refuses `live_disabled` until
 *                                       BILLING_LIVE_ENABLED=true, anything
 *                                       else refuses `not_configured`.
 *   unset, DATA_BACKEND=postgres        the Stripe adapter anyway, which
 *                                       refuses every call `not_configured`.
 *                                       So production pause and cancel refuse,
 *                                       by name, until a key exists, and never
 *                                       "succeed" against an in-memory fake.
 *   unset, any other backend            `devFallback()`: files-mode dev and
 *                                       tests. Pass the registry's fake
 *                                       (`currentFakeBilling().subscriptions`),
 *                                       whose sessions the fake checkout
 *                                       created; a fresh fake would know none.
 *
 * Synchronous and throw-free: building the adapter reads nothing. The key is
 * read, and the gate applied, when a call is made.
 */

import type { BillingEnv, SubscriptionControls } from "./lifecycle";
import { STRIPE_SECRET_KEY_ENV } from "./lifecycle";
import type { SubscriptionPortal } from "./portal";
import { stripeBillingProvider, type StripeBillingOptions } from "./stripe";

/** The same choice as the lifecycle's, for the one call on it that needs a key. */
function useStripe(env: BillingEnv): boolean {
  return (env[STRIPE_SECRET_KEY_ENV]?.trim() ?? "") !== "" || env.DATA_BACKEND?.trim() === "postgres";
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
 * or under DATA_BACKEND=postgres (where no key refuses `not_configured`, by
 * name), else `devFallback()`, the registry's fake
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
