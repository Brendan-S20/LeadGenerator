import { describe, expect, it } from "vitest";
import { inMemoryLeadStore, type LeadInsert } from "./store";

/**
 * The reference behavior of the lead store, the interface `Db.siteLeads` must
 * match (ADR-0028 decision 4): every read is keyed by tenant, and the one
 * cross-tenant method returns counts only.
 */

const at = (iso: string) => new Date(iso);
const lead = (patch: Partial<LeadInsert> = {}): LeadInsert => ({
  pack: "trades_replacement",
  formVersion: "a".repeat(64),
  name: "Ana",
  phone: "6165550142",
  email: null,
  message: null,
  extra: {},
  receivedAt: at("2026-10-01T12:00:00Z"),
  ...patch,
});

describe("inMemoryLeadStore", () => {
  it("slug A never reads slug B's requests", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead());
    await s.insert("tenant-b", lead());
    await s.insert("tenant-b", lead());
    const range = { from: at("2026-09-01T00:00:00Z"), to: at("2026-11-01T00:00:00Z") };
    expect(await s.countForTenant("tenant-a", range)).toBe(1);
    expect(await s.countForTenant("tenant-b", range)).toBe(2);
    expect(await s.countForTenant("tenant-c", range)).toBe(0);
  });

  it("the owner count leaves out requests marked not a request, and respects the range", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead({ receivedAt: at("2026-10-01T12:00:00Z") }));
    await s.insert("tenant-a", lead({ receivedAt: at("2026-10-02T12:00:00Z") }));
    await s.insert("tenant-a", lead({ receivedAt: at("2026-10-09T12:00:00Z") }));
    const [first] = s.rows();
    s.markNotRequest(first!.id);
    expect(await s.countForTenant("tenant-a", { from: at("2026-09-29T00:00:00Z"), to: at("2026-10-06T00:00:00Z") })).toBe(1);
    expect(await s.countForTenant("tenant-a", { from: at("2026-10-06T00:00:00Z"), to: at("2026-10-13T00:00:00Z") })).toBe(1);
  });

  it("purge_after defaults to 180 days and only ever moves earlier", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead());
    const row = s.rows()[0]!;
    expect(row.purgeAfter).toBe("2027-03-30T12:00:00.000Z");
    expect(await s.shortenRetention("tenant-a", at("2026-11-01T00:00:00Z"))).toBe(1);
    expect(s.rows()[0]!.purgeAfter).toBe("2026-11-01T00:00:00.000Z");
    expect(await s.shortenRetention("tenant-a", at("2027-01-01T00:00:00Z"))).toBe(0);
    expect(s.rows()[0]!.purgeAfter).toBe("2026-11-01T00:00:00.000Z");
  });

  it("deletes rows at or past purge_after, and reports counts only across tenants", async () => {
    const s = inMemoryLeadStore();
    await s.insert("tenant-a", lead());
    await s.insert("tenant-b", lead({ receivedAt: at("2026-10-05T00:00:00Z") }));
    await s.shortenRetention("tenant-a", at("2026-10-03T00:00:00Z"));
    expect(await s.opsCounts(at("2026-10-04T00:00:00Z"))).toEqual({ stored: 2, unnotified: 2, pastPurge: 1 });
    expect(await s.deleteExpired(at("2026-10-04T00:00:00Z"))).toBe(1);
    expect(await s.opsCounts(at("2026-10-04T00:00:00Z"))).toEqual({ stored: 1, unnotified: 1, pastPurge: 0 });
    expect(await s.countAllSince(at("2026-10-01T00:00:00Z"))).toBe(1);
  });
});
