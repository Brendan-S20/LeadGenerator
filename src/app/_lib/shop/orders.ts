import { findAccountById } from "@/app/_lib/accounts/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { loadProspect } from "@/app/_lib/sites/store";
import { sendShopOrderEmail, transactionalEmailFromEnv } from "@/lib/providers/email";
import type { OrderEvent } from "@/lib/providers/billing/stripe-connect-webhook";
import type { ConnectStore } from "@/lib/providers/db/stripe-connect";
import { isOrderError, orderReference, type Order, type OrderAct, type OrderProblem, type PaidOrderInput, type ShopOrderStore } from "@/lib/providers/db/shop-orders";
import type { TransactionalEmail } from "@/lib/providers/types";
import { decodeCheckoutMetadata, shippingLabelFor } from "./checkout";
import { shopEnabled } from "./flag";

/**
 * Issue #177: a paid order, from the signed Connect webhook to the row, the
 * stock, and the owner's email; a refund mirrored from Stripe; and the
 * owner's own reads and marks on /account/shop/orders.
 *
 * THE PAID EVENT is applied whatever SHOP_ENABLED says: money moved on the
 * business's account, so the record must exist (the INV-5 posture for a
 * disconnect, for the same reason). With no store wired the route answers
 * 500 and Stripe retries until one exists.
 *
 * ORDER OF WORK. Record the order and its lines (one row per session; a replay
 * finishes anything missing and adds nothing), then lower stock once
 * (`applyStock`, idempotent in the store), then the owner's email, claimed so
 * that simultaneous deliveries send it once. An email that fails or
 * is refused (the template is gated until compliance admits it) is counted
 * on the order and never fails the webhook: the order and the money are
 * already real, and /account shows it either way.
 *
 * THE RECIPIENT of the email is the owner's account address, the same read
 * `lead_received` makes (`defaultOwnerAccountAddress`): the account the
 * tenant's subscription names, never the claim form's address and never the
 * buyer.
 */

export interface OrderDeps {
  readonly orders: ShopOrderStore | null;
  readonly connect: ConnectStore | null;
  readonly enabled?: boolean;
  ownerAddress(slug: string): Promise<string | null>;
  businessName(slug: string): Promise<string | null>;
  sender(): TransactionalEmail | null;
  /** `https://<control host>` */
  controlOrigin(): string;
  now(): Date;
  /** Kinds and counts only. */
  log(line: string): void;
}

const CONTROL_DOMAIN = process.env.CONTROL_DOMAIN?.trim().toLowerCase() || "customerready.app";

export async function defaultOwnerAddress(slug: string): Promise<string | null> {
  const sub = await loadSubscription(slug);
  if (!sub.accountId) return null;
  return (await findAccountById(sub.accountId))?.email ?? null;
}

export function defaultOrderDeps(stores: { readonly orders: ShopOrderStore | null; readonly connect: ConnectStore | null }): OrderDeps {
  return {
    orders: stores.orders,
    connect: stores.connect,
    ownerAddress: defaultOwnerAddress,
    businessName: async (slug) => (await loadProspect(slug))?.facts.displayName ?? null,
    sender: () => transactionalEmailFromEnv(),
    controlOrigin: () => `https://${CONTROL_DOMAIN}`,
    now: () => new Date(),
    log: (line) => console.warn(line),
  };
}

export type OrderEventOutcome =
  | "recorded"
  | "duplicate"
  | "already_recorded"
  | "not_ours"
  | "unknown_account"
  | "refund_applied"
  | "refund_unknown_order"
  | "refund_duplicate";

export class OrderStoreMissing extends Error {
  constructor() {
    super("shop orders: no store wired");
    this.name = "OrderStoreMissing";
  }
}

/**
 * One verified order event. Throws (so the route answers 500 and Stripe retries)
 * when a store is missing, a write failed, or a refund of a shop charge came
 * before its order.
 */
