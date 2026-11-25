import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tierById, type BillingEvent, type InvoicePaidEvent } from "@/lib/providers/billing";
import { IllegalTransitionError } from "./state";
import { emptySubscription, loadSubscription, overwriteSubscription, type StoreRoot } from "./store";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { BillingModeMismatchError, ForeignSubscriptionEventError, handleBillingEvent } from "./webhook";

let dir: string;
let root: StoreRoot;

// Either backend, per DATA_BACKEND for the run (ADR-0017). In postgres mode a
// subscription hangs off a tenants row, so the one slug these tests use gets
// one first; in files mode that is a no-op.
useStoreBackend();
beforeEach(async () => {
  await ensureTenant("acme-hvac");
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-webhook-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function checkoutCompleted(overrides: Partial<BillingEvent> = {}): BillingEvent {
  return {
    type: "checkout.completed",
    sessionId: "cs_test_1",
    tenantSlug: "acme-hvac",
    tier: "growth",
    occurredAt: new Date("2026-09-21T12:00:00.000Z"),
    test: true,
    ...overrides,
  } as BillingEvent;
}

describe("handleBillingEvent, checkout.completed", () => {
  it("moves a claimed subscription to active, sets tier, published, and the first receipt", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);

    const result = await handleBillingEvent(checkoutCompleted(), root);

    expect(result.applied).toBe(true);
    expect(result.record.state).toBe("active");
    expect(result.record.tier).toBe("growth");
    expect(result.record.activeSessionId).toBe("cs_test_1");
    expect(result.record.startedAt).toBe("2026-09-21T12:00:00.000Z");
    expect(result.record.publishedAt).toBe("2026-09-21T12:00:00.000Z");
    expect(result.record.currentPeriodEnd).toBe(new Date(Date.UTC(2026, 9, 21)).toISOString());
    expect(result.record.receipts).toHaveLength(1);
    expect(result.record.receipts[0]).toMatchObject({ type: "checkout.completed", tier: "growth", priceUsd: tierById("growth").priceUsd, test: true });
  });

  it("refuses from state none: claiming is a real step, not implied by a webhook", async () => {
    await expect(handleBillingEvent(checkoutCompleted(), root)).rejects.toThrow(IllegalTransitionError);
  });

  it("never resets publishedAt on a resubscribe after cancel", async () => {
    await overwriteSubscription(
      { ...emptySubscription("acme-hvac"), state: "canceled", publishedAt: "2026-01-01T00:00:00.000Z" },
      root,
    );
    const result = await handleBillingEvent(checkoutCompleted({ occurredAt: new Date("2026-09-21T12:00:00.000Z") }), root);
    expect(result.record.publishedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("is idempotent on a replayed event: applied is false and the receipt is not duplicated", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);
    const event = checkoutCompleted();

    const first = await handleBillingEvent(event, root);
    expect(first.applied).toBe(true);

    const second = await handleBillingEvent(event, root);
    expect(second.applied).toBe(false);
    expect(second.record.receipts).toHaveLength(1);
    expect(second.record.processedEventKeys).toHaveLength(1);

    const onDisk = await loadSubscription("acme-hvac", root);
    expect(onDisk.receipts).toHaveLength(1);
  });
});

describe("handleBillingEvent, subscription.canceled", () => {
  it("moves active to canceled and stamps canceledAt", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth", activeSessionId: "cs_test_1" }, root);
    const event: BillingEvent = {
      type: "subscription.canceled",
      sessionId: "cs_test_1",
      tenantSlug: "acme-hvac",
      tier: "growth",
      occurredAt: new Date("2026-10-01T00:00:00.000Z"),
      test: true,
    } as BillingEvent;

    const result = await handleBillingEvent(event, root);
    expect(result.record.state).toBe("canceled");
    expect(result.record.canceledAt).toBe("2026-10-01T00:00:00.000Z");
  });

  it("ends the Business Profile connection after the cancel is saved (issue #64), and a disconnect that fails never fails the event", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth", activeSessionId: "cs_test_1" }, root);
    const event: BillingEvent = {
      type: "subscription.canceled",
      sessionId: "cs_test_1",
      tenantSlug: "acme-hvac",
      tier: "growth",
      occurredAt: new Date("2026-10-01T00:00:00.000Z"),
      test: true,
    } as BillingEvent;
    const seen: Array<{ slug: string; savedState: string }> = [];
    const noUnpublish = (async () => undefined) as never;
    const disconnectGbp = async (slug: string) => {
      seen.push({ slug, savedState: (await loadSubscription("acme-hvac", root)).state });
      return { status: "not_connected" as const };
    };
    const result = await handleBillingEvent(event, root, { unpublish: noUnpublish, disconnectGbp });
    expect(result.record.state).toBe("canceled");
    expect(seen).toEqual([{ slug: "acme-hvac", savedState: "canceled" }]);

    // A replay does not disconnect again, and no other event type does.
    await handleBillingEvent(event, root, { unpublish: noUnpublish, disconnectGbp });
    expect(seen).toHaveLength(1);
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth", activeSessionId: "cs_test_2" }, root);
    await handleBillingEvent({ ...event, type: "payment.failed", sessionId: "cs_test_2", occurredAt: new Date("2026-10-02T00:00:00.000Z") } as BillingEvent, root, { unpublish: noUnpublish, disconnectGbp });
    expect(seen).toHaveLength(1);

    // The real hook never throws; even a thrown stand-in leaves the saved cancel in place.
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth", activeSessionId: "cs_test_3" }, root);
    const failing = { ...event, sessionId: "cs_test_3", occurredAt: new Date("2026-10-03T00:00:00.000Z") } as BillingEvent;
    await expect(handleBillingEvent(failing, root, { unpublish: noUnpublish, disconnectGbp: async () => Promise.reject(new Error("db away")) })).rejects.toThrow("db away");
    expect((await loadSubscription("acme-hvac", root)).state).toBe("canceled");
  });

  it("refuses from claimed: nothing to cancel before it was ever active", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);
    const event: BillingEvent = {
      type: "subscription.canceled",
      sessionId: "cs_test_1",
      tenantSlug: "acme-hvac",
      tier: "growth",
      occurredAt: new Date(),
      test: true,
    } as BillingEvent;
    await expect(handleBillingEvent(event, root)).rejects.toThrow(IllegalTransitionError);
  });

  it("is idempotent on a replayed cancellation", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth", activeSessionId: "cs_test_1" }, root);
    const event: BillingEvent = {
      type: "subscription.canceled",
      sessionId: "cs_test_1",
      tenantSlug: "acme-hvac",
      tier: "growth",
      occurredAt: new Date("2026-10-01T00:00:00.000Z"),
      test: true,
    } as BillingEvent;

    const first = await handleBillingEvent(event, root);
    expect(first.applied).toBe(true);
    const second = await handleBillingEvent(event, root);
    expect(second.applied).toBe(false);
    expect(second.record.state).toBe("canceled");
  });
});

