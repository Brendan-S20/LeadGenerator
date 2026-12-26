/**
 * The shop's checkout settings and orders per tenant (issue #177, Shop 4 of
 * 8, migration 0066). Two stores over four tables:
 *
 *   shop_settings      one row per tenant: the Stripe Tax choice (on or off,
 *                      or not yet made), who made it and when; up to two
 *                      flat-rate shipping options; local pickup with its
 *                      instructions.
 *   shop_orders        one row per paid Checkout Session on the tenant's
 *                      connected account, with the amounts Stripe charged,
 *                      the buyer's name and email, the shipping address when
 *                      shipping was chosen, and the status.
 *   shop_order_lines   what was bought, as named at checkout time.
 *   shop_order_events  every Connect webhook event id applied to an order,
 *                      so a replay changes nothing.
 *
 * Every method is keyed by tenant slug (ADR-0017), except the two webhook
 * writes, which are keyed by the connected account and the session or payment
 * the event names: those never carry a tenant from the request.
 *
 * Brendan's decisions (Nov 10 2026, relayed by Helm): "Let each shop choose
 * Stripe Tax" (2:37 PM). The choice is explicit, neither answer preselected,
 * and checkout does not open until one is recorded. "$79 a month for the
 * store add-on" (2:30 PM), "no sales cut" (2:28 PM): nothing here holds a
 * fee, a percentage or a share.
 *
 * Stock. A paid order lowers a tracked variant's stock exactly once
 * (`applyStock`), floored at zero; a repeated webhook finds it applied and
 * changes nothing. The limits below are kept in step with 0066 by
 * shop-orders-migration.test.ts.
 *
 * Retention (compliance ruling 2026-11-12, issue #177, S1 to S3). Every
 * order carries `buyerPurgeAfter`: the earliest of paid plus 365 days, 180
 * days after the order closes (fulfilled, picked up or refunded), and 30 days
 * after the business's plan ends. It only ever moves earlier. At that date
 * the scrub nulls the buyer's name, email, address name and lines, city and
 * postal code, and every line's personalization, and stamps
 * `buyerScrubbedAt`. The state and country, the amounts, status, times,
 * product names, option labels, pickup instructions and Stripe ids stay: the
 * owner's own bookkeeping.
 */

export const BUYER_RETENTION_DAYS = 365;
export const BUYER_RETENTION_AFTER_CLOSE_DAYS = 180;
export const BUYER_RETENTION_AFTER_PLAN_END_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** S1: the retention date for an order as it stands, never later than the ceiling. */
export function buyerPurgeCeiling(order: Pick<Order, "paidAt" | "fulfilledAt" | "pickedUpAt" | "refundedAt">): Date {
  let at = order.paidAt.getTime() + BUYER_RETENTION_DAYS * DAY_MS;
  const closes = [order.fulfilledAt, order.pickedUpAt, order.refundedAt].filter((d): d is Date => d !== null).map((d) => d.getTime());
  if (closes.length > 0) at = Math.min(at, Math.min(...closes) + BUYER_RETENTION_AFTER_CLOSE_DAYS * DAY_MS);
  return new Date(at);
}

/** The order with its buyer details removed (S1): what the scrub writes, and what every read after it returns. */
export function scrubbedOrder(order: Order, at: Date): Order {
  return {
    ...order,
    buyerName: null,
    buyerEmail: null,
    address: order.address ? { name: "", line1: "", line2: null, city: "", state: order.address.state, postalCode: "", country: order.address.country } : null,
    lines: order.lines.map((l) => ({ ...l, personalization: null })),
    buyerScrubbedAt: order.buyerScrubbedAt ?? at,
  };
}

import type { CatalogStore } from "./shop-catalog";

export const SHOP_SETTINGS_TABLE = "shop_settings";
export const SHOP_ORDERS_TABLE = "shop_orders";
export const SHOP_ORDER_LINES_TABLE = "shop_order_lines";
export const SHOP_ORDER_EVENTS_TABLE = "shop_order_events";
/** The Postgres function that lowers stock for one order once (0066). */
export const SHOP_APPLY_ORDER_STOCK_RPC = "shop_apply_order_stock";
/** The Postgres function that removes one order's buyer details once (0066, ruling 2026-11-12 S1). */
export const SHOP_SCRUB_ORDER_BUYER_RPC = "shop_scrub_order_buyer";

