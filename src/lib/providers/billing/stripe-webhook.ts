/**
 * Stripe webhook events, mapped to ours (`./events`). Pure: the shapes and
 * the field mapping. The signature check is `./webhook-signature`; the reads
 * a mapping needs (the checkout session behind a subscription) and the
 * delivery to the app's handler live in `./stripe` (`receiveWebhook`).
 *
 * A body reaches here only after its signature verified, so its fields are
 * Stripe's own. Even so, only what each mapping needs is read, and zod strips
 * the rest: no customer name, email, address or card travels on from here.
 *
 *   Stripe `type`                   ours                   read from the object
 *   checkout.session.completed      checkout.completed     `id`, `livemode`, `mode`
 *                                                          (subscription only),
 *                                                          `status` complete,
 *                                                          `payment_status` paid or
 *                                                          no_payment_required,
 *                                                          `client_reference_id`
 *                                                          (our slug, also in
 *                                                          `metadata.slug`),
 *                                                          `metadata.tier`
 *   customer.subscription.deleted   subscription.canceled  `id`, `livemode`,
 *                                                          `ended_at` or `canceled_at`,
 *                                                          the one item price's tier,
 *                                                          else `metadata.tier`
 *   customer.subscription.updated   subscription.updated   `id`, `livemode`,
 *                                                          `pending_update` (a change
 *                                                          still waiting is ignored),
 *                                                          the one item price's tier
 *                                                          (issue #62, plan switching)
 *   invoice.payment_failed          payment.failed         `id`, `livemode`,
 *                                                          `parent.subscription_details`
 *                                                          (`subscription`), the
 *                                                          subscription line price's
 *                                                          tier, else `metadata.tier`
 *   invoice.paid                    invoice.paid           the envelope only, handed to
 *                                                          `invoicePaidEvent`, which
 *                                                          re-reads the invoice (INV-28,
 *                                                          sprint hh condition)
 *
 * The session id and our slug for a subscription or an invoice come from the
 * Checkout Session that started the subscription (the list filter
 * `subscription=`), the same read `invoicePaidEvent` makes, never from a
 * metadata value alone.
 *
 * `occurredAt` is fixed by the event, never the clock: the event's `created`
 * for checkout and payment failure, and the subscription's own end for a
 * cancel (`ended_at`, else `canceled_at`), which is also the date our own
 * cancel records (`subscriptions.cancel`'s `effectiveAt`). A replayed event
 * therefore maps to the identical event, and the handler's key dedupes it.
 *
 * Shapes read against docs.stripe.com/api/events/object,
 * /api/checkout/sessions/object, /api/subscriptions/object and
 * /api/invoices/object on 2026-10-17. Unexercised against Stripe.
 */

import { z } from "zod";
import type { BillingEnv } from "./lifecycle";
import { onePlanPrice } from "./stripe-invoice";
import { isTierId, type TierId } from "./tiers";

export const STRIPE_EVENT_ID = /^evt_[A-Za-z0-9_]{1,200}$/;
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9_]{1,200}$/;
const SUBSCRIPTION_ID = /^sub_[A-Za-z0-9_]{1,200}$/;
const INVOICE_ID = /^in_[A-Za-z0-9_]{1,200}$/;
const PRICE_ID = /^price_[A-Za-z0-9_]{1,200}$/;

const Unix = z.number().int().nonnegative();
const ref = (pattern: RegExp) => z.union([z.string().regex(pattern), z.object({ id: z.string().regex(pattern) })]);
const idOf = (value: string | { id: string }): string => (typeof value === "string" ? value : value.id);
const Metadata = z.record(z.string(), z.string()).nullable().optional();

/** The five types this route acts on. Any other type is answered 200 and changes nothing. */
export const HANDLED_STRIPE_EVENT_TYPES = Object.freeze([
  "checkout.session.completed",
  "customer.subscription.deleted",
  "customer.subscription.updated",
  "invoice.payment_failed",
  "invoice.paid",
] as const);
export type HandledStripeEventType = (typeof HANDLED_STRIPE_EVENT_TYPES)[number];

export function isHandledStripeEventType(type: string): type is HandledStripeEventType {
  return (HANDLED_STRIPE_EVENT_TYPES as readonly string[]).includes(type);
}

