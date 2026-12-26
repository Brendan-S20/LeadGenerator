import { findAccountById } from "@/app/_lib/accounts/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { alertProductionError, type ErrorAlertInput } from "@/app/_lib/ops/error-alert";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { loadProspect } from "@/app/_lib/sites/store";
import { sendShopOrderEmail, transactionalEmailFromEnv } from "@/lib/providers/email";
import type { OrderEvent, PaidSession } from "@/lib/providers/billing/stripe-connect-webhook";
import { findGoodsSession } from "@/lib/providers/billing/stripe-goods-lookup";
import { isValueRefusal, type DbError } from "@/lib/providers/db/errors";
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
 * AN EARLY REFUND. Stripe does not order its events, so a refund of a shop
 * charge can arrive before its order. It is retried only when the account has
 * a checkout session of ours behind that payment, and only for
 * REFUND_RETRY_HOURS from the event. Otherwise it is answered 200, noted in
 * the event table and reported to the operator, so the shared endpoint does
 * not keep failing. Once the note is stored the answer is 200 whatever
 * happens to that alert: one held by its limit, unsent or slow is still
 * counted by the 6-hourly summary (`ops/shop-refund-summary.ts`).
 *
 * A REFUSED ORDER. When the database will not take the order, it is noted
 * under its own event key and the operator is told the event and the shop.
 * A refusal of the values themselves (SQLSTATE class 22, PGRST102) would fail
 * the same way for as long as Stripe kept sending, so it is answered 200 at
 * once. A schema rule (class 23: foreign key, NOT NULL, CHECK) may be ours to
 * fix, and the code cannot tell which CHECKs never could pass, so those answer
 * 500 for REFUSED_ORDER_RETRY_HOURS from the event and 200 after that; the
 * bound keeps one account from failing the shared endpoint without limit. A
 * refusal after the order row was stored (its lines, or the event id) is
 * reported as incomplete: no stock is lowered and no owner email goes. The
 * 6-hourly summary lists the notes until the order is recorded, so a held or
 * unsent alert loses nothing. An outage still throws.
 *
 * A REFUSED STOCK STEP. The order and its lines are saved but the database will
 * not lower the stock. The owner's email still goes, as for any order. The order
 * is noted under its own key, the operator is alerted and the same retry rule
 * applies; the 6-hourly summary lists it until `stockAppliedAt` is set.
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
  /** The paid checkout session behind a payment on that account, or null. */
  findSession(accountId: string, paymentIntentId: string): Promise<PaidSession | null>;
  /** The operator alert. It never throws. */
  alert(input: ErrorAlertInput): Promise<unknown>;
  /** Kinds, counts and ids only. */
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
    findSession: (accountId, paymentIntentId) => findGoodsSession(accountId, paymentIntentId),
    alert: (input) => alertProductionError(input),
    log: (line) => console.warn(line),
  };
}

export type OrderEventOutcome =
  | "recorded"
  | "duplicate"
  | "already_recorded"
  | "not_ours"
  | "refused"
  | "unknown_account"
  | "refund_applied"
  | "refund_unknown_order"
  | "refund_unmatched"
  | "refund_duplicate";