export const unmatchedRefundKey = (eventId: string) => `evt_unmatched_${eventId.replace(/^evt_/, "")}`;
/** The Stripe event a note's key stands for. */
export const unmatchedRefundEventId = (key: string) => key.replace(/^evt_unmatched_/, "evt_");
/** The note of a paid order the database refused, in the same table. Not the event's own key either. */
export const refusedOrderKey = (eventId: string) => `evt_refused_${eventId.replace(/^evt_/, "")}`;
export const refusedOrderEventId = (key: string) => key.replace(/^evt_refused_/, "evt_");
/** A note that a saved order's stock was refused. It carries the order, so the note can tell when stock is applied. */
export const unstockedOrderKey = (eventId: string, orderId: string) => `evt_stock_${orderId.replace(/-/g, "")}_${eventId.replace(/^evt_/, "")}`;
export function unstockedOrderOfKey(key: string): { eventId: string; orderId: string } | null {
  const m = /^evt_stock_([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})_(.+)$/.exec(key);
  return m ? { orderId: m.slice(1, 6).join("-"), eventId: `evt_${m[6]}` } : null;
}

export const ORDER_LIMITS = Object.freeze({
  shippingOptions: 2,
  shippingLabel: 60,
  /** $500.00 */
  maxShippingCents: 50_000,
  pickupInstructions: 500,
  /** Matches CART_LIMITS.lines. */
  linesPerOrder: 12,
  /** Matches CART_LIMITS.qtyPerLine. */
  qtyPerLine: 20,
  productName: 120,
  variantLabel: 100,
  personalization: 100,
  /** $1,000,000.00, the most 0066 stores. A cart can add up to more, so checkout refuses it (`exceedsStorableTotal`). */
  maxAmountCents: 100_000_000,
  buyerName: 200,
  buyerEmail: 254,
  addressLine: 200,
  actor: 128,
});

export type TaxChoice = "on" | "off";
export const TAX_CHOICES: readonly TaxChoice[] = Object.freeze(["on", "off"]);
export const isTaxChoice = (v: unknown): v is TaxChoice => v === "on" || v === "off";

export interface ShippingOption {
  readonly label: string;
  readonly cents: number;
}

export interface TaxDecision {
  readonly choice: TaxChoice;
  readonly chosenBy: string;
  readonly chosenAt: Date;
}

