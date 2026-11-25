import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addOneMonthClamped,
  anchorDayFrom,
  emptySubscription,
  loadSubscription,
  overwriteSubscription,
  type StoreRoot,
} from "./store";

// The files backend's own suite: the Phase 1 layout on disk. Pinned before any
// store module loads, whatever DATA_BACKEND the run carries; the postgres
// backend's twin is ./postgres.test.ts. Restored after, for the next file.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

let dir: string;
let root: StoreRoot;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-subs-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("subscription store", () => {
  it("returns an empty, state none record for a slug with no file", async () => {
    const record = await loadSubscription("nobody", root);
    expect(record.state).toBe("none");
    expect(record.ownerEmail).toBeNull();
    expect(record.receipts).toEqual([]);
    expect(record.processedEventKeys).toEqual([]);
  });

  it("round trips a saved record exactly", async () => {
    const record = emptySubscription("acme-hvac");
    record.state = "claimed";
    record.ownerEmail = "owner@acme.example";
    record.claimedAt = "2026-09-21T00:00:00.000Z";
    await overwriteSubscription(record, root);

    const reloaded = await loadSubscription("acme-hvac", root);
    expect(reloaded).toEqual(record);
  });

  it("does not leak one slug's record into another's", async () => {
    await overwriteSubscription({ ...emptySubscription("a"), state: "claimed" }, root);
    const b = await loadSubscription("b", root);
    expect(b.state).toBe("none");
  });
});

describe("billing anchor day math", () => {
  it("clamps the anchor day to 1-28", () => {
    expect(anchorDayFrom(new Date(Date.UTC(2026, 0, 31)))).toBe(28);
    expect(anchorDayFrom(new Date(Date.UTC(2026, 0, 15)))).toBe(15);
    expect(anchorDayFrom(new Date(Date.UTC(2026, 0, 1)))).toBe(1);
  });

  it("advances one calendar month, landing on the anchor day", () => {
    const activated = new Date(Date.UTC(2026, 8, 21)); // Sept 21
    const next = addOneMonthClamped(activated, anchorDayFrom(activated));
    expect(next.toISOString()).toBe(new Date(Date.UTC(2026, 9, 21)).toISOString());
  });

  it("handles a December-to-January rollover", () => {
    const activated = new Date(Date.UTC(2026, 11, 10)); // Dec 10
    const next = addOneMonthClamped(activated, anchorDayFrom(activated));
    expect(next.getUTCFullYear()).toBe(2027);
    expect(next.getUTCMonth()).toBe(0);
    expect(next.getUTCDate()).toBe(10);
  });

  it("never lands on a day a short month does not have, because the anchor is pre-clamped to 28", () => {
    const activated = new Date(Date.UTC(2026, 0, 30)); // Jan 30, clamps to 28
    const anchor = anchorDayFrom(activated);
    const next = addOneMonthClamped(activated, anchor);
    expect(next.getUTCMonth()).toBe(1); // February
    expect(next.getUTCDate()).toBe(28);
  });

  it("sprint hh: a record written before the live flag existed reads live null, never a guess", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(root.subscriptionsRoot, { recursive: true });
    const legacy: Record<string, unknown> = { ...emptySubscription("legacy-roofing"), state: "active" };
    delete legacy.live;
    writeFileSync(join(root.subscriptionsRoot, "legacy-roofing.json"), JSON.stringify(legacy), "utf8");
    expect((await loadSubscription("legacy-roofing", root)).live).toBeNull();
    writeFileSync(join(root.subscriptionsRoot, "legacy-roofing.json"), JSON.stringify({ ...legacy, live: "yes" }), "utf8");
    expect((await loadSubscription("legacy-roofing", root)).live).toBeNull();
    writeFileSync(join(root.subscriptionsRoot, "legacy-roofing.json"), JSON.stringify({ ...legacy, live: true }), "utf8");
    expect((await loadSubscription("legacy-roofing", root)).live).toBe(true);
  });
});
