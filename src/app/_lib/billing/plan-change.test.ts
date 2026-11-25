import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeBillingProvider, isBillingError, pageCapsForTier, type BillingEvent } from "@/lib/providers/billing";
import { CHANGE_REQUEST_ALLOWANCE } from "@/app/_lib/change-requests/allowance";
import { memoryChangeRequests } from "@/app/_lib/change-requests/memory";
import { ownerChangeRequestView, submitOwnerChangeRequest } from "@/app/_lib/change-requests/store";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { emptySubscription, loadSubscription, overwriteSubscription, type StoreRoot } from "./store";
import { ForeignSubscriptionEventError, handleBillingEvent } from "./webhook";
import { planChangeTargets } from "./plan-change";

/**
 * Issue #62, the app side: a `subscription.updated` event moves the record's
 * tier within that one event, so the page cap and the change allowance (both
 * read from `record.tier`) follow it; a checkout of Growth or Command
 * activates that tier; the fake runs the whole loop (checkout, preview,
 * change, webhook) both ways.
 */

const SLUG = "acme-hvac";
let dir: string;
let root: StoreRoot;

useStoreBackend();
beforeEach(async () => {
  await ensureTenant(SLUG);
  dir = mkdtempSync(join(tmpdir(), "northlight-plan-change-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function updated(tier: "foundation" | "growth" | "command", overrides: Partial<BillingEvent> = {}): BillingEvent {
  return { type: "subscription.updated", sessionId: "cs_test_1", tenantSlug: SLUG, tier, occurredAt: new Date("2026-10-27T12:00:00.000Z"), test: true, ...overrides } as BillingEvent;
}

async function activeOn(tier: "foundation" | "growth" | "command") {
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", tier, activeSessionId: "cs_test_1", live: false }, root);
}

describe("handleBillingEvent, subscription.updated", () => {
  it("moves an active plan's tier on one event, and the page cap and change allowance follow", async () => {
    await activeOn("foundation");
    const result = await handleBillingEvent(updated("command"), root);
    expect(result.applied).toBe(true);
    expect(result.record.tier).toBe("command");
    expect(result.record.state).toBe("active");
    expect(pageCapsForTier(result.record.tier)).toEqual({ servicePages: 15, townPages: 15 });

    const store = memoryChangeRequests();
    const view = await ownerChangeRequestView(SLUG, result.record, { store, now: new Date("2026-10-27T12:00:00.000Z") });
    expect(view?.allowance).toEqual(CHANGE_REQUEST_ALLOWANCE.command);
  });

  it("moves down too: Command to Foundation drops the cap and the allowance to Foundation's, and touches nothing else", async () => {
    await activeOn("command");
    const before = await loadSubscription(SLUG, root);
    const result = await handleBillingEvent(updated("foundation"), root);
    expect(result.record.tier).toBe("foundation");
    expect(pageCapsForTier(result.record.tier)).toEqual({ servicePages: 5, townPages: 3 });
    expect({ ...result.record, tier: before.tier, processedEventKeys: before.processedEventKeys }).toEqual(before);
  });

  it("the allowance enforces the new tier's limit at once: a fifth request after a downgrade to Growth is refused at Growth's two", async () => {
    await activeOn("command");
    const store = memoryChangeRequests();
    const now = new Date("2026-10-27T12:00:00.000Z");
    const input = { requestedBy: "acct_a", summary: "Update hours", pagePath: "/", detail: null };
    for (let i = 0; i < 3; i++) expect((await submitOwnerChangeRequest(SLUG, { state: "active", tier: "command" }, input, { store, now })).ok).toBe(true);
    const { record } = await handleBillingEvent(updated("growth"), root);
    expect(await submitOwnerChangeRequest(SLUG, record, input, { store, now })).toEqual({ ok: false, reason: "limit" });
  });

  it("an update older than the last one applied never moves the tier backward (out-of-order delivery)", async () => {
    await activeOn("foundation");
    const later = updated("command", { providerEventId: "evt_test_later", occurredAt: new Date("2026-10-27T12:05:00.000Z") });
    const earlier = updated("growth", { providerEventId: "evt_test_earlier", occurredAt: new Date("2026-10-27T12:01:00.000Z") });
    expect((await handleBillingEvent(later, root)).record.tier).toBe("command");
    const stale = await handleBillingEvent(earlier, root);
    expect(stale.applied).toBe(true);
    expect(stale.record.tier).toBe("command");
    // A newer one still applies.
    const newer = updated("foundation", { providerEventId: "evt_test_newer", occurredAt: new Date("2026-10-27T12:09:00.000Z") });
    expect((await handleBillingEvent(newer, root)).record.tier).toBe("foundation");
  });

  it("a downgrade unpublishes nothing: only a cancel takes a site down", async () => {
    await activeOn("command");
    const unpublished: string[] = [];
    await handleBillingEvent(updated("foundation"), root, { unpublish: (async (slug: string) => { unpublished.push(slug); }) as never });
    expect(unpublished).toEqual([]);
    expect((await loadSubscription(SLUG, root)).state).toBe("active");
  });

  it("a replay is a no-op", async () => {
    await activeOn("foundation");
    const event = updated("growth", { providerEventId: "evt_test_up1" });
    expect((await handleBillingEvent(event, root)).applied).toBe(true);
    expect((await handleBillingEvent(event, root)).applied).toBe(false);
  });

  it("an update for a claimed record (Stripe's own update while a checkout settles) sets no tier and moves no state", async () => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed" }, root);
    const result = await handleBillingEvent(updated("growth", { sessionId: "cs_test_other" }), root);
    expect(result.record.state).toBe("claimed");
    expect(result.record.tier).toBe(null);
  });

  it("an update for another subscription never moves a running plan", async () => {
    await activeOn("foundation");
    await expect(handleBillingEvent(updated("command", { sessionId: "cs_test_other" }), root)).rejects.toThrow(ForeignSubscriptionEventError);
    expect((await loadSubscription(SLUG, root)).tier).toBe("foundation");
  });
});

describe("checkout.completed for Growth and Command activates the matching tier", () => {
  for (const tier of ["growth", "command"] as const) {
    it(tier, async () => {
      await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed" }, root);
      const { record } = await handleBillingEvent({ type: "checkout.completed", sessionId: "cs_test_1", tenantSlug: SLUG, tier, occurredAt: new Date(), test: true }, root);
      expect(record.state).toBe("active");
      expect(record.tier).toBe(tier);
    });
  }
});

describe("the fake, end to end: buy Growth, move up to Command, move down to Foundation", () => {
  it("each step's preview states the money, and each change lands on the record within its one event", async () => {
    const at = new Date("2026-10-12T12:00:00.000Z");
    let now = at;
    const billing = fakeBillingProvider({ now: () => now, logger: () => {} });
    billing.onEvent(async (event) => void (await handleBillingEvent(event, root)));
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed" }, root);

    const { sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "growth" });
    await billing.completeCheckout(sessionId);
    expect((await loadSubscription(SLUG, root)).tier).toBe("growth");

    // Half a month later: half of the $250 difference is charged today.
    now = new Date(at.getTime() + 15 * 86_400_000);
    const up = await billing.subscriptions.previewPlanChange({ sessionId, tier: "command" });
    expect(up).toMatchObject({ direction: "upgrade", fromTier: "growth", toTier: "command", creditCents: 0, currency: "usd", test: true });
    expect(up.chargeNowCents).toBeGreaterThan(11_000);
    expect(up.chargeNowCents).toBeLessThan(14_000);
    await billing.subscriptions.changePlan({ sessionId, tier: "command", prorationDate: up.prorationDate });
    expect((await loadSubscription(SLUG, root)).tier).toBe("command");

    const down = await billing.subscriptions.previewPlanChange({ sessionId, tier: "foundation" });
    expect(down).toMatchObject({ direction: "downgrade", chargeNowCents: 0 });
    expect(down.creditCents).toBeGreaterThan(0);
    await billing.subscriptions.changePlan({ sessionId, tier: "foundation", prorationDate: down.prorationDate });
    const record = await loadSubscription(SLUG, root);
    expect(record.tier).toBe("foundation");
    expect(record.state).toBe("active");

    // A later cancel names the plan it is on now.
    const events: BillingEvent[] = [];
    billing.onEvent((event) => void events.push(event));
    await billing.cancelSubscription(sessionId);
    expect(events[0]).toMatchObject({ type: "subscription.canceled", tier: "foundation" });
  });

  it("refuses a change while a payment is past due, and to the plan it is already on", async () => {
    const billing = fakeBillingProvider({ logger: () => {} });
    billing.onEvent(() => {});
    const { sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "foundation" });
    await billing.completeCheckout(sessionId);
    await expect(billing.subscriptions.previewPlanChange({ sessionId, tier: "foundation" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "same_tier");
    await billing.failPayment(sessionId);
    await expect(billing.subscriptions.previewPlanChange({ sessionId, tier: "growth" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.code === "plan_not_changeable");
  });
});

describe("planChangeTargets", () => {
  it("an active fake plan may move to either other tier (the fake sells every tier in tests)", () => {
    expect(planChangeTargets({ state: "active", tier: "growth", activeSessionId: "cs_test_fake_1" }).map((t) => t.id)).toEqual(["foundation", "command"]);
  });

  it("a live plan may move only to an available tier, which is every other tier since issue #129", () => {
    expect(planChangeTargets({ state: "active", tier: "foundation", activeSessionId: "cs_live_1" }).map((t) => t.id)).toEqual(["growth", "command"]);
    expect(planChangeTargets({ state: "active", tier: "command", activeSessionId: "cs_live_1" }).map((t) => t.id)).toEqual(["foundation", "growth"]);
  });

  it("a Stripe test plan moves to Growth or Command without BILLING_TEST_TIERS_OPEN: both are available (issue #129)", () => {
    expect(planChangeTargets({ state: "active", tier: "foundation", activeSessionId: "cs_test_a1" }).map((t) => t.id)).toEqual(["growth", "command"]);
  });

  it("nothing for a plan that is not active", () => {
    expect(planChangeTargets({ state: "past_due", tier: "growth", activeSessionId: "cs_test_fake_1" })).toEqual([]);
    expect(planChangeTargets({ state: "claimed", tier: null, activeSessionId: null })).toEqual([]);
  });
});
