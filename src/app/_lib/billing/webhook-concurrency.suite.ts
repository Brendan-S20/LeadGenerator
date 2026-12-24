import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { IllegalTransitionError } from "./state";
import * as store from "./store";
import { emptySubscription, loadSubscription, saveSubscription, SubscriptionConflictError, overwriteSubscription, type StoreRoot } from "./store";
import { ForeignSubscriptionEventError, handleBillingEvent } from "./webhook";

/**
 * Issue #298: two billing events for one business at once. Shared by the
 * files suite (`webhook-concurrency.test.ts`) and the fake-db suite
 * (`webhook-concurrency.postgres.test.ts`). Each case runs both handlers with
 * `Promise.all`, so both load the same record before either saves.
 */

const SLUG = "acme-hvac";

const base = { sessionId: "cs_live_1", tenantSlug: SLUG, tier: "foundation", test: false } as const;
const failed = (id: string, at: string): BillingEvent => ({ ...base, type: "payment.failed", occurredAt: new Date(at), providerEventId: id }) as BillingEvent;
const updated = (id: string, at: string, extra: Record<string, unknown> = {}): BillingEvent =>
  ({ ...base, type: "subscription.updated", tier: "growth", occurredAt: new Date(at), providerEventId: id, ...extra }) as BillingEvent;
const canceled = (id: string, at: string): BillingEvent => ({ ...base, type: "subscription.canceled", occurredAt: new Date(at), providerEventId: id }) as BillingEvent;

