import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import type { BillingEvent } from "@/lib/providers/billing";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription, listSubscriptionSlugs, loadSubscription, saveSubscription, overwriteSubscription, type SubscriptionRecord } from "./store";
import { handleBillingEvent } from "./webhook";

// The postgres backend's suite for subscriptions, against the in-memory fake
// (ADR-0017). Pinned before any store module loads; the files suite is
// store.test.ts, and the scratch-Postgres run is billing.pg.test.ts.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
});

let db: FakeDb;

beforeEach(async () => {
  db = fakeDb();
  setStoreDbForTests(db);
  await ensureTenant("acme-hvac", db);
  await ensureTenant("other-hvac", db);
});

function claimed(slug = "acme-hvac"): SubscriptionRecord {
  return { ...emptySubscription(slug), state: "claimed", ownerEmail: "owner@acme.example", claimedAt: "2026-09-21T00:00:00.000Z" };
}

describe("subscription store, postgres", () => {
  it("returns an empty, state none record for a slug with no row", async () => {
    expect(await loadSubscription("acme-hvac")).toEqual(emptySubscription("acme-hvac"));
    expect(await loadSubscription("no-such-tenant")).toEqual(emptySubscription("no-such-tenant"));
  });

  it("round trips a saved record exactly, ledgers included", async () => {
    const record: SubscriptionRecord = {
      ...claimed(),
      state: "active",
      tier: "growth",
      startedAt: "2026-09-21T12:00:00.000Z",
      billingAnchorDay: 21,
      currentPeriodEnd: "2026-10-21T00:00:00.000Z",
      publishedAt: "2026-09-21T12:00:00.000Z",
      activeSessionId: "cs_test_1",
      processedEventKeys: ["checkout.completed:cs_test_1:2026-09-21T12:00:00.000Z"],
      receipts: [
        {
          key: "checkout.completed:cs_test_1:2026-09-21T12:00:00.000Z",
          type: "checkout.completed",
          at: "2026-09-21T12:00:00.000Z",
          tier: "growth",
          priceUsd: tierById("growth").priceUsd,
          test: true,
        },
      ],
    };
    await overwriteSubscription(record);
    expect(await loadSubscription("acme-hvac")).toEqual(record);
  });

  it("keeps the ledgers grow-only: a save that lacks a key another writer recorded does not erase it", async () => {
    await overwriteSubscription({ ...claimed(), processedEventKeys: ["k1"] });
    const stale = { ...claimed(), processedEventKeys: [] };
    await overwriteSubscription(stale);
    expect((await loadSubscription("acme-hvac")).processedEventKeys).toEqual(["k1"]);
  });

  it("does not leak one slug's record into another's", async () => {
    await overwriteSubscription(claimed("acme-hvac"));
    expect((await loadSubscription("other-hvac")).state).toBe("none");
  });

  it("refuses to save for a slug with no tenants row", async () => {
    await expect(overwriteSubscription(claimed("no-such-tenant"))).rejects.toThrow();
  });

  it("lists every slug with a subscription row for the console", async () => {
    await overwriteSubscription(claimed("other-hvac"));
    await overwriteSubscription(claimed("acme-hvac"));
    expect(await listSubscriptionSlugs()).toEqual(["acme-hvac", "other-hvac"]);
  });

  it("drives the state machine through the webhook handler, idempotent on replay", async () => {
    await overwriteSubscription(claimed());
    const event = {
      type: "checkout.completed",
      sessionId: "cs_test_1",
      tenantSlug: "acme-hvac",
      tier: "growth",
      occurredAt: new Date("2026-09-21T12:00:00.000Z"),
      test: true,
    } as BillingEvent;
    expect((await handleBillingEvent(event)).applied).toBe(true);
    expect((await handleBillingEvent(event)).applied).toBe(false);

    const record = await loadSubscription("acme-hvac");
    expect(record.state).toBe("active");
    expect(record.receipts).toHaveLength(1);
    expect(record.processedEventKeys).toHaveLength(1);

    const cancel = { type: "subscription.canceled", sessionId: "cs_test_1", tenantSlug: "acme-hvac", occurredAt: new Date("2026-09-22T00:00:00.000Z"), test: true } as BillingEvent;
    await handleBillingEvent(cancel);
    const canceled = await loadSubscription("acme-hvac");
    expect(canceled.state).toBe("canceled");
    expect(canceled.publishedAt).toBe("2026-09-21T12:00:00.000Z");
  });

  it("sprint hh: invoice receipts and flagged receipts store and read back, with the record's own live flag", async () => {
    await overwriteSubscription(claimed());
    const checkoutRow = {
      key: "checkout.completed:cs_test_1:2026-09-21T12:00:00.000Z",
      type: "checkout.completed" as const,
      at: "2026-09-21T12:00:00.000Z",
      tier: "growth" as const,
      priceUsd: tierById("growth").priceUsd,
      test: true as const,
      live: false,
    };
    const liveInvoice = {
      key: "invoice.paid:in_1",
      type: "invoice.paid" as const,
      at: "2026-10-21T12:00:00.000Z",
      invoiceId: "in_1",
      amountPaidCents: tierById("growth").priceUsd * 100,
      currency: "usd",
      tier: "growth" as const,
      live: true,
    };
    const untieredTestInvoice = { ...liveInvoice, key: "invoice.paid:in_2", invoiceId: "in_2", tier: null, live: false };
    const unknownInvoice = { ...liveInvoice, key: "invoice.paid:in_3", invoiceId: "in_3", live: null };
    const receipts = [checkoutRow, liveInvoice, untieredTestInvoice, unknownInvoice];
    await overwriteSubscription({ ...claimed(), state: "active", live: true, processedEventKeys: ["k-invoice"], receipts });
    const after = await loadSubscription("acme-hvac");
    expect(after.state).toBe("active");
    expect(after.live).toBe(true);
    expect(after.processedEventKeys).toEqual(["k-invoice"]);
    expect(after.receipts).toEqual(receipts);

    // A second save appends nothing (idempotent by key), and a test record reads false, not null.
    await saveSubscription({ ...after, live: false }, undefined, after);
    const again = await loadSubscription("acme-hvac");
    expect(again.receipts).toEqual(receipts);
    expect(again.live).toBe(false);
  });

  it("sprint hh: a paid invoice event writes its row through the webhook, and a replay writes nothing", async () => {
    await overwriteSubscription(claimed());
    await handleBillingEvent({ type: "checkout.completed", sessionId: "cs_live_1", tenantSlug: "acme-hvac", tier: "growth", occurredAt: new Date("2026-09-21T12:00:00.000Z"), test: false });
    const paid: BillingEvent = {
      type: "invoice.paid",
      sessionId: "cs_live_1",
      tenantSlug: "acme-hvac",
      invoiceId: "in_1",
      amountPaidCents: 12345,
      currency: "usd",
      tier: "foundation",
      billingReason: "subscription_cycle",
      occurredAt: new Date("2026-10-21T12:00:00.000Z"),
      test: false,
    };
    expect((await handleBillingEvent(paid)).applied).toBe(true);
    expect((await handleBillingEvent(paid)).applied).toBe(false);
    const record = await loadSubscription("acme-hvac");
    expect(record.live).toBe(true);
    expect(record.receipts).toEqual([
      { key: "invoice.paid:in_1", type: "invoice.paid", at: "2026-10-21T12:00:00.000Z", invoiceId: "in_1", amountPaidCents: 12345, currency: "usd", tier: "foundation", live: true },
    ]);
  });
});
