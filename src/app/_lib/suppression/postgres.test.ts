import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import * as files from "./files";
import * as postgres from "./postgres";
import { backfillSuppression, scanEventFiles, verifyBackfill } from "./backfill";
import { appendSuppression, isSuppressed, readSuppressionEvents, suppressionGate, type SuppressionStoreRoot } from "./store";
import { seedSuppressionFloor } from "./testing";

// The postgres backend's suite for the suppression list, against the in-memory
// fake (ADR-0017). Pinned before any store module loads; the files suite is
// store.test.ts, and the scratch-Postgres run is suppression.pg.test.ts.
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

let dir: string;
let root: SuppressionStoreRoot;
let db: FakeDb;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-suppression-pg-"));
  root = { suppressionRoot: join(dir, "suppression") };
  db = fakeDb();
  setStoreDbForTests(db);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Event files as the files backend writes them, for the backfill cases. */
function eventFilesOnDisk(emails: string[]): void {
  for (const email of emails) files.appendSuppression({ email, reason: "unsubscribe", source: "unsubscribe_page" }, root);
}

describe("suppression store, postgres: outbound_suppressions", () => {
  it("answers false for an address never recorded, once the table is at the floor, with no event files", async () => {
    await seedSuppressionFloor(db);
    expect(await isSuppressed("owner@example.com", root)).toBe(false);
  });

  it("records an event and answers true for the same address, normalized both ways", async () => {
    await seedSuppressionFloor(db);
    const event = await appendSuppression({ email: "  Owner@Example.COM ", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    expect(event.email).toBe("owner@example.com");
    expect(await isSuppressed("OWNER@example.com", root)).toBe(true);
    expect(await isSuppressed("someone-else@example.com", root)).toBe(false);
    expect(await suppressionGate(root).isSuppressed(" owner@EXAMPLE.com")).toBe(true);
  });

  it("appends a second event rather than replacing the first", async () => {
    await appendSuppression({ email: "a@b.co", reason: "hard_bounce", source: "provider_webhook" }, root);
    await appendSuppression({ email: "A@B.CO", reason: "operator", source: "operator_console" }, root);
    expect(await db.suppressions.count()).toBe(2);
  });

  it("refuses the same inputs the files backend refuses, and writes nothing", async () => {
    await expect(appendSuppression({ email: "a@b.co", reason: "changed_mind" as never, source: "unsubscribe_page" }, root)).rejects.toThrow();
    await expect(appendSuppression({ email: "a@b.co", reason: "operator", source: "Called and asked, a@b.co" }, root)).rejects.toThrow();
    await expect(appendSuppression({ email: "owner@", reason: "operator", source: "operator_console" }, root)).rejects.toThrow();
    expect(await db.suppressions.count()).toBe(0);
  });

  it("has no list read: readSuppressionEvents says so rather than answering empty", async () => {
    await appendSuppression({ email: "a@b.co", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    await expect(readSuppressionEvents("a@b.co", root)).rejects.toThrow(/not available with DATA_BACKEND=postgres/);
  });
});

describe("INV-25 order: no suppression read is served from the table before the backfill", () => {
  it("refuses isSuppressed, loudly and naming the backfill script, while the table is empty and event files exist", async () => {
    eventFilesOnDisk(["opted.out@example.com"]);
    await expect(isSuppressed("opted.out@example.com", root)).rejects.toThrow(/scripts\/backfill-suppression\.ts/);
    // The gate the outbound provider holds refuses too; it never answers false.
    await expect(suppressionGate(root).isSuppressed("anyone@example.com")).rejects.toThrow(postgres.SuppressionBackfillRequiredError);
  });

  it("refuses after a partial backfill: every event file must be a row, compared by id", async () => {
    eventFilesOnDisk(["one@example.com", "two@example.com"]);
    expect(scanEventFiles(root)).toHaveLength(2);
    const event = files.readSuppressionEvents("one@example.com", root)[0]!;
    await db.suppressions.insert({
      id: event.id,
      normalizedEmail: event.email,
      reason: event.reason,
      source: event.source,
      occurredAt: event.occurredAt,
    });
    await expect(isSuppressed("two@example.com", root)).rejects.toThrow(/1 of 2 suppression event files/);
  });

  it("answers from the table once the backfill has copied every file, preserving ids", async () => {
    eventFilesOnDisk(["one@example.com", "two@example.com"]);
    const counts = await backfillSuppression(db, root);
    expect(counts).toEqual({ files: 2, inserted: 2, alreadyPresent: 0, failed: 0, tableCount: 2 });
    expect(await isSuppressed("one@example.com", root)).toBe(true);
    expect(await isSuppressed("two@example.com", root)).toBe(true);
    expect(await isSuppressed("three@example.com", root)).toBe(false);
  });

  it("keeps refusing while a torn event file cannot be matched to a row", async () => {
    eventFilesOnDisk(["one@example.com"]);
    const [addressDir] = readdirSync(root.suppressionRoot);
    writeFileSync(join(root.suppressionRoot, addressDir!, "0000-torn.json"), "{ half a rec", "utf8");
    const counts = await backfillSuppression(db, root);
    expect(counts.failed).toBe(1);
    await expect(isSuppressed("one@example.com", root)).rejects.toThrow(postgres.SuppressionBackfillRequiredError);
  });
});

describe("the count floor, ruling 2026-09-24 (INV-25): no answer from a table below the verified count", () => {
  const insertOne = (email: string) =>
    appendSuppression({ email, reason: "unsubscribe", source: "unsubscribe_page" }, root);

  it("the floor is the count verified at cutover: 2", () => {
    expect(postgres.SUPPRESSION_COUNT_FLOOR).toBe(2);
  });

  it("refuses at count 0, with no event files on the host, and the gate refuses too", async () => {
    expect(await db.suppressions.count()).toBe(0);
    await expect(isSuppressed("anyone@example.com", root)).rejects.toThrow(postgres.SuppressionCountBelowFloorError);
    await expect(suppressionGate(root).isSuppressed("anyone@example.com")).rejects.toThrow(/below the verified floor of 2/);
  });

  it("refuses at count 1, even for the one address the table holds", async () => {
    await insertOne("opted.out@example.com");
    expect(await db.suppressions.count()).toBe(1);
    const refusal = isSuppressed("opted.out@example.com", root);
    await expect(refusal).rejects.toThrow(postgres.SuppressionCountBelowFloorError);
    await expect(refusal).rejects.toMatchObject({ code: "suppression_count_below_floor", name: "SuppressionCountBelowFloorError" });
  });

  it("passes through to the address check at count 2: true for a recorded address, false for another", async () => {
    await insertOne("one@example.com");
    await insertOne("two@example.com");
    expect(await db.suppressions.count()).toBe(2);
    expect(await isSuppressed("ONE@example.com", root)).toBe(true);
    expect(await isSuppressed("three@example.com", root)).toBe(false);
  });

  it("is a distinct error from the backfill guard's, and the backfill guard speaks first", async () => {
    expect(postgres.SuppressionCountBelowFloorError).not.toBe(postgres.SuppressionBackfillRequiredError);
    const floorError = await isSuppressed("anyone@example.com", root).catch((e: unknown) => e);
    expect(floorError).toBeInstanceOf(postgres.SuppressionCountBelowFloorError);
    expect(floorError).not.toBeInstanceOf(postgres.SuppressionBackfillRequiredError);

    // Unbackfilled event files and an empty table: the error that names the script.
    eventFilesOnDisk(["opted.out@example.com"]);
    await expect(isSuppressed("anyone@example.com", root)).rejects.toThrow(postgres.SuppressionBackfillRequiredError);
  });

  it("reads the count on every call: a table below the floor refuses even after an earlier pass on another", async () => {
    await seedSuppressionFloor(db);
    expect(await isSuppressed("anyone@example.com", root)).toBe(false);
    setStoreDbForTests(fakeDb());
    await expect(isSuppressed("anyone@example.com", root)).rejects.toThrow(postgres.SuppressionCountBelowFloorError);
  });

  it("writes are never floored: an opt-out appends at count 0", async () => {
    await insertOne("first@example.com");
    expect(await db.suppressions.count()).toBe(1);
  });
});

describe("the backfill", () => {
  it("is idempotent: a re-run inserts nothing and reports the events as already present", async () => {
    eventFilesOnDisk(["one@example.com", "two@example.com", "One@Example.com"]);
    expect((await backfillSuppression(db, root)).inserted).toBe(3);
    const again = await backfillSuppression(db, root);
    expect(again).toEqual({ files: 3, inserted: 0, alreadyPresent: 3, failed: 0, tableCount: 3 });
    expect(await verifyBackfill(db, root)).toEqual({ complete: true, files: 3, missing: 0, tableCount: 3 });
  });

  it("counts an unparseable file as failed and still copies the rest", async () => {
    eventFilesOnDisk(["one@example.com"]);
    const [addressDir] = readdirSync(root.suppressionRoot);
    writeFileSync(
      join(root.suppressionRoot, addressDir!, "2026-09-23T00-00-00-000Z-1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b.json"),
      "{ torn",
      "utf8",
    );
    const counts = await backfillSuppression(db, root);
    expect(counts).toEqual({ files: 2, inserted: 1, alreadyPresent: 0, failed: 1, tableCount: 1 });
    expect((await verifyBackfill(db, root)).complete).toBe(false);
  });

  it("reports an empty or absent directory as complete, with nothing to copy", async () => {
    expect(await backfillSuppression(db, root)).toEqual({ files: 0, inserted: 0, alreadyPresent: 0, failed: 0, tableCount: 0 });
    expect(await verifyBackfill(db, root)).toEqual({ complete: true, files: 0, missing: 0, tableCount: 0 });
  });
});

describe("no mutator but append, in either backend module (INV-25)", () => {
  const forbidden = /delete|remove|update|clear|purge|unsuppress|rewrite|replace|truncate|reset|drop|unlink/i;

  it("the files backend exports one writer and no delete", () => {
    const names = Object.keys(files).sort();
    expect(names).toEqual(
      ["addressKey", "appendSuppression", "buildSuppressionEvent", "eventFileName", "isSuppressed", "readSuppressionEvents"].sort(),
    );
    for (const name of names) expect(name).not.toMatch(forbidden);
  });

  it("the postgres backend exports one writer and no delete", () => {
    const names = Object.keys(postgres).sort();
    expect(names).toEqual(
      [
        "SUPPRESSION_COUNT_FLOOR",
        "SuppressionBackfillRequiredError",
        "SuppressionCountBelowFloorError",
        "appendSuppression",
        "isSuppressed",
        "readSuppressionEventsUnavailable",
        "suppressionReasonsMany",
      ].sort(),
    );
    for (const name of names) expect(name).not.toMatch(forbidden);
  });
});