export function defineConcurrencyCases(root: () => StoreRoot | undefined, seed: () => Promise<void>): void {
  const unpublish = vi.fn(async () => "not_live" as const);
  const disconnectGbp = vi.fn(async () => undefined as never);
  const deps = () => ({ unpublish: unpublish as never, disconnectGbp: disconnectGbp as never, store: { state: async () => ({ status: "live" }), latestEvent: async () => null, logEvent: async () => undefined } as never });

  beforeEach(async () => {
    unpublish.mockClear();
    disconnectGbp.mockClear();
    vi.restoreAllMocks();
    await seed();
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", live: true, tier: "foundation", activeSessionId: "cs_live_1" }, root());
  });

  describe("two events at once (issue #298)", () => {
    it("a failed payment and a plan update both land: past_due and the new tier, both keys stored", async () => {
      const [a, b] = await Promise.all([
        handleBillingEvent(failed("evt_f1", "2026-11-25T10:00:00.000Z"), root(), deps()),
        handleBillingEvent(updated("evt_u1", "2026-11-25T10:00:01.000Z"), root(), deps()),
      ]);
      expect([a.applied, b.applied]).toEqual([true, true]);
      const record = await loadSubscription(SLUG, root());
      expect(record.state).toBe("past_due");
      expect(record.tier).toBe("growth");
      expect(record.processedEventKeys).toEqual(expect.arrayContaining(["stripe_event:evt_f1", "stripe_event:evt_u1"]));
    });

    it("the same in the other order", async () => {
      await Promise.all([
        handleBillingEvent(updated("evt_u1", "2026-11-25T10:00:01.000Z"), root(), deps()),
        handleBillingEvent(failed("evt_f1", "2026-11-25T10:00:00.000Z"), root(), deps()),
      ]);
      const record = await loadSubscription(SLUG, root());
      expect(record.state).toBe("past_due");
      expect(record.tier).toBe("growth");
    });

    it("the same event delivered twice at once applies once and runs its side effects once", async () => {
      const results = await Promise.all([
        handleBillingEvent(canceled("evt_c1", "2026-11-25T10:00:00.000Z"), root(), deps()),
        handleBillingEvent(canceled("evt_c1", "2026-11-25T10:00:00.000Z"), root(), deps()),
      ]);
      expect(results.map((r) => r.applied).sort()).toEqual([false, true]);
      expect((await loadSubscription(SLUG, root())).state).toBe("canceled");
      expect(unpublish).toHaveBeenCalledTimes(1);
      expect(disconnectGbp).toHaveBeenCalledTimes(1);
    });

    it("an event that is illegal once the other has landed throws and is not marked done", async () => {
      const settled = await Promise.allSettled([
        handleBillingEvent(canceled("evt_c1", "2026-11-25T10:00:00.000Z"), root(), deps()),
        handleBillingEvent(failed("evt_f1", "2026-11-25T10:00:01.000Z"), root(), deps()),
      ]);
      expect(settled[0]!.status).toBe("fulfilled");
      expect(settled[1]!.status).toBe("rejected");
      expect((settled[1] as PromiseRejectedResult).reason).toBeInstanceOf(IllegalTransitionError);
      const record = await loadSubscription(SLUG, root());
      expect(record.state).toBe("canceled");
      expect(record.processedEventKeys).not.toContain("stripe_event:evt_f1");
    });

    it("a pause and a plan update at once both apply and the pause acts once", async () => {
      await Promise.all([
        handleBillingEvent(updated("evt_p1", "2026-11-25T10:00:00.000Z", { paused: true, tier: "foundation" }), root(), deps()),
        handleBillingEvent(updated("evt_u2", "2026-11-25T10:00:01.000Z", { paused: false, tier: "growth" }), root(), deps()),
      ]);
      const record = await loadSubscription(SLUG, root());
      expect(record.tier).toBe("growth");
      expect(record.processedEventKeys).toEqual(expect.arrayContaining(["stripe_event:evt_p1", "stripe_event:evt_u2"]));
    });

    it("after the bounded retries it throws and writes nothing, so the route answers non-2xx", async () => {
      const save = vi.spyOn(store, "saveSubscription").mockImplementation(async (record) => {
        throw new SubscriptionConflictError(record.slug);
      });
      await expect(handleBillingEvent(canceled("evt_c9", "2026-11-25T10:00:00.000Z"), root(), deps())).rejects.toBeInstanceOf(SubscriptionConflictError);
      expect(save).toHaveBeenCalledTimes(5);
      expect(unpublish).not.toHaveBeenCalled();
      save.mockRestore();
      const record = await loadSubscription(SLUG, root());
      expect(record.state).toBe("active");
      expect(record.processedEventKeys).not.toContain("stripe_event:evt_c9");
    });
  });

  describe("steps left unfinished (issue #298)", () => {
    const dies = () => ({ ...deps(), unpublish: (async () => { throw new Error("process died"); }) as never });

    it("a delivery that dies after the save is finished by the redelivery, once", async () => {
      const cancel = canceled("evt_c1", "2026-11-25T10:00:00.000Z");
      await expect(handleBillingEvent(cancel, root(), dies())).rejects.toThrow("process died");
      expect((await handleBillingEvent(cancel, root(), deps())).applied).toBe(false);
      await handleBillingEvent(cancel, root(), deps());
      expect(unpublish).toHaveBeenCalledTimes(1);
      expect(disconnectGbp).toHaveBeenCalledTimes(1);
    });

    it("an unfinished pause redelivered after a newer resume takes nothing down", async () => {
      const pause = updated("evt_p1", "2026-11-25T10:00:00.000Z", { paused: true });
      await expect(handleBillingEvent(pause, root(), dies())).rejects.toThrow("process died");
      await handleBillingEvent(updated("evt_r1", "2026-11-25T10:05:00.000Z", { paused: false }), root(), deps());
      await handleBillingEvent(pause, root(), deps());
      expect(unpublish).not.toHaveBeenCalled();
    });

    it("an unfinished cancel redelivered after the business subscribed again takes nothing down", async () => {
      const cancel = canceled("evt_c1", "2026-11-25T10:00:00.000Z");
      await expect(handleBillingEvent(cancel, root(), dies())).rejects.toThrow("process died");
      await handleBillingEvent(
        { ...base, type: "checkout.completed", sessionId: "cs_live_2", occurredAt: new Date("2026-11-25T11:00:00.000Z"), providerEventId: "evt_n1" } as BillingEvent,
        root(),
        deps(),
      );
      await handleBillingEvent(cancel, root(), deps());
      expect(unpublish).not.toHaveBeenCalled();
      expect(disconnectGbp).not.toHaveBeenCalled();
    });

    it("an event stored before pending steps were recorded never runs them again", async () => {
      const record = await loadSubscription(SLUG, root());
      await saveSubscription({ ...record, state: "canceled", processedEventKeys: ["stripe_event:evt_old"] }, root(), record);
      expect((await handleBillingEvent(canceled("evt_old", "2026-11-25T10:00:00.000Z"), root(), deps())).applied).toBe(false);
      expect(unpublish).not.toHaveBeenCalled();
      expect(disconnectGbp).not.toHaveBeenCalled();
    });

    it("one loaded record can be saved twice", async () => {
      const record = await loadSubscription(SLUG, root());
      record.state = "past_due";
      await saveSubscription(record, root());
      record.tier = "growth";
      await saveSubscription(record, root());
      expect(await loadSubscription(SLUG, root())).toMatchObject({ state: "past_due", tier: "growth" });
    });

    it("a copy saved without the record it came from is refused, never written unconditionally", async () => {
      const record = await loadSubscription(SLUG, root());
      await expect(saveSubscription({ ...record, state: "canceled" }, root())).rejects.toThrow(/was not loaded/);
      expect((await loadSubscription(SLUG, root())).state).toBe("active");
    });
  });

  describe("the store's own writes (issue #298)", () => {
    it("a save made from a stale read throws and leaves the newer record alone", async () => {
      const first = await loadSubscription(SLUG, root());
      const second = await loadSubscription(SLUG, root());
      await saveSubscription({ ...first, state: "past_due" }, root(), first);
      await expect(saveSubscription({ ...second, tier: "command" }, root(), second)).rejects.toBeInstanceOf(SubscriptionConflictError);
      const record = await loadSubscription(SLUG, root());
      expect(record.state).toBe("past_due");
      expect(record.tier).toBe("foundation");
    });

    it("two first writers of a row cannot both win", async () => {
      await seed();
      const a = await loadSubscription("other-hvac", root());
      const b = await loadSubscription("other-hvac", root());
      await saveSubscription({ ...a, state: "claimed", ownerEmail: "a@example.test" }, root(), a);
      await expect(saveSubscription({ ...b, state: "claimed", ownerEmail: "b@example.test" }, root(), b)).rejects.toBeInstanceOf(SubscriptionConflictError);
      expect((await loadSubscription("other-hvac", root())).ownerEmail).toBe("a@example.test");
    });

    it("a ledger-only marker landing between a read and a save makes that save conflict, not drop the marker", async () => {
      const read = await loadSubscription(SLUG, root());
      expect(await store.appendProcessedEventKey(SLUG, "receipt_sent:cs_live_1", root())).toBe(true);
      await expect(saveSubscription({ ...read, state: "past_due" }, root(), read)).rejects.toBeInstanceOf(SubscriptionConflictError);
      expect((await loadSubscription(SLUG, root())).processedEventKeys).toContain("receipt_sent:cs_live_1");
    });
  });

  describe("the plan record (issue #62)", () => {
    const bought = (session: string, tier: string, at: string): BillingEvent =>
      ({ ...base, type: "checkout.completed", sessionId: session, tier, occurredAt: new Date(at), providerEventId: `evt_${session}` }) as BillingEvent;
    /** Like the table: one row per time, a repeat adds nothing. */
    function planTable() {
      const rows = new Map<string, string>();
      const write = async (_slug: string, change: { tier: string; at: Date }) => {
        if (!rows.has(change.at.toISOString())) rows.set(change.at.toISOString(), change.tier);
      };
      return { rows, write: vi.fn(write) };
    }
    const claim = () => overwriteSubscription({ ...emptySubscription("other-hvac"), state: "claimed" }, root());
    const onOther = (event: BillingEvent): BillingEvent => ({ ...event, tenantSlug: "other-hvac" });

    it("two checkouts at once: one saved, one refused, and only the winner's plan row", async () => {
      await claim();
      const table = planTable();
      const events = [bought("cs_a", "growth", "2026-11-25T10:00:00.000Z"), bought("cs_b", "command", "2026-11-25T10:00:01.000Z")].map(onOther);
      const results = await Promise.allSettled(events.map((e) => handleBillingEvent(e, root(), { ...deps(), recordPlanChange: table.write })));
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.any(ForeignSubscriptionEventError) });
      const winner = events[results.findIndex((r) => r.status === "fulfilled")] as Extract<BillingEvent, { type: "checkout.completed" }>;
      expect((await loadSubscription("other-hvac", root())).activeSessionId).toBe(winner.sessionId);
      expect([...table.rows]).toEqual([[winner.occurredAt.toISOString(), winner.tier]]);
    });

    it("a failed plan write leaves the plan active, and a late redelivery writes the row at the event's time", async () => {
      await claim();
      const table = planTable();
      const publish = { ...deps(), recordPlanChange: table.write };
      const checkout = onOther(bought("cs_a", "growth", "2026-11-25T10:00:00.000Z"));
      table.write.mockRejectedValueOnce(new Error("down"));
      await expect(handleBillingEvent(checkout, root(), publish)).rejects.toThrow("down");
      expect((await loadSubscription("other-hvac", root())).state).toBe("active");
      expect(table.rows.size).toBe(0);
      // A newer change lands before the retry.
      await handleBillingEvent(onOther({ ...updated("evt_u1", "2026-11-26T10:00:00.000Z", { tier: "command" }), sessionId: "cs_a" }), root(), publish);
      expect((await handleBillingEvent(checkout, root(), publish)).applied).toBe(false);
      await handleBillingEvent(checkout, root(), publish);
      expect([...table.rows].sort()).toEqual([
        ["2026-11-25T10:00:00.000Z", "growth"],
        ["2026-11-26T10:00:00.000Z", "command"],
      ]);
      expect(table.write).toHaveBeenCalledTimes(3);
      const record = await loadSubscription("other-hvac", root());
      expect([record.state, record.tier]).toEqual(["active", "command"]);
    });

    it("off: nothing is owed or written, on the first delivery or a redelivery", async () => {
      await claim();
      const checkout = onOther(bought("cs_a", "growth", "2026-11-25T10:00:00.000Z"));
      for (let i = 0; i < 2; i += 1) await handleBillingEvent(checkout, root(), { ...deps(), recordPlanChange: null });
      const record = await loadSubscription("other-hvac", root());
      expect(record.state).toBe("active");
      expect(record.processedEventKeys.filter((k) => k.startsWith("plan_"))).toEqual([]);
    });
  });
}
