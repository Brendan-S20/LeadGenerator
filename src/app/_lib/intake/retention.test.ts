import { describe, expect, it } from "vitest";
import { fakeDb, type Db, type FakeDbSeed, type TradeIntakeInsert } from "@/lib/providers/db";
import { INTAKE_RETENTION_DAYS, intakeRetentionCutoff, runIntakePurge, type IntakePurgeDeps, type IntakePurgeReason } from "./retention";

/**
 * Issue #39: the request retention purge over the fake db. 180 days from when
 * a request was sent; a customer's request is kept; files mode deletes
 * nothing; a missing DELETE grant on either table refuses the whole run
 * before anything is deleted, and alerts. Counts only. No production data:
 * every row below is made up.
 */

const NOW = new Date("2026-10-18T04:45:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number, extraMs = 0) => new Date(NOW.getTime() - days * DAY + extraMs).toISOString();

const intakeRow = (id: string, email: string, submittedAt: string): TradeIntakeInsert => ({
  id,
  businessName: "Made Up Roofing",
  trade: "roofing",
  website: null,
  ownerName: "Pat Example",
  email,
  phone: "5175550100",
  acceptsTexts: false,
  city: "Lansing",
  state: "MI",
  towns: [],
  services: ["Roof repair"],
  hours: null,
  emergency: null,
  license: "2101000000",
  notes: null,
  consentEmail: true,
  submittedAt,
});

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const SEED: FakeDbSeed = {
  tenants: [{ slug: "paid-roofer" }, { slug: "claimed-roofer" }],
  subscriptions: [
    { slug: "paid-roofer", state: "canceled", ownerEmail: "paid@example.com" },
    { slug: "claimed-roofer", state: "claimed", ownerEmail: "claimed@example.com" },
  ],
  interest: [
    { id: ID(1), businessName: "Old", email: "old@example.com", submittedAt: ago(181) },
    { id: ID(2), businessName: "Edge", email: "edge@example.com", submittedAt: ago(180, 1000) },
    { id: ID(3), businessName: "New", email: "new@example.com", submittedAt: ago(10) },
    { id: ID(4), businessName: "Paid", email: "PAID@example.com ", submittedAt: ago(400) },
  ],
  tradeIntake: [
    intakeRow(ID(11), "old@example.com", ago(200)),
    intakeRow(ID(12), "claimed@example.com", ago(200)),
    intakeRow(ID(13), "paid@example.com", ago(200)),
    intakeRow(ID(14), "new@example.com", ago(179)),
  ],
};

function harness(over: Partial<IntakePurgeDeps> = {}, revoked: ReadonlyArray<"interest" | "tradeIntake"> = []) {
  const db = fakeDb({ seed: SEED, now: () => NOW, deleteRevoked: revoked });
  const alerts: IntakePurgeReason[] = [];
  const deps: IntakePurgeDeps = {
    backend: "postgres",
    db: () => db,
    now: () => NOW,
    alert: async (reason) => {
      alerts.push(reason);
      return true;
    },
    ...over,
  };
  return { db, deps, alerts };
}

const ids = async (db: Db) => ({
  interest: (await db.interest.listForOps()).map((r) => r.id).sort(),
  intake: (await db.tradeIntake.listForOps()).map((r) => r.id).sort(),
});

describe("request retention", () => {
  it("is 180 days", () => {
    expect(INTAKE_RETENTION_DAYS).toBe(180);
    expect(intakeRetentionCutoff(NOW).toISOString()).toBe(ago(180));
  });

  it("deletes requests sent more than 180 days ago, keeps newer ones and a paying customer's, and reports counts only", async () => {
    const { db, deps, alerts } = harness();
    const outcome = await runIntakePurge(deps);
    expect(outcome).toEqual({ status: "purged", interest: { deleted: 1, kept: 1 }, intake: { deleted: 2, kept: 1 } });
    expect(await ids(db)).toEqual({ interest: [ID(2), ID(3), ID(4)], intake: [ID(13), ID(14)] });
    expect(alerts).toEqual([]);
    expect(JSON.stringify(outcome)).not.toMatch(/@|Roofing|0000-4000/);
  });

  it("a claimed but never paid plan does not make its owner a customer", async () => {
    const { db, deps } = harness();
    await runIntakePurge(deps);
    expect((await db.tradeIntake.listForOps()).some((r) => r.email === "claimed@example.com")).toBe(false);
  });

  it("is a no-op in files mode: no db read, no delete, no alert", async () => {
    let touched = 0;
    const { deps, alerts } = harness({
      backend: "files",
      db: () => {
        touched += 1;
        throw new Error("no db in files mode");
      },
    });
    expect(await runIntakePurge(deps)).toEqual({ status: "files_backend" });
    expect(touched).toBe(0);
    expect(alerts).toEqual([]);
  });

  for (const revoked of [["interest"], ["tradeIntake"], ["interest", "tradeIntake"]] as const) {
    it(`fails closed without the DELETE grant on ${revoked.join(" and ")}: deletes nothing in either table and alerts`, async () => {
      const { db, deps, alerts } = harness({}, revoked);
      const before = await ids(db);
      expect(await runIntakePurge(deps)).toEqual({ status: "no_delete_grant", alerted: true });
      expect(await ids(db)).toEqual(before);
      expect(alerts).toEqual(["no_delete_grant"]);
    });
  }

  it("a failing step is reported by class, alerts, and never throws", async () => {
    const { db, deps, alerts } = harness();
    const broken = { ...db, tradeIntake: { ...db.tradeIntake, purgeSubmittedBefore: async () => Promise.reject(Object.assign(new Error("x"), { name: "DbError", kind: "upstream" })) } } as Db;
    const outcome = await runIntakePurge({ ...deps, db: () => broken });
    expect(outcome).toEqual({ status: "failed", error: "DbError.upstream", alerted: true });
    expect(alerts).toEqual(["failed"]);
  });

  it("an alert that throws or is absent is reported as not alerted", async () => {
    const throwing = harness({ alert: async () => Promise.reject(new Error("smtp")) }, ["interest"]);
    expect(await runIntakePurge(throwing.deps)).toEqual({ status: "no_delete_grant", alerted: false });
    const none = harness({ alert: null }, ["interest"]);
    expect(await runIntakePurge(none.deps)).toEqual({ status: "no_delete_grant", alerted: false });
  });
});
