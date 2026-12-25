/**
 * The Connect webhook (issue #174, ADR-0051): verify, then map. A separate
 * endpoint from the platform subscription webhook (ADR-0031), with its own
 * signing secret in STRIPE_CONNECT_WEBHOOK_SECRET. Stripe signs Connect
 * events (those about connected accounts) with the Connect endpoint's secret,
 * so a body signed under the platform secret is refused here, and the two
 * secrets must differ or nothing verifies.
 *
 * Event types acted on:
 *
 *   Stripe `type`                       ours                read from
 *   account.updated                     account.updated     envelope `account`, the
 *                                                           object's id and its
 *                                                           charges, payouts and
 *                                                           details flags
 *   account.application.deauthorized    account.disconnected  envelope `account`
 *   checkout.session.completed          order.paid          (issue #177) the session's
 *                                                           id, payment mode, paid
 *                                                           status, amounts, our slug
 *                                                           and metadata, the buyer's
 *                                                           name and email, the
 *                                                           shipping address when one
 *                                                           was collected
 *   checkout.session.async_     order.paid          the same session, for a delayed
 *     payment_succeeded                             payment method that has since
 *                                                   paid. Checkout asks for cards
 *                                                   only, so none is expected.
 *   charge.refunded                     order.refunded      (issue #177) the charge's
 *                                                           payment intent, amount
 *                                                           refunded, whether fully
 *
 * Any other type verifies and changes nothing. Only the fields named are
 * kept: zod strips the business's name, email, address, bank and identity
 * fields from the account object, and the card, payment method and customer
 * objects from a session or charge, before anything sees them.
 */

import { z } from "zod";
import { ORDER_LIMITS } from "@/lib/providers/db/shop-orders";
import { storableText } from "@/lib/providers/db/storable-text";
import { SHOP_CHARGE_METADATA_KEY } from "./stripe-goods-checkout";
import { CONNECTED_ACCOUNT_ID, StripeAccountObject, snapshotOf, type ConnectedAccountSnapshot } from "./stripe-connect";
import { STRIPE_EVENT_ID } from "./stripe-webhook";
import { STRIPE_WEBHOOK_SECRET_ENV, verifyStripeSignature, type WebhookSignatureProblem } from "./webhook-signature";
import type { BillingEnv } from "./lifecycle";

export const STRIPE_CONNECT_WEBHOOK_SECRET_ENV = "STRIPE_CONNECT_WEBHOOK_SECRET";

export const HANDLED_CONNECT_EVENT_TYPES = Object.freeze(["account.updated", "account.application.deauthorized", "checkout.session.completed", "checkout.session.async_payment_succeeded", "charge.refunded"] as const);

const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9_]{1,200}$/;
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9_]{1,200}$/;
const CHARGE_ID = /^ch_[A-Za-z0-9_]{1,200}$/;
const idRef = (pattern: RegExp) => z.union([z.string().regex(pattern), z.object({ id: z.string().regex(pattern) })]);
const idOf = (v: string | { id: string } | null | undefined): string | null => (v === null || v === undefined ? null : typeof v === "string" ? v : v.id);

