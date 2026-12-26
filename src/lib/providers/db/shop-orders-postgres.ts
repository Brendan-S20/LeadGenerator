import { z } from "zod";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest } from "./errors";
import {
  OrderError,
  SHOP_APPLY_ORDER_STOCK_RPC,
  SHOP_SCRUB_ORDER_BUYER_RPC,
  SHOP_ORDERS_TABLE,
  SHOP_ORDER_EVENTS_TABLE,
  SHOP_ORDER_LINES_TABLE,
  SHOP_SETTINGS_TABLE,
  isOrderId,
  isTaxChoice,
  statusChangeAllowed,
  validDeliveryDraft,
  validOrderAct,
  type ApplyStockOutcome,
  type Order,
  type OrderLine,
  type PaidOrderInput,
  type RecordPaidOutcome,
  type ShopOrderStore,
  type ShopSettings,
  type ShopSettingsStore,
} from "./shop-orders";
import { applyHeldRefunds, claimOwnerEmail, holdRefund, mirrorRefund, noteRefusedOrder, noteUnmatchedRefund, refusedOrders, saveOrderLines, unmatchedRefunds, unsentOwnerEmails } from "./shop-order-writes-postgres";

/**
 * `ShopSettingsStore` and `ShopOrderStore` over migration 0066 (issue #177).
 * Service role: 0066 leaves no grant to anon or authenticated, so this
 * adapter is the only reader, and every tenant-keyed query is filtered by the
 * tenant id resolved from the slug (ADR-0017). The two webhook writes are
 * keyed by the connected account and the Stripe object the signed event
 * names; the tenant comes from the row they find, never from the request.
 *
 * Not wired while 0066 is unapplied (`src/app/_lib/shop/orders-wiring.ts`).
 *
 * Dedupe. An order is one row per Checkout Session (unique). Its lines are one
 * insert with ids derived from the order and position, so any delivery can
 * finish a half-saved order and two cannot double it. The event id is recorded
 * only once both are stored. Stock is lowered by 0066's function, which stamps
 * `stock_applied_at` in the same statement. `shop-order-writes-postgres.ts`
 * holds the line insert and the owner email claim.
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const IdRow = z.object({ id: z.string() });
const Tenants = z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).min(1)]);
const slugOf = (t: z.infer<typeof Tenants>) => (Array.isArray(t) ? t[0]!.slug : t.slug);

const SettingsRaw = z.object({
  tax_choice: z.enum(["on", "off"]).nullable(),
  tax_chosen_by: z.string().nullable(),
  tax_chosen_at: Timestamp.nullable(),
  shipping_1_label: z.string().nullable(),
  shipping_1_cents: z.number().int().nullable(),
  shipping_2_label: z.string().nullable(),
  shipping_2_cents: z.number().int().nullable(),
  pickup_enabled: z.boolean(),
  pickup_instructions: z.string().nullable(),
  updated_by: z.string(),
  updated_at: Timestamp,
  tenants: Tenants,
});
const SETTINGS_COLS =
  "tax_choice, tax_chosen_by, tax_chosen_at, shipping_1_label, shipping_1_cents, shipping_2_label, shipping_2_cents, pickup_enabled, pickup_instructions, updated_by, updated_at, tenants!inner(slug)";

const OrderRaw = z.object({
  id: z.string(),
  checkout_session_id: z.string(),
  payment_intent_id: z.string().nullable(),
  account_id: z.string(),
  status: z.enum(["paid", "fulfilled", "picked_up", "refunded"]),
  fulfillment: z.enum(["ship", "pickup"]),
  shipping_label: z.string().nullable(),
  shipping_cents: z.number().int(),
  subtotal_cents: z.number().int(),
  tax_cents: z.number().int(),
  total_cents: z.number().int(),
  tax_choice: z.enum(["on", "off"]),
  buyer_name: z.string().nullable(),
  buyer_email: z.string().nullable(),
  address_name: z.string().nullable(),
  address_line1: z.string().nullable(),
  address_line2: z.string().nullable(),
  address_city: z.string().nullable(),
  address_state: z.string().nullable(),
  address_postal_code: z.string().nullable(),
  address_country: z.string().nullable(),
  pickup_instructions: z.string().nullable(),
  paid_at: Timestamp,
  fulfilled_at: Timestamp.nullable(),
  picked_up_at: Timestamp.nullable(),
  refunded_at: Timestamp.nullable(),
  refund_cents: z.number().int(),
  owner_notified_at: Timestamp.nullable(),
  notify_attempts: z.number().int(),
  stock_applied_at: Timestamp.nullable(),
  buyer_purge_after: Timestamp,
  buyer_scrubbed_at: Timestamp.nullable(),
  tenants: Tenants,
});
const ORDER_COLS =
  "id, checkout_session_id, payment_intent_id, account_id, status, fulfillment, shipping_label, shipping_cents, subtotal_cents, tax_cents, total_cents, tax_choice, buyer_name, buyer_email, address_name, address_line1, address_line2, address_city, address_state, address_postal_code, address_country, pickup_instructions, paid_at, fulfilled_at, picked_up_at, refunded_at, refund_cents, owner_notified_at, notify_attempts, stock_applied_at, buyer_purge_after, buyer_scrubbed_at, tenants!inner(slug)";

const LineRaw = z.object({
  order_id: z.string(),
  product_id: z.string().nullable(),
  product_name: z.string(),
  variant_id: z.string().nullable(),
  variant_label: z.string(),
  personalization: z.string().nullable(),
  qty: z.number().int(),
  unit_cents: z.number().int(),
  total_cents: z.number().int(),
  position: z.number().int(),
});
const LINE_COLS = "order_id, product_id, product_name, variant_id, variant_label, personalization, qty, unit_cents, total_cents, position";

type Result = { data: unknown; error: { message: string; code?: string } | null; status: number };

export interface PostgresOrderOptions extends DbClientOptions {
  readonly client?: DbClient;
}

function toSettings(raw: z.infer<typeof SettingsRaw>): ShopSettings {
  const shipping = [];
  if (raw.shipping_1_label !== null && raw.shipping_1_cents !== null) shipping.push({ label: raw.shipping_1_label, cents: raw.shipping_1_cents });
  if (raw.shipping_2_label !== null && raw.shipping_2_cents !== null) shipping.push({ label: raw.shipping_2_label, cents: raw.shipping_2_cents });
  return {
    tenantSlug: slugOf(raw.tenants),
    tax: raw.tax_choice !== null && raw.tax_chosen_by !== null && raw.tax_chosen_at !== null ? { choice: raw.tax_choice, chosenBy: raw.tax_chosen_by, chosenAt: new Date(raw.tax_chosen_at) } : null,
    shipping,
    pickup: raw.pickup_enabled && raw.pickup_instructions !== null ? { instructions: raw.pickup_instructions } : null,
    updatedBy: raw.updated_by,
    updatedAt: new Date(raw.updated_at),
  };
}

function toOrder(raw: z.infer<typeof OrderRaw>, lines: readonly z.infer<typeof LineRaw>[]): Order {
  const at = (s: string | null) => (s === null ? null : new Date(s));
  return {
    id: raw.id,
    tenantSlug: slugOf(raw.tenants),
    checkoutSessionId: raw.checkout_session_id,
    paymentIntentId: raw.payment_intent_id,
    accountId: raw.account_id,
    status: raw.status,
    fulfillment: raw.fulfillment,
    shippingLabel: raw.shipping_label,
    shippingCents: raw.shipping_cents,
    subtotalCents: raw.subtotal_cents,
    taxCents: raw.tax_cents,
    totalCents: raw.total_cents,
    taxChoice: raw.tax_choice,
    buyerName: raw.buyer_name,
    buyerEmail: raw.buyer_email,
    address:
      raw.address_line1 !== null
        ? {
            name: raw.address_name ?? "",
            line1: raw.address_line1,
            line2: raw.address_line2,
            city: raw.address_city ?? "",
            state: raw.address_state ?? "",
            postalCode: raw.address_postal_code ?? "",
            country: raw.address_country ?? "",
          }
        : null,
    pickupInstructions: raw.pickup_instructions,
    lines: lines
      .filter((l) => l.order_id === raw.id)
      .sort((a, b) => a.position - b.position)
      .map(
        (l): OrderLine => ({
          productId: l.product_id,
          productName: l.product_name,
          variantId: l.variant_id,
          variantLabel: l.variant_label,
          personalization: l.personalization,
          qty: l.qty,
          unitCents: l.unit_cents,
          totalCents: l.total_cents,
        }),
      ),
    paidAt: new Date(raw.paid_at),
    fulfilledAt: at(raw.fulfilled_at),
    pickedUpAt: at(raw.picked_up_at),
    refundedAt: at(raw.refunded_at),
    refundCents: raw.refund_cents,
    ownerNotifiedAt: at(raw.owner_notified_at),
    notifyAttempts: raw.notify_attempts,
    stockAppliedAt: at(raw.stock_applied_at),
    buyerPurgeAfter: new Date(raw.buyer_purge_after),
    buyerScrubbedAt: at(raw.buyer_scrubbed_at),
  };
}

function adapter(options: PostgresOrderOptions) {
  const client = options.client ?? createDbClient(options);

  async function exec(op: string, query: PromiseLike<unknown>): Promise<Result> {
    try {
      const result = (await query) as Result;
      if (result.error) throw fromPostgrest(op, result.error as never, result.status);
      return result;
    } catch (error) {
      if (error instanceof DbError) throw error;
      throw new DbError("malformed_response", op, {}, "unexpected adapter failure");
    }
  }

  function parse<S extends z.ZodTypeAny>(op: string, schema: S, value: unknown): z.output<S> {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${parsed.error.issues[0]?.path.join(".") || "(root)"}.`);
  }

  async function tenantId(op: string, slug: string): Promise<string | null> {
    const { data } = await exec(op, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    return data === null || data === undefined ? null : parse(op, IdRow, data).id;
  }

  async function mustTenant(op: string, slug: string): Promise<string> {
    const id = await tenantId(op, slug);
    if (id === null) throw new OrderError("not_found");
    return id;
  }

  return { client, exec, parse, tenantId, mustTenant };
}

export function postgresSettingsStore(options: PostgresOrderOptions = {}): ShopSettingsStore {
  const { client, exec, parse, mustTenant } = adapter(options);

  async function read(op: string, tenant: string): Promise<ShopSettings | null> {
    const { data } = await exec(op, client.from(SHOP_SETTINGS_TABLE).select(SETTINGS_COLS).eq("tenant_id", tenant).maybeSingle());
    return data === null || data === undefined ? null : toSettings(parse(op, SettingsRaw, data));
  }

  async function upsert(op: string, tenant: string, columns: Record<string, unknown>): Promise<ShopSettings> {
    const { data } = await exec(op, client.from(SHOP_SETTINGS_TABLE).upsert({ tenant_id: tenant, ...columns }, { onConflict: "tenant_id" }).select(SETTINGS_COLS).single());
    return toSettings(parse(op, SettingsRaw, data));
  }

  return {
    async settings(slug) {
      const op = "shopSettings.settings";
      const tenant = await mustTenant(op, slug).catch(() => null);
      return tenant === null ? null : read(op, tenant);
    },
    async chooseTax(slug, choice, rawAct) {
      const op = "shopSettings.chooseTax";
      const act = validOrderAct(rawAct);
      if (!isTaxChoice(choice)) throw new OrderError("tax_choice");
      const tenant = await mustTenant(op, slug);
      return upsert(op, tenant, { tax_choice: choice, tax_chosen_by: act.by, tax_chosen_at: act.at.toISOString(), updated_by: act.by, updated_at: act.at.toISOString() });
    },
    async saveDelivery(slug, draft, rawAct) {
      const op = "shopSettings.saveDelivery";
      const act = validOrderAct(rawAct);
      const valid = validDeliveryDraft(draft);
      const tenant = await mustTenant(op, slug);
      const [one, two] = valid.shipping;
      return upsert(op, tenant, {
        shipping_1_label: one?.label ?? null,
        shipping_1_cents: one?.cents ?? null,
        shipping_2_label: two?.label ?? null,
        shipping_2_cents: two?.cents ?? null,
        pickup_enabled: valid.pickup !== null,
        pickup_instructions: valid.pickup?.instructions ?? null,
        updated_by: act.by,
        updated_at: act.at.toISOString(),
      });
    },
  };
}

export function postgresOrderStore(options: PostgresOrderOptions = {}): ShopOrderStore {
  const { client, exec, parse, mustTenant } = adapter(options);

  async function lines(op: string, orderIds: readonly string[]): Promise<z.infer<typeof LineRaw>[]> {
    if (orderIds.length === 0) return [];
    const { data } = await exec(op, client.from(SHOP_ORDER_LINES_TABLE).select(LINE_COLS).in("order_id", [...orderIds]));
    return parse(op, z.array(LineRaw), data ?? []);
  }

  async function one(op: string, filter: (q: ReturnType<ReturnType<DbClient["from"]>["select"]>) => PromiseLike<unknown>): Promise<Order | null> {
    const { data } = await exec(op, filter(client.from(SHOP_ORDERS_TABLE).select(ORDER_COLS)));
    if (data === null || data === undefined) return null;
    const raw = parse(op, OrderRaw, data);
    return toOrder(raw, await lines(op, [raw.id]));
  }

  const bySession = (op: string, sessionId: string) => one(op, (q) => q.eq("checkout_session_id", sessionId).maybeSingle());

  async function seen(op: string, eventId: string): Promise<boolean> {
    const { data } = await exec(op, client.from(SHOP_ORDER_EVENTS_TABLE).select("event_id").eq("event_id", eventId).maybeSingle());
    return data !== null && data !== undefined;
  }

  async function record(op: string, eventId: string, accountId: string, type: "checkout.session.completed" | "charge.refunded"): Promise<void> {
    await exec(op, client.from(SHOP_ORDER_EVENTS_TABLE).upsert({ event_id: eventId, account_id: accountId, type }, { onConflict: "event_id", ignoreDuplicates: true }));
  }

  /** Finish an order that has no lines yet. */
  async function complete(op: string, order: Order, input: PaidOrderInput): Promise<Order> {
    if (order.lines.length > 0 || input.lines.length === 0) return order;
    await saveOrderLines({ client, exec, parse }, op, order, await mustTenant(op, order.tenantSlug), input.lines);
    const saved = await one(op, (q) => q.eq("id", order.id).single());
    if (!saved || saved.lines.length === 0) throw new DbError("malformed_response", op, {}, "The order lines written could not be read back.");
    return saved;
  }

  async function mine(op: string, slug: string, orderId: string): Promise<Order | null> {
    if (!isOrderId(orderId)) return null;
    const tenant = await mustTenant(op, slug);
    return one(op, (q) => q.eq("tenant_id", tenant).eq("id", orderId).maybeSingle());
  }

  return {
    async recordPaid(eventId, input): Promise<RecordPaidOutcome> {
      const op = "shopOrders.recordPaid";
      // Whichever way this delivery found the order, it leaves with the lines saved.
      const found = async (order: Order): Promise<RecordPaidOutcome> => {
        await applyHeldRefunds({ client, exec, parse }, op, order);
        // Read again: a held refund may have changed it.
        const fresh = (await bySession(op, input.checkoutSessionId)) ?? order;
        const whole = await complete(op, fresh, input);
        await record(op, eventId, input.accountId, "checkout.session.completed");
        return { outcome: "already_recorded", order: whole };
      };
      if (await seen(op, eventId)) {
        const order = await bySession(op, input.checkoutSessionId);
        if (!order) return { outcome: "duplicate_event", order: null };
        await applyHeldRefunds({ client, exec, parse }, op, order);
        return { outcome: "duplicate_event", order: await complete(op, (await bySession(op, input.checkoutSessionId)) ?? order, input) };
      }
      const existing = await bySession(op, input.checkoutSessionId);
      if (existing) return found(existing);
      const tenant = await mustTenant(op, input.tenantSlug);
      const columns = {
        tenant_id: tenant,
        checkout_session_id: input.checkoutSessionId,
        payment_intent_id: input.paymentIntentId,
        account_id: input.accountId,
        livemode: false,
        status: "paid",
        fulfillment: input.fulfillment,
        shipping_label: input.shippingLabel,
        shipping_cents: input.shippingCents,
        subtotal_cents: input.subtotalCents,
        tax_cents: input.taxCents,
        total_cents: input.totalCents,
        currency: "usd",
        tax_choice: input.taxChoice,
        buyer_name: input.buyerName,
        buyer_email: input.buyerEmail,
        address_name: input.address?.name ?? null,
        address_line1: input.address?.line1 ?? null,
        address_line2: input.address?.line2 ?? null,
        address_city: input.address?.city ?? null,
        address_state: input.address?.state ?? null,
        address_postal_code: input.address?.postalCode ?? null,
        address_country: input.address?.country ?? null,
        pickup_instructions: input.pickupInstructions,
        paid_at: input.paidAt.toISOString(),
      };
      let inserted: unknown;
      try {
        inserted = (await exec(op, client.from(SHOP_ORDERS_TABLE).insert(columns).select("id").single())).data;
      } catch (error) {
        // Two deliveries racing on the same session: the unique key keeps one, and the other reads it back.
        if (error instanceof DbError && error.kind === "conflict") {
          const raced = await bySession(op, input.checkoutSessionId);
          if (raced) return found(raced);
        }
        throw error;
      }
      const orderId = parse(op, IdRow, inserted).id;
      // As soon as the row exists, so an order whose lines are refused still shows its refund.
      await applyHeldRefunds({ client, exec, parse }, op, { id: orderId, accountId: input.accountId, paymentIntentId: input.paymentIntentId });
      const written = await one(op, (q) => q.eq("id", orderId).single());
      if (!written) throw new DbError("malformed_response", op, {}, "The order written could not be read back.");
      const order = await complete(op, written, input);
      await record(op, eventId, input.accountId, "checkout.session.completed");
      return { outcome: "created", order };
    },

    async applyRefund(eventId, refund) {
      const op = "shopOrders.applyRefund";
      if (await seen(op, eventId)) return "duplicate";
      const order = await one(op, (q) => q.eq("account_id", refund.accountId).eq("payment_intent_id", refund.paymentIntentId).maybeSingle());
      // Not recorded: the paid event may still be on its way, and a redelivery must apply then.
      if (!order) return "unknown_order";
      await mirrorRefund({ client, exec }, op, order.id, refund);
      await record(op, eventId, refund.accountId, "charge.refunded");
      return "applied";
    },

    async applyStock(slug, orderId, at): Promise<ApplyStockOutcome> {
      const op = "shopOrders.applyStock";
      const order = await mine(op, slug, orderId);
      if (!order) return "not_found";
      const { data } = await exec(op, client.rpc(SHOP_APPLY_ORDER_STOCK_RPC, { p_order: order.id, p_at: at.toISOString() }));
      const outcome = parse(op, z.enum(["applied", "already", "not_found"]), data);
      return outcome;
    },

    holdRefund: (eventId, refund) => holdRefund({ client, exec }, eventId, refund),
    noteUnmatchedRefund: (eventId, accountId) => noteUnmatchedRefund({ client, exec }, eventId, accountId),
    unmatchedRefunds: (after) => unmatchedRefunds({ client, exec, parse }, after),
    noteRefusedOrder: (eventId, accountId) => noteRefusedOrder({ client, exec }, eventId, accountId),
    refusedOrders: (after) => refusedOrders({ client, exec, parse }, after),
    unsentOwnerEmails: (after, before) => unsentOwnerEmails({ client, exec, parse }, after, before),

    claimNotify: (order) => claimOwnerEmail({ client, exec }, order),

    async recordNotify(slug, orderId, sent, at) {
      const op = "shopOrders.recordNotify";
      const order = await mine(op, slug, orderId);
      if (!order) throw new OrderError("not_found");
      const patch: Record<string, unknown> = { notify_attempts: order.notifyAttempts + 1 };
      if (sent && order.ownerNotifiedAt === null) patch.owner_notified_at = at.toISOString();
      await exec(op, client.from(SHOP_ORDERS_TABLE).update(patch).eq("id", order.id));
    },

    async setStatus(slug, orderId, status, rawAct) {
      const op = "shopOrders.setStatus";
      const act = validOrderAct(rawAct);
      const order = await mine(op, slug, orderId);
      if (!order) throw new OrderError("not_found");
      if (!statusChangeAllowed(order, status)) throw new OrderError("status");
      const patch = status === "fulfilled" ? { status, fulfilled_at: act.at.toISOString() } : { status, picked_up_at: act.at.toISOString() };
      // Only from paid: a refund that landed in between wins.
      const { data } = await exec(op, client.from(SHOP_ORDERS_TABLE).update(patch).eq("id", order.id).eq("status", "paid").select("id"));
      if (!Array.isArray(data) || data.length === 0) throw new OrderError("status");
      return (await mine(op, slug, orderId)) as Order;
    },

    async forTenant(slug) {
      const op = "shopOrders.forTenant";
      const tenant = await mustTenant(op, slug);
      const { data } = await exec(op, client.from(SHOP_ORDERS_TABLE).select(ORDER_COLS).eq("tenant_id", tenant).order("paid_at", { ascending: false }).limit(1000));
      const raws = parse(op, z.array(OrderRaw), data ?? []);
      const all = await lines(op, raws.map((r) => r.id));
      return raws.map((r) => toOrder(r, all));
    },

    async order(slug, orderId) {
      return mine("shopOrders.order", slug, orderId);
    },

    async bySession(slug, sessionId) {
      const op = "shopOrders.bySession";
      const tenant = await mustTenant(op, slug);
      return one(op, (q) => q.eq("tenant_id", tenant).eq("checkout_session_id", sessionId).maybeSingle());
    },

    async shortenBuyerRetention(slug, purgeAfter) {
      const op = "shopOrders.shortenBuyerRetention";
      const tenant = await mustTenant(op, slug);
      // 0066's trigger refuses a later date; this only asks for earlier ones.
      const { data } = await exec(
        op,
        client.from(SHOP_ORDERS_TABLE).update({ buyer_purge_after: purgeAfter.toISOString() }).eq("tenant_id", tenant).gt("buyer_purge_after", purgeAfter.toISOString()).select("id"),
      );
      return Array.isArray(data) ? data.length : 0;
    },

    async scrubExpired(now) {
      const op = "shopOrders.scrubExpired";
      const { data } = await exec(
        op,
        client.from(SHOP_ORDERS_TABLE).select("id").is("buyer_scrubbed_at", null).lte("buyer_purge_after", now.toISOString()).order("buyer_purge_after", { ascending: true }).limit(500),
      );
      let scrubbed = 0;
      for (const row of parse(op, z.array(IdRow), data ?? [])) {
        const { data: outcome } = await exec(op, client.rpc(SHOP_SCRUB_ORDER_BUYER_RPC, { p_order: row.id, p_at: now.toISOString() }));
        if (parse(op, z.enum(["scrubbed", "already", "not_found"]), outcome) === "scrubbed") scrubbed += 1;
      }
      return scrubbed;
    },

    async scrubOrders(slug, orderIds, at) {
      const op = "shopOrders.scrubOrders";
      let scrubbed = 0;
      for (const id of orderIds) {
        const order = await mine(op, slug, id);
        if (!order) continue;
        const { data: outcome } = await exec(op, client.rpc(SHOP_SCRUB_ORDER_BUYER_RPC, { p_order: order.id, p_at: at.toISOString() }));
        if (parse(op, z.enum(["scrubbed", "already", "not_found"]), outcome) === "scrubbed") scrubbed += 1;
      }
      return scrubbed;
    },

    async scrubCounts(now, graceDays) {
      const op = "shopOrders.scrubCounts";
      const grace = new Date(now.getTime() - graceDays * 24 * 60 * 60 * 1000).toISOString();
      const count = async (q: PromiseLike<unknown>) => {
        const { data } = await exec(op, q);
        return Array.isArray(data) ? data.length : 0;
      };
      const pastPurge = await count(client.from(SHOP_ORDERS_TABLE).select("id").is("buyer_scrubbed_at", null).lte("buyer_purge_after", now.toISOString()).limit(10_000));
      const overdue = await count(client.from(SHOP_ORDERS_TABLE).select("id").is("buyer_scrubbed_at", null).lte("buyer_purge_after", grace).limit(10_000));
      return { pastPurge, overdue };
    },
  };
}

export type { PaidOrderInput };
