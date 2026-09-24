import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { IllegalTransitionError } from "./state";
import { emptySubscription, loadSubscription, saveSubscription, type StoreRoot } from "./store";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { handleBillingEvent } from "./webhook";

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
    await saveSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "o@x.com" }, root);

    const result = await handleBillingEvent(checkoutCompleted(), root);

    expect(result.applied).toBe(true);
    expect(result.record.state).toBe("active");
    expect(result.record.tier).toBe("growth");
    expect(result.record.activeSessionId).toBe("cs_test_1");
    expect(result.record.startedAt).toBe("2026-09-21T12:00:00.000Z");
    expect(result.record.publishedAt).toBe("2026-09-21T12:00:00.000Z");
    expect(result.record.currentPeriodEnd).toBe(new Date(Date.UTC(2026, 9, 21)).toISOString());
    expect(result.record.receipts).toHaveLength(1);
    expect(result.record.receipts[0]).toMatchObject({ type: "checkout.completed", tier: "growth", priceUsd: 299, test: true });
  });

  it("refuses from state none: claiming is a real step, not implied by a webhook", async () => {
    await expect(handleBillingEvent(checkoutCompleted(), root)).rejects.toThrow(IllegalTransitionError);
  });

  it("never resets publishedAt on a resubscribe after cancel", async () => {
    await saveSubscription(
      { ...emptySubscription("acme-hvac"), state: "canceled", publishedAt: "2026-01-01T00:00:00.000Z" },
      root,
    );
    const result = await handleBillingEvent(checkoutCompleted({ occurredAt: new Date("2026-09-21T12:00:00.000Z") }), root);
    expect(result.record.publishedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("is idempotent on a replayed event: applied is false and the receipt is not duplicated", async () => {
    await saveSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);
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
    await saveSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth" }, root);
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

  it("refuses from claimed: nothing to cancel before it was ever active", async () => {
    await saveSubscription({ ...emptySubscription("acme-hvac"), state: "claimed" }, root);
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
    await saveSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth" }, root);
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
    await saveSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "growth" }, root);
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

  it("past_due can still recover to active on a later checkout.completed", async () => {
    await saveSubscription({ ...emptySubscription("acme-hvac"), state: "past_due", tier: "growth" }, root);
    const result = await handleBillingEvent(checkoutCompleted({ occurredAt: new Date("2026-11-01T00:00:00.000Z") }), root);
    expect(result.record.state).toBe("active");
  });
});
