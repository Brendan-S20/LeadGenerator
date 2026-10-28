import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription } from "@/app/_lib/billing/store";
import { ownerChangeRequestView, submitOwnerChangeRequest, CHANGE_REQUEST_LIMIT_MESSAGE } from "./store";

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

  it("lets Growth send two a month and Command four, then refuses", async () => {
    const db = fakeDb();
    await ensureTenant("gamma-hvac", db);
    await ensureTenant("delta-electric", db);
    const now = new Date("2026-10-22T15:00:00.000Z");
    const input = { requestedBy: "acct_x", summary: "Change the hero line", pagePath: "/", detail: null };
    const cases = [
      { slug: "gamma-hvac", tier: "growth" as const, limit: 2 },
      { slug: "delta-electric", tier: "command" as const, limit: 4 },
    ];
    for (const { slug, tier, limit } of cases) {
      const subscription = { ...emptySubscription(slug), state: "active" as const, tier };
      for (let i = 0; i < limit; i += 1) {
        expect(await submitOwnerChangeRequest(slug, subscription, input, { now, store: db.changeRequests })).toMatchObject({ ok: true });
      }
      expect(await submitOwnerChangeRequest(slug, subscription, input, { now, store: db.changeRequests })).toEqual({ ok: false, reason: "limit" });
      // The next month opens a fresh allowance.
      const next = new Date("2026-11-02T15:00:00.000Z");
      expect(await submitOwnerChangeRequest(slug, subscription, input, { now: next, store: db.changeRequests })).toMatchObject({ ok: true });
    }
  });
});

describe("ownerChangeRequestView", () => {
  it("shows the count left and a due date on each open request, none on a done one", async () => {
    const db = fakeDb();
    await ensureTenant("gamma-hvac", db);
    const subscription = { ...emptySubscription("gamma-hvac"), state: "active" as const, tier: "growth" as const };
    const input = { requestedBy: "acct_g", summary: "New photo", pagePath: "/", detail: null };
    const first = await submitOwnerChangeRequest("gamma-hvac", subscription, input, { now: new Date("2026-10-22T15:00:00.000Z"), store: db.changeRequests });
    if (!first.ok) throw new Error("expected the first request to land");
    await db.changeRequests.updateStatus("gamma-hvac", first.row.id, "done", new Date("2026-10-23T15:00:00.000Z"));
    await submitOwnerChangeRequest("gamma-hvac", subscription, { ...input, summary: "New hours" }, { now: new Date("2026-10-23T15:00:00.000Z"), store: db.changeRequests });

    const view = await ownerChangeRequestView("gamma-hvac", subscription, { now: new Date("2026-10-26T12:00:00.000Z"), store: db.changeRequests });
    expect(view).not.toBeNull();
    expect(view!.allowance.limit - view!.used).toBe(0);
    const bySummary = Object.fromEntries(view!.rows.map((r) => [r.summary, r.dueAt]));
    expect(bySummary).toEqual({ "New photo": null, "New hours": "2026-10-28T15:00:00.000Z" });
  });
});
