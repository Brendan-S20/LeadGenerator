import type { BillingEvent } from "@/lib/providers/billing";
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

export interface HandleBillingEventResult {
  /** false when the event's key had already been processed: a no-op, not an error. */
  applied: boolean;
  record: SubscriptionRecord;
}

function eventKey(event: BillingEvent): string {
  return `${event.type}:${event.sessionId}:${event.occurredAt.toISOString()}`;
}

export async function handleBillingEvent(
  event: BillingEvent,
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
  }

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

  const tier = tierById(event.tier);
  record.receipts.push({
    key: eventKey(event),
    type: "checkout.completed",
    at: now.toISOString(),
    tier: tier.id,
    priceUsd: tier.priceUsd,
    test: true,
  });
}