describe("handleBillingEvent, payment.failed", () => {
  it("moves active to past_due", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth", activeSessionId: "cs_test_1" }, root);
    const event: BillingEvent = {
      type: "payment.failed",
      sessionId: "cs_test_1",
      tenantSlug: "acme-hvac",
      tier: "growth",
      occurredAt: new Date(),
      test: true,
    } as BillingEvent;

    const result = await handleBillingEvent(event, root);
    expect(result.record.state).toBe("past_due");
  });

  it("past_due recovers on a paid invoice, never on a second checkout: a new session is a duplicate, the same one is not bought twice", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "past_due", tier: "growth", activeSessionId: "cs_test_1" }, root);
    const before = await loadSubscription("acme-hvac", root);
    await expect(handleBillingEvent(checkoutCompleted({ sessionId: "cs_test_2", occurredAt: new Date("2026-11-01T00:00:00.000Z") }), root)).rejects.toThrow(ForeignSubscriptionEventError);
    await expect(handleBillingEvent(checkoutCompleted({ occurredAt: new Date("2026-11-01T00:00:00.000Z") }), root)).rejects.toThrow(IllegalTransitionError);
    expect(await loadSubscription("acme-hvac", root)).toEqual(before);
  });
});

/** Product review on PR #28, blocker 1: only the plan's own subscription moves an active or past-due record. */
describe("handleBillingEvent, events for another subscription", () => {
  const other = (type: "subscription.canceled" | "payment.failed"): BillingEvent => ({ type, sessionId: "cs_test_dup", tenantSlug: "acme-hvac", tier: "growth", occurredAt: new Date("2026-10-05T00:00:00.000Z"), test: true });

  it("a cancel, a failed charge or a second checkout for another session is refused with its reason, and nothing is written", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth", activeSessionId: "cs_test_1", live: false }, root);
    const before = await loadSubscription("acme-hvac", root);
    for (const [event, reason] of [
      [other("subscription.canceled"), "foreign_subscription_event"],
      [other("payment.failed"), "foreign_subscription_event"],
      [checkoutCompleted({ sessionId: "cs_test_dup" }), "duplicate_checkout"],
    ] as const) {
      await expect(handleBillingEvent(event, root)).rejects.toMatchObject({ name: "ForeignSubscriptionEventError", reason, recordSessionId: "cs_test_1", eventSessionId: "cs_test_dup" });
    }
    expect(await loadSubscription("acme-hvac", root)).toEqual(before);
  });

  it("a canceled record has no plan to protect: a new session's checkout resubscribes", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "canceled", tier: "growth", activeSessionId: "cs_test_1", live: false }, root);
    const { record } = await handleBillingEvent(checkoutCompleted({ sessionId: "cs_test_2" }), root);
    expect(record.state).toBe("active");
    expect(record.activeSessionId).toBe("cs_test_2");
  });
});