export const REFUND_RETRY_HOURS = 24;
/** How long a paid order refused by a schema rule is asked for again, from the event. */
export const REFUSED_ORDER_RETRY_HOURS = 24;
/** The longest the webhook waits on an operator alert, so a slow mail server cannot time the delivery out. */
export const REFUND_ALERT_WAIT_MS = 5_000;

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
    if (event.shopSlug === null) return "refund_unknown_order";
    return unmatchedRefund(event, event.shopSlug, event.paymentIntentId, deps);
  }

  const s = event.session;
  const read = orderSession(s);
  if (read.problem === "not_ours") {
    // Answered 200 with a log line; the money is on the business's own account either way.
    deps.log(`[shop] order.paid not ours (session ${s.sessionId.slice(0, 12)})`);
    return "not_ours";
  }
  const { decoded } = read;
  const slug = decoded.tenantSlug;
  // The account the event is for must be the one we hold for this tenant.
  const connect = await deps.connect.forTenant(slug);
  if (!connect || connect.accountId !== event.accountId) {
    deps.log(`[shop] order.paid for an account we do not hold for ${slug}`);
    return "unknown_account";
  }
  if (read.problem === "amounts") {
    deps.log(`[shop] order.paid amounts disagree with the lines for ${slug} (session ${s.sessionId.slice(0, 12)})`);
    return "not_ours";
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
  let recorded;
  try {
    recorded = await deps.orders.recordPaid(event.eventId, input);
  } catch (error) {
    if (!isValueRefusal(error)) throw error;
    return refusedOrder(event, input, error, deps);
  }
  const order = recorded.order;
  if (!order) return "duplicate";
  // A replay runs these too: an earlier delivery may have failed after saving the order.
  // Stock once, whichever delivery got here first; the store refuses a second time.
  let stockRefused: DbError | null = null;
  if (order.stockAppliedAt === null) {
    try {
      await deps.orders.applyStock(slug, order.id, deps.now());
    } catch (error) {
      if (!isValueRefusal(error)) throw error;
      stockRefused = error;
    }
  }
  // Noted and alerted before the email, which a refused stock step does not hold back.
  const afterEmail = stockRefused === null ? null : await refusedStock(event, order, stockRefused, deps);
  if (order.ownerNotifiedAt === null && order.notifyAttempts < NOTIFY_MAX_ATTEMPTS) await notifyOwner(order, deps);
  if (afterEmail !== null) throw afterEmail.error;
  return recorded.outcome === "duplicate_event" ? "duplicate" : recorded.outcome === "created" ? "recorded" : "already_recorded";
}

/**
 * Whether a paid session is an order here. `not_ours`: our checkout did not
 * make it (no metadata of ours, or a slug that disagrees with the session's
 * reference). `amounts`: Stripe's arithmetic must hold on what we store (0066
 * checks it) and the lines must be what was paid for.
 */
function orderSession(s: PaidSession) {
  const decoded = decodeCheckoutMetadata(s.metadata);
  if (decoded === null || s.tenantSlug !== decoded.tenantSlug || s.currency !== "usd") return { problem: "not_ours" as const, decoded: null };
  const ours = decoded.lines.reduce((n, l) => n + l.totalCents, 0);
  const agrees = ours === s.subtotalCents && s.totalCents === s.subtotalCents + s.shippingCents + s.taxCents;
  return { problem: agrees ? null : ("amounts" as const), decoded };
}

type Refunded = Extract<OrderEvent, { type: "order.refunded" }>;

/** A marked refund with no order: retry it while it can still be early, else leave a trace and tell the operator. */
async function unmatchedRefund(event: Refunded, slug: string, paymentIntentId: string, deps: OrderDeps): Promise<OrderEventOutcome> {
  const ids = `event ${event.eventId}, account ${event.accountId}, payment ${paymentIntentId}`;
  const held = (await deps.connect!.forTenant(slug))?.accountId === event.accountId;
  let ours = held;
  if (held) {
    try {
      const session = await deps.findSession(event.accountId, paymentIntentId);
      const read = session === null ? null : orderSession(session);
      ours = read !== null && read.problem === null && read.decoded.tenantSlug === slug;
    } catch (error) {
      // Not able to tell: treat it as ours until the retry window closes.
      deps.log(`[shop] refund session lookup failed: ${error instanceof Error ? error.name : "unknown"} (${ids})`);
    }
  }
  if (ours && deps.now().getTime() - event.occurredAt.getTime() < REFUND_RETRY_HOURS * 3_600_000) {
    deps.log(`[shop] order.refunded before its order; asking Stripe to retry (${ids})`);
    throw new Error("shop orders: refund before order");
  }
  await deps.orders!.noteUnmatchedRefund(event.eventId, event.accountId);
  deps.log(`[shop] refund not applied, no order for it (${ids}, ${ours ? "retries ended" : "not a checkout of ours"})`);
  // The note is stored, so nothing about the alert changes the answer.
  await alertBriefly(deps, {
    failure: "shop_refund_unmatched",
    route: "/api/shop/stripe-connect",
    slug: held ? slug : null,
    scope: held ? slug : event.accountId,
    eventId: event.eventId,
    error: ours ? "retries_ended" : "not_our_checkout",
  });
  return "refund_unmatched";
}

