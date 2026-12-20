/**
 * Stripe's paid invoice, mapped to our `InvoicePaidEvent` (sprint 2026-09-27-hh
 * wave C). Pure: the shapes, the price-to-tier map and the field mapping. The
 * reads live in `./stripe` (`invoicePaidEvent`), which re-reads the invoice
 * by id under our key and never takes a field from a webhook body but the id.
 *
 * Shapes verified against docs.stripe.com on 2026-09-28, not memory, and not
 * yet exercised against the service:
 *   invoice    docs.stripe.com/api/invoices/object: `id`, `livemode`,
 *              `status` (draft, open, paid, uncollectible, void),
 *              `amount_paid` (smallest currency unit), `currency` (lowercase
 *              ISO), `billing_reason`, `status_transitions.paid_at`,
 *              `parent.subscription_details.subscription` (the subscription
 *              moved under `parent` in the 2025 Basil release), `lines`.
 *   line item  docs.stripe.com/api/invoices/line_item: `parent.type`
 *              (`subscription_item_details` for a subscription's own line),
 *              `pricing.price_details.price`.
 *   sessions   docs.stripe.com/api/checkout/sessions/list: the `subscription`
 *              filter returns the Checkout Session that started it.
 *
 * Only these fields are kept. Zod strips the rest, so no customer name,
 * email, address or card travels on from here.
 */

import { z } from "zod";
import type { InvoiceBillingReason } from "./events";
import type { BillingEnv } from "./lifecycle";
import { TIERS, type TierId } from "./tiers";

/** The environment variable holding each tier's recurring Stripe Price id (docs/12-go-live.md). */
export const STRIPE_PRICE_ENV: Readonly<Record<TierId, string>> = Object.freeze({
  foundation: "STRIPE_PRICE_FOUNDATION",
  growth: "STRIPE_PRICE_GROWTH",
  command: "STRIPE_PRICE_COMMAND",
});

const PRICE_ID = /^price_[A-Za-z0-9_]{1,200}$/;
const SUBSCRIPTION_ID = /^sub_[A-Za-z0-9_]{1,200}$/;
const INVOICE_ID = /^in_[A-Za-z0-9_]{1,200}$/;
/** Our tenant slug, as `client_reference_id` carries it. Mirrors the tenants CHECK. */
const TENANT_SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

const Unix = z.number().int().nonnegative();
const ref = (pattern: RegExp) => z.union([z.string().regex(pattern), z.object({ id: z.string().regex(pattern) })]);
const idOf = (value: string | { id: string }): string => (typeof value === "string" ? value : value.id);

/**
 * The tier a Stripe Price id is for, by the three STRIPE_PRICE_ variables.
 * Null when the id is missing, matches none, or matches more than one (a
 * misconfiguration is never resolved by guessing).
 */
/**
 * The plan's price among the distinct prices on a subscription or invoice (issue #181).
 * A subscription that carries the store add-on has two, so the add-on's own Price
 * (STRIPE_PRICE_SHOP_ADDON) is set aside when another price is there. With that
 * variable unset nothing is set aside and the answer is the same as before: one
 * distinct price, or null.
 */
export function onePlanPrice(prices: ReadonlySet<string>, env?: BillingEnv): string | null {
  const addon = env?.STRIPE_PRICE_SHOP_ADDON?.trim() ?? "";
  const plan = addon !== "" && prices.size > 1 ? [...prices].filter((p) => p !== addon) : [...prices];
  return plan.length === 1 ? plan[0]! : null;
}

export function tierOfPrice(priceId: string | null, env: BillingEnv): TierId | null {
  if (priceId === null || !PRICE_ID.test(priceId)) return null;
  const matches = TIERS.filter((tier) => (env[STRIPE_PRICE_ENV[tier.id]]?.trim() ?? "") === priceId);
  return matches.length === 1 ? matches[0]!.id : null;
}

/** The envelope of a webhook event. Only the type and the invoice id are read; everything else comes from Stripe's own read. */
export const InvoicePaidEnvelope = z.object({
  type: z.literal("invoice.paid"),
  livemode: z.boolean().optional(),
  data: z.object({ object: z.object({ id: z.string().regex(INVOICE_ID) }) }),
});

const InvoiceLine = z.object({
  parent: z.object({ type: z.string() }).nullable().optional(),
  pricing: z
    .object({ price_details: z.object({ price: ref(PRICE_ID) }).nullable().optional() })
    .nullable()
    .optional(),
});

export const StripeInvoiceBody = z.object({
  id: z.string().regex(INVOICE_ID),
  livemode: z.boolean(),
  status: z.string().nullable(),
  amount_paid: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().regex(/^[a-z]{3}$/),
  billing_reason: z.string().nullable().optional(),
  status_transitions: z.object({ paid_at: Unix.nullable().optional() }),
  parent: z
    .object({ subscription_details: z.object({ subscription: ref(SUBSCRIPTION_ID) }).nullable().optional() })
    .nullable()
    .optional(),
  lines: z.object({ data: z.array(InvoiceLine), has_more: z.boolean().optional() }),
});
export type StripeInvoice = z.infer<typeof StripeInvoiceBody>;

/** The Checkout Session a subscription came from, as the list filter returns it. Only the id, the mode and our slug. */
export const CheckoutSessionList = z.object({
  data: z.array(
    z.object({
      id: z.string().regex(/^cs_(test|live)_[A-Za-z0-9_]{1,200}$/),
      livemode: z.boolean(),
      client_reference_id: z.string().nullable().optional(),
    }),
  ),
});

/** The subscription that generated the invoice, or null for an invoice that is not a subscription's. */
export function subscriptionOfInvoice(invoice: StripeInvoice): string | null {
  const sub = invoice.parent?.subscription_details?.subscription;
  return sub ? idOf(sub) : null;
}

/**
 * The price on the invoice's subscription line: the one distinct price across
 * its `subscription_item_details` lines. Null when there is none, more than
 * one, or the line list was cut short (`has_more`), since a price read from
 * part of the list could be the wrong one.
 */
export function subscriptionPriceOf(invoice: StripeInvoice, env?: BillingEnv): string | null {
  if (invoice.lines.has_more) return null;
  const prices = new Set<string>();
  for (const line of invoice.lines.data) {
    if (line.parent?.type !== "subscription_item_details") continue;
    const price = line.pricing?.price_details?.price;
    if (price) prices.add(idOf(price));
  }
  return onePlanPrice(prices, env);
}

export function billingReasonOf(reason: string | null | undefined): InvoiceBillingReason {
  return reason === "subscription_create" || reason === "subscription_cycle" ? reason : "other";
}

/** Our tenant slug from the session's `client_reference_id`, or null when it carries none of ours. */
export function tenantSlugOf(clientReferenceId: string | null | undefined): string | null {
  return typeof clientReferenceId === "string" && TENANT_SLUG.test(clientReferenceId) ? clientReferenceId : null;
}