/**
 * Sprint hh (docs/03 INV-28, "Ruling 2026-09-27 (sprint hh), the live billing
 * lines"): the record's live flag and each receipt's own flag are copied
 * from the event's object (`test` mirrors Stripe's `livemode`), never
 * defaulted; one receipt row per paid invoice, with its own amount and its
 * own price's tier. Both backends store the invoice rows (postgres.test.ts
 * proves they read back from a real database).
 */
describe("handleBillingEvent, the live flag and paid invoices (sprint hh)", () => {
  const GROWTH_CENTS = tierById("growth").priceUsd * 100;
  const invoicePaid = (over: Partial<InvoicePaidEvent> = {}): InvoicePaidEvent => ({
    type: "invoice.paid",
    sessionId: "cs_live_1",
    tenantSlug: "acme-hvac",
    invoiceId: "in_1",
    amountPaidCents: GROWTH_CENTS,
    currency: "usd",
    tier: "growth",
    billingReason: "subscription_cycle",
    occurredAt: new Date("2026-10-21T12:00:00.000Z"),
    test: false,
    ...over,
  });

  it("a test checkout: the record and its receipt are live false, from the event", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);
    const { record } = await handleBillingEvent(checkoutCompleted(), root);
    expect(record.live).toBe(false);
    expect(record.receipts).toEqual([expect.objectContaining({ type: "checkout.completed", test: true, live: false })]);
  });

  it("a live checkout: the record is live true and no receipt is written from the checkout (its paid invoice writes it)", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);
    const { record } = await handleBillingEvent(checkoutCompleted({ sessionId: "cs_live_1", test: false }), root);
    expect(record.state).toBe("active");
    expect(record.live).toBe(true);
    expect(record.receipts).toEqual([]);
  });

  it("a record with no event yet has no flag: null, never defaulted", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);
    expect((await loadSubscription("acme-hvac", root)).live).toBeNull();
  });

  describe("paid invoices", () => {
    beforeEach(async () => {
      await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);
      await handleBillingEvent(checkoutCompleted({ sessionId: "cs_live_1", test: false }), root);
    });

    it("a live renewal: one row with the invoice's own amount, its own price's tier and its own flag; a replay writes nothing", async () => {
      const first = await handleBillingEvent(invoicePaid({ tier: "foundation", amountPaidCents: 12345 }), root);
      expect(first.record.receipts).toEqual([
        {
          key: "invoice.paid:in_1",
          type: "invoice.paid",
          at: "2026-10-21T12:00:00.000Z",
          invoiceId: "in_1",
          amountPaidCents: 12345,
          currency: "usd",
          tier: "foundation",
          live: true,
        },
      ]);
      expect((await handleBillingEvent(invoicePaid({ tier: "foundation", amountPaidCents: 12345 }), root)).applied).toBe(false);
      expect((await loadSubscription("acme-hvac", root)).receipts).toHaveLength(1);
    });

    it("a price that maps to no tier: the row has no tier", async () => {
      const { record } = await handleBillingEvent(invoicePaid({ tier: null }), root);
      expect(record.receipts[0]).toMatchObject({ type: "invoice.paid", tier: null });
    });

    it("every paid invoice gets its row, the live first invoice included", async () => {
      await handleBillingEvent(invoicePaid({ invoiceId: "in_0", billingReason: "subscription_create", occurredAt: new Date("2026-09-21T12:00:00.000Z") }), root);
      await handleBillingEvent(invoicePaid({ invoiceId: "in_1" }), root);
      await handleBillingEvent(invoicePaid({ invoiceId: "in_2", occurredAt: new Date("2026-11-21T12:00:00.000Z") }), root);
      expect((await loadSubscription("acme-hvac", root)).receipts.map((r) => r.key)).toEqual(["invoice.paid:in_0", "invoice.paid:in_1", "invoice.paid:in_2"]);
    });

    it("a past-due plan whose invoice is paid is active again: the state moves on the webhook alone", async () => {
      await handleBillingEvent({ type: "payment.failed", sessionId: "cs_live_1", tenantSlug: "acme-hvac", tier: "growth", occurredAt: new Date("2026-10-21T12:00:00.000Z"), test: false }, root);
      expect((await loadSubscription("acme-hvac", root)).state).toBe("past_due");
      const { record } = await handleBillingEvent(invoicePaid({ occurredAt: new Date("2026-10-24T12:00:00.000Z") }), root);
      expect(record.state).toBe("active");
    });
  });

  it("a test subscription's first invoice is not written twice: the checkout row already covers it", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);
    await handleBillingEvent(checkoutCompleted(), root);
    const { record } = await handleBillingEvent(invoicePaid({ sessionId: "cs_test_1", test: true, billingReason: "subscription_create" }), root);
    expect(record.receipts.map((r) => r.type)).toEqual(["checkout.completed"]);
    const renewal = await handleBillingEvent(invoicePaid({ sessionId: "cs_test_1", invoiceId: "in_9", test: true }), root);
    expect(renewal.record.receipts.at(-1)).toMatchObject({ type: "invoice.paid", live: false });
  });
});