// Buyer text longer than the order row holds is shortened, not refused: the
// money has moved, so the order must be recorded. An email over its limit is
// dropped instead, since a shortened address could reach someone else.
// Characters the database cannot hold are removed first, for the same reason.
const storable = z.string().transform(storableText);
const shortened = (max: number) =>
  storable.transform((v) => (v.length <= max ? v : v.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")));
const BuyerText = shortened(ORDER_LIMITS.addressLine).nullable().optional();
const BuyerName = shortened(ORDER_LIMITS.buyerName).nullable().optional();
const BuyerEmail = storable.transform((v) => (v.length <= ORDER_LIMITS.buyerEmail ? v : null)).nullable().optional();

// Strict on purpose (compliance ruling 2026-11-12, S11): zod strips every
// undeclared field, so the buyer's phone, billing address and tax ids never
// reach the parsed object, and a future spread cannot carry them anywhere.
const Address = z.object({ line1: BuyerText, line2: BuyerText, city: BuyerText, state: BuyerText, postal_code: BuyerText, country: BuyerText });
const ShippingDetails = z.object({ name: BuyerName, address: Address.nullable().optional() });

/** Only what the order needs. Everything else on the session (payment method, customer, card) is dropped here. */
export const CheckoutSessionObject = z.object({
  id: z.string().regex(CHECKOUT_SESSION_ID),
  object: z.literal("checkout.session"),
  mode: z.string(),
  status: z.string().nullable().optional(),
  payment_status: z.string(),
  livemode: z.boolean().optional(),
  client_reference_id: z.string().max(200).nullable().optional(),
  payment_intent: idRef(PAYMENT_INTENT_ID).nullable().optional(),
  currency: z.string().nullable().optional(),
  amount_subtotal: z.number().int().nonnegative().nullable().optional(),
  amount_total: z.number().int().nonnegative().nullable().optional(),
  total_details: z.object({ amount_shipping: z.number().int().nonnegative().nullable().optional(), amount_tax: z.number().int().nonnegative().nullable().optional() }).nullable().optional(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
  customer_details: z.object({ name: BuyerName, email: BuyerEmail }).nullable().optional(),
  collected_information: z.object({ shipping_details: ShippingDetails.nullable().optional() }).nullable().optional(),
  shipping_details: ShippingDetails.nullable().optional(),
});

export const ChargeObject = z.object({
  id: z.string().regex(CHARGE_ID),
  object: z.literal("charge"),
  livemode: z.boolean().optional(),
  payment_intent: idRef(PAYMENT_INTENT_ID).nullable().optional(),
  amount_refunded: z.number().int().nonnegative(),
  refunded: z.boolean(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
});

export interface PaidSession {
  readonly sessionId: string;
  readonly paymentIntentId: string | null;
  readonly tenantSlug: string | null;
  readonly currency: string;
  readonly subtotalCents: number;
  readonly shippingCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
  readonly metadata: Readonly<Record<string, string>>;
  readonly buyerName: string | null;
  readonly buyerEmail: string | null;
  readonly shipping: { readonly name: string; readonly line1: string; readonly line2: string | null; readonly city: string; readonly state: string; readonly postalCode: string; readonly country: string } | null;
}

export function paidSessionOf(raw: z.infer<typeof CheckoutSessionObject>): PaidSession {
  const details = raw.collected_information?.shipping_details ?? raw.shipping_details ?? null;
  const a = details?.address ?? null;
  return {
    sessionId: raw.id,
    paymentIntentId: idOf(raw.payment_intent),
    tenantSlug: raw.client_reference_id ?? null,
    currency: (raw.currency ?? "usd").toLowerCase(),
    subtotalCents: raw.amount_subtotal ?? 0,
    shippingCents: raw.total_details?.amount_shipping ?? 0,
    taxCents: raw.total_details?.amount_tax ?? 0,
    totalCents: raw.amount_total ?? 0,
    metadata: raw.metadata ?? {},
    buyerName: raw.customer_details?.name ?? null,
    buyerEmail: raw.customer_details?.email ?? null,
    shipping:
      a && a.line1
        ? { name: details?.name ?? "", line1: a.line1, line2: a.line2 ?? null, city: a.city ?? "", state: a.state ?? "", postalCode: a.postal_code ?? "", country: a.country ?? "" }
        : null,
  };
}

const ConnectEnvelope = z.object({
  id: z.string().regex(STRIPE_EVENT_ID),
  object: z.literal("event"),
  type: z.string().min(1).max(200),
  livemode: z.boolean(),
  created: z.number().int().nonnegative(),
  account: z.string().regex(CONNECTED_ACCOUNT_ID).optional(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});

export type AccountEvent =
  | {
      readonly type: "account.updated";
      readonly eventId: string;
      readonly accountId: string;
      readonly occurredAt: Date;
      readonly snapshot: ConnectedAccountSnapshot;
    }
  | { readonly type: "account.disconnected"; readonly eventId: string; readonly accountId: string; readonly occurredAt: Date };

/** Issue #177: a paid goods checkout, or a refund, on a connected account. */
export type OrderEvent =
  | { readonly type: "order.paid"; readonly eventId: string; readonly accountId: string; readonly occurredAt: Date; readonly session: PaidSession }
  | {
      readonly type: "order.refunded";
      readonly eventId: string;
      readonly accountId: string;
      readonly occurredAt: Date;
      readonly chargeId: string;
      readonly paymentIntentId: string | null;
      readonly refundCents: number;
      readonly fully: boolean;
      /** The shop our checkout marked on the charge, or null for any other charge on the account. */
      readonly shopSlug: string | null;
    };

export type ConnectEvent = AccountEvent | OrderEvent;

export const isOrderEvent = (event: ConnectEvent): event is OrderEvent => event.type === "order.paid" || event.type === "order.refunded";

export type ConnectWebhookResult =
  | { readonly outcome: "refused"; readonly problem: WebhookSignatureProblem | "same_secret" | "not_an_event" | "live_mode" }
  | { readonly outcome: "ignored"; readonly eventId: string; readonly type: string }
  | { readonly outcome: "event"; readonly event: ConnectEvent };

/**
 * The secret this endpoint verifies under. Null (so every delivery is
 * refused) when it is unset, or when it equals the platform secret: one
 * secret for both endpoints would let a platform event pass as a Connect one.
 */
export function connectWebhookSecret(env: BillingEnv): string | null {
  const secret = (env[STRIPE_CONNECT_WEBHOOK_SECRET_ENV] ?? "").trim();
  if (secret === "") return null;
  if (secret === (env[STRIPE_WEBHOOK_SECRET_ENV] ?? "").trim()) return null;
  return secret;
}

export function readConnectWebhook(args: { readonly rawBody: Uint8Array | string; readonly signature: string | null; readonly env: BillingEnv; readonly now: Date }): ConnectWebhookResult {
  const configured = (args.env[STRIPE_CONNECT_WEBHOOK_SECRET_ENV] ?? "").trim();
  const secret = connectWebhookSecret(args.env);
  if (configured !== "" && secret === null) return { outcome: "refused", problem: "same_secret" };
  const verified = verifyStripeSignature({ rawBody: args.rawBody, header: args.signature, secret, now: args.now });
  if (!verified.ok) return { outcome: "refused", problem: verified.problem };

  let json: unknown;
  try {
    json = JSON.parse(typeof args.rawBody === "string" ? args.rawBody : new TextDecoder("utf-8", { fatal: true }).decode(args.rawBody));
  } catch {
    return { outcome: "refused", problem: "not_an_event" };
  }
  const envelope = ConnectEnvelope.safeParse(json);
  if (!envelope.success) return { outcome: "refused", problem: "not_an_event" };
  const e = envelope.data;
  // Test mode only in this phase (ADR-0051): a live event is refused before it is read.
  if (e.livemode) return { outcome: "refused", problem: "live_mode" };
  const occurredAt = new Date(e.created * 1000);

  if (e.type === "account.application.deauthorized") {
    if (!e.account) return { outcome: "refused", problem: "not_an_event" };
    return { outcome: "event", event: { type: "account.disconnected", eventId: e.id, accountId: e.account, occurredAt } };
  }
  if (e.type === "account.updated") {
    const account = StripeAccountObject.safeParse(e.data.object);
    if (!account.success || !e.account || account.data.id !== e.account) return { outcome: "refused", problem: "not_an_event" };
    return { outcome: "event", event: { type: "account.updated", eventId: e.id, accountId: e.account, occurredAt, snapshot: snapshotOf(account.data, e.livemode) } };
  }
  if (e.type === "checkout.session.completed" || e.type === "checkout.session.async_payment_succeeded") {
    const session = CheckoutSessionObject.safeParse(e.data.object);
    if (!session.success || !e.account) return { outcome: "refused", problem: "not_an_event" };
    // A subscription checkout, or a session not yet paid (a delayed payment
    // method, recorded when its later event says it paid), is not an order yet:
    // answered 200, nothing written.
    if (session.data.mode !== "payment" || session.data.payment_status !== "paid") return { outcome: "ignored", eventId: e.id, type: e.type };
    if (session.data.livemode === true) return { outcome: "refused", problem: "live_mode" };
    return { outcome: "event", event: { type: "order.paid", eventId: e.id, accountId: e.account, occurredAt, session: paidSessionOf(session.data) } };
  }
  if (e.type === "charge.refunded") {
    const charge = ChargeObject.safeParse(e.data.object);
    if (!charge.success || !e.account) return { outcome: "refused", problem: "not_an_event" };
    if (charge.data.livemode === true) return { outcome: "refused", problem: "live_mode" };
    return {
      outcome: "event",
      event: {
        type: "order.refunded",
        eventId: e.id,
        accountId: e.account,
        occurredAt,
        chargeId: charge.data.id,
        paymentIntentId: idOf(charge.data.payment_intent),
        refundCents: charge.data.amount_refunded,
        fully: charge.data.refunded,
        shopSlug: charge.data.metadata?.[SHOP_CHARGE_METADATA_KEY] ?? null,
      },
    };
  }
  return { outcome: "ignored", eventId: e.id, type: e.type };
}