export interface ShopSettings {
  readonly tenantSlug: string;
  /** Null until the owner picks. Neither answer is ever a default. */
  readonly tax: TaxDecision | null;
  /** Zero to two flat-rate options, in the owner's order. */
  readonly shipping: readonly ShippingOption[];
  /** Local pickup, a $0 option, with the instructions the buyer is shown. Null: not offered. */
  readonly pickup: { readonly instructions: string } | null;
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export interface DeliveryDraft {
  readonly shipping: readonly ShippingOption[];
  readonly pickup: { readonly instructions: string } | null;
}

export interface OrderAct {
  readonly by: string;
  readonly at: Date;
}

export type OrderProblem = "shipping_label" | "shipping_price" | "too_many_shipping" | "pickup_instructions" | "tax_choice" | "not_found" | "status";

export class OrderError extends Error {
  constructor(readonly problem: OrderProblem) {
    super(`shop orders: ${problem}`);
    this.name = "OrderError";
  }
}

export function isOrderError(value: unknown): value is OrderError {
  return value instanceof OrderError;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isOrderId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

export const CHECKOUT_SESSION_ID = /^cs_test_[A-Za-z0-9_]{1,200}$/;
export const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9_]{1,200}$/;

function oneLine(value: string, max: number): boolean {
  const t = value.trim();
  return t.length >= 1 && t.length <= max && !/[\0\r\n]/.test(t);
}

/** The delivery draft as stored, or an `OrderError` naming the first problem. Pure: both stores and the form call it. */
export function validDeliveryDraft(draft: DeliveryDraft): DeliveryDraft {
  if (draft.shipping.length > ORDER_LIMITS.shippingOptions) throw new OrderError("too_many_shipping");
  const shipping = draft.shipping.map((o): ShippingOption => {
    if (!oneLine(o.label, ORDER_LIMITS.shippingLabel)) throw new OrderError("shipping_label");
    if (!Number.isInteger(o.cents) || o.cents < 0 || o.cents > ORDER_LIMITS.maxShippingCents) throw new OrderError("shipping_price");
    return { label: o.label.trim().replace(/\s+/g, " "), cents: o.cents };
  });
  let pickup: DeliveryDraft["pickup"] = null;
  if (draft.pickup) {
    const text = draft.pickup.instructions.replace(/\r\n?/g, "\n").trim();
    if (text.length < 1 || text.length > ORDER_LIMITS.pickupInstructions || text.includes("\0")) throw new OrderError("pickup_instructions");
    pickup = { instructions: text };
  }
  return { shipping, pickup };
}

export function validOrderAct(act: OrderAct): OrderAct {
  if (!oneLine(act.by, ORDER_LIMITS.actor) || !(act.at instanceof Date) || Number.isNaN(act.at.getTime())) throw new Error("shop orders: bad actor");
  return { by: act.by.trim(), at: act.at };
}

export interface ShopSettingsStore {
  /** The tenant's settings, or null when nothing was ever saved. */
  settings(tenantSlug: string): Promise<ShopSettings | null>;
  /** Record the Stripe Tax choice, with who made it and when. May be changed later. */
  chooseTax(tenantSlug: string, choice: TaxChoice, act: OrderAct): Promise<ShopSettings>;
  /** Replace the shipping options and pickup together. */
  saveDelivery(tenantSlug: string, draft: DeliveryDraft, act: OrderAct): Promise<ShopSettings>;
}

// ------------------------------------------------------------------ orders

export type OrderStatus = "paid" | "fulfilled" | "picked_up" | "refunded";
export const ORDER_STATUSES: readonly OrderStatus[] = Object.freeze(["paid", "fulfilled", "picked_up", "refunded"]);

export type Fulfillment = "ship" | "pickup";
export const isFulfillment = (v: unknown): v is Fulfillment => v === "ship" || v === "pickup";

export interface OrderLine {
  /** The catalog product, or null once it is removed from the shop. */
  readonly productId: string | null;
  readonly productName: string;
  readonly variantId: string | null;
  /** "Size M, Color Navy", or "" for a product with neither. */
  readonly variantLabel: string;
  readonly personalization: string | null;
  readonly qty: number;
  readonly unitCents: number;
  readonly totalCents: number;
}

export interface OrderAddress {
  readonly name: string;
  readonly line1: string;
  readonly line2: string | null;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly country: string;
}

export interface Order {
  readonly id: string;
  readonly tenantSlug: string;
  readonly checkoutSessionId: string;
  readonly paymentIntentId: string | null;
  readonly accountId: string;
  readonly status: OrderStatus;
  readonly fulfillment: Fulfillment;
  /** The chosen shipping option's label, null for pickup. */
  readonly shippingLabel: string | null;
  readonly shippingCents: number;
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
  /** The tax choice in force when the session was made. */
  readonly taxChoice: TaxChoice;
  readonly buyerName: string | null;
  readonly buyerEmail: string | null;
  readonly address: OrderAddress | null;
  /** The pickup instructions the buyer was shown, kept with the order. */
  readonly pickupInstructions: string | null;
  readonly lines: readonly OrderLine[];
  readonly paidAt: Date;
  readonly fulfilledAt: Date | null;
  readonly pickedUpAt: Date | null;
  readonly refundedAt: Date | null;
  /** Cents refunded so far, from `charge.refunded`. */
  readonly refundCents: number;
  readonly ownerNotifiedAt: Date | null;
  readonly notifyAttempts: number;
  readonly stockAppliedAt: Date | null;
  /** S1: when the buyer's details come out. Only ever moves earlier. */
  readonly buyerPurgeAfter: Date;
  /** Set once the scrub ran; the buyer fields above are null from then on. */
  readonly buyerScrubbedAt: Date | null;
}

export type PaidOrderInput = Omit<
  Order,
  "id" | "status" | "fulfilledAt" | "pickedUpAt" | "refundedAt" | "refundCents" | "ownerNotifiedAt" | "notifyAttempts" | "stockAppliedAt" | "buyerPurgeAfter" | "buyerScrubbedAt"
>;

export type RecordPaidOutcome =
  /** First sight of this session: the order and its lines are written. */
  | { readonly outcome: "created"; readonly order: Order }
  /** This event id was applied before. */
  | { readonly outcome: "duplicate_event"; readonly order: Order | null }
  /** Another event already recorded this session (a retry under a new id). */
  | { readonly outcome: "already_recorded"; readonly order: Order };

export type RefundInput = {
  readonly accountId: string;
  readonly paymentIntentId: string;
  readonly refundCents: number;
  /** Stripe's `refunded`: the whole charge is refunded. */
  readonly fully: boolean;
  readonly at: Date;
};

export type ApplyStockOutcome = "applied" | "already" | "not_found";

export interface ShopOrderStore {
  /** From the signed `checkout.session.completed`. Dedupes by event id, then by session id. */
  recordPaid(eventId: string, input: PaidOrderInput): Promise<RecordPaidOutcome>;
  /** From the signed `charge.refunded`. Finds the order by connected account and payment intent. */
  applyRefund(eventId: string, refund: RefundInput): Promise<"applied" | "duplicate" | "unknown_order">;
  /** Keep a durable note of a refund event that found no order. It is stored under its own key, so a resend of the event still applies. */
  noteUnmatchedRefund(eventId: string, accountId: string): Promise<void>;
  /** Across tenants, ids only: every such note received after the time, never a partial list. */
  unmatchedRefunds(receivedAfter: Date): Promise<readonly { eventId: string; accountId: string }[]>;
  /** Note a paid event whose order the database refused. Written once per event; the event can still be applied later. */
  noteRefusedOrder(eventId: string, accountId: string): Promise<void>;
  /** Every such note received after `receivedAfter` whose order is still not recorded, as the Stripe event and account. */
  refusedOrders(receivedAfter: Date): Promise<readonly { eventId: string; accountId: string }[]>;
  /** Note a saved order whose stock the database would not lower. Written once per event and order. */
  noteUnstockedOrder(eventId: string, accountId: string, orderId: string): Promise<void>;
  /** Every such note, however old, whose order still has no stock applied: one per order, as the Stripe event and account. */
  unstockedOrders(): Promise<readonly { eventId: string; accountId: string }[]>;
  /** Lower every tracked variant's stock for the order, once. */
  applyStock(tenantSlug: string, orderId: string, at: Date): Promise<ApplyStockOutcome>;
  /** Take the next email attempt for this order as read; false when another delivery already has it. */
  claimNotify(order: Pick<Order, "id" | "accountId" | "notifyAttempts">): Promise<boolean>;
  recordNotify(tenantSlug: string, orderId: string, sent: boolean, at: Date): Promise<void>;
  /** Across tenants, ids only: orders recorded between the two times whose owner email has not been sent. */
  unsentOwnerEmails(recordedAfter: Date, recordedBefore: Date): Promise<readonly { id: string; tenantSlug: string }[]>;
  /** `fulfilled` for a shipped order, `picked_up` for a pickup order, from `paid` only. */
  setStatus(tenantSlug: string, orderId: string, status: "fulfilled" | "picked_up", act: OrderAct): Promise<Order>;
  /** Every order of the tenant, newest paid first. */
  forTenant(tenantSlug: string): Promise<Order[]>;
  order(tenantSlug: string, orderId: string): Promise<Order | null>;
  /** The order a Checkout Session made, for the thank-you page on the tenant's own host. */
  bySession(tenantSlug: string, checkoutSessionId: string): Promise<Order | null>;
  /** S3: move the tenant's orders' retention date to `purgeAfter` where that is earlier; never later. Returns rows changed. */
  shortenBuyerRetention(tenantSlug: string, purgeAfter: Date): Promise<number>;
  /** S2: scrub every unscrubbed order at or past its retention date. Returns orders scrubbed. */
  scrubExpired(now: Date): Promise<number>;
  /** S4: scrub the named orders of one tenant now (a buyer's deletion request). Returns orders scrubbed. */
  scrubOrders(tenantSlug: string, orderIds: readonly string[], at: Date): Promise<number>;
  /** Across tenants, COUNTS ONLY, for the cron's E5 check: unscrubbed rows past their date, and how many of those by more than `graceDays`. */
  scrubCounts(now: Date, graceDays: number): Promise<{ pastPurge: number; overdue: number }>;
}

/** The status change a mark allows: fulfilled only for a shipped order, picked up only for pickup, and only from paid. */
export function statusChangeAllowed(order: Pick<Order, "status" | "fulfillment">, status: "fulfilled" | "picked_up"): boolean {
  if (order.status !== "paid") return false;
  return status === "fulfilled" ? order.fulfillment === "ship" : order.fulfillment === "pickup";
}

/** The short reference the owner and the buyer see: the first eight characters of the id, upper case. */
export function orderReference(orderId: string): string {
  return orderId.slice(0, 8).toUpperCase();
}

// ------------------------------------------------------------- in memory

export function memorySettingsStore(): ShopSettingsStore {
  const rows = new Map<string, ShopSettings>();
  const base = (slug: string, act: OrderAct): ShopSettings =>
    rows.get(slug) ?? { tenantSlug: slug, tax: null, shipping: [], pickup: null, updatedBy: act.by, updatedAt: act.at };
  return {
    async settings(slug) {
      return rows.get(slug) ?? null;
    },
    async chooseTax(slug, choice, rawAct) {
      const act = validOrderAct(rawAct);
      if (!isTaxChoice(choice)) throw new OrderError("tax_choice");
      const row: ShopSettings = { ...base(slug, act), tax: { choice, chosenBy: act.by, chosenAt: act.at }, updatedBy: act.by, updatedAt: act.at };
      rows.set(slug, row);
      return row;
    },
    async saveDelivery(slug, draft, rawAct) {
      const act = validOrderAct(rawAct);
      const valid = validDeliveryDraft(draft);
      const row: ShopSettings = { ...base(slug, act), shipping: valid.shipping, pickup: valid.pickup, updatedBy: act.by, updatedAt: act.at };
      rows.set(slug, row);
      return row;
    },
  };
}

/**
 * The in-memory order store: files mode and tests. `catalog` is the store
 * whose stock `applyStock` lowers; the Postgres adapter does the same inside
 * one function (0066's `shop_apply_order_stock`).
 */
export function memoryOrderStore(options: { readonly catalog: Pick<CatalogStore, "lowerStock">; readonly newId?: () => string; readonly now?: () => Date }): ShopOrderStore {
  const orders = new Map<string, Order>();
  const recordedAt = new Map<string, Date>();
  const seen = new Set<string>();
  const claims = new Set<string>();
  const unmatched = new Map<string, { accountId: string; receivedAt: Date }>();
  const refused = new Map<string, { accountId: string; receivedAt: Date }>();
  const unstocked = new Map<string, { eventId: string; accountId: string }>();
  const newId = options.newId ?? (() => crypto.randomUUID());
  const find = (slug: string, id: string): Order | null => {
    const o = isOrderId(id) ? orders.get(id) : undefined;
    return o && o.tenantSlug === slug ? o : null;
  };
  const put = (o: Order): Order => {
    orders.set(o.id, o);
    return o;
  };

  return {
    async recordPaid(eventId, input) {
      if (seen.has(eventId)) {
        return { outcome: "duplicate_event", order: [...orders.values()].find((o) => o.checkoutSessionId === input.checkoutSessionId) ?? null };
      }
      seen.add(eventId);
      const existing = [...orders.values()].find((o) => o.checkoutSessionId === input.checkoutSessionId);
      if (existing) return { outcome: "already_recorded", order: existing };
      const order: Order = {
        ...input,
        id: newId(),
        status: "paid",
        fulfilledAt: null,
        pickedUpAt: null,
        refundedAt: null,
        refundCents: 0,
        ownerNotifiedAt: null,
        notifyAttempts: 0,
        stockAppliedAt: null,
        buyerPurgeAfter: new Date(input.paidAt.getTime() + BUYER_RETENTION_DAYS * DAY_MS),
        buyerScrubbedAt: null,
      };
      recordedAt.set(order.id, options.now?.() ?? new Date());
      return { outcome: "created", order: put(order) };
    },

    async applyRefund(eventId, refund) {
      if (seen.has(eventId)) return "duplicate";
      const order = [...orders.values()].find((o) => o.accountId === refund.accountId && o.paymentIntentId === refund.paymentIntentId);
      if (!order) return "unknown_order";
      seen.add(eventId);
      const next: Order = {
        ...order,
        refundCents: Math.max(order.refundCents, refund.refundCents),
        ...(refund.fully ? { status: "refunded" as const, refundedAt: order.refundedAt ?? refund.at } : {}),
      };
      put(withCeiling(next));
      return "applied";
    },

    async applyStock(slug, orderId, at) {
      const order = find(slug, orderId);
      if (!order) return "not_found";
      if (order.stockAppliedAt !== null) return "already";
      put({ ...order, stockAppliedAt: at });
      await options.catalog.lowerStock(
        slug,
        order.lines.filter((l): l is OrderLine & { variantId: string } => l.variantId !== null).map((l) => ({ variantId: l.variantId, qty: l.qty })),
      );
      return "applied";
    },

    async noteUnstockedOrder(eventId, accountId, orderId) {
      if (!unstocked.has(orderId)) unstocked.set(orderId, { eventId, accountId });
    },
    async unstockedOrders() {
      return [...unstocked].filter(([orderId]) => orders.get(orderId)?.stockAppliedAt === null).map(([, n]) => n);
    },

    async noteUnmatchedRefund(eventId, accountId) {
      if (!unmatched.has(eventId)) unmatched.set(eventId, { accountId, receivedAt: options.now?.() ?? new Date() });
    },

    async unmatchedRefunds(after) {
      return [...unmatched].filter(([, n]) => n.receivedAt > after).map(([eventId, n]) => ({ eventId, accountId: n.accountId }));
    },
    async noteRefusedOrder(eventId, accountId) {
      if (!refused.has(eventId)) refused.set(eventId, { accountId, receivedAt: options.now?.() ?? new Date() });
    },
    async refusedOrders(after) {
      return [...refused].filter(([eventId, n]) => n.receivedAt > after && !seen.has(eventId)).map(([eventId, n]) => ({ eventId, accountId: n.accountId }));
    },

    async unsentOwnerEmails(after, before) {
      return [...orders.values()]
        .filter((o) => o.ownerNotifiedAt === null && recordedAt.get(o.id)! > after && recordedAt.get(o.id)! <= before)
        .map((o) => ({ id: o.id, tenantSlug: o.tenantSlug }));
    },

    async claimNotify(order) {
      const key = `${order.id}:${order.notifyAttempts}`;
      if (claims.has(key)) return false;
      claims.add(key);
      return true;
    },

    async recordNotify(slug, orderId, sent, at) {
      const order = find(slug, orderId);
      if (!order) throw new OrderError("not_found");
      put({ ...order, notifyAttempts: order.notifyAttempts + 1, ownerNotifiedAt: sent ? (order.ownerNotifiedAt ?? at) : order.ownerNotifiedAt });
    },

    async setStatus(slug, orderId, status, rawAct) {
      const act = validOrderAct(rawAct);
      const order = find(slug, orderId);
      if (!order) throw new OrderError("not_found");
      if (!statusChangeAllowed(order, status)) throw new OrderError("status");
      return put(withCeiling({ ...order, status, ...(status === "fulfilled" ? { fulfilledAt: act.at } : { pickedUpAt: act.at }) }));
    },

    async forTenant(slug) {
      return [...orders.values()].filter((o) => o.tenantSlug === slug).sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime());
    },

    async order(slug, orderId) {
      return find(slug, orderId);
    },

    async bySession(slug, sessionId) {
      return [...orders.values()].find((o) => o.tenantSlug === slug && o.checkoutSessionId === sessionId) ?? null;
    },

    async shortenBuyerRetention(slug, purgeAfter) {
      let changed = 0;
      for (const o of orders.values()) {
        if (o.tenantSlug !== slug || o.buyerPurgeAfter.getTime() <= purgeAfter.getTime()) continue;
        put({ ...o, buyerPurgeAfter: purgeAfter });
        changed += 1;
      }
      return changed;
    },

    async scrubExpired(now) {
      let scrubbed = 0;
      for (const o of orders.values()) {
        if (o.buyerScrubbedAt !== null || o.buyerPurgeAfter.getTime() > now.getTime()) continue;
        put(scrubbedOrder(o, now));
        scrubbed += 1;
      }
      return scrubbed;
    },

    async scrubOrders(slug, orderIds, at) {
      let scrubbed = 0;
      for (const id of orderIds) {
        const o = find(slug, id);
        if (!o || o.buyerScrubbedAt !== null) continue;
        put(scrubbedOrder(o, at));
        scrubbed += 1;
      }
      return scrubbed;
    },

    async scrubCounts(now, graceDays) {
      const live = [...orders.values()].filter((o) => o.buyerScrubbedAt === null && o.buyerPurgeAfter.getTime() <= now.getTime());
      return { pastPurge: live.length, overdue: live.filter((o) => o.buyerPurgeAfter.getTime() + graceDays * DAY_MS <= now.getTime()).length };
    },
  };
}

/** The retention date after a close time was set: the ceiling, or the current date when that is earlier. */
function withCeiling(order: Order): Order {
  const ceiling = buyerPurgeCeiling(order);
  return ceiling.getTime() < order.buyerPurgeAfter.getTime() ? { ...order, buyerPurgeAfter: ceiling } : order;
}