export async function handleOrderEvent(event: OrderEvent, deps: OrderDeps): Promise<OrderEventOutcome> {
  if (!deps.orders || !deps.connect) throw new OrderStoreMissing();
  if (event.type === "order.refunded") {
    if (event.paymentIntentId === null) return "refund_unknown_order";
    const outcome = await deps.orders.applyRefund(event.eventId, {
      accountId: event.accountId,
      paymentIntentId: event.paymentIntentId,
      refundCents: event.refundCents,
      fully: event.fully,
      at: event.occurredAt,
    });
    if (outcome === "applied") return "refund_applied";
    if (outcome === "duplicate") return "refund_duplicate";
    // Stripe does not order its events. Our charge with no order yet: ask for it again.
    if (event.shopSlug !== null && (await deps.connect.forTenant(event.shopSlug))?.accountId === event.accountId) {
      deps.log(`[shop] order.refunded before its order for ${event.shopSlug}; asking Stripe to retry`);
      throw new Error("shop orders: refund before order");
    }
    return "refund_unknown_order";
  }

  const s = event.session;
  const decoded = decodeCheckoutMetadata(s.metadata);
  // A session our checkout did not make (no metadata of ours, or a slug that
  // disagrees with the session's reference) is not an order here. Answered
  // 200 with a log line; the money is on the business's own account either way.
  if (decoded === null || s.tenantSlug !== decoded.tenantSlug || s.currency !== "usd") {
    deps.log(`[shop] order.paid not ours (session ${s.sessionId.slice(0, 12)})`);
    return "not_ours";
  }
  const slug = decoded.tenantSlug;
  // The account the event is for must be the one we hold for this tenant.
  const connect = await deps.connect.forTenant(slug);
  if (!connect || connect.accountId !== event.accountId) {
    deps.log(`[shop] order.paid for an account we do not hold for ${slug}`);
    return "unknown_account";
  }
  const input: PaidOrderInput = {
    tenantSlug: slug,
    checkoutSessionId: s.sessionId,
    paymentIntentId: s.paymentIntentId,
    accountId: event.accountId,
    fulfillment: decoded.fulfillment,
    shippingLabel: decoded.fulfillment === "ship" ? shippingLabelFor(decoded.shipping, s.shippingCents) : null,
    // The amounts are Stripe's own, as charged: the lines are what our
    // metadata named, and their unit prices are what we sent as price_data.
    shippingCents: s.shippingCents,
    subtotalCents: s.subtotalCents,
    taxCents: s.taxCents,
    totalCents: s.totalCents,
    taxChoice: decoded.tax,
    buyerName: s.buyerName,
    buyerEmail: s.buyerEmail,
    address: decoded.fulfillment === "ship" ? s.shipping : null,
    pickupInstructions: decoded.fulfillment === "pickup" ? decoded.pickupInstructions : null,
    lines: decoded.lines,
    paidAt: event.occurredAt,
  };
  const ours = decoded.lines.reduce((n, l) => n + l.totalCents, 0);
  if (ours !== s.subtotalCents || s.totalCents !== s.subtotalCents + s.shippingCents + s.taxCents) {
    // Stripe's arithmetic must hold on what we store (0066 checks it) and the
    // lines must be what was paid for. A session that disagrees was not made
    // by our checkout as it stands; it is not recorded here. Logged by id only.
    deps.log(`[shop] order.paid amounts disagree with the lines for ${slug} (session ${s.sessionId.slice(0, 12)})`);
    return "not_ours";
  }
  const recorded = await deps.orders.recordPaid(event.eventId, input);
  const order = recorded.order;
  if (!order) return "duplicate";
  // A replay runs these too: an earlier delivery may have failed after saving the order.
  // Stock once, whichever delivery got here first; the store refuses a second time.
  if (order.stockAppliedAt === null) await deps.orders.applyStock(slug, order.id, deps.now());
  if (order.ownerNotifiedAt === null && order.notifyAttempts < NOTIFY_MAX_ATTEMPTS) await notifyOwner(order, deps);
  return recorded.outcome === "duplicate_event" ? "duplicate" : recorded.outcome === "created" ? "recorded" : "already_recorded";
}

export const NOTIFY_MAX_ATTEMPTS = 4;