/** Every event's envelope. `data.object` is read by each type's own shape below. */
export const StripeEventEnvelope = z.object({
  id: z.string().regex(STRIPE_EVENT_ID),
  object: z.literal("event"),
  type: z.string().min(1).max(200),
  livemode: z.boolean(),
  created: Unix,
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});
export type StripeEvent = z.infer<typeof StripeEventEnvelope>;

export const CheckoutCompletedObject = z.object({
  id: z.string().regex(SESSION_ID),
  livemode: z.boolean(),
  mode: z.string(),
  status: z.string().nullable().optional(),
  payment_status: z.string(),
  client_reference_id: z.string().nullable().optional(),
  metadata: Metadata,
  // Issue #55: what the buyer agreed to on Stripe's page. `terms_of_service` is "accepted" only when the session required it.
  consent: z
    .object({ terms_of_service: z.string().nullable().optional() })
    .passthrough()
    .nullable()
    .optional(),
});

export const SubscriptionDeletedObject = z.object({
  id: z.string().regex(SUBSCRIPTION_ID),
  livemode: z.boolean(),
  ended_at: Unix.nullable().optional(),
  canceled_at: Unix.nullable().optional(),
  metadata: Metadata,
  items: z
    .object({ data: z.array(z.object({ price: ref(PRICE_ID).nullable().optional() })), has_more: z.boolean().optional() })
    .optional(),
});

/** Issue #62: a plan change lands as an update whose one item carries the new price. */
export const SubscriptionUpdatedObject = SubscriptionDeletedObject.extend({
  pending_update: z.unknown().nullable().optional(),
  /** Issue #251: null when collection runs, an object while it is paused. Only its presence is read. */
  pause_collection: z.object({ behavior: z.string() }).passthrough().nullable().optional(),
});

export const PaymentFailedObject = z.object({
  id: z.string().regex(INVOICE_ID),
  livemode: z.boolean(),
  parent: z
    .object({
      subscription_details: z.object({ subscription: ref(SUBSCRIPTION_ID), metadata: Metadata }).nullable().optional(),
    })
    .nullable()
    .optional(),
  lines: z
    .object({
      data: z.array(
        z.object({
          parent: z.object({ type: z.string() }).nullable().optional(),
          pricing: z.object({ price_details: z.object({ price: ref(PRICE_ID) }).nullable().optional() }).nullable().optional(),
        }),
      ),
      has_more: z.boolean().optional(),
    })
    .optional(),
});

/** A tier id from our own metadata, or null. */
export function metadataTier(metadata: Readonly<Record<string, string>> | null | undefined): TierId | null {
  const tier = metadata?.tier;
  return typeof tier === "string" && isTierId(tier) ? tier : null;
}

/** The one distinct price on a subscription's items, or null for none, several, or a cut-short list. */
export function subscriptionItemPrice(sub: z.infer<typeof SubscriptionDeletedObject>, env?: BillingEnv): string | null {
  if (!sub.items || sub.items.has_more) return null;
  const prices = new Set(sub.items.data.map((item) => (item.price ? idOf(item.price) : null)).filter((p): p is string => p !== null));
  return onePlanPrice(prices, env);
}

/** The one distinct price on an invoice's subscription lines, as `subscriptionPriceOf` reads a paid invoice. */
export function failedInvoicePrice(invoice: z.infer<typeof PaymentFailedObject>, env?: BillingEnv): string | null {
  if (!invoice.lines || invoice.lines.has_more) return null;
  const prices = new Set<string>();
  for (const line of invoice.lines.data) {
    if (line.parent?.type !== "subscription_item_details") continue;
    const price = line.pricing?.price_details?.price;
    if (price) prices.add(idOf(price));
  }
  return onePlanPrice(prices, env);
}

export function failedInvoiceSubscription(invoice: z.infer<typeof PaymentFailedObject>): string | null {
  const sub = invoice.parent?.subscription_details?.subscription;
  return sub ? idOf(sub) : null;
}

/** When a deleted subscription ended: its own `ended_at`, else `canceled_at`, else the event's time. */
export function subscriptionEndOf(sub: z.infer<typeof SubscriptionDeletedObject>, eventCreated: number): Date {
  return new Date((sub.ended_at ?? sub.canceled_at ?? eventCreated) * 1000);
}

/** A completed checkout that has been paid for. An `unpaid` session (a delayed payment method) does not activate a plan. */
export function checkoutPaid(session: z.infer<typeof CheckoutCompletedObject>): boolean {
  return session.mode === "subscription" && (session.status ?? "complete") === "complete" && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
}
