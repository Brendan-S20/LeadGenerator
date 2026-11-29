import { describe, expect, it } from "vitest";
import { fakeDb } from "./fake";
import { DbError } from "./errors";
import { ensureTenant } from "@/app/_lib/testing/store-backend";

const AT = new Date("2026-10-27T12:00:00.000Z");
const OFFER = { offerText: "$50 off a furnace tune-up", terms: null, startsOn: "2026-10-27", endsOn: "2026-11-30", setBy: "acct_alpha", at: AT };

describe("fake siteOffers", () => {
  it("keeps one offer per tenant, replaces on put, and reads only through the tenant slug", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    await ensureTenant("bravo-roofing", db);
    await db.siteOffers.put("alpha-roofing", OFFER);
    await db.siteOffers.put("alpha-roofing", { ...OFFER, offerText: "$75 off a furnace tune-up" });

    expect(db.counts().siteOffers).toBe(1);
    expect((await db.siteOffers.get("alpha-roofing"))?.offerText).toBe("$75 off a furnace tune-up");
    expect(await db.siteOffers.get("bravo-roofing")).toBeNull();
    expect(await db.siteOffers.remove("bravo-roofing")).toBe(false);
    expect((await db.siteOffers.listForOps()).map((r) => r.slug)).toEqual(["alpha-roofing"]);
    expect(await db.siteOffers.remove("alpha-roofing")).toBe(true);
    expect(await db.siteOffers.get("alpha-roofing")).toBeNull();
  });

  it("removes only the save named by onlyIfUpdatedAt; a newer save stays (issue #211)", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    const first = await db.siteOffers.put("alpha-roofing", OFFER);
    await db.siteOffers.put("alpha-roofing", { ...OFFER, offerText: "$75 off a furnace tune-up", at: new Date(AT.getTime() + 60_000) });
    expect(await db.siteOffers.remove("alpha-roofing", first.updatedAt)).toBe(false);
    expect((await db.siteOffers.get("alpha-roofing"))?.offerText).toBe("$75 off a furnace tune-up");
    const current = await db.siteOffers.get("alpha-roofing");
    expect(await db.siteOffers.remove("alpha-roofing", current!.updatedAt)).toBe(true);
    expect(await db.siteOffers.get("alpha-roofing")).toBeNull();
  });

  it("refuses an end before the start, a span past 92 days, a bad date and an empty offer", async () => {
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    for (const bad of [
      { ...OFFER, endsOn: "2026-10-26" },
      { ...OFFER, endsOn: "2027-01-28" },
      { ...OFFER, endsOn: "2026-02-30" },
      { ...OFFER, offerText: "  " },
      { ...OFFER, offerText: "x".repeat(91) },
      { ...OFFER, terms: "line one\nline two" },
    ]) {
      await expect(db.siteOffers.put("alpha-roofing", bad)).rejects.toBeInstanceOf(DbError);
    }
    expect(db.counts().siteOffers).toBe(0);
  });
});
