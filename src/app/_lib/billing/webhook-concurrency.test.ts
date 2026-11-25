import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe } from "vitest";
import type { StoreRoot } from "./store";
import { defineConcurrencyCases } from "./webhook-concurrency.suite";

// Files backend. The fake-db run is webhook-concurrency.postgres.test.ts.
let dir: string;
let root: StoreRoot;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-webhook-concurrency-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("files backend", () => {
  defineConcurrencyCases(() => root, async () => undefined);
});
