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
 *   subscription.updated    customer.subscription.updated   (issue #62: the
 *                           tier of the subscription's one item price, after
 *                           a plan change or any other update)
 *   payment.failed          invoice.payment_failed
 *   invoice.paid            invoice.paid   (sprint 2026-09-27-hh; the invoice
 *                           object read against docs.stripe.com/api/invoices/object
 *                           on 2026-09-28: `amount_paid`, `currency`,
 *                           `billing_reason`, `status_transitions.paid_at`,
 *                           `parent.subscription_details.subscription`, and
 *                           each line's `pricing.price_details.price`)
 *
 * The signed webhook route (`/api/billing/stripe`) maps all five, in
 * `./stripe-webhook.ts` and `stripeBillingProvider().receiveWebhook`.
 *
 * `test` mirrors Stripe's own `livemode` field on the object each event
 * wraps (`false` in Stripe's test mode, verified against
 * docs.stripe.com/api/checkout/sessions/object the same day), except spelled
 * as a positive so a log line or a receipt can say `TEST` rather than infer
 * it from a double negative.
 */

import type { TierId } from "./tiers";

export type BillingEventType = "checkout.completed" | "subscription.canceled" | "subscription.updated" | "payment.failed" | "invoice.paid";

interface BillingEventBase {
  readonly sessionId: string;
  readonly tenantSlug: string;
  readonly tier: TierId;
  readonly occurredAt: Date;
  /** True for every event this sprint's fake ever emits, and for every real Stripe test-mode event once the live adapter exists. */
  readonly test: boolean;
  /**
   * The provider's own event id (Stripe's `evt_...`) when the event arrived
   * by webhook. The handler records it beside the content key, so a replayed
   * delivery is a no-op by id as well as by content. Absent from the fake's
   * events and from our own cancel.
   */
  readonly providerEventId?: string;
}

export interface CheckoutCompletedEvent extends BillingEventBase {
  readonly type: "checkout.completed";
  /**
   * Issue #55: Stripe's `consent.terms_of_service` on the completed session:
   * "accepted" when the buyer ticked Stripe's required Terms box, null when
   * the session did not ask. Absent from the fake, which asks nothing.
   */
  readonly termsOfService?: "accepted" | null;
}

export interface SubscriptionCanceledEvent extends BillingEventBase {
  readonly type: "subscription.canceled";
}

/**
 * Issue #62: the subscription's plan as the provider holds it now, `tier`
 * read from its one item's price. Sent after a plan change, and also after
 * any other update (a renewal, a pause, a scheduled cancel), where the tier
 * is unchanged and the handler changes nothing.
 */
export interface SubscriptionUpdatedEvent extends BillingEventBase {
  readonly type: "subscription.updated";
  /**
   * Issue #251: whether the provider holds the subscription's collection
   * paused on this update (Stripe's `pause_collection` set), false when it is
   * clear. Absent when the source does not say (the fake, or an object that
   * omits the field), and then the handler moves no site.
   */
  readonly paused?: boolean;
}

export interface PaymentFailedEvent extends BillingEventBase {
  readonly type: "payment.failed";
}

/** Stripe's `billing_reason`, folded to the two the app tells apart: the subscription's first invoice, a renewal, or anything else. */
export type InvoiceBillingReason = "subscription_create" | "subscription_cycle" | "other";

/**
 * A paid invoice: a renewal, a recovered past-due charge, or a subscription's
 * first invoice (Stripe's `invoice.paid`). Not a `BillingEventBase`: `tier`
 * here is the tier of the invoice's OWN price, null when that price maps to
 * no tier, never the tenant's current tier and never a guess.
 *
 * Every field is the provider's: the Stripe adapter reads them from the
 * invoice it re-reads by id under our key (`invoicePaidEvent`), never from a
 * webhook body; the fake from its own session (`payInvoice`). No customer
 * name, email or card rides on it.
 */
export interface InvoicePaidEvent {
  readonly type: "invoice.paid";
  /** The checkout session that started the invoice's subscription. */
  readonly sessionId: string;
  readonly tenantSlug: string;
  /** The provider's invoice id (`in_...`): a receipt's key, so a replay never writes a second row. */
  readonly invoiceId: string;
  /** `amount_paid`, integer minor units. */
  readonly amountPaidCents: number;
  /** Lowercase ISO 4217 code. */
  readonly currency: string;
  readonly tier: TierId | null;
  readonly billingReason: InvoiceBillingReason;
  /** When the invoice was paid (`status_transitions.paid_at`). */
  readonly occurredAt: Date;
  /** Mirrors the invoice's own `livemode`, as every other event's `test` does. */
  readonly test: boolean;
  /** As on `BillingEventBase`: Stripe's `evt_...` when the event arrived by webhook. */
  readonly providerEventId?: string;
}

export type BillingEvent = CheckoutCompletedEvent | SubscriptionCanceledEvent | SubscriptionUpdatedEvent | PaymentFailedEvent | InvoicePaidEvent;

export type BillingEventHandler = (event: BillingEvent) => void | Promise<void>;
