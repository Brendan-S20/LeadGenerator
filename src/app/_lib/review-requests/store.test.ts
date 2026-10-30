import { describe, expect, it } from "vitest";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";
import { OWNER_STATEMENT } from "./copy";
import { addReviewCustomers, ownerReviewView, removeReviewCustomer, reviewRequestsAvailable, statusOf } from "./store";
import { REVIEW_REQUESTS_ENABLED } from "./flag";
import { reviewLinkFor } from "./link";

const T0 = new Date("2026-10-01T15:00:00.000Z");
const GROWTH = { state: "active", tier: "growth" } as const;

async function world() {
  const db = fakeDb();
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  await db.tenants.insert({ orgId: orgId!, slug: "alpha-roofing" });
  return db;
}

describe("review requests: the gate", () => {
  it("is off in code, and needs Growth or Command on an active or past-due plan", () => {
    expect(REVIEW_REQUESTS_ENABLED).toBe(false);
    expect(reviewRequestsAvailable(GROWTH)).toBe(false);
    expect(reviewRequestsAvailable(GROWTH, true)).toBe(true);
    expect(reviewRequestsAvailable({ state: "past_due", tier: "command" }, true)).toBe(true);
    for (const s of [
      { state: "active", tier: "foundation" },
      { state: "paused", tier: "growth" },
      { state: "canceled", tier: "command" },
      { state: "none", tier: null },
    ] as const) {
      expect(reviewRequestsAvailable(s as never, true)).toBe(false);
    }
  });

  it("with the flag off, the owner sees nothing and cannot add", async () => {
    const db = await world();
    expect(await ownerReviewView("alpha-roofing", GROWTH, { table: db.reviewCustomers })).toEqual({ kind: "hidden" });
    const r = await addReviewCustomers(
      "alpha-roofing",
      GROWTH,
      { customers: [{ name: "Ann", email: "ann@example.com" }], source: "owner_single", statementChecked: true, statedBy: "acct_1" },
      { table: db.reviewCustomers },
    );
    expect(r).toEqual({ ok: false, reason: "unavailable" });
  });

  it("Foundation sees the plan line and no list", async () => {
    const db = await world();
    expect(await ownerReviewView("alpha-roofing", { state: "active", tier: "foundation" }, { table: db.reviewCustomers, enabled: true })).toEqual({ kind: "unavailable" });
  });
});

describe("review requests: adding and the owner's statement", () => {
  const add = (db: Awaited<ReturnType<typeof world>>, statementChecked: boolean, customers = [{ name: "Ann", email: "ann@example.com" }]) =>
    addReviewCustomers("alpha-roofing", GROWTH, { customers, source: "owner_csv", statementChecked, statedBy: "acct_1" }, { table: db.reviewCustomers, enabled: true, now: T0 });

  it("refuses without the statement checked, and stores the statement word for word on each row", async () => {
    const db = await world();
    expect(await add(db, false)).toEqual({ ok: false, reason: "statement" });
    expect(await add(db, true, [{ name: "Ann", email: "ann@example.com" }, { name: "Bo", email: "bo@example.com" }])).toEqual({ ok: true, added: 2, duplicates: 0 });
    const rows = await db.reviewCustomers.list("alpha-roofing");
    expect(rows.map((r) => [r.statement, r.source, r.statedBy, r.addedAt])).toEqual([
      [OWNER_STATEMENT, "owner_csv", "acct_1", T0.toISOString()],
      [OWNER_STATEMENT, "owner_csv", "acct_1", T0.toISOString()],
    ]);
  });

  it("refuses a bad row, an empty list, and a list past the cap", async () => {
    const db = await world();
    expect(await add(db, true, [])).toEqual({ ok: false, reason: "empty" });
    expect(await add(db, true, [{ name: "Ann", email: "nope" }])).toEqual({ ok: false, reason: "invalid" });
    expect(await add(db, true, [{ name: "A\nB", email: "a@example.com" }])).toEqual({ ok: false, reason: "invalid" });
    const many = Array.from({ length: 501 }, (_, i) => ({ name: `C${i}`, email: `c${i}@example.com` }));
    expect(await add(db, true, many)).toEqual({ ok: false, reason: "full" });
  });

  it("the owner can take a name off until the request is claimed", async () => {
    const db = await world();
    await add(db, true, [{ name: "Ann", email: "ann@example.com" }, { name: "Bo", email: "bo@example.com" }]);
    const [ann, bo] = await db.reviewCustomers.list("alpha-roofing");
    await db.reviewCustomers.claim("alpha-roofing", ann!.id, "request", T0);
    expect(await removeReviewCustomer("alpha-roofing", ann!.id, { table: db.reviewCustomers })).toBe(false);
    expect(await removeReviewCustomer("alpha-roofing", bo!.id, { table: db.reviewCustomers })).toBe(true);
    expect(await removeReviewCustomer("alpha-roofing", "not-an-id", { table: db.reviewCustomers })).toBe(false);
  });
});

describe("review requests: what the owner sees", () => {
  it("shows the review link from the Place ID on record, or none", async () => {
    const db = await world();
    const view = await ownerReviewView("alpha-roofing", GROWTH, { table: db.reviewCustomers, enabled: true });
    expect(view).toMatchObject({ kind: "ready", reviewUrl: null, customers: [] });
    db.setTenantPlaceId("alpha-roofing", "ChIJN1t_tDeuEmsRUsoyG83frY4");
    expect(await ownerReviewView("alpha-roofing", GROWTH, { table: db.reviewCustomers, enabled: true })).toMatchObject({
      reviewUrl: "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
    });
  });

  it("reads each row's status from its send columns", () => {
    const base = { id: "x", slug: "s", name: "Ann", email: "a@b.co", source: "owner_single", statement: "s", statedBy: "a", addedAt: T0.toISOString() } as const;
    const row = (over: object) => ({ ...base, requestAt: null, requestOutcome: null, reminderAt: null, reminderOutcome: null, reminderCanceledAt: null, ...over });
    const sent = T0.toISOString();
    expect(statusOf(row({}), T0)).toEqual({ kind: "waiting" });
    expect(statusOf(row({}), new Date(T0.getTime() + 31 * 24 * 60 * 60 * 1000))).toEqual({ kind: "expired" });
    expect(statusOf(row({ requestAt: sent }))).toEqual({ kind: "sending" });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent" }))).toEqual({ kind: "sent", sentAt: sent, reminderDue: "2026-10-08T15:00:00.000Z" });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "suppressed" }))).toEqual({ kind: "unsubscribed" });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderCanceledAt: sent }))).toEqual({ kind: "reminder_canceled", sentAt: sent });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "failed" }))).toEqual({ kind: "failed" });
    const later = "2026-10-08T16:00:00.000Z";
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderAt: later, reminderOutcome: "sent" }))).toEqual({ kind: "reminded", sentAt: sent, remindedAt: later });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderAt: later, reminderOutcome: "suppressed" }))).toEqual({ kind: "unsubscribed" });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderAt: later, reminderOutcome: "failed" }))).toEqual({ kind: "reminder_not_sent", sentAt: sent });
  });

  it("builds only Google's own form link", () => {
    expect(reviewLinkFor(null)).toBeNull();
    expect(reviewLinkFor("  ")).toBeNull();
    expect(reviewLinkFor("bad id with spaces")).toBeNull();
    expect(reviewLinkFor("ChIJN1t_tDeuEmsRUsoyG83frY4")).toBe("https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4");
  });
});
