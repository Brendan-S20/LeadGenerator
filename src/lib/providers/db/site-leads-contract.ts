/**
 * One behavioural contract for `siteLeads` (migration 0025), run against both
 * implementations: `site-leads-fake.test.ts` over `fakeDb`, and
 * `site-leads-db.pg.test.ts` over the real `postgresDb` on scratch Postgres
 * with 0025 applied. The app's `inMemoryLeadStore` and `store.test.ts` are the
 * reference; every case of that spec is here, plus the refusals 0025 makes.
 * Test support only: nothing in the app imports this file.
 */

import { expect, it } from "vitest";
import { DbError } from "./errors";
import { SITE_LEAD_RETENTION_MS, type Db, type SiteLeadInsert } from "./types";

export interface SiteLeadsContractSetup {
  db(): Db | Promise<Db>;
  seed(db: Db, slugs: readonly string[]): Promise<void>;
  /** Moves 0025's state columns, which no method writes yet, for this tenant's rows received at `receivedAt`. */
  setState(db: Db, slug: string, receivedAt: Date, state: { notRequest?: boolean; notified?: boolean }): Promise<void>;
}

const A = "tenant-alpha";
const B = "tenant-bravo";
const at = (iso: string) => new Date(iso);
const RECEIVED = at("2026-10-01T12:00:00.000Z");

export const lead = (patch: Partial<SiteLeadInsert> = {}): SiteLeadInsert => ({
  pack: "trades_replacement",
  formVersion: "a".repeat(64),
  name: "Ana",
  phone: "6165550142",
  email: null,
  message: null,
  extra: {},
  receivedAt: RECEIVED,
  ...patch,
});

async function refusal(run: () => Promise<unknown>, kind: DbError["kind"], what: string): Promise<void> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, what).toBeInstanceOf(DbError);
  expect((error as DbError).kind, what).toBe(kind);
  // A refusal never quotes the request.
  expect((error as DbError).message, what).not.toMatch(/Ana|6165550142/);
}

