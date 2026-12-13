import { describe, expect, it } from "vitest";
import { BusinessLocation, extraLocationIntervals } from "@/lib/locations";
import { BillingError } from "@/lib/providers/billing";
import type { ExtraLocationBilling } from "@/lib/providers/billing/extra-location";
import { fakeBillingProvider } from "@/lib/providers/billing/fake";
import { saveLocationCharged } from "./charged-change";
import { memoryLocationsStore, type LocationsStore } from "./store";

/** Issue #62: the "Extra location" quantity and the #654 intervals move together. */

const SLUG = "kent-plumbing";
const NOW = new Date("2026-11-16T09:30:00.750Z");
const AT = "2026-11-16T09:30:00.000Z";

const row = (position: number, over: Partial<BusinessLocation> = {}) =>
  BusinessLocation.parse({ id: `loc:${position}`, tenantId: "t", position, slug: `town-${position}`, displayName: "Kent Plumbing", serviceAreaOnly: true, city: "Ada", region: "MI", phone: "(616) 555-0100", status: "confirmed", confirmedBy: "owner", confirmedAt: "2026-10-01T00:00:00.000Z", ...over });

async function world(saved: readonly number[] = [2, 3]) {
  const billing = fakeBillingProvider({ now: () => new Date("2026-12-01T00:00:00Z"), logger: () => {} });
  billing.onEvent(async () => {});
  const { sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "command" });
  await billing.completeCheckout(sessionId);
  const store = memoryLocationsStore();
  for (const p of saved) await store.put(SLUG, row(p));
  const save = (r: BusinessLocation, over: { billing?: ExtraLocationBilling; store?: Pick<LocationsStore, "history" | "list" | "commit">; now?: Date } = {}) =>
    saveLocationCharged(SLUG, { row: r, sessionId, by: "owner", now: over.now ?? NOW }, { store: over.store ?? store, billing: over.billing ?? billing.extraLocations });
  const quantity = () => billing.extraLocationQuantity(sessionId);
  const intervals = async () => extraLocationIntervals(await store.history(SLUG));
  return { billing, sessionId, store, save, quantity, intervals };
}

const removed = (position: number) => row(position, { status: "removed" });

describe("saveLocationCharged", () => {
  it("starts and stops the quantity at the moments the intervals start and stop", async () => {
    const w = await world();
    const calls: Array<[number, string]> = [];
    const billing: ExtraLocationBilling = {
      setExtraLocationQuantity: async (a) => {
        calls.push([a.quantity, a.at.toISOString()]);
        await w.billing.extraLocations.setExtraLocationQuantity(a);
      },
    };
    expect(await w.save(row(4), { billing })).toEqual({ ok: true, quantity: 1 });
    expect(await w.intervals()).toEqual([{ from: new Date(AT), to: null }]);
    const later = new Date("2026-11-20T10:00:00.000Z");
    expect(await w.save(removed(2), { billing, now: later })).toEqual({ ok: true, quantity: 0 });
    expect(await w.intervals()).toEqual([{ from: new Date(AT), to: later }]);
    expect(calls).toEqual([
      [1, AT],
      [0, later.toISOString()],
    ]);
    expect(w.quantity()).toBe(0);
  });

  it.each([
    ["the same second", "2026-11-16T09:30:00.900Z"],
    ["a clock behind the first", "2026-11-16T09:29:58.000Z"],
  ])("bills 2 extras for two adds in %s", async (_, second) => {
    const w = await world();
    expect(await w.save(row(4), { now: new Date("2026-11-16T09:30:00.100Z") })).toEqual({ ok: true, quantity: 1 });
    expect(await w.save(row(5), { now: new Date(second) })).toEqual({ ok: true, quantity: 2 });
    expect(w.quantity()).toBe(2);
    expect(await w.intervals()).toHaveLength(2);
  });

  it("makes no billing call for an included location or an edit", async () => {
    const w = await world([2]);
    const billing: ExtraLocationBilling = {
      setExtraLocationQuantity: async () => {
        throw new Error("called");
      },
    };
    expect(await w.save(row(3), { billing })).toEqual({ ok: true, quantity: 0 });
    expect(await w.save(row(3, { city: "Lowell" }), { billing })).toEqual({ ok: true, quantity: 0 });
  });

  it("leaves no location counting when the charge fails", async () => {
    const w = await world();
    w.billing.failNextExtraLocationCharge(w.sessionId);
    expect(await w.save(row(4))).toEqual({ ok: false, reason: "charge_failed" });
    expect((await w.store.list(SLUG)).map((l) => l.position)).toEqual([2, 3]);
    expect(await w.intervals()).toEqual([]);
    expect(w.quantity()).toBe(0);
  });

  it("refuses a 4th while the subscription cannot be charged", async () => {
    const w = await world();
    await w.billing.failPayment(w.sessionId);
    expect(await w.save(row(4))).toEqual({ ok: false, reason: "charge_failed" });
    expect(await w.intervals()).toEqual([]);
  });

  it("puts the quantity back when the answer is lost after the change applied", async () => {
    const w = await world();
    let lost = true;
    const billing: ExtraLocationBilling = {
      setExtraLocationQuantity: async (a) => {
        await w.billing.extraLocations.setExtraLocationQuantity(a);
        if (lost) {
          lost = false;
          throw new BillingError("timeout", "no answer");
        }
      },
    };
    expect(await w.save(row(4), { billing })).toEqual({ ok: false, reason: "charge_failed" });
    expect(w.quantity()).toBe(0);
    expect(await w.intervals()).toEqual([]);
  });

  it("says to reconcile when the old quantity cannot be put back", async () => {
    const w = await world();
    const billing: ExtraLocationBilling = {
      setExtraLocationQuantity: async () => {
        throw new BillingError("timeout", "no answer");
      },
    };
    expect(await w.save(row(4), { billing })).toEqual({ ok: false, reason: "reconcile" });
  });

  it("puts the quantity back when the row cannot be saved", async () => {
    const w = await world();
    const store = {
      history: w.store.history,
      list: w.store.list,
      commit: async () => {
        throw new Error("down");
      },
    };
    expect(await w.save(row(4), { store })).toEqual({ ok: false, reason: "save_failed" });
    expect(w.quantity()).toBe(0);
  });

  it("removes a location after the subscription is canceled", async () => {
    const w = await world();
    await w.save(row(4));
    await w.billing.subscriptions.cancel({ sessionId: w.sessionId, timing: "immediately" });
    expect(await w.save(removed(4), { now: new Date("2026-11-20T00:00:00Z") })).toEqual({ ok: true, quantity: 0 });
    expect((await w.intervals())[0]?.to).toEqual(new Date("2026-11-20T00:00:00Z"));
  });
});