export type NotifyResult = "sent" | "claimed" | "no_owner" | "no_business" | "no_sender" | "failed" | "refused";

/** One attempt at the owner's email for one order. A failed send does not throw; the attempt is counted on the order. */
export async function notifyOwner(order: Order, deps: OrderDeps): Promise<NotifyResult> {
  const store = deps.orders;
  if (!store) return "failed";
  if (!(await store.claimNotify(order))) return "claimed";
  const now = deps.now();
  const miss = async (result: NotifyResult): Promise<NotifyResult> => {
    await store.recordNotify(order.tenantSlug, order.id, false, now).catch(() => undefined);
    deps.log(`[shop] shop_order_paid not sent (${result})`);
    return result;
  };
  try {
    refuseSampleTenant(order.tenantSlug, "transactional_email");
  } catch {
    return miss("refused");
  }
  try {
    const owner = await deps.ownerAddress(order.tenantSlug);
    if (owner === null) return miss("no_owner");
    const businessName = await deps.businessName(order.tenantSlug);
    if (businessName === null) return miss("no_business");
    const sender = deps.sender();
    if (sender === null) return miss("no_sender");
    await sendShopOrderEmail(sender, {
      ownerAccountEmail: owner,
      tenantSlug: order.tenantSlug,
      businessName,
      orderReference: orderReference(order.id),
      fulfillment: order.fulfillment,
      lines: order.lines.map((l) => ({ name: l.productName, label: l.variantLabel, qty: l.qty, personalization: l.personalization, totalCents: l.totalCents })),
      subtotalCents: order.subtotalCents,
      shippingLabel: order.shippingLabel,
      shippingCents: order.shippingCents,
      taxCents: order.taxCents,
      totalCents: order.totalCents,
      buyerName: order.buyerName,
      buyerEmail: order.buyerEmail,
      address: order.address,
      paidAt: order.paidAt,
      orderUrl: `${deps.controlOrigin()}/account/shop/orders/${order.id}`,
    });
  } catch (error) {
    deps.log(`[shop] shop_order_paid send failed: ${error instanceof Error ? error.name : "unknown"}`);
    return miss("failed");
  }
  await store.recordNotify(order.tenantSlug, order.id, true, now);
  return "sent";
}

// ------------------------------------------------------------- the owner

export type OrderRefusal = OrderProblem | "disabled" | "unavailable";
export type OrderResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: OrderRefusal };

export interface OwnerOrderDeps {
  readonly store: ShopOrderStore | null;
  readonly enabled?: boolean;
}

export type OwnerOrdersView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly orders: readonly Order[] };

export async function ownerOrdersView(slug: string, deps: OwnerOrderDeps): Promise<OwnerOrdersView> {
  if (!(deps.enabled ?? shopEnabled())) return { kind: "hidden" };
  if (!deps.store) return { kind: "unavailable" };
  return { kind: "ready", orders: await deps.store.forTenant(slug) };
}

export type OwnerOrderView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "not_found" }
  | { readonly kind: "ready"; readonly order: Order };

export async function ownerOrderView(slug: string, orderId: string, deps: OwnerOrderDeps): Promise<OwnerOrderView> {
  if (!(deps.enabled ?? shopEnabled())) return { kind: "hidden" };
  if (!deps.store) return { kind: "unavailable" };
  const order = await deps.store.order(slug, orderId);
  return order ? { kind: "ready", order } : { kind: "not_found" };
}

/** The owner's mark: fulfilled for a shipped order, picked up for a pickup order. The tenant is the caller's session, never a field. */
export async function markOrder(slug: string, orderId: string, status: "fulfilled" | "picked_up", act: OrderAct, deps: OwnerOrderDeps): Promise<OrderResult<Order>> {
  if (!(deps.enabled ?? shopEnabled())) return { ok: false, reason: "disabled" };
  if (!deps.store) return { ok: false, reason: "unavailable" };
  try {
    return { ok: true, value: await deps.store.setStatus(slug, orderId, status, act) };
  } catch (error) {
    if (isOrderError(error)) return { ok: false, reason: error.problem };
    throw error;
  }
}
