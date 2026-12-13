import { describe, expect, it } from "vitest";
import { closePeriodOverage } from "@/app/_lib/sms/period-close";
import { CUSTOMER, messageSid, smsWorld } from "@/app/_lib/sms/testing";
import { BusinessLocation, extraLocationIntervals, type LocationSpan } from "@/lib/locations";
import { extraLocationsFrom, memoryLocationsStore, type LocationsStore } from "./store";

/** Issue #12: the extra-location intervals the period close needs, from #71's saved locations. */

const at = (day: string) => new Date(`2026-${day}T00:00:00.000Z`);
const span = (position: number, from: string, to: string | null = null): LocationSpan => ({ position, from: at(from), to: to === null ? null : at(to) });
const interval = (from: string, to: string | null = null) => ({ from: at(from), to: to === null ? null : at(to) });
const THREE = [span(2, "10-01"), span(3, "10-02")];

const row = (position: number, confirmedAt: string, over: Partial<BusinessLocation> = {}) =>
  BusinessLocation.parse({ id: `loc:${position}`, tenantId: "t", position, slug: `town-${position}`, displayName: "Kent Plumbing", serviceAreaOnly: true, city: "Ada", region: "MI", phone: "(616) 555-0100", status: "confirmed", confirmedBy: "owner", confirmedAt, ...over });

async function saved(store: LocationsStore, position: number, day: string) {
  await store.put("kent-plumbing", row(position, at(day).toISOString()));
}

describe("extraLocationIntervals", () => {
  it("starts at the 4th live location, the main one counted without a row", () => {
    expect(extraLocationIntervals(THREE)).toEqual([]);
    expect(extraLocationIntervals([...THREE, span(1, "09-01"), span(4, "11-16")])).toEqual([interval("11-16")]);
    expect(extraLocationIntervals([...THREE, span(4, "11-01"), span(5, "11-10", "11-20")])).toEqual([interval("11-10", "11-20"), interval("11-01")]);
  });

  it("goes by how many are live: removing the 2nd ends the 4th's extra", () => {
    expect(extraLocationIntervals([span(2, "10-01", "11-15"), span(3, "10-02"), span(4, "11-01")])).toEqual([interval("11-01", "11-15")]);
  });

  it("is one unbroken interval when one is removed and another added at the same instant", () => {
    expect(extraLocationIntervals([...THREE, span(4, "11-01", "11-10"), span(4, "11-10")])).toEqual([interval("11-01")]);
  });
});

describe("the store's history, into the period close", () => {
  it("keeps the first confirmation through an edit, and a removal after the slot is reused", async () => {
    const store = memoryLocationsStore();
    await saved(store, 2, "10-01");
    await saved(store, 2, "11-20");
    await store.put("kent-plumbing", row(2, at("11-20").toISOString(), { status: "removed", removedBy: "owner", removedAt: at("11-25").toISOString() }));
    await saved(store, 2, "11-28");
    expect(await store.history("kent-plumbing")).toEqual([span(2, "10-01", "11-25"), span(2, "11-28")]);
  });

  it("adds a 4th location's share to the pool before anything bills", async () => {
    const store = memoryLocationsStore();
    for (const [position, day] of [[2, "10-01"], [3, "10-01"], [4, "11-16"]] as const) await saved(store, position, day);
    const w = await smsWorld();
    await w.sms.recordMessage("kent-plumbing", { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: w.number.e164, body: "x", segments: 1151, providerSid: messageSid(1), at: at("11-20") });
    const out = await closePeriodOverage(
      "kent-plumbing",
      { state: "active", billingAnchorDay: 1, startedAt: "2026-10-01T00:00:00Z" },
      { sms: w.sms, calls: w.calls, live: true, planChanges: async () => [{ at: "2026-10-01T00:00:00Z", tier: "command" }], extraLocations: extraLocationsFrom(store), now: () => at("12-03") },
    );
    // Half of November: 1,000 + 150 included.
    expect(out.kind === "recorded" && out.lines.map((l) => [l.lineItem, l.units])).toEqual([["Text messaging", 1]]);
  });
});
