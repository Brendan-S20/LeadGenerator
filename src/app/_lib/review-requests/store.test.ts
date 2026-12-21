import { describe, expect, it } from "vitest";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";
import type { SuppressionReason } from "@/lib/providers/db/types";
import { OWNER_STATEMENT } from "./copy";
import { addReviewCustomers, ownerReviewView, removeReviewCustomer, reviewRequestsAvailable, statusOf, stoppedStatus } from "./store";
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
    expect(statusOf(row({ requestAt: sent, requestOutcome: "suppressed" }))).toEqual({ kind: "stopped", reason: "operator", sentAt: null, remindedAt: null });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderCanceledAt: sent }))).toEqual({ kind: "reminder_canceled", sentAt: sent });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "failed" }))).toEqual({ kind: "failed" });
    const later = "2026-10-08T16:00:00.000Z";
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderAt: later, reminderOutcome: "sent" }))).toEqual({ kind: "reminded", sentAt: sent, remindedAt: later });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderAt: later, reminderOutcome: "suppressed" }))).toEqual({ kind: "stopped", reason: "operator", sentAt: sent, remindedAt: null });
    expect(statusOf(row({ requestAt: sent, requestOutcome: "sent", reminderAt: later, reminderOutcome: "failed" }))).toEqual({ kind: "reminder_not_sent", sentAt: sent });
  });

  it("builds only Google's own form link", () => {
    expect(reviewLinkFor(null)).toBeNull();
    expect(reviewLinkFor("  ")).toBeNull();
    expect(reviewLinkFor("bad id with spaces")).toBeNull();
    expect(reviewLinkFor("ChIJN1t_tDeuEmsRUsoyG83frY4")).toBe("https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4");
  });
});