export function siteLeadsContract(setup: SiteLeadsContractSetup): void {
  async function ready(): Promise<Db> {
    const db = await setup.db();
    await setup.seed(db, [A, B]);
    return db;
  }
  const WIDE = { from: at("2026-09-01T00:00:00Z"), to: at("2026-11-01T00:00:00Z") };

  it("slug A never reads slug B's requests, and an unknown slug counts 0", async () => {
    const db = await ready();
    await db.siteLeads.insert(A, lead());
    await db.siteLeads.insert(B, lead());
    await db.siteLeads.insert(B, lead({ receivedAt: at("2026-10-01T12:00:01Z") }));
    expect(await db.siteLeads.countForTenant(A, WIDE)).toBe(1);
    expect(await db.siteLeads.countForTenant(B, WIDE)).toBe(2);
    expect(await db.siteLeads.countForTenant("tenant-charlie", WIDE)).toBe(0);
  });

  it("the owner count leaves out requests marked not a request, and the range is [from, to)", async () => {
    const db = await ready();
    const first = at("2026-10-01T12:00:00Z");
    await db.siteLeads.insert(A, lead({ receivedAt: first }));
    await db.siteLeads.insert(A, lead({ receivedAt: at("2026-10-02T12:00:00Z") }));
    await db.siteLeads.insert(A, lead({ receivedAt: at("2026-10-09T12:00:00Z") }));
    await setup.setState(db, A, first, { notRequest: true });
    expect(await db.siteLeads.countForTenant(A, { from: at("2026-09-29T00:00:00Z"), to: at("2026-10-06T00:00:00Z") })).toBe(1);
    expect(await db.siteLeads.countForTenant(A, { from: at("2026-10-06T00:00:00Z"), to: at("2026-10-13T00:00:00Z") })).toBe(1);
    // from is inclusive and to exclusive, to the millisecond.
    expect(await db.siteLeads.countForTenant(A, { from: at("2026-10-02T12:00:00Z"), to: at("2026-10-09T12:00:00Z") })).toBe(1);
  });

  it("purge_after is 180 days after receipt: past purge at exactly that instant, not a millisecond before", async () => {
    const db = await ready();
    await db.siteLeads.insert(A, lead());
    const due = RECEIVED.getTime() + SITE_LEAD_RETENTION_MS;
    expect(due).toBe(at("2027-03-30T12:00:00.000Z").getTime());
    expect((await db.siteLeads.opsCounts(new Date(due - 1))).pastPurge).toBe(0);
    expect((await db.siteLeads.opsCounts(new Date(due))).pastPurge).toBe(1);
    expect(await db.siteLeads.deleteExpired(new Date(due - 1))).toBe(0);
    expect(await db.siteLeads.deleteExpired(new Date(due))).toBe(1);
    expect((await db.siteLeads.opsCounts(new Date(due))).stored).toBe(0);
  });

  it("shortenRetention only ever moves purge_after earlier, only for that tenant", async () => {
    const db = await ready();
    await db.siteLeads.insert(A, lead());
    await db.siteLeads.insert(B, lead());
    expect(await db.siteLeads.shortenRetention(A, at("2026-11-01T00:00:00Z"))).toBe(1);
    expect(await db.siteLeads.shortenRetention(A, at("2027-01-01T00:00:00Z"))).toBe(0);
    expect(await db.siteLeads.shortenRetention(A, at("2026-11-01T00:00:00Z"))).toBe(0);
    expect(await db.siteLeads.shortenRetention("tenant-charlie", at("2026-10-02T00:00:00Z"))).toBe(0);
    expect((await db.siteLeads.opsCounts(at("2026-11-01T00:00:00Z"))).pastPurge).toBe(1);
    expect((await db.siteLeads.opsCounts(at("2026-10-31T23:59:59.999Z"))).pastPurge).toBe(0);
  });

  it("deletes rows at or past purge_after, and reports counts only across tenants", async () => {
    const db = await ready();
    await db.siteLeads.insert(A, lead());
    await db.siteLeads.insert(B, lead({ receivedAt: at("2026-10-05T00:00:00Z") }));
    await db.siteLeads.shortenRetention(A, at("2026-10-03T00:00:00Z"));
    expect(await db.siteLeads.opsCounts(at("2026-10-04T00:00:00Z"))).toEqual({ stored: 2, unnotified: 2, pastPurge: 1 });
    expect(await db.siteLeads.deleteExpired(at("2026-10-04T00:00:00Z"))).toBe(1);
    expect(await db.siteLeads.opsCounts(at("2026-10-04T00:00:00Z"))).toEqual({ stored: 1, unnotified: 1, pastPurge: 0 });
    expect(await db.siteLeads.countAllSince(at("2026-10-01T00:00:00Z"))).toBe(1);
    expect(await db.siteLeads.countAllSince(at("2026-10-05T00:00:00.001Z"))).toBe(0);
    expect(await db.siteLeads.countForTenant(A, WIDE)).toBe(0);
  });

  it("unnotified counts rows the owner has not been emailed about", async () => {
    const db = await ready();
    await db.siteLeads.insert(A, lead());
    await db.siteLeads.insert(A, lead({ receivedAt: at("2026-10-01T13:00:00Z") }));
    await setup.setState(db, A, RECEIVED, { notified: true });
    expect(await db.siteLeads.opsCounts(at("2026-10-02T00:00:00Z"))).toEqual({ stored: 2, unnotified: 1, pastPurge: 0 });
  });

  it("stores every allowed pack and both extra fields, an email and a message", async () => {
    const db = await ready();
    const packs = ["trades_emergency", "trades_replacement", "showroom_retail", "auto_marine", "professional_b2b"] as const;
    for (const [i, pack] of packs.entries()) {
      await db.siteLeads.insert(A, lead({ pack, receivedAt: new Date(RECEIVED.getTime() + i), email: "ana@example.com", message: "Roof leaks\\nnear the chimney.", extra: { town_or_zip: "49503", vehicle: "2019 Ford F-150" } }));
    }
    expect(await db.siteLeads.countForTenant(A, WIDE)).toBe(packs.length);
  });

  it("refuses, before anything is written, every request 0025 would refuse; an unknown slug is not_found", async () => {
    const db = await ready();
    const cases: Array<[string, SiteLeadInsert]> = [
      ["medical_dental (LF4)", lead({ pack: "medical_dental" })],
      ["an unknown pack", lead({ pack: "plumbing" as never })],
      ["a bad form version", lead({ formVersion: "v1" })],
      ["an uppercase form version", lead({ formVersion: "A".repeat(64) })],
      ["a blank name", lead({ name: "   " })],
      ["a name over 100", lead({ name: "x".repeat(101) })],
      ["a short phone", lead({ phone: "555012" })],
      ["a long phone", lead({ phone: "1".repeat(33) })],
      ["a two-character email", lead({ email: "a@" })],
      ["a long email", lead({ email: `${"a".repeat(250)}@x.co` })],
      ["a message over 1000", lead({ message: "x".repeat(1001) })],
      ["a NUL in the message", lead({ message: "a\u0000b" })],
      ["an extra key no pack has", lead({ extra: { budget: "10000" } })],
      ["an extra value over its limit", lead({ extra: { town_or_zip: "x".repeat(61) } })],
      ["an extra value that is not text", lead({ extra: { vehicle: 2019 as never } })],
      ["an extra that is a list", lead({ extra: [] as never })],
      ["not a time", lead({ receivedAt: new Date("nope") })],
      ["an IP riding along", { ...lead(), ip: "203.0.113.9" } as SiteLeadInsert],
    ];
    for (const [what, input] of cases) await refusal(() => db.siteLeads.insert(A, input), "invalid_request", what);
    await refusal(() => db.siteLeads.insert("tenant-charlie", lead()), "not_found", "an unknown slug");
    expect(await db.siteLeads.opsCounts(at("2026-10-02T00:00:00Z"))).toEqual({ stored: 0, unnotified: 0, pastPurge: 0 });
  });

  it("the limits are inclusive: 100-character name, 7 and 32-character phones, 1000-character message", async () => {
    const db = await ready();
    await db.siteLeads.insert(A, lead({ name: "\u{1F3E0}".repeat(100), phone: "5550142" }));
    await db.siteLeads.insert(A, lead({ phone: "1".repeat(32), message: "x".repeat(1000), receivedAt: at("2026-10-01T12:00:01Z") }));
    expect(await db.siteLeads.countForTenant(A, WIDE)).toBe(2);
  });

  it("a bad time argument is invalid_request on every read and change", async () => {
    const db = await ready();
    const bad = new Date("nope");
    await refusal(() => db.siteLeads.countForTenant(A, { from: bad, to: RECEIVED }), "invalid_request", "from");
    await refusal(() => db.siteLeads.countForTenant(A, { from: RECEIVED, to: bad }), "invalid_request", "to");
    await refusal(() => db.siteLeads.countAllSince(bad), "invalid_request", "since");
    await refusal(() => db.siteLeads.opsCounts(bad), "invalid_request", "now");
    await refusal(() => db.siteLeads.shortenRetention(A, bad), "invalid_request", "purgeAfter");
    await refusal(() => db.siteLeads.deleteExpired(bad), "invalid_request", "deleteExpired");
  });

  // ------------------------------------------------ delivery (LeadDeliveryStore)

  const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  it("insertReturningId returns the row's id, and getForDelivery reads it back as written, tenant-keyed", async () => {
    const db = await ready();
    const id = await db.siteLeads.insertReturningId(A, lead({ email: "ana@example.com", message: "Roof leaks.", extra: { town_or_zip: "49503" } }));
    expect(id).toMatch(ID);
    expect(await db.siteLeads.getForDelivery(A, id)).toEqual({
      id,
      receivedAt: RECEIVED.toISOString(),
      name: "Ana",
      phone: "6165550142",
      email: "ana@example.com",
      message: "Roof leaks.",
      extra: { town_or_zip: "49503" },
      notRequest: false,
      notifiedAt: null,
      notifyAttempts: 0,
    });
    // Another tenant's slug, a malformed id, an unknown id, an unknown slug: all null.
    expect(await db.siteLeads.getForDelivery(B, id)).toBeNull();
    expect(await db.siteLeads.getForDelivery(A, id.toUpperCase())).toBeNull();
    expect(await db.siteLeads.getForDelivery(A, "not-an-id")).toBeNull();
    expect(await db.siteLeads.getForDelivery(A, "00000000-0000-4000-8000-000000000000")).toBeNull();
    expect(await db.siteLeads.getForDelivery("tenant-charlie", id)).toBeNull();
    await setup.setState(db, A, RECEIVED, { notRequest: true });
    expect((await db.siteLeads.getForDelivery(A, id))?.notRequest).toBe(true);
  });

  it("insertReturningId refuses what insert refuses, before anything is written", async () => {
    const db = await ready();
    await refusal(() => db.siteLeads.insertReturningId(A, lead({ pack: "medical_dental" })), "invalid_request", "medical_dental");
    await refusal(() => db.siteLeads.insertReturningId(A, lead({ phone: "1" })), "invalid_request", "phone");
    await refusal(() => db.siteLeads.insertReturningId("tenant-charlie", lead()), "not_found", "unknown slug");
    expect((await db.siteLeads.opsCounts(RECEIVED)).stored).toBe(0);
  });

  it("recordAttempt: a failed attempt counts, a delivered one stamps notified_at, and after that nothing moves", async () => {
    const db = await ready();
    const id = await db.siteLeads.insertReturningId(A, lead());
    const t1 = at("2026-10-01T12:00:05.000Z");
    const t2 = at("2026-10-01T12:15:00.000Z");
    expect(await db.siteLeads.recordAttempt(A, id, false, t1)).toBe(true);
    expect(await db.siteLeads.getForDelivery(A, id)).toMatchObject({ notifiedAt: null, notifyAttempts: 1 });
    expect(await db.siteLeads.recordAttempt(A, id, true, t2)).toBe(true);
    expect(await db.siteLeads.getForDelivery(A, id)).toMatchObject({ notifiedAt: t2.toISOString(), notifyAttempts: 2 });
    expect(await db.siteLeads.recordAttempt(A, id, true, at("2026-10-01T13:00:00.000Z"))).toBe(false);
    expect(await db.siteLeads.recordAttempt(A, id, false, at("2026-10-01T13:00:00.000Z"))).toBe(false);
    expect(await db.siteLeads.getForDelivery(A, id)).toMatchObject({ notifiedAt: t2.toISOString(), notifyAttempts: 2 });
  });

  it("recordAttempt is tenant-keyed and refuses ids that name nothing", async () => {
    const db = await ready();
    const id = await db.siteLeads.insertReturningId(A, lead());
    expect(await db.siteLeads.recordAttempt(B, id, true, RECEIVED)).toBe(false);
    expect(await db.siteLeads.recordAttempt("tenant-charlie", id, true, RECEIVED)).toBe(false);
    expect(await db.siteLeads.recordAttempt(A, "not-an-id", true, RECEIVED)).toBe(false);
    expect(await db.siteLeads.recordAttempt(A, "00000000-0000-4000-8000-000000000000", true, RECEIVED)).toBe(false);
    expect(await db.siteLeads.getForDelivery(A, id)).toMatchObject({ notifiedAt: null, notifyAttempts: 0 });
  });

  it("the attempt count holds at 0025's ceiling of 10", async () => {
    const db = await ready();
    const id = await db.siteLeads.insertReturningId(A, lead());
    for (let i = 0; i < 12; i += 1) expect(await db.siteLeads.recordAttempt(A, id, false, new Date(RECEIVED.getTime() + i))).toBe(true);
    expect((await db.siteLeads.getForDelivery(A, id))?.notifyAttempts).toBe(10);
    expect(await db.siteLeads.recordAttempt(A, id, true, at("2026-10-02T00:00:00.000Z"))).toBe(true);
    expect(await db.siteLeads.getForDelivery(A, id)).toMatchObject({ notifyAttempts: 10, notifiedAt: "2026-10-02T00:00:00.000Z" });
  });

  it("listUndelivered: this tenant's unnotified ids under the attempt cap, received before the cut, oldest first", async () => {
    const db = await ready();
    const newest = await db.siteLeads.insertReturningId(A, lead({ receivedAt: at("2026-10-01T12:03:00Z") }));
    const oldest = await db.siteLeads.insertReturningId(A, lead({ receivedAt: at("2026-10-01T12:01:00Z") }));
    const tried = await db.siteLeads.insertReturningId(A, lead({ receivedAt: at("2026-10-01T12:02:00Z") }));
    const sent = await db.siteLeads.insertReturningId(A, lead({ receivedAt: at("2026-10-01T12:00:00Z") }));
    const fresh = await db.siteLeads.insertReturningId(A, lead({ receivedAt: at("2026-10-01T12:10:00Z") }));
    await db.siteLeads.insertReturningId(B, lead({ receivedAt: at("2026-10-01T12:00:30Z") }));
    for (let i = 0; i < 4; i += 1) await db.siteLeads.recordAttempt(A, tried, false, RECEIVED);
    await db.siteLeads.recordAttempt(A, sent, true, RECEIVED);
    const cut = at("2026-10-01T12:05:00Z");
    expect(await db.siteLeads.listUndelivered(A, { maxAttempts: 4, receivedBefore: cut })).toEqual([oldest, newest]);
    expect(await db.siteLeads.listUndelivered(A, { maxAttempts: 5, receivedBefore: cut })).toEqual([oldest, tried, newest]);
    expect(await db.siteLeads.listUndelivered(A, { maxAttempts: 4, receivedBefore: at("2026-10-02T00:00:00Z") })).toEqual([oldest, newest, fresh]);
    // received_at < receivedBefore, strictly.
    expect(await db.siteLeads.listUndelivered(A, { maxAttempts: 4, receivedBefore: at("2026-10-01T12:01:00Z") })).toEqual([]);
    expect(await db.siteLeads.listUndelivered(A, { maxAttempts: 0, receivedBefore: cut })).toEqual([]);
    expect(await db.siteLeads.listUndelivered("tenant-charlie", { maxAttempts: 4, receivedBefore: cut })).toEqual([]);
  });

  it("unnotifiedSummary is a count and the oldest receipt time across tenants, nothing else", async () => {
    const db = await ready();
    expect(await db.siteLeads.unnotifiedSummary()).toEqual({ count: 0, oldestReceivedAt: null });
    const first = await db.siteLeads.insertReturningId(A, lead({ receivedAt: at("2026-10-01T11:00:00Z") }));
    await db.siteLeads.insertReturningId(B, lead({ receivedAt: at("2026-10-01T11:30:00Z") }));
    await db.siteLeads.insertReturningId(A, lead({ receivedAt: at("2026-10-01T12:00:00Z") }));
    expect(await db.siteLeads.unnotifiedSummary()).toEqual({ count: 3, oldestReceivedAt: "2026-10-01T11:00:00.000Z" });
    await db.siteLeads.recordAttempt(A, first, true, RECEIVED);
    const summary = await db.siteLeads.unnotifiedSummary();
    expect(summary).toEqual({ count: 2, oldestReceivedAt: "2026-10-01T11:30:00.000Z" });
    expect(Object.keys(summary).sort()).toEqual(["count", "oldestReceivedAt"]);
  });

  it("the delivery methods refuse bad arguments as invalid_request", async () => {
    const db = await ready();
    const id = await db.siteLeads.insertReturningId(A, lead());
    for (const maxAttempts of [-1, 1.5, 11, Number.NaN]) {
      await refusal(() => db.siteLeads.listUndelivered(A, { maxAttempts, receivedBefore: RECEIVED }), "invalid_request", `maxAttempts ${maxAttempts}`);
    }
    await refusal(() => db.siteLeads.listUndelivered(A, { maxAttempts: 4, receivedBefore: new Date("nope") }), "invalid_request", "receivedBefore");
    await refusal(() => db.siteLeads.recordAttempt(A, id, "yes" as never, RECEIVED), "invalid_request", "delivered");
    await refusal(() => db.siteLeads.recordAttempt(A, id, true, new Date("nope")), "invalid_request", "at");
    expect(await db.siteLeads.getForDelivery(A, id)).toMatchObject({ notifiedAt: null, notifyAttempts: 0 });
  });

  // ------------------------------------------- the owner's requests (LeadOwnerStore)

  it("listForTenant: this tenant's requests, newest first, every field the visitor gave and the owner's mark", async () => {
    const db = await ready();
    const older = await db.siteLeads.insertReturningId(A, lead({ email: "ana@example.com", message: "Leak over the kitchen", extra: { town_or_zip: "49503" } }));
    const newer = await db.siteLeads.insertReturningId(A, lead({ name: "Bo", receivedAt: at("2026-10-02T12:00:00Z") }));
    await db.siteLeads.insertReturningId(B, lead({ name: "Other" }));
    const list = await db.siteLeads.listForTenant(A);
    expect(list.map((r) => r.id)).toEqual([newer, older]);
    expect(list[1]).toEqual({
      id: older,
      receivedAt: RECEIVED.toISOString(),
      name: "Ana",
      phone: "6165550142",
      email: "ana@example.com",
      message: "Leak over the kitchen",
      extra: { town_or_zip: "49503" },
      notRequest: false,
    });
    expect((await db.siteLeads.listForTenant(B)).map((r) => r.name)).toEqual(["Other"]);
    expect(await db.siteLeads.listForTenant("tenant-charlie")).toEqual([]);
  });

  it("deleteForTenant is real deletion, and only for the owner's own tenant", async () => {
    const db = await ready();
    const a = await db.siteLeads.insertReturningId(A, lead());
    const b = await db.siteLeads.insertReturningId(B, lead());
    expect(await db.siteLeads.deleteForTenant(A, b)).toBe(false);
    expect(await db.siteLeads.deleteForTenant("tenant-charlie", a)).toBe(false);
    expect(await db.siteLeads.deleteForTenant(A, "not-an-id")).toBe(false);
    expect(await db.siteLeads.deleteForTenant(A, a.toUpperCase())).toBe(false);
    expect((await db.siteLeads.opsCounts(RECEIVED)).stored).toBe(2);
    expect(await db.siteLeads.deleteForTenant(A, a)).toBe(true);
    expect(await db.siteLeads.deleteForTenant(A, a)).toBe(false);
    expect(await db.siteLeads.listForTenant(A)).toEqual([]);
    expect((await db.siteLeads.listForTenant(B)).map((r) => r.id)).toEqual([b]);
    expect(await db.siteLeads.getForDelivery(A, a)).toBeNull();
  });

  it("setNotRequest marks and clears, leaves and rejoins the count, and is tenant-keyed", async () => {
    const db = await ready();
    const a = await db.siteLeads.insertReturningId(A, lead());
    expect(await db.siteLeads.setNotRequest(A, a, true)).toBe(true);
    expect(await db.siteLeads.countForTenant(A, WIDE)).toBe(0);
    expect((await db.siteLeads.listForTenant(A))[0]?.notRequest).toBe(true);
    expect((await db.siteLeads.getForDelivery(A, a))?.notRequest).toBe(true);
    expect(await db.siteLeads.setNotRequest(B, a, false)).toBe(false);
    expect(await db.siteLeads.setNotRequest(A, "not-an-id", false)).toBe(false);
    expect(await db.siteLeads.setNotRequest("tenant-charlie", a, false)).toBe(false);
    expect((await db.siteLeads.listForTenant(A))[0]?.notRequest).toBe(true);
    expect(await db.siteLeads.setNotRequest(A, a, false)).toBe(true);
    expect(await db.siteLeads.countForTenant(A, WIDE)).toBe(1);
    expect((await db.siteLeads.listForTenant(A))[0]?.notRequest).toBe(false);
    await refusal(() => db.siteLeads.setNotRequest(A, a, "yes" as never), "invalid_request", "flag");
  });

  it("deleteForRequester: phone by digits, email case-folded, this tenant only, a count back", async () => {
    const db = await ready();
    await db.siteLeads.insertReturningId(A, lead({ phone: "(616) 555-0142", email: "ana@example.com" }));
    await db.siteLeads.insertReturningId(A, lead({ phone: "616.555.0142", email: null, receivedAt: at("2026-10-01T12:00:01Z") }));
    const other = await db.siteLeads.insertReturningId(A, lead({ name: "Someone else", phone: "6165550199", email: "other@example.com", receivedAt: at("2026-10-01T12:00:02Z") }));
    await db.siteLeads.insertReturningId(B, lead({ phone: "616-555-0142", email: "ana@example.com" }));
    expect(await db.siteLeads.deleteForRequester(A, { phone: "616-555-0142" })).toBe(2);
    expect((await db.siteLeads.listForTenant(A)).map((r) => r.id)).toEqual([other]);
    expect(await db.siteLeads.deleteForRequester(B, { email: "  ANA@Example.com " })).toBe(1);
    expect(await db.siteLeads.listForTenant(B)).toEqual([]);
    expect(await db.siteLeads.deleteForRequester(A, { phone: "6165550100", email: "nobody@example.com" })).toBe(0);
    expect(await db.siteLeads.deleteForRequester(A, { phone: "000", email: "OTHER@example.com" })).toBe(1);
    expect(await db.siteLeads.deleteForRequester("tenant-charlie", { phone: "6165550142" })).toBe(0);
  });

  it("deleteForRequester refuses a match that names nothing, and writes nothing", async () => {
    const db = await ready();
    await db.siteLeads.insertReturningId(A, lead());
    for (const match of [{}, { phone: "" }, { phone: "no digits" }, { email: "   " }, { phone: 6165550142 as never }]) {
      await refusal(() => db.siteLeads.deleteForRequester(A, match), "invalid_request", JSON.stringify(match));
    }
    expect((await db.siteLeads.listForTenant(A)).length).toBe(1);
  });
}
