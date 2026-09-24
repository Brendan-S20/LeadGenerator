import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DbError, fakeDb, type FakeDb } from "@/lib/providers/db";
import * as files from "./files";
import { runBackfillCli } from "./backfill-cli";
import type { SuppressionStoreRoot } from "./schema";

/**
 * The backfill script's logic, against the in-memory fake. Independent of
 * DATA_BACKEND: the script runs before the flip, and talks to the database
 * directly. The scratch-Postgres run of the same path is suppression.pg.test.ts.
 */

const ADDRESSES = ["private.person@example.com", "Another.One@Example.org", "third@example.net"];

let dir: string;
let root: SuppressionStoreRoot;
let db: FakeDb;
let out: string[];
let err: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-backfill-cli-"));
  root = { suppressionRoot: join(dir, "suppression") };
  db = fakeDb();
  out = [];
  err = [];
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(argv: string[] = [], dbFactory: () => typeof db = () => db) {
  return runBackfillCli(
    argv,
    { out: (l) => out.push(l), err: (l) => err.push(l) },
    { db: dbFactory, root, displayRoot: "data/suppression" },
  );
}

function seedFiles(): void {
  for (const email of ADDRESSES) files.appendSuppression({ email, reason: "unsubscribe", source: "unsubscribe_page" }, root);
}

describe("scripts/backfill-suppression.ts", () => {
  it("copies every event file by id, exits 0, and prints counts only", async () => {
    seedFiles();
    expect(await run()).toBe(0);
    expect(await db.suppressions.count()).toBe(3);
    expect(out.join("\n")).toContain("inserted       3");
    expect(out.join("\n")).toContain("complete       yes");

    // No address, no address hash, no event id, anywhere in the output.
    const printed = [...out, ...err].join("\n");
    expect(printed).not.toContain("@");
    for (const email of ADDRESSES) expect(printed.toLowerCase()).not.toContain(email.split("@")[0]!.toLowerCase());
    for (const hashDir of readdirSync(root.suppressionRoot)) expect(printed).not.toContain(hashDir);
    expect(printed).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it("is idempotent: a re-run inserts nothing and still exits 0", async () => {
    seedFiles();
    await run();
    out = [];
    expect(await run()).toBe(0);
    expect(out.join("\n")).toContain("inserted       0");
    expect(out.join("\n")).toContain("already there  3");
    expect(await db.suppressions.count()).toBe(3);
  });

  it("exits nonzero on any failed insert and says not to flip", async () => {
    seedFiles();
    const [hashDir] = readdirSync(root.suppressionRoot);
    writeFileSync(join(root.suppressionRoot, hashDir!, "2026-09-23T00-00-00-000Z-1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b.json"), "{ torn", "utf8");
    expect(await run()).toBe(1);
    expect(out.join("\n")).toContain("failed         1");
    expect(err.join("\n")).toMatch(/do not flip DATA_BACKEND/);
  });

  it("exits nonzero when the database refuses an insert", async () => {
    seedFiles();
    const refusing = fakeDb();
    const insert = refusing.suppressions.insert.bind(refusing.suppressions);
    let calls = 0;
    (refusing.suppressions as { insert: typeof insert }).insert = async (event) => {
      calls += 1;
      if (calls === 2) throw new DbError("constraint", "suppressions.insert", { code: "23514" });
      return insert(event);
    };
    expect(await run([], () => refusing)).toBe(1);
    expect(out.join("\n")).toContain("failed         1");
    expect(await refusing.suppressions.count()).toBe(2);
  });

  it("--verify writes nothing and exits 1 while files are missing from the table", async () => {
    seedFiles();
    expect(await run(["--verify"])).toBe(1);
    expect(await db.suppressions.count()).toBe(0);
    expect(out.join("\n")).toContain("files missing  3");
    await run();
    out = [];
    expect(await run(["--verify"])).toBe(0);
    expect(out.join("\n")).toContain("files missing  0");
  });

  it("exits 2 on an unknown argument and 3 when the database cannot be configured", async () => {
    expect(await run(["--force"])).toBe(2);
    expect(
      await run([], () => {
        throw new DbError("not_configured", "configure", {}, "SUPABASE_URL is not set.");
      }),
    ).toBe(3);
    expect(err.join("\n")).toContain("DbError (not_configured)");
  });
});
