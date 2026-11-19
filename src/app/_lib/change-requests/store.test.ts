import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription } from "@/app/_lib/billing/store";
import { ownerChangeRequestView, submitOwnerChangeRequest, CHANGE_REQUEST_LIMIT_MESSAGE, CHANGE_REQUEST_PAUSED_MESSAGE } from "./store";

describe("submitOwnerChangeRequest", () => {
  it("refuses on the server when the signed-in owner is over the period allowance", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    const subscription = { ...emptySubscription("alpha-roofing"), state: "active" as const, tier: "foundation" as const };
    const now = new Date("2026-10-13T12:00:00.000Z");
    const input = { requestedBy: "acct_alpha", summary: "Change the hero line", pagePath: "/", detail: null };

    expect(await submitOwnerChangeRequest("alpha-roofing", subscription, input, { now, store: db.changeRequests })).toMatchObject({ ok: true });
    const refused = await submitOwnerChangeRequest("alpha-roofing", subscription, { ...input, summary: "Change the services" }, { now, store: db.changeRequests });

    expect(refused).toEqual({ ok: false, reason: "limit" });
    expect(CHANGE_REQUEST_LIMIT_MESSAGE).toContain("used this period");
    expect(await db.changeRequests.countForTenant("alpha-roofing", { from: new Date("2026-10-01T00:00:00.000Z"), to: new Date("2027-01-01T00:00:00.000Z") })).toBe(1);
  });
});

describe("ownerChangeRequestView due dates (issue #63)", () => {
  it("shows the tier's due date on each open request and none on a done one", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    const input = { requestedBy: "acct_alpha", summary: "Change the hero line", pagePath: "/", detail: null };
    const friday = new Date("2026-10-16T15:00:00.000Z");
    const growth = { ...emptySubscription("alpha-roofing"), state: "active" as const, tier: "growth" as const };
    const first = await submitOwnerChangeRequest("alpha-roofing", growth, input, { now: friday, store: db.changeRequests });
    const second = await submitOwnerChangeRequest("alpha-roofing", growth, { ...input, summary: "Second" }, { now: friday, store: db.changeRequests });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok) return;
    await db.changeRequests.updateStatus("alpha-roofing", first.row.id, "done", friday);

    const view = await ownerChangeRequestView("alpha-roofing", growth, { now: friday, store: db.changeRequests });
    expect(view?.used).toBe(2);
    const byId = new Map(view?.rows.map((r) => [r.summary, r.dueAt]));
    expect(byId.get("Second")).toBe("2026-10-21T15:00:00.000Z");
    expect(byId.get("Change the hero line")).toBeNull();

    const command = { ...growth, tier: "command" as const };
    const commandView = await ownerChangeRequestView("alpha-roofing", command, { now: friday, store: db.changeRequests });
    expect(commandView?.rows.find((r) => r.summary === "Second")?.dueAt).toBe("2026-10-20T15:00:00.000Z");
  });
});

describe("paused plan (issue #255)", () => {
  it("refuses a request while the plan is paused and writes nothing", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    const subscription = { ...emptySubscription("alpha-roofing"), state: "active" as const, tier: "growth" as const };
    const now = new Date("2026-11-18T15:00:00.000Z");
    const input = { requestedBy: "acct_alpha", summary: "Change the hero line", pagePath: "/", detail: null };

    expect(await submitOwnerChangeRequest("alpha-roofing", subscription, input, { now, store: db.changeRequests, paused: true })).toEqual({ ok: false, reason: "paused" });
    expect(await db.changeRequests.listForTenant("alpha-roofing")).toHaveLength(0);
    expect(await submitOwnerChangeRequest("alpha-roofing", subscription, input, { now, store: db.changeRequests, paused: false })).toMatchObject({ ok: true });
  });

  it("the paused line promises no turnaround", () => {
    expect(CHANGE_REQUEST_PAUSED_MESSAGE).toContain("paused");
    expect(CHANGE_REQUEST_PAUSED_MESSAGE).not.toMatch(/business days|within/);
  });
});
