import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, vi } from "vitest";
import { storeDb } from "./data-backend";
import { requireScratchOrAnnounceSkip, useScratchStack } from "./testing/scratch-postgres";
import { defineTenantIsolationSuite } from "./tenant-isolation.suite";

// The store-layer tenant isolation case (ADR-0017) against a real scratch
// Postgres through the real adapter. Skips loudly without a cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("tenant-isolation.pg.test.ts");
let dir: string;

describe.skipIf(!config)("scratch Postgres", () => {
  useScratchStack(config);
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "northlight-isolation-scratch-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  defineTenantIsolationSuite(
    "scratch postgres",
    () => ({
      prospectsRoot: join(dir, "prospects"),
      sitesRoot: join(dir, "sites"),
      subscriptionsRoot: join(dir, "subscriptions"),
    }),
    // The real adapter over 0011, installed by useScratchStack before each test.
    () => storeDb(),
  );
});
