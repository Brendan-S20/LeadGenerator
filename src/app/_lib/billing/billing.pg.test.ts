import { afterAll, describe, expect, it, vi } from "vitest";
import { tierById, type BillingEvent } from "@/lib/providers/billing";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { getOrCreateAccount } from "@/app/_lib/accounts/store";
import { emptySubscription, listSubscriptionSlugs, loadSubscription, saveSubscription, overwriteSubscription } from "./store";
import { IllegalTransitionError } from "./state";
import { handleBillingEvent } from "./webhook";

// Scratch Postgres: the subscription store and the state machine's writes
// through the real adapter and the applied `subscriptions` table (0003). See
// src/app/_lib/testing/scratch-postgres.ts. Skips loudly without a cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("billing/billing.pg.test.ts");

function event(type: BillingEvent["type"], at: string, extra: Record<string, unknown> = {}): BillingEvent {
  return { type, sessionId: "cs_test_1", tenantSlug: "acme-hvac", occurredAt: new Date(at), test: true, ...extra } as BillingEvent;
}

describe.skipIf(!config)("scratch Postgres: subscriptions and the state machine (0003)", () => {
  const stack = useScratchStack(config);

  it("walks none, claimed, active, past_due, active, canceled, active, with every write on the row", async () => {
    await ensureTenant("acme-hvac", stack().db);
    const account = await getOrCreateAccount("owner@acme.example");
    expect(await loadSubscription("acme-hvac")).toEqual(emptySubscription("acme-hvac"));

    await overwriteSubscription({
      ...emptySubscription("acme-hvac"),
      state: "claimed",
      ownerEmail: account.email,
      accountId: account.id,
      claimedAt: "2026-09-21T00:00:00.000Z",
    });

    const checkout = event("checkout.completed", "2026-09-21T12:00:00.000Z", { tier: "growth" });
    expect((await handleBillingEvent(checkout)).applied).toBe(true);
    expect((await handleBillingEvent(checkout)).applied).toBe(false);
    await handleBillingEvent(event("payment.failed", "2026-10-21T00:00:00.000Z"));
    expect((await loadSubscription("acme-hvac")).state).toBe("past_due");
    // A checkout cannot revive a running plan; past_due returns to active through a paid invoice.
    await expect(handleBillingEvent(event("checkout.completed", "2026-10-22T00:00:00.000Z", { tier: "growth" }))).rejects.toThrow(IllegalTransitionError);
    expect((await loadSubscription("acme-hvac")).state).toBe("past_due");
    await handleBillingEvent(
      event("invoice.paid", "2026-10-22T00:00:00.000Z", {
        invoiceId: "in_test_retry",
        amountPaidCents: tierById("growth").priceUsd * 100,
        currency: "usd",
        tier: "growth",
        billingReason: "subscription_cycle",
      }),
    );
    expect((await loadSubscription("acme-hvac")).state).toBe("active");
    await handleBillingEvent(event("subscription.canceled", "2026-11-01T00:00:00.000Z"));
    await handleBillingEvent(event("checkout.completed", "2026-12-05T00:00:00.000Z", { tier: "command" }));

    const record = await loadSubscription("acme-hvac");
    expect(record.state).toBe("active");
    expect(record.tier).toBe("command");
    expect(record.publishedAt).toBe("2026-09-21T12:00:00.000Z");
    expect(record.canceledAt).toBeNull();
    expect(record.receipts.map((r) => r.tier)).toEqual(["growth", "growth", "command"]);
    // One key per applied event, none for the refused checkout; `steps_` entries are the cancel's own bookkeeping.
    expect(record.processedEventKeys.filter((k) => !k.startsWith("steps_")).map((k) => k.split(":")[0])).toEqual([
      "checkout.completed",
      "payment.failed",
      "invoice.paid",
      "subscription.canceled",
      "checkout.completed",
    ]);

    const [row] = await stack().sql<{
      state: string;
      billing_anchor_day: number;
      processed_event_keys: string[];
      receipts: unknown[];
      account_id: string;
    }>(`select s.state, s.billing_anchor_day, s.processed_event_keys, s.receipts, s.account_id
          from subscriptions s join tenants t on t.id = s.tenant_id where t.slug = 'acme-hvac'`);
    expect(row?.state).toBe("active");
    expect(row?.billing_anchor_day).toBe(21);
    expect(row?.processed_event_keys.filter((k) => !k.startsWith("save_token:") && !k.startsWith("steps_"))).toHaveLength(5);
    expect(row?.receipts).toHaveLength(3);
    expect(row?.account_id).toBe(account.id);
  });

  it("sprint hh (0018): the live flag and invoice and flagged receipts store in the real table and read back", async () => {
    await ensureTenant("acme-hvac", stack().db);
    await overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", ownerEmail: "owner@acme.example", claimedAt: "2026-09-21T00:00:00.000Z" });
    expect((await loadSubscription("acme-hvac")).live).toBeNull();

    await handleBillingEvent(event("checkout.completed", "2026-09-21T12:00:00.000Z", { tier: "growth" }));
    const renewal: BillingEvent = {
      type: "invoice.paid",
      sessionId: "cs_test_1",
      tenantSlug: "acme-hvac",
      invoiceId: "in_test_2",
      amountPaidCents: tierById("growth").priceUsd * 100,
      currency: "usd",
      tier: null,
      billingReason: "subscription_cycle",
      occurredAt: new Date("2026-10-21T12:00:00.000Z"),
      test: true,
    };
    expect((await handleBillingEvent(renewal)).applied).toBe(true);
    expect((await handleBillingEvent(renewal)).applied).toBe(false);

    const record = await loadSubscription("acme-hvac");
    expect(record.live).toBe(false);
    expect(record.receipts).toEqual([
      {
        key: "checkout.completed:cs_test_1:2026-09-21T12:00:00.000Z",
        type: "checkout.completed",
        at: "2026-09-21T12:00:00.000Z",
        tier: "growth",
        priceUsd: expect.any(Number),
        test: true,
        live: false,
      },
      { key: "invoice.paid:in_test_2", type: "invoice.paid", at: "2026-10-21T12:00:00.000Z", invoiceId: "in_test_2", amountPaidCents: tierById("growth").priceUsd * 100, currency: "usd", tier: null, live: false },
    ]);

    const liveInvoice = { key: "invoice.paid:in_live_3", type: "invoice.paid" as const, at: "2026-11-21T12:00:00.000Z", invoiceId: "in_live_3", amountPaidCents: tierById("growth").priceUsd * 100, currency: "usd", tier: "growth" as const, live: true };
    await saveSubscription({ ...record, live: true, receipts: [...record.receipts, liveInvoice] }, undefined, record);
    const after = await loadSubscription("acme-hvac");
    expect(after.live).toBe(true);
    expect(after.receipts.at(-1)).toEqual(liveInvoice);

    const [row] = await stack().sql<{ live: boolean | null; receipts: Array<{ type: string; live: boolean | null }> }>(
      `select s.live, s.receipts from subscriptions s join tenants t on t.id = s.tenant_id where t.slug = 'acme-hvac'`,
    );
    expect(row?.live).toBe(true);
    expect(row?.receipts.map((r) => [r.type, r.live])).toEqual([
      ["checkout.completed", false],
      ["invoice.paid", false],
      ["invoice.paid", true],
    ]);
  });

  it("the table refuses a state or tier outside its CHECKs, and an account that does not exist", async () => {
    await ensureTenant("acme-hvac", stack().db);
    await expect(overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "trialing" as never })).rejects.toThrow();
    await expect(overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "active", tier: "starter" as never })).rejects.toThrow();
    await expect(
      overwriteSubscription({ ...emptySubscription("acme-hvac"), state: "claimed", accountId: "acct_000000000000000000000000" }),
    ).rejects.toThrow();
  });

  it("refuses a subscription for a slug with no tenant, and lists only real rows", async () => {
    await expect(overwriteSubscription({ ...emptySubscription("no-such-tenant"), state: "claimed" })).rejects.toThrow();
    await ensureTenant("acme-hvac", stack().db);
    await ensureTenant("bravo-hvac", stack().db);
    await overwriteSubscription({ ...emptySubscription("bravo-hvac"), state: "claimed" });
    expect(await listSubscriptionSlugs()).toEqual(["bravo-hvac"]);
  });
});
