import type { BillingEvent, TierId } from "@/lib/providers/billing";
import { tierById } from "@/lib/providers/billing";
import { assertTransition } from "./state";
import {
  addOneMonthClamped,
  anchorDayFrom,
  defaultStoreRoot,
  loadSubscription,
  saveSubscription,
  type StoreRoot,
  type SubscriptionRecord,
} from "./store";

/**
 * The subscription's own webhook handler. Registered with
 * `providers().billing!.onEvent` (see `bootstrap.ts`), which is what both a
 * real Stripe webhook route and the fake checkout page's approve button end
 * up calling into, through the provider, never directly.
 *
 * Idempotent on replayed events. `BillingEvent` carries no event id (the
 * fake settles synchronously and Stripe's own webhook id is not modeled in
 * `src/lib/providers/billing/events.ts`), so the idempotency key is derived
 * from the event's own content: `${type}:${sessionId}:${occurredAt}`. Two
 * deliveries of the literal same event (a retried webhook, a replayed curl)
 * carry the same `occurredAt` and dedupe; a genuinely new event for the same
 * session (a second, later payment failure) carries a new `occurredAt` and is
 * not deduped, which is correct.
 */

/**
 * A paid invoice: a renewal, a recovered past-due charge, or a live
 * checkout's first invoice (Stripe's `invoice.paid`). DECLARED HERE, NOT YET
 * DELIVERED: the provider's `BillingEvent` union (`src/lib/providers/billing/
 * events.ts`, integrations-engineer) has no paid-invoice event, so no
 * adapter emits this today. This is the shape the app needs, stated in the
 * sprint hh handback; until the provider adds it, it reaches the handler
 * only from a test or the test-mode webhook route.
 */
export interface InvoicePaidEvent {
  readonly type: "invoice.paid";
  readonly sessionId: string;
  readonly tenantSlug: string;
  /** The provider's invoice id: the receipt row's key, so a replay never writes a second row. */
  readonly invoiceId: string;
  /** `amount_paid`, integer minor units. */
  readonly amountPaidCents: number;
  /** Lowercase ISO code. */
  readonly currency: string;
  /** The tier of the invoice's OWN price, or null when that price maps to no tier. */
  readonly tier: TierId | null;
  /** Stripe's `billing_reason`: the first invoice of a subscription, a renewal, or anything else. */
  readonly billingReason: "subscription_create" | "subscription_cycle" | "other";
  /** When the invoice was paid. */
  readonly occurredAt: Date;
  /** Mirrors Stripe's `livemode` on the invoice, as `BillingEvent.test` does. */
  readonly test: boolean;
}

/** Every event the handler takes: the provider's, plus the paid invoice the app needs from it. */
export type AppBillingEvent = BillingEvent | InvoicePaidEvent;

export interface HandleBillingEventResult {
  /** false when the event's key had already been processed: a no-op, not an error. */
  applied: boolean;
  record: SubscriptionRecord;
}

function eventKey(event: AppBillingEvent): string {
  if (event.type === "invoice.paid") return `invoice.paid:${event.invoiceId}`;
  return `${event.type}:${event.sessionId}:${event.occurredAt.toISOString()}`;
}

export async function handleBillingEvent(
  event: AppBillingEvent,
  root: StoreRoot = defaultStoreRoot(),
): Promise<HandleBillingEventResult> {
  const record = await loadSubscription(event.tenantSlug, root);
  const key = eventKey(event);

  if (record.processedEventKeys.includes(key)) {
    return { applied: false, record };
  }

  switch (event.type) {
    case "checkout.completed": {
      assertTransition(record.state, "active");
      applyCheckoutCompleted(record, event);
      break;
    }
    case "subscription.canceled": {
      assertTransition(record.state, "canceled");
      record.state = "canceled";
      record.canceledAt = event.occurredAt.toISOString();
      break;
    }
    case "payment.failed": {
      assertTransition(record.state, "past_due");
      record.state = "past_due";
      break;
    }
    case "invoice.paid": {
      applyInvoicePaid(record, event, key);
      break;
    }
  }

  // The subscription's own mode, from the provider's `livemode` on this
  // event's object (every object of one subscription shares it), never from
  // the environment. The account page keys its mode-worded lines on it.
  record.live = !event.test;
  record.processedEventKeys.push(key);
  await saveSubscription(record, root);
  return { applied: true, record };
}

function applyCheckoutCompleted(
  record: SubscriptionRecord,
  event: Extract<BillingEvent, { type: "checkout.completed" }>,
): void {
  const now = event.occurredAt;
  record.state = "active";
  record.tier = event.tier;
  record.activeSessionId = event.sessionId;
  record.startedAt = record.startedAt ?? now.toISOString();
  const anchorDay = record.billingAnchorDay ?? anchorDayFrom(now);
  record.billingAnchorDay = anchorDay;
  record.currentPeriodEnd = addOneMonthClamped(now, anchorDay).toISOString();
  record.canceledAt = null;
  // Historical: set once, on the first ever activation. A resubscribe after a
  // cancel does not get a second "first published" date.
  record.publishedAt = record.publishedAt ?? now.toISOString();

  // A test checkout's first charge is recorded here, as it always was (the
  // fake has no invoices). A live first charge is recorded from its paid
  // invoice instead, with the amount actually paid, never the tier price.
  if (!event.test) return;
  const tier = tierById(event.tier);
  record.receipts.push({
    key: eventKey(event),
    type: "checkout.completed",
    at: now.toISOString(),
    tier: tier.id,
    priceUsd: tier.priceUsd,
    test: true,
    live: false,
  });
}

/**
 * One receipt row per paid invoice, with that invoice's own amount, its own
 * price's tier (null when unmapped) and its own flag. A test subscription's
 * first invoice is already the checkout row above, so it is not written
 * twice. A past-due plan whose invoice is paid (a retry on a new card) is
 * active again: the state line moves on the webhook alone (6.2).
 */
function applyInvoicePaid(record: SubscriptionRecord, event: InvoicePaidEvent, key: string): void {
  if (record.state === "past_due") {
    assertTransition(record.state, "active");
    record.state = "active";
  }
  if (event.test && event.billingReason === "subscription_create") return;
  if (record.receipts.some((r) => r.key === key)) return;
  record.receipts.push({
    key,
    type: "invoice.paid",
    at: event.occurredAt.toISOString(),
    invoiceId: event.invoiceId,
    amountPaidCents: event.amountPaidCents,
    currency: event.currency,
    tier: event.tier,
    live: !event.test,
  });
}
