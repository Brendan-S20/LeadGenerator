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
}
