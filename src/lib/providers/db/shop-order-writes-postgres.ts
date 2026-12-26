import { createHash } from "node:crypto";
import { z } from "zod";
import type { DbClient } from "./client";
import { DbError } from "./errors";
import { SHOP_PRODUCT_VARIANTS_TABLE } from "./shop-catalog";
import { SHOP_ORDERS_TABLE, SHOP_ORDER_EVENTS_TABLE, SHOP_ORDER_LINES_TABLE, heldRefundEventId, heldRefundKey, refusedOrderEventId, refusedOrderKey, unmatchedRefundEventId, unmatchedRefundKey, type Order, type PaidOrderInput, type RefundInput } from "./shop-orders";

/** The order store's own request helpers. */
export interface WriteAdapter {
  readonly client: DbClient;
  exec(op: string, query: PromiseLike<unknown>): Promise<{ data: unknown }>;
  parse<S extends z.ZodTypeAny>(op: string, schema: S, value: unknown): z.output<S>;
}

const IdRows = z.array(z.object({ id: z.string() }));

/** The same order and position always give the same line id, so a second writer adds nothing. */
function lineId(orderId: string, position: number): string {
  const h = createHash("sha256").update(`${orderId}:${position}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Store the lines of an order that has none, as one insert. A product or option
 * deleted since checkout cannot be referenced, so that line keeps its names and
 * prices and drops both ids, which is what deleting it later would have done.
 */
export async function saveOrderLines({ client, exec, parse }: WriteAdapter, op: string, order: Order, tenant: string, lines: PaidOrderInput["lines"]): Promise<void> {
  const rows = lines.map((l, position) => ({
    id: lineId(order.id, position),
    tenant_id: tenant,
    order_id: order.id,
    product_id: l.productId,
    product_name: l.productName,
    variant_id: l.variantId,
    variant_label: l.variantLabel,
    personalization: order.buyerScrubbedAt === null ? l.personalization : null,
    qty: l.qty,
    unit_cents: l.unitCents,
    total_cents: l.totalCents,
    position,
  }));
  const save = (values: typeof rows) => exec(op, client.from(SHOP_ORDER_LINES_TABLE).upsert(values, { onConflict: "id", ignoreDuplicates: true }));
  try {
    await save(rows);
  } catch (error) {
    if (!(error instanceof DbError) || error.kind !== "constraint") throw error;
    const ids = rows.flatMap((r) => (r.variant_id === null ? [] : [r.variant_id]));
    const { data } = await exec(op, client.from(SHOP_PRODUCT_VARIANTS_TABLE).select("id").eq("tenant_id", tenant).in("id", ids));
    const live = new Set(parse(op, IdRows, data ?? []).map((v) => v.id));
    try {
      await save(rows.map((r) => (r.variant_id !== null && live.has(r.variant_id) ? r : { ...r, product_id: null, variant_id: null })));
    } catch (again) {
      if (!(again instanceof DbError) || again.kind !== "constraint") throw again;
      // Another option went while we looked: keep the sale, reference nothing.
      await save(rows.map((r) => ({ ...r, product_id: null, variant_id: null })));
    }
  }
}

/**
 * Claim one owner email attempt by inserting its key into the event table: one
 * delivery wins. A process that dies mid-send leaves the attempt claimed, so
 * that email is not resent; the order still shows on /account.
 */
export async function claimOwnerEmail({ client, exec }: Pick<WriteAdapter, "client" | "exec">, order: Pick<Order, "id" | "accountId" | "notifyAttempts">): Promise<boolean> {
  const key = `evt_notify_${order.id.replace(/-/g, "")}_${order.notifyAttempts}`;
  try {
    await exec("shopOrders.claimNotify", client.from(SHOP_ORDER_EVENTS_TABLE).insert({ event_id: key, account_id: order.accountId, type: "checkout.session.completed" }));
    return true;
  } catch (error) {
    if (error instanceof DbError && error.kind === "conflict") return false;
    throw error;
  }
}

/** A note in the event table. Its key is not the event's own, so a resend of the event still applies. */
async function note({ client, exec }: Pick<WriteAdapter, "client" | "exec">, op: string, key: string, accountId: string, type: "checkout.session.completed" | "charge.refunded"): Promise<void> {
  try {
    await exec(op, client.from(SHOP_ORDER_EVENTS_TABLE).insert({ event_id: key, account_id: accountId, type }));
  } catch (error) {
    if (!(error instanceof DbError) || error.kind !== "conflict") throw error;
  }
}

export const noteUnmatchedRefund = (adapter: Pick<WriteAdapter, "client" | "exec">, eventId: string, accountId: string) =>
  note(adapter, "shopOrders.noteUnmatchedRefund", unmatchedRefundKey(eventId), accountId, "charge.refunded");

export const noteRefusedOrder = (adapter: Pick<WriteAdapter, "client" | "exec">, eventId: string, accountId: string) =>
  note(adapter, "shopOrders.noteRefusedOrder", refusedOrderKey(eventId), accountId, "checkout.session.completed");

const NoteRows = z.array(z.object({ event_id: z.string(), account_id: z.string() }));

/** Paged by key until a page comes back empty: the server caps a page, and the counts must be whole. */
async function notes({ client, exec, parse }: WriteAdapter, op: string, prefix: "evt_unmatched_" | "evt_refused_", receivedAfter: Date): Promise<{ key: string; accountId: string }[]> {
  const found: { key: string; accountId: string }[] = [];
  let last: string = prefix;
  for (;;) {
    const query = client.from(SHOP_ORDER_EVENTS_TABLE).select("event_id, account_id").like("event_id", `${prefix.replace(/_/g, "\\_")}%`).gt("received_at", receivedAfter.toISOString()).gt("event_id", last).order("event_id").limit(1000);
    const rows = parse(op, NoteRows, (await exec(op, query)).data ?? []);
    if (rows.length === 0) return found;
    for (const r of rows) found.push({ key: r.event_id, accountId: r.account_id });
    last = rows[rows.length - 1]!.event_id;
  }
}

export async function unmatchedRefunds(adapter: WriteAdapter, receivedAfter: Date): Promise<{ eventId: string; accountId: string }[]> {
  const found = await notes(adapter, "shopOrders.unmatchedRefunds", "evt_unmatched_", receivedAfter);
  return found.map((n) => ({ eventId: unmatchedRefundEventId(n.key), accountId: n.accountId }));
}

export async function refusedOrders(adapter: WriteAdapter, receivedAfter: Date): Promise<{ eventId: string; accountId: string }[]> {
  const op = "shopOrders.refusedOrders";
  const found = (await notes(adapter, op, "evt_refused_", receivedAfter)).map((n) => ({ eventId: refusedOrderEventId(n.key), accountId: n.accountId }));
  // An event's own id is stored only once its order and lines are: those have recovered. Asked in small groups to keep the URL short.
  const { client, exec, parse } = adapter;
  const recorded = new Set<string>();
  for (let i = 0; i < found.length; i += 100) {
    const ids = found.slice(i, i + 100).map((n) => n.eventId);
    const { data } = await exec(op, client.from(SHOP_ORDER_EVENTS_TABLE).select("event_id, account_id").in("event_id", ids));
    for (const row of parse(op, NoteRows, data ?? [])) recorded.add(row.event_id);
  }
  return found.filter((n) => !recorded.has(n.eventId));
}

// ---------------------------------------------------------- held refunds (0093)

/** 0093's columns are not there: PostgREST says so for a write (PGRST204), Postgres for a read (42703). */
const columnsMissing = (error: unknown) => error instanceof DbError && (error.code === "PGRST204" || error.code === "42703");

/** Cents and full, as two conditional writes, so refunds landing together cannot lower the amount or undo "refunded". */
export async function mirrorRefund({ client, exec }: Pick<WriteAdapter, "client" | "exec">, op: string, orderId: string, refund: Pick<RefundInput, "refundCents" | "fully" | "at">): Promise<void> {
  await exec(op, client.from(SHOP_ORDERS_TABLE).update({ refund_cents: refund.refundCents }).eq("id", orderId).lt("refund_cents", refund.refundCents));
  if (refund.fully) {
    await exec(op, client.from(SHOP_ORDERS_TABLE).update({ status: "refunded", refunded_at: refund.at.toISOString() }).eq("id", orderId).neq("status", "refunded"));
  }
}

export async function holdRefund({ client, exec }: Pick<WriteAdapter, "client" | "exec">, eventId: string, refund: RefundInput): Promise<boolean> {
  const row = {
    event_id: heldRefundKey(eventId),
    account_id: refund.accountId,
    type: "charge.refunded",
    payment_intent_id: refund.paymentIntentId,
    refund_cents: refund.refundCents,
    refund_full: refund.fully,
    // For a held row, when Stripe says the refund happened: the order's refunded_at.
    received_at: refund.at.toISOString(),
  };
  try {
    await exec("shopOrders.holdRefund", client.from(SHOP_ORDER_EVENTS_TABLE).insert(row));
  } catch (error) {
    if (columnsMissing(error)) return false;
    if (!(error instanceof DbError) || error.kind !== "conflict") throw error;
  }
  return true;
}

const HeldRows = z.array(z.object({ event_id: z.string(), refund_cents: z.number().int(), refund_full: z.boolean(), received_at: z.string() }));

/**
 * Apply every refund held for this order's payment on this order's account,
 * then mark those events applied. Safe to repeat: the amount only rises.
 */
export async function applyHeldRefunds({ client, exec, parse }: WriteAdapter, op: string, order: { readonly id: string; readonly accountId: string; readonly paymentIntentId: string | null }): Promise<void> {
  if (order.paymentIntentId === null) return;
  let data: unknown;
  try {
    const query = client.from(SHOP_ORDER_EVENTS_TABLE).select("event_id, refund_cents, refund_full, received_at").eq("account_id", order.accountId).eq("payment_intent_id", order.paymentIntentId).order("received_at").limit(1000);
    data = (await exec(op, query)).data;
  } catch (error) {
    if (columnsMissing(error)) return;
    throw error;
  }
  const rows = parse(op, HeldRows, data ?? []);
  if (rows.length === 0) return;
  const full = rows.find((r) => r.refund_full);
  await mirrorRefund({ client, exec }, op, order.id, {
    refundCents: Math.max(...rows.map((r) => r.refund_cents)),
    fully: full !== undefined,
    at: new Date((full ?? rows[0]!).received_at),
  });
  const applied = rows.map((r) => ({ event_id: heldRefundEventId(r.event_id), account_id: order.accountId, type: "charge.refunded" }));
  await exec(op, client.from(SHOP_ORDER_EVENTS_TABLE).upsert(applied, { onConflict: "event_id", ignoreDuplicates: true }));
}

const UnsentRows = z.array(z.object({ id: z.string(), tenants: z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).min(1)]) }));

export async function unsentOwnerEmails({ client, exec, parse }: WriteAdapter, recordedAfter: Date, recordedBefore: Date): Promise<{ id: string; tenantSlug: string }[]> {
  const op = "shopOrders.unsentOwnerEmails";
  const query = client.from(SHOP_ORDERS_TABLE).select("id, tenants!inner(slug)").is("owner_notified_at", null).gt("created_at", recordedAfter.toISOString()).lte("created_at", recordedBefore.toISOString()).order("created_at", { ascending: false }).limit(1000);
  const { data } = await exec(op, query);
  return parse(op, UnsentRows, data ?? []).map((r) => ({ id: r.id, tenantSlug: Array.isArray(r.tenants) ? r.tenants[0]!.slug : r.tenants.slug }));
}
