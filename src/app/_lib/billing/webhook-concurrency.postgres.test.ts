import { afterAll, beforeEach, describe, vi } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { defineConcurrencyCases } from "./webhook-concurrency.suite";

// Postgres backend against the in-memory fake, whose writeIfCurrent mirrors the
// adapter's conditional statement. Pinned before any store module loads.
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

describe("postgres backend, fake db", () => {
  // The suite's own beforeEach seeds after this one has made a fresh db.
  beforeEach(async () => {
    const db = fakeDb();
    setStoreDbForTests(db);
    await ensureTenant("acme-hvac", db);
    await ensureTenant("other-hvac", db);
  });
  defineConcurrencyCases(() => undefined, async () => undefined);
});
