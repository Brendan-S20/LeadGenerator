import { describe, expect, it } from "vitest";
import { fakeCommandService } from "./command-service-fake";

const T0 = new Date("2026-11-02T15:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(T0.getTime() + days * DAY);

function table() {
  const ids = new Map([
    ["alpha-roofing", { id: "t-a" }],
    ["bravo-roofing", { id: "t-b" }],
  ]);
  return fakeCommandService({
    tenantOrThrow: (_op, slug) => {
      const t = ids.get(slug);
      if (!t) throw new Error("not_found");
      return t;
    },
    tenantBySlug: (slug) => ids.get(slug),
    slugOf: (id) => [...ids.entries()].find(([, t]) => t.id === id)![0],
  }).commandService;
}

describe("fake Db.commandService (0043's rules)", () => {
  it("one live booking per time and per tenant, and a booking is only made on an open future time", async () => {
    const t = table();
    const one = await t.addSlot({ startsAt: at(2), minutes: 30, by: "ops:1", at: T0 });
    const two = await t.addSlot({ startsAt: at(3), minutes: 30, by: "ops:1", at: T0 });
    await t.book("alpha-roofing", one.id, "owner:a", T0);
    await expect(t.book("bravo-roofing", one.id, "owner:b", T0)).rejects.toMatchObject({ kind: "conflict" });
    await expect(t.book("alpha-roofing", two.id, "owner:a", T0)).rejects.toMatchObject({ kind: "conflict" });
    await expect(t.book("bravo-roofing", two.id, "owner:b", at(4))).rejects.toMatchObject({ kind: "conflict" });
    expect(await t.withdrawSlot(one.id, T0)).toBe(false);
    expect(await t.withdrawSlot(two.id, T0)).toBe(true);
    await expect(t.book("bravo-roofing", two.id, "owner:b", T0)).rejects.toMatchObject({ kind: "conflict" });
    expect((await t.listForOpsSlots(T0)).map((s) => s.bookedSlug)).toEqual(["alpha-roofing"]);
  });

  it("reschedule cancels and books in one step, a failed move keeps the booking, and a cancel is once and tenant-keyed", async () => {
    const t = table();
    const one = await t.addSlot({ startsAt: at(2), minutes: 30, by: "ops:1", at: T0 });
    const two = await t.addSlot({ startsAt: at(3), minutes: 30, by: "ops:1", at: T0 });
    const three = await t.addSlot({ startsAt: at(4), minutes: 30, by: "ops:1", at: T0 });
    const a = await t.book("alpha-roofing", one.id, "owner:a", T0);
    await t.book("bravo-roofing", two.id, "owner:b", T0);
    await expect(t.reschedule("alpha-roofing", a.id, two.id, "owner", "owner:a", T0)).rejects.toMatchObject({ kind: "conflict" });
    expect((await t.bookingOf("alpha-roofing"))!.id).toBe(a.id);
    await expect(t.reschedule("bravo-roofing", a.id, three.id, "owner", "owner:b", T0)).rejects.toMatchObject({ kind: "not_found" });
    const moved = await t.reschedule("alpha-roofing", a.id, three.id, "owner", "owner:a", T0);
    expect(moved.slotId).toBe(three.id);
    const all = await t.listForOpsBookings(T0);
    expect(all.map((b) => [b.slug, b.canceledBy])).toEqual([
      ["alpha-roofing", "owner"],
      ["bravo-roofing", null],
      ["alpha-roofing", null],
    ]);
    expect(await t.cancelBooking("bravo-roofing", moved.id, "ops", T0)).toBe(false);
    expect(await t.cancelBooking("alpha-roofing", moved.id, "ops", T0)).toBe(true);
    expect(await t.cancelBooking("alpha-roofing", moved.id, "owner", T0)).toBe(false);
    expect(await t.bookingOf("alpha-roofing")).toBeNull();
  });

  it("one open refresh per tenant, closed once then emailed once; landing paths unique per tenant", async () => {
    const t = table();
    const r = await t.startRefresh("alpha-roofing", { seasonNote: "Spring", by: "ops:1", at: T0 });
    await expect(t.startRefresh("alpha-roofing", { seasonNote: "Again", by: "ops:1", at: T0 })).rejects.toMatchObject({ kind: "conflict" });
    expect(await t.markRefreshEmailed("alpha-roofing", r.id, T0)).toBe(false);
    expect(await t.closeRefresh("bravo-roofing", r.id, { changes: "x", at: T0 })).toBe(false);
    expect(await t.closeRefresh("alpha-roofing", r.id, { changes: "Hours updated", at: T0 })).toBe(true);
    expect(await t.closeRefresh("alpha-roofing", r.id, { changes: "Again", at: T0 })).toBe(false);
    expect(await t.markRefreshEmailed("alpha-roofing", r.id, T0)).toBe(true);
    expect(await t.markRefreshEmailed("alpha-roofing", r.id, T0)).toBe(false);
    const input = { path: "/go/roof-repair-holland", serviceName: "Roof repair", areaName: "Holland", requestNote: "Spring ads", by: "ops:1", at: T0 };
    const l = await t.addLandingPage("alpha-roofing", input);
    await expect(t.addLandingPage("alpha-roofing", input)).rejects.toMatchObject({ kind: "conflict" });
    await t.addLandingPage("bravo-roofing", input);
    await expect(t.addLandingPage("alpha-roofing", { ...input, path: "/services" })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(await t.retireLandingPage("bravo-roofing", l.id, T0)).toBe(false);
    expect(await t.retireLandingPage("alpha-roofing", l.id, T0)).toBe(true);
    expect(await t.listLandingPages("alpha-roofing")).toEqual([]);
    expect((await t.listForOpsLandingPages()).map((x) => x.slug)).toEqual(["bravo-roofing"]);
  });
});
