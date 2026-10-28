import { describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { BusinessFacts } from "@/lib/schemas/site";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import type { OfferServeDeps } from "@/app/_lib/site-offers/banner";
import { listOpsOffers } from "./site-offers";

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Heating LLC",
  displayName: "Test Heating",
  phone: "(313) 555-0100",
  city: "Dearborn",
  region: "MI",
  services: [{ name: "Furnace tune-up" }],
});

const NOW = new Date("2026-10-27T18:00:00.000Z");

describe("listOpsOffers", () => {
  it("lists every offer soonest end first and marks live only what a visitor sees now", async () => {
    const db = fakeDb();
    for (const slug of ["alpha-heating", "bravo-heating", "charlie-heating"]) await ensureTenant(slug, db);
    const put = (slug: string, startsOn: string, endsOn: string) =>
      db.siteOffers.put(slug, { offerText: "$50 off a tune-up", terms: null, startsOn, endsOn, setBy: "a", at: NOW });
    await put("alpha-heating", "2026-10-01", "2026-11-30");
    await put("bravo-heating", "2026-10-01", "2026-10-20");
    await put("charlie-heating", "2026-10-01", "2026-11-15");
    const deps: OfferServeDeps = {
      store: () => db.siteOffers,
      subscription: async (slug) => (slug === "charlie-heating" ? { state: "active", tier: "foundation" } : { state: "active", tier: "growth" }),
      record: async () => ({ facts: FACTS }),
    };

    const rows = await listOpsOffers(NOW, deps);
    expect(rows.map((r) => [r.offer.slug, r.status, r.live])).toEqual([
      ["bravo-heating", "ended", false],
      ["charlie-heating", "showing", false],
      ["alpha-heating", "showing", true],
    ]);
  });
});
