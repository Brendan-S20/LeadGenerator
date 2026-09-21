/**
 * Billing events. The app registers one handler (`BillingProvider.onEvent`)
 * and the provider delivers events to it; there is no polling and no queue
 * to keep in sync with Stripe's own.
 *
 * Names are ours and simplified, but chosen to not contradict Stripe's own
 * model, so the live adapter is a drop-in rather than a redesign. Verified
 * against docs.stripe.com/api/events/types on 2026-09-21, the mapping is:
 *
 *   ours                    Stripe webhook `type`
 *   ----                    ----------------------
 *   checkout.completed      checkout.session.completed
 *   subscription.canceled   customer.subscription.deleted
 *   payment.failed          invoice.payment_failed
 *
 * `test` mirrors Stripe's own `livemode` field on the object each event
 * wraps (`false` in Stripe's test mode, verified against
 * docs.stripe.com/api/checkout/sessions/object the same day), except spelled
 * as a positive so a log line or a receipt can say `TEST` rather than infer
 * it from a double negative.
 */

import type { TierId } from "./tiers";

export type BillingEventType = "checkout.completed" | "subscription.canceled" | "payment.failed";

interface BillingEventBase {
  readonly sessionId: string;
  readonly tenantSlug: string;
  readonly tier: TierId;
  readonly occurredAt: Date;
  /** True for every event this sprint's fake ever emits, and for every real Stripe test-mode event once the live adapter exists. */
  readonly test: boolean;
}

export interface CheckoutCompletedEvent extends BillingEventBase {
  readonly type: "checkout.completed";
}

export interface SubscriptionCanceledEvent extends BillingEventBase {
  readonly type: "subscription.canceled";
}

export interface PaymentFailedEvent extends BillingEventBase {
  readonly type: "payment.failed";
}

export type BillingEvent = CheckoutCompletedEvent | SubscriptionCanceledEvent | PaymentFailedEvent;

export type BillingEventHandler = (event: BillingEvent) => void | Promise<void>;