/**
 * The mode lock (docs/03 INV-28 status, the sprint hh security finding): once
 * a record's live flag is set, an event of the other mode is refused and
 * changes nothing, so a forged test event cannot move a live customer and a
 * live event cannot move a test record.
 */
describe("handleBillingEvent, the mode lock", () => {
  const paid = (test: boolean): BillingEvent => ({
    type: "invoice.paid",
    sessionId: test ? "cs_test_1" : "cs_live_1",
    tenantSlug: "acme-hvac",
    invoiceId: test ? "in_test_9" : "in_live_9",
    amountPaidCents: 100,
    currency: "usd",
    tier: "growth",
    billingReason: "subscription_cycle",
    occurredAt: new Date("2026-10-24T12:00:00.000Z"),
    test,
  });
  const otherModeEvents = (test: boolean): BillingEvent[] => [
    checkoutCompleted({ sessionId: "cs_other", test, occurredAt: new Date("2026-10-01T00:00:00.000Z") }),
    { type: "payment.failed", sessionId: "cs_other", tenantSlug: "acme-hvac", tier: "growth", occurredAt: new Date("2026-10-02T00:00:00.000Z"), test },
    { type: "subscription.canceled", sessionId: "cs_other", tenantSlug: "acme-hvac", tier: "growth", occurredAt: new Date("2026-10-03T00:00:00.000Z"), test },
    paid(test),
  ];

  it("a test event cannot move a live record: refused by name, state, flag, ledger and receipts unchanged", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);
    await handleBillingEvent(checkoutCompleted({ sessionId: "cs_live_1", test: false }), root);
    await handleBillingEvent(paid(false), root);
    const before = await loadSubscription("acme-hvac", root);
    expect(before).toMatchObject({ state: "active", live: true });
    for (const event of otherModeEvents(true)) {
      await expect(handleBillingEvent(event, root)).rejects.toBeInstanceOf(BillingModeMismatchError);
    }
    expect(await loadSubscription("acme-hvac", root)).toEqual(before);
  });

  it("a live event cannot move a test record", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);
    await handleBillingEvent(checkoutCompleted(), root);
    const before = await loadSubscription("acme-hvac", root);
    expect(before).toMatchObject({ state: "active", live: false });
    for (const event of otherModeEvents(false)) {
      await expect(handleBillingEvent(event, root)).rejects.toBeInstanceOf(BillingModeMismatchError);
    }
    expect(await loadSubscription("acme-hvac", root)).toEqual(before);
  });

  it("a record with no flag takes its first event's mode, and a replay of a processed event is still a quiet no-op", async () => {
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);
    const first = await handleBillingEvent(checkoutCompleted({ sessionId: "cs_live_1", test: false }), root);
    expect(first.record.live).toBe(true);
    expect((await handleBillingEvent(checkoutCompleted({ sessionId: "cs_live_1", test: false }), root)).applied).toBe(false);
  });
});
