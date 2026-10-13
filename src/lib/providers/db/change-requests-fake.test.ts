import { describe, expect, it } from "vitest";
import { fakeDb } from "./fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";

describe("fake changeRequests tenant isolation", () => {
  it("lists and updates only through the tenant slug", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    await ensureTenant("bravo-roofing", db);
    const at = new Date("2026-10-13T12:00:00.000Z");
    const alpha = await db.changeRequests.insert("alpha-roofing", {
      requestedBy: "acct_alpha",
      summary: "Change the homepage",
      pagePath: "/",
      detail: null,
      requestedAt: at,
    });
    const bravo = await db.changeRequests.insert("bravo-roofing", {
      requestedBy: "acct_bravo",
      summary: "Change the about page",
      pagePath: "/about",
      detail: "Use the new team note.",
      requestedAt: at,
    });

    expect((await db.changeRequests.listForTenant("alpha-roofing")).map((r) => r.id)).toEqual([alpha.id]);
    expect((await db.changeRequests.listForTenant("bravo-roofing")).map((r) => r.id)).toEqual([bravo.id]);
    expect(await db.changeRequests.updateStatus("alpha-roofing", bravo.id, "done", at)).toBe(false);
    expect((await db.changeRequests.listForTenant("bravo-roofing"))[0]?.status).toBe("received");
  });
});
