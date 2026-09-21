/**
 * The live billing adapter: Stripe Checkout and webhooks.
 *
 * Not implemented. This sprint (2026-09-21-e) ships the interface and the
 * fake only; wiring a real key is a separate, later call, because a live
 * charge needs a compliance pass on the checkout, receipt and cancellation
 * copy (the mandated fee-and-free-GBP disclosure, docs/03-compliance.md)
 * that has not happened yet. Every method here throws `not_configured`.
 *
 * What it would need, verified against docs.stripe.com on 2026-09-21 rather
 * than memory:
 *
 * Environment:
 *   STRIPE_SECRET_KEY                     server-side key, `sk_live_...` in
 *                                          production, `sk_test_...` in test.
 *   STRIPE_WEBHOOK_SECRET                  `whsec_...`, to verify the
 *                                          `Stripe-Signature` header via
 *                                          `stripe.webhooks.constructEvent`.
 *   STRIPE_PRICE_FOUNDATION,
 *   STRIPE_PRICE_GROWTH,
 *   STRIPE_PRICE_COMMAND                   one recurring Price id per tier in
 *                                          `./tiers`. A subscription-mode
 *                                          Checkout Session is created from a
 *                                          Price, not a raw amount, so each
 *                                          tier needs its Price provisioned
 *                                          in the Stripe dashboard first.
 *
 * Shape (docs.stripe.com/api/checkout/sessions/object,
 * docs.stripe.com/api/events/types):
 *   `POST /v1/checkout/sessions` with `mode: "subscription"` returns a
 *   Session whose `id` is `cs_...` (`cs_test_...` in test mode), whose
 *   `livemode` is `false` in test mode, whose `status` is one of `"open"`,
 *   `"complete"`, `"expired"`, and whose `url` is the hosted Checkout page to
 *   redirect the customer to; that `url` is what `createCheckoutSession`
 *   would return as `redirectPath` here, a full external URL despite the
 *   field's name (see the comment on `CheckoutSessionResult` in
 *   `../types.ts`).
 *
 *   Webhook event `type` values this adapter would map onto ours (see
 *   `./events.ts` for the full mapping and its rationale):
 *     `checkout.session.completed`    -> `"checkout.completed"`
 *     `customer.subscription.deleted` -> `"subscription.canceled"`
 *     `invoice.payment_failed`        -> `"payment.failed"`
 *
 * Every 429 and 5xx would get the same full-jitter retry the rest of this
 * codebase uses (`places/google.ts`); that retry loop is not written here,
 * because implementing it against an endpoint nobody has called, with no key
 * to exercise it against, produces code nobody has tested, not code that
 * works. Write it when the key exists.
 */

import type { BillingProvider } from "../types";
import { BillingError } from "./errors";

export interface StripeBillingOptions {
  secretKey?: string;
  webhookSecret?: string;
  fetchImpl?: typeof fetch;
}

const NOT_IMPLEMENTED =
  "stripeBillingProvider is an unimplemented stub (ADR-0005, 2026-09-21-e). See the module comment " +
  "in src/lib/providers/billing/stripe.ts for what it needs before a line of live HTTP is written.";

export function stripeBillingProvider(_options: StripeBillingOptions = {}): BillingProvider {
  return {
    async createCheckoutSession() {
      throw new BillingError("not_configured", NOT_IMPLEMENTED);
    },
    onEvent() {
      throw new BillingError("not_configured", NOT_IMPLEMENTED);
    },
  };
}
