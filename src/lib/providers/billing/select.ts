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

import type { BillingEnv, SubscriptionLifecycle } from "./lifecycle";
import { STRIPE_SECRET_KEY_ENV } from "./lifecycle";
import { stripeBillingProvider, type StripeBillingOptions } from "./stripe";

export function subscriptionLifecycleFromEnv(
  env: BillingEnv = process.env,
  devFallback: () => SubscriptionLifecycle,
  stripeOptions: Omit<StripeBillingOptions, "env"> = {},
): SubscriptionLifecycle {
  const keySet = (env[STRIPE_SECRET_KEY_ENV]?.trim() ?? "") !== "";
  if (keySet || env.DATA_BACKEND?.trim() === "postgres") return stripeBillingProvider({ ...stripeOptions, env }).subscriptions;
  return devFallback();
}
