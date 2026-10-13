import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription } from "@/app/_lib/billing/store";
import { submitOwnerChangeRequest, CHANGE_REQUEST_LIMIT_MESSAGE } from "./store";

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