/** Whether a refused paid order is asked for again: a schema rule, for REFUSED_ORDER_RETRY_HOURS from the event. */
function retriesRefusal(event: Extract<OrderEvent, { type: "order.paid" }>, error: DbError, deps: OrderDeps): boolean {
  return error.code!.startsWith("23") && deps.now().getTime() - event.occurredAt.getTime() < REFUSED_ORDER_RETRY_HOURS * 3_600_000;
}

/**
 * A saved order whose stock the database will not lower: note it, tell the
 * operator. Returns what the webhook must still throw once the owner's email has
 * had its turn, or null to answer 200.
 */
async function refusedStock(event: Extract<OrderEvent, { type: "order.paid" }>, order: Order, error: DbError, deps: OrderDeps): Promise<{ error: unknown } | null> {
  const slug = order.tenantSlug;
  const retry = retriesRefusal(event, error, deps);
  let unnoted: unknown = null;
  try {
    await deps.orders!.noteUnstockedOrder(event.eventId, event.accountId, order.id);
  } catch (failure) {
    unnoted = failure;
  }
  deps.log(`[shop] stock not lowered, refused by the database (event ${event.eventId}, shop ${slug}, code ${error.code}${retry ? ", asking Stripe to retry" : ""}${unnoted ? ", not noted" : ""})`);
  // The same limits as a refused order that is incomplete: one an hour for the shop, ten in all.
  await alertBriefly(deps, {
    failure: "shop_order_refused",
    route: "/api/shop/stripe-connect",
    slug,
    scope: `incomplete:${slug}`,
    eventId: event.eventId,
    error,
    retrying: retry,
    stockPending: true,
  });
  if (unnoted !== null && !isValueRefusal(unnoted)) return { error: unnoted };
  return retry ? { error } : null;
}

/** A paid order the database will not take: note it, tell the operator, and retry only what may pass. No buyer detail goes anywhere. */
async function refusedOrder(event: Extract<OrderEvent, { type: "order.paid" }>, input: PaidOrderInput, error: DbError, deps: OrderDeps): Promise<OrderEventOutcome> {
  const slug = input.tenantSlug;
  const retry = retriesRefusal(event, error, deps);
  // Whether the order row was stored before the refusal.
  const incomplete = await deps.orders!.bySession(slug, input.checkoutSessionId).then(
    (order) => order !== null,
    () => false,
  );
  let unnoted: unknown = null;
  try {
    await deps.orders!.noteRefusedOrder(event.eventId, event.accountId);
  } catch (failure) {
    unnoted = failure;
  }
  deps.log(
    `[shop] paid order refused by the database (event ${event.eventId}, shop ${slug}, code ${error.code}${incomplete ? ", order incomplete" : ""}${retry ? ", asking Stripe to retry" : ""}${unnoted ? ", not noted" : ""})`,
  );
  // One an hour for each shop, so one shop cannot use up the ceiling every shop shares. An incomplete order has its own.
  await alertBriefly(deps, {
    failure: "shop_order_refused",
    route: "/api/shop/stripe-connect",
    slug,
    scope: incomplete ? `incomplete:${slug}` : slug,
    eventId: event.eventId,
    error,
    retrying: retry,
    incomplete,
  });
  // A note the database itself refuses would be refused for ever; the alert and the log line are its trace.
  if (unnoted !== null && !isValueRefusal(unnoted)) throw unnoted;
  if (retry) throw error;
  return "refused";
}

/** Send the alert, waiting no longer than `REFUND_ALERT_WAIT_MS` for it. */
async function alertBriefly(deps: OrderDeps, input: ErrorAlertInput): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, REFUND_ALERT_WAIT_MS)));
  await Promise.race([deps.alert(input), waited]).finally(() => clearTimeout(timer));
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
