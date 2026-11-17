import { describe, expect, it } from "vitest";
import { fakeDb } from "./fake";
import { DbError } from "./errors";

/** `Db.takedownRequests` in the fake: tenant-keyed writes, the checks 0039 makes, and the ops queue order. */

async function seeded() {
  const db = fakeDb();
  const orgId = (await db.organizations.getIdByName("The North")) as string;
  await db.tenants.insert({ orgId, slug: "alpha-roofing" });
  await db.tenants.insert({ orgId, slug: "beta-roofing" });
  return db;
}

const input = { requesterName: "Pat", requesterEmail: "pat@alpha.example", relationship: "owner" as const, message: null, at: new Date("2026-10-28T10:00:00Z") };

describe("fake takedownRequests", () => {
  it("inserts open requests, closes one tenant's, and lists open first", async () => {
    const db = await seeded();
    await db.takedownRequests.insert("alpha-roofing", input);
    await db.takedownRequests.insert("beta-roofing", { ...input, at: new Date("2026-10-28T11:00:00Z") });
    expect(await db.takedownRequests.resolveOpenForTenant("alpha-roofing", { resolution: "taken_offline", resolvedBy: "operator:op_1", at: new Date("2026-10-28T12:00:00Z") })).toBe(1);
    expect(await db.takedownRequests.resolveOpenForTenant("nobody-roofing", { resolution: "declined", resolvedBy: "operator:op_1", at: new Date() })).toBe(0);
    const rows = await db.takedownRequests.listForOps();
    expect(rows.map((r) => [r.slug, r.resolution])).toEqual([
      ["beta-roofing", null],
      ["alpha-roofing", "taken_offline"],
    ]);
    expect(db.counts().takedownRequests).toBe(2);
  });

  it("issue #251: counts one tenant's open requests only, and an unknown tenant as 0", async () => {
    const db = await seeded();
    await db.takedownRequests.insert("alpha-roofing", input);
    await db.takedownRequests.insert("alpha-roofing", { ...input, at: new Date("2026-10-28T10:30:00Z") });
    await db.takedownRequests.insert("beta-roofing", input);
    expect(await db.takedownRequests.openCountForTenant("alpha-roofing")).toBe(2);
    await db.takedownRequests.resolveOpenForTenant("alpha-roofing", { resolution: "taken_offline", resolvedBy: "operator:op_1", at: new Date("2026-10-28T12:00:00Z") });
    expect(await db.takedownRequests.openCountForTenant("alpha-roofing")).toBe(0);
    expect(await db.takedownRequests.openCountForTenant("beta-roofing")).toBe(1);
    expect(await db.takedownRequests.openCountForTenant("nobody-roofing")).toBe(0);
  });

  it("refuses what the database refuses, and an unknown tenant", async () => {
    const db = await seeded();
    await expect(db.takedownRequests.insert("alpha-roofing", { ...input, requesterEmail: "nope" })).rejects.toBeInstanceOf(DbError);
    await expect(db.takedownRequests.insert("alpha-roofing", { ...input, relationship: "boss" as never })).rejects.toBeInstanceOf(DbError);
    await expect(db.takedownRequests.insert("alpha-roofing", { ...input, message: "x".repeat(1001) })).rejects.toBeInstanceOf(DbError);
    await expect(db.takedownRequests.insert("nobody-roofing", input)).rejects.toBeInstanceOf(DbError);
    expect(db.counts().takedownRequests).toBe(0);
  });
});
