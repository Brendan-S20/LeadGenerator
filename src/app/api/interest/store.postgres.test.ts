import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { listInterestRecords, writeInterestRecord } from "./store";

// The interest store's postgres backend (interest_submissions, 0007), against
// the in-memory fake. Pinned before any store module loads; the route suite
// covers the files backend, and interest.pg.test.ts runs this against a
// scratch Postgres with 0007 applied.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
});

let db: FakeDb;

beforeEach(() => {
  db = fakeDb();
  setStoreDbForTests(db);
});

describe("interest store, postgres", () => {
  it("records a submission as a row and lists it back, city omitted when not given", async () => {
    await writeInterestRecord({ businessName: "Bare Listing Co", email: "a@b.com", submittedAt: "2026-09-21T10:00:00.000Z" });
    const [row] = await listInterestRecords();
    expect(row).toMatchObject({ businessName: "Bare Listing Co", email: "a@b.com", submittedAt: "2026-09-21T10:00:00.000Z", error: null });
    expect(row).not.toHaveProperty("city");
    expect(row?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(db.counts().interest).toBe(1);
  });

  it("lists newest first", async () => {
    for (const [name, at] of [["Oldest", "2026-09-20"], ["Newest", "2026-09-22"], ["Middle", "2026-09-21"]] as const) {
      await writeInterestRecord({ businessName: name, email: "a@example.com", city: "Ferndale", submittedAt: `${at}T10:00:00.000Z` });
    }
    expect((await listInterestRecords()).map((r) => r.businessName)).toEqual(["Newest", "Middle", "Oldest"]);
  });
});