describe("review requests: stopped mail (suppression reasons)", () => {
  const base = { id: "x", slug: "s", name: "Ann", email: "a@b.co", source: "owner_single", statement: "s", statedBy: "a", addedAt: T0.toISOString() } as const;
  const row = (over: object) => ({ ...base, requestAt: null, requestOutcome: null, reminderAt: null, reminderOutcome: null, reminderCanceledAt: null, ...over });
  const sent = T0.toISOString();
  const later = "2026-10-08T16:00:00.000Z";

  it("keeps the send state; an unsubscribe on a row this tenant mailed still reads the generic line (origin cannot be proven)", () => {
    const sentRow = row({ requestAt: sent, requestOutcome: "sent" });
    expect(stoppedStatus(sentRow, statusOf(sentRow), ["unsubscribe"])).toEqual({ kind: "stopped", reason: "operator", sentAt: sent, remindedAt: null });
    // Whatever sits next to an unsubscribe, the owner sees the same generic reason.
    expect(stoppedStatus(sentRow, statusOf(sentRow), ["unsubscribe", "complaint", "hard_bounce"])).toMatchObject({ reason: "operator" });
    const reminded = row({ requestAt: sent, requestOutcome: "sent", reminderAt: later, reminderOutcome: "sent" });
    expect(stoppedStatus(reminded, statusOf(reminded), ["unsubscribe"])).toEqual({ kind: "stopped", reason: "operator", sentAt: sent, remindedAt: later });
  });

  it("every other suppression shows the generic reason, never complaint or bounce", () => {
    const sentRow = row({ requestAt: sent, requestOutcome: "sent" });
    for (const reasons of [["complaint"], ["hard_bounce"], ["operator"], ["complaint", "hard_bounce"]] as const) {
      expect(stoppedStatus(sentRow, statusOf(sentRow), reasons)).toEqual({ kind: "stopped", reason: "operator", sentAt: sent, remindedAt: null });
    }
    // An unsubscribe on an address this tenant never mailed is not shown as one.
    const waiting = row({});
    expect(stoppedStatus(waiting, statusOf(waiting, T0), ["unsubscribe"])).toEqual({ kind: "stopped", reason: "operator", sentAt: null, remindedAt: null });
    const blocked = row({ requestAt: sent, requestOutcome: "suppressed" });
    expect(stoppedStatus(blocked, statusOf(blocked), ["unsubscribe", "complaint"])).toEqual({ kind: "stopped", reason: "operator", sentAt: null, remindedAt: null });
  });

  it("claims no send that did not happen, and leaves unsuppressed and expired rows alone", () => {
    const waiting = row({});
    expect(stoppedStatus(waiting, statusOf(waiting, T0), ["complaint"])).toEqual({ kind: "stopped", reason: "operator", sentAt: null, remindedAt: null });
    expect(stoppedStatus(waiting, statusOf(waiting, T0), [])).toEqual({ kind: "waiting" });
    const old = new Date(T0.getTime() + 31 * 24 * 60 * 60 * 1000);
    expect(stoppedStatus(waiting, statusOf(waiting, old), ["unsubscribe"])).toEqual({ kind: "expired" });
  });

  it("the owner's view reads suppression once for the page and withdraws the reminder button", async () => {
    const db = await world();
    await addReviewCustomers(
      "alpha-roofing",
      GROWTH,
      { customers: [{ name: "Ann", email: "ann@example.com" }, { name: "Bo", email: "bo@example.com" }, { name: "Cy", email: "cy@example.com" }, { name: "Di", email: "di@example.com" }], source: "owner_csv", statementChecked: true, statedBy: "acct_1" },
      { table: db.reviewCustomers, enabled: true, now: T0 },
    );
    const [ann, bo, , di] = await db.reviewCustomers.list("alpha-roofing");
    for (const c of [ann!, bo!, di!]) {
      await db.reviewCustomers.claim("alpha-roofing", c.id, "request", T0);
      await db.reviewCustomers.record("alpha-roofing", c.id, "request", "sent");
    }
    const calls: (readonly string[])[] = [];
    const suppressionReasons = async (emails: readonly string[]) => {
      calls.push(emails);
      return new Map<string, readonly SuppressionReason[]>([
        ["ann@example.com", ["hard_bounce"]],
        ["cy@example.com", ["complaint"]],
        ["di@example.com", ["unsubscribe", "complaint"]],
      ]);
    };
    const view = await ownerReviewView("alpha-roofing", GROWTH, { table: db.reviewCustomers, enabled: true, now: T0, suppressionReasons });
    if (view.kind !== "ready") throw new Error("not ready");
    const byName = Object.fromEntries(view.customers.map((c) => [c.name, c]));
    expect(byName.Ann).toMatchObject({ status: { kind: "stopped", reason: "operator", sentAt: sent }, reminderCancelable: false });
    expect(byName.Bo).toMatchObject({ status: { kind: "sent" }, reminderCancelable: true });
    expect(byName.Cy).toMatchObject({ status: { kind: "stopped", reason: "operator", sentAt: null }, removable: true });
    expect(byName.Di).toMatchObject({ status: { kind: "stopped", reason: "operator", sentAt: sent } });
    expect(calls).toHaveLength(1);
    expect([...calls[0]!].sort()).toEqual(["ann@example.com", "bo@example.com", "cy@example.com", "di@example.com"]);
  });

  it("no customers, no read", async () => {
    const db = await world();
    let called = 0;
    const suppressionReasons = async () => {
      called++;
      return new Map<string, readonly SuppressionReason[]>();
    };
    const view = await ownerReviewView("alpha-roofing", GROWTH, { table: db.reviewCustomers, enabled: true, suppressionReasons });
    expect(view).toMatchObject({ kind: "ready", customers: [] });
    expect(called).toBe(0);
  });

  it("reads reasons through the suppression store's own table, normalized, one call for several addresses", async () => {
    const db = fakeDb({ seed: { suppressions: [{ id: "11111111-1111-4111-8111-111111111111", normalizedEmail: "ann@example.com", reason: "complaint", source: "test", occurredAt: T0.toISOString() }] } });
    const got = await db.suppressions.reasonsByNormalizedEmails([" ANN@example.com ", "bo@example.com"]);
    expect([...got]).toEqual([["ann@example.com", ["complaint"]]]);
  });

  it("a failed suppression read fails the view rather than listing a customer as mailable", async () => {
    const db = await world();
    await addReviewCustomers("alpha-roofing", GROWTH, { customers: [{ name: "Ann", email: "ann@example.com" }], source: "owner_single", statementChecked: true, statedBy: "acct_1" }, { table: db.reviewCustomers, enabled: true, now: T0 });
    const suppressionReasons = async (): Promise<never> => {
      throw new Error("down");
    };
    expect(await ownerReviewView("alpha-roofing", GROWTH, { table: db.reviewCustomers, enabled: true, suppressionReasons })).toEqual({ kind: "error" });
  });
});
