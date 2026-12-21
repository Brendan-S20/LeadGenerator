import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// Before any store module loads: each reads DATA_BACKEND once.
const pinned = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinned === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinned;
});

import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { appendSuppression, suppressionReasonsForMany } from "@/app/_lib/suppression/store";
import { seedSuppressionFloor } from "@/app/_lib/suppression/testing";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";
import type { Db } from "@/lib/providers/db/types";
import { STOPPED_LABEL, STOPPED_TAIL } from "./copy";
import { addReviewCustomers, ownerReviewView } from "./store";

// #857: an owner must never learn that a person unsubscribed from another
// business. The suppression list has no tenant, so no unsubscribe can be shown
// as one. Suppression itself stays global. Fake Db and scratch Postgres.

const T0 = new Date("2026-10-01T15:00:00.000Z");
const GROWTH = { state: "active", tier: "growth" } as const;
const A = "alpha-roofing";
const B = "beta-plumbing";
const SHARED = "shared@example.com"; // mailed by both tenants
const ONLY_A = "only-a@example.com";
const ONLY_B = "only-b@example.com";

async function seed(db: Db): Promise<void> {
  setStoreDbForTests(db);
  await seedSuppressionFloor(db);
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  for (const slug of [A, B]) {
    if (!(await db.tenants.getBySlug(slug))) await db.tenants.insert({ orgId: orgId!, slug });
  }
  const add = (slug: string, emails: string[]) =>
    addReviewCustomers(slug, GROWTH, { customers: emails.map((email) => ({ name: "Pat", email })), source: "owner_csv", statementChecked: true, statedBy: "acct_1" }, { table: db.reviewCustomers, enabled: true, now: T0 });
  await add(A, [SHARED, ONLY_A]);
  await add(B, [SHARED, ONLY_B]);
  // Both tenants mailed the shared address (and each their own).
  for (const slug of [A, B]) {
    for (const c of await db.reviewCustomers.list(slug)) {
      await db.reviewCustomers.claim(slug, c.id, "request", T0);
      await db.reviewCustomers.record(slug, c.id, "request", "sent");
    }
  }
}

async function screen(db: Db, slug: string): Promise<Record<string, unknown>> {
  const view = await ownerReviewView(slug, GROWTH, { table: db.reviewCustomers, enabled: true, now: T0, suppressionReasons: suppressionReasonsForMany });
  if (view.kind !== "ready") throw new Error(`view is ${view.kind}`);
  return Object.fromEntries(view.customers.map((c) => [c.email, c.status]));
}

const GENERIC = { kind: "stopped", reason: "operator" };

function suite(getDb: () => Db): void {
  it("a stranger's unsubscribe on an address both tenants mailed reads the generic line for both, the reason for neither", async () => {
    const db = getDb();
    await seed(db);
    await appendSuppression({ email: SHARED, reason: "unsubscribe", source: "unsubscribe_page" });
    for (const slug of [A, B]) expect((await screen(db, slug))[SHARED]).toMatchObject(GENERIC);
    // The other addresses are untouched.
    expect((await screen(db, A))[ONLY_A]).toMatchObject({ kind: "sent" });
    expect((await screen(db, B))[ONLY_B]).toMatchObject({ kind: "sent" });
  });

  it("tenant A's own customer's unsubscribe is not shown as one to A, and B (who never mailed it) sees nothing", async () => {
    const db = getDb();
    await seed(db);
    await appendSuppression({ email: ONLY_A, reason: "unsubscribe", source: "one_click" });
    expect((await screen(db, A))[ONLY_A]).toMatchObject(GENERIC);
    expect(Object.keys(await screen(db, B))).not.toContain(ONLY_A);
  });

  it("the same, with B as the unsubscribing side", async () => {
    const db = getDb();
    await seed(db);
    await appendSuppression({ email: ONLY_B, reason: "unsubscribe", source: "one_click" });
    expect((await screen(db, B))[ONLY_B]).toMatchObject(GENERIC);
    expect((await screen(db, A))[SHARED]).toMatchObject({ kind: "sent" });
  });

  it("unsubscribe, complaint and bounce are indistinguishable to an owner", async () => {
    const db = getDb();
    await seed(db);
    const shown: unknown[] = [];
    for (const reason of ["unsubscribe", "complaint", "hard_bounce", "operator"] as const) {
      await appendSuppression({ email: SHARED, reason, source: "test_source" });
      shown.push((await screen(db, A))[SHARED]);
    }
    for (const s of shown) expect(s).toEqual(shown[0]);
    expect(shown[0]).toMatchObject(GENERIC);
  });

  it("a send refused as suppressed never reads as an unsubscribe", async () => {
    const db = getDb();
    await seed(db);
    const [row] = (await db.reviewCustomers.list(A)).filter((r) => r.email === ONLY_A);
    // Rewind: an unsent row whose first send was refused by the gate.
    const fresh = await db.reviewCustomers.add(A, [{ name: "Quin", email: "quin@example.com", source: "owner_csv", statement: "s", statedBy: "acct_1", at: T0 }]);
    const id = fresh.added[0]!.id;
    await db.reviewCustomers.claim(A, id, "request", T0);
    await db.reviewCustomers.record(A, id, "request", "suppressed");
    expect(row).toBeDefined();
    expect((await screen(db, A))["quin@example.com"]).toEqual({ kind: "stopped", reason: "operator", sentAt: null, remindedAt: null });
  });

  it("suppression stays global: the address is on the list whoever asked", async () => {
    const db = getDb();
    await seed(db);
    await appendSuppression({ email: SHARED, reason: "unsubscribe", source: "unsubscribe_page" });
    const reasons = await suppressionReasonsForMany([SHARED]);
    expect(reasons.get(SHARED)).toEqual(["unsubscribe"]);
  });

  it("no wording of the specific reason reaches either view", async () => {
    const db = getDb();
    await seed(db);
    await appendSuppression({ email: SHARED, reason: "unsubscribe", source: "unsubscribe_page" });
    const json = JSON.stringify([await screen(db, A), await screen(db, B)]);
    for (const word of ["unsubscribe", "complaint", "hard_bounce"]) expect(json).not.toContain(word);
    expect(STOPPED_LABEL.operator).toBe("Stopped.");
    expect(STOPPED_TAIL).toBe("No more email will go to this address.");
  });
}

describe("unsubscribe privacy (#857), fake Db", () => {
  afterEach(() => setStoreDbForTests(null));
  suite(() => fakeDb()); // a fresh in-memory Db per test
});

const config = requireScratchOrAnnounceSkip("review-requests/unsub-privacy.test.ts");

describe.skipIf(!config)("unsubscribe privacy (#857), scratch Postgres", () => {
  const stack = useScratchStack(config);
  suite(() => stack().db);
});
