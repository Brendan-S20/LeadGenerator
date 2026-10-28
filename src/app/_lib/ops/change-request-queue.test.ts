import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription } from "@/app/_lib/billing/store";
import type { TierId } from "@/lib/providers/billing";
import { ownerChangeRequestView } from "@/app/_lib/change-requests/store";
import { listOpenChangeRequests } from "./change-request-queue";

const input = (summary: string) => ({ requestedBy: "acct_x", summary, pagePath: "/", detail: null });

describe("change request turnaround (issue #63)", () => {
  it("lists open requests soonest due first, with each tier's due date and state", async () => {
    const db = fakeDb();
    for (const slug of ["found-roofing", "grow-roofing", "cmd-roofing"]) await ensureTenant(slug, db);
    const tiers: Record<string, TierId> = { "found-roofing": "foundation", "grow-roofing": "growth", "cmd-roofing": "command" };
    // All three sent the same Tuesday afternoon.
    const sent = new Date("2026-10-13T15:00:00.000Z");
    await db.changeRequests.insert("found-roofing", { ...input("Foundation change"), requestedAt: sent });
    await db.changeRequests.insert("grow-roofing", { ...input("Growth change"), requestedAt: sent });
    await db.changeRequests.insert("cmd-roofing", { ...input("Command change"), requestedAt: sent });

    // Wednesday afternoon: Command is due Thursday, one business day out.
    const rows = await listOpenChangeRequests({
      now: new Date("2026-10-14T15:00:00.000Z"),
      store: db.changeRequests,
      tierFor: async (slug) => tiers[slug] ?? null,
    });

    expect(rows.map((r) => [r.request.summary, r.tier, r.dueAt, r.dueState])).toEqual([
      ["Command change", "command", "2026-10-15T15:00:00.000Z", "due_soon"],
      ["Growth change", "growth", "2026-10-16T15:00:00.000Z", "on_track"],
      ["Foundation change", "foundation", "2026-10-20T15:00:00.000Z", "on_track"],
    ]);

    // The next Monday: Command and Growth are late, Foundation is due Tuesday.
    const later = await listOpenChangeRequests({
      now: new Date("2026-10-19T15:00:00.000Z"),
      store: db.changeRequests,
      tierFor: async (slug) => tiers[slug] ?? null,
    });
    expect(later.map((r) => r.dueState)).toEqual(["late", "late", "due_soon"]);
  });

  it("falls back to Foundation's turnaround when the tenant has no plan on record", async () => {
    const db = fakeDb();
    await ensureTenant("no-plan-roofing", db);
    await db.changeRequests.insert("no-plan-roofing", { ...input("Fix phone"), requestedAt: new Date("2026-10-13T15:00:00.000Z") });
    const [row] = await listOpenChangeRequests({ now: new Date("2026-10-13T16:00:00.000Z"), store: db.changeRequests, tierFor: async () => null });
    expect(row).toMatchObject({ tier: "foundation", dueAt: "2026-10-20T15:00:00.000Z", dueState: "on_track" });
  });

  it("gives the owner a due date on each open request and none once done", async () => {
    const db = fakeDb();
    await ensureTenant("grow-roofing", db);
    const subscription = { ...emptySubscription("grow-roofing"), state: "active" as const, tier: "growth" as const };
    const open = await db.changeRequests.insert("grow-roofing", { ...input("New hero"), requestedAt: new Date("2026-10-15T15:00:00.000Z") });
    const done = await db.changeRequests.insert("grow-roofing", { ...input("New phone"), requestedAt: new Date("2026-10-14T15:00:00.000Z") });
    await db.changeRequests.updateStatus("grow-roofing", done.id, "done", new Date("2026-10-15T15:00:00.000Z"));

    const view = await ownerChangeRequestView("grow-roofing", subscription, { now: new Date("2026-10-16T12:00:00.000Z"), store: db.changeRequests });
    expect(view).not.toBeNull();
    expect(view!.allowance).toMatchObject({ limit: 2, turnaroundBusinessDays: 3 });
    expect(view!.used).toBe(2);
    const byId = new Map(view!.rows.map((r) => [r.id, r.dueAt]));
    expect(byId.get(open.id)).toBe("2026-10-20T15:00:00.000Z");
    expect(byId.get(done.id)).toBeNull();
  });
});
