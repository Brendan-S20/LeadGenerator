import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { storeDb } from "./data-backend";
import { useStoreBackend, TEST_BACKEND } from "./testing/store-backend";
import { defineTenantIsolationSuite } from "./tenant-isolation.suite";

/**
 * The store-layer tenant isolation case (ADR-0017), against whatever
 * DATA_BACKEND the run carries. See `tenant-isolation.suite.ts`; the same
 * suite runs against a scratch Postgres in `tenant-isolation.pg.test.ts`, and
 * the database-level check stays `supabase/checks/tenant_isolation_check.sql`.
 */

let dir: string;

useStoreBackend();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-isolation-"));
  // The session and account stores read their roots from the environment.
  process.env.NORTHLIGHT_SESSIONS_DIR = join(dir, "sessions");
  process.env.NORTHLIGHT_ACCOUNTS_DIR = join(dir, "accounts");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_SESSIONS_DIR;
  delete process.env.NORTHLIGHT_ACCOUNTS_DIR;
});

defineTenantIsolationSuite(
  TEST_BACKEND,
  () => ({
    prospectsRoot: join(dir, "prospects"),
    sitesRoot: join(dir, "sites"),
    subscriptionsRoot: join(dir, "subscriptions"),
  }),
  // The stock library is database only: the store's fake in postgres mode, a fresh fake in files mode.
  () => (TEST_BACKEND === "postgres" ? storeDb() : fakeDb()),
);
