import { describe, expect, it } from "vitest";
import { fakeDb, NORTH_ORG_NAME } from "./index";
import { isDbError } from "./errors";
import { REVIEW_CUSTOMERS_MAX } from "./review-customers";
import type { ReviewCustomerInput } from "./types";

/** `Db.reviewCustomers` in the fake, against 0042's rules. The same rules are proven in SQL by review-customers.pg.test.ts. */

const A = "alpha-roofing";
const B = "bravo-roofing";
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-10-01T15:00:00.000Z");
const STATEMENT = "I did business with each person I add here.";

function customer(name: string, email: string, at = T0): ReviewCustomerInput {
  return { name, email, source: "owner_single", statement: STATEMENT, statedBy: "acct_1", at };
}

async function world() {
  const db = fakeDb();
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  await db.tenants.insert({ orgId: orgId!, slug: A });
  await db.tenants.insert({ orgId: orgId!, slug: B });
  return db;
}

describe("fake reviewCustomers (0042)", () => {
  it("adds, normalizes, skips an address already on the list, and keeps tenants apart", async () => {
    const db = await world();
    const first = await db.reviewCustomers.add(A, [customer("Ann", " Ann@Example.com "), customer("Bo", "bo@example.com")]);
    expect(first.added.map((r) => r.email)).toEqual(["ann@example.com", "bo@example.com"]);
    const again = await db.reviewCustomers.add(A, [customer("Ann", "ann@example.com"), customer("Ann twin", "ANN@example.com")]);
    expect(again).toEqual({ added: [], duplicates: 2 });
    await db.reviewCustomers.add(B, [customer("Ann", "ann@example.com")]);
    expect((await db.reviewCustomers.list(A)).map((r) => r.name)).toEqual(["Ann", "Bo"]);
    expect((await db.reviewCustomers.list(B)).map((r) => [r.slug, r.name])).toEqual([[B, "Ann"]]);
    expect(await db.reviewCustomers.list("nobody")).toEqual([]);
  });

  it("refuses a bad address, a multi-line name, an unknown source and an unknown tenant", async () => {
    const db = await world();
    for (const bad of [customer("Ann", "not-an-address"), customer("A\nB", "a@example.com"), { ...customer("Ann", "a@example.com"), source: "scraped" as never }]) {
      await expect(db.reviewCustomers.add(A, [bad])).rejects.toSatisfy((e: unknown) => isDbError(e) && e.kind === "invalid_request");
    }
    await expect(db.reviewCustomers.add("nobody", [customer("Ann", "a@example.com")])).rejects.toSatisfy((e: unknown) => isDbError(e) && e.kind === "not_found");
    expect(await db.reviewCustomers.list(A)).toEqual([]);
  });

  it("holds the cap all or nothing", async () => {
    const db = await world();
    const many = Array.from({ length: REVIEW_CUSTOMERS_MAX - 1 }, (_, i) => customer(`C${i}`, `c${i}@example.com`));
    await db.reviewCustomers.add(A, many);
    await expect(db.reviewCustomers.add(A, [customer("X", "x@example.com"), customer("Y", "y@example.com")])).rejects.toSatisfy(
      (e: unknown) => isDbError(e) && e.kind === "conflict",
    );
    expect((await db.reviewCustomers.list(A)).length).toBe(REVIEW_CUSTOMERS_MAX - 1);
  });

  it("one request and one reminder, 7 days apart, each claimed once and recorded once", async () => {
    const db = await world();
    const { added } = await db.reviewCustomers.add(A, [customer("Ann", "ann@example.com")]);
    const id = added[0]!.id;
    const window = (now: Date) => ({ now, addedSince: new Date(now.getTime() - 30 * DAY), sentSince: new Date(now.getTime() - 30 * DAY) });

    expect(await db.reviewCustomers.listForOpsDue(window(T0), 10)).toEqual([{ id, slug: A, step: "request", name: "Ann", email: "ann@example.com" }]);
    expect(await db.reviewCustomers.claim(B, id, "request", T0)).toBe(false);
    expect(await db.reviewCustomers.claim(A, id, "reminder", T0)).toBe(false);
    expect(await db.reviewCustomers.claim(A, id, "request", T0)).toBe(true);
    expect(await db.reviewCustomers.claim(A, id, "request", T0)).toBe(false);
    expect(await db.reviewCustomers.remove(A, id)).toBe(false);
    expect(await db.reviewCustomers.record(A, id, "request", "sent")).toBe(true);
    expect(await db.reviewCustomers.record(A, id, "request", "failed")).toBe(false);

    const sixDays = new Date(T0.getTime() + 6 * DAY);
    expect(await db.reviewCustomers.listForOpsDue(window(sixDays), 10)).toEqual([]);
    expect(await db.reviewCustomers.claim(A, id, "reminder", sixDays)).toBe(false);
    const sevenDays = new Date(T0.getTime() + 7 * DAY);
    expect(await db.reviewCustomers.listForOpsDue(window(sevenDays), 10)).toEqual([{ id, slug: A, step: "reminder", name: "Ann", email: "ann@example.com" }]);
    expect(await db.reviewCustomers.claim(A, id, "reminder", sevenDays)).toBe(true);
    expect(await db.reviewCustomers.claim(A, id, "reminder", sevenDays)).toBe(false);
    expect(await db.reviewCustomers.record(A, id, "reminder", "sent")).toBe(true);
    expect(await db.reviewCustomers.listForOpsDue(window(new Date(T0.getTime() + 20 * DAY)), 10)).toEqual([]);
  });

  it("no reminder after a request that was not sent", async () => {
    const db = await world();
    const { added } = await db.reviewCustomers.add(A, [customer("Ann", "ann@example.com")]);
    const id = added[0]!.id;
    await db.reviewCustomers.claim(A, id, "request", T0);
    await db.reviewCustomers.record(A, id, "request", "suppressed");
    const later = new Date(T0.getTime() + 8 * DAY);
    expect(await db.reviewCustomers.listForOpsDue({ now: later, addedSince: T0, sentSince: T0 }, 10)).toEqual([]);
    expect(await db.reviewCustomers.claim(A, id, "reminder", later)).toBe(false);
  });

  it("removes only an unclaimed row of this tenant", async () => {
    const db = await world();
    const { added } = await db.reviewCustomers.add(A, [customer("Ann", "ann@example.com")]);
    expect(await db.reviewCustomers.remove(B, added[0]!.id)).toBe(false);
    expect(await db.reviewCustomers.remove(A, added[0]!.id)).toBe(true);
    expect(await db.reviewCustomers.list(A)).toEqual([]);
  });

  it("reads the Place ID on record, null when none or blank", async () => {
    const db = await world();
    expect(await db.reviewCustomers.placeIdOf(A)).toBeNull();
    db.setTenantPlaceId(A, "ChIJN1t_tDeuEmsRUsoyG83frY4");
    db.setTenantPlaceId(B, "  ");
    expect(await db.reviewCustomers.placeIdOf(A)).toBe("ChIJN1t_tDeuEmsRUsoyG83frY4");
    expect(await db.reviewCustomers.placeIdOf(B)).toBeNull();
  });
});
