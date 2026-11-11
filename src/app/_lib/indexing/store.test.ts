import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DbError } from "@/lib/providers/db/errors";
import { NOT_APPROVED } from "@/lib/providers/db/indexing";
import { filesIndexingStore, indexingStore, installIndexingStore } from "./store";

/** Issue #41: the files backend's index approval record. */

const AT = new Date("2026-11-10T20:00:00.000Z");
const LATER = new Date("2026-11-11T09:00:00.000Z");
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-indexing-store-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  installIndexingStore(null);
  delete process.env.NORTHLIGHT_INDEXING_DIR;
  delete process.env.DATA_BACKEND;
});

describe("filesIndexingStore", () => {
  it("a slug with no file is not approved and has no events", async () => {
    const store = filesIndexingStore({ indexingRoot: dir });
    expect(await store.state("alpha-roofing")).toEqual(NOT_APPROVED);
    expect(await store.events("alpha-roofing")).toEqual([]);
  });

  it("approve sets both columns and one row with the page list; revoke clears both and adds one row with the reason", async () => {
    const store = filesIndexingStore({ indexingRoot: dir });
    await store.approve("alpha-roofing", { actor: "operator:op_1", paths: ["/", "/about"], at: AT });
    expect(await store.state("alpha-roofing")).toEqual({ approvedAt: AT.toISOString(), approvedBy: "operator:op_1" });
    await store.revoke("alpha-roofing", { actor: "takedown:req_1", reason: "takedown_request", at: LATER });
    expect(await store.state("alpha-roofing")).toEqual(NOT_APPROVED);
    expect(await store.events("alpha-roofing")).toEqual([
      { slug: "alpha-roofing", action: "approve", actor: "operator:op_1", paths: ["/", "/about"], reason: null, at: AT.toISOString() },
      { slug: "alpha-roofing", action: "revoke", actor: "takedown:req_1", paths: [], reason: "takedown_request", at: LATER.toISOString() },
    ]);
    expect(await store.state("beta-roofing")).toEqual(NOT_APPROVED);
  });

  it("refuses what the database refuses: a blank actor, a relative path, a reason that is not a code, too many paths", async () => {
    const store = filesIndexingStore({ indexingRoot: dir });
    await expect(store.approve("a-b", { actor: " ", paths: ["/"], at: AT })).rejects.toBeInstanceOf(DbError);
    await expect(store.approve("a-b", { actor: "operator:1", paths: ["about"], at: AT })).rejects.toBeInstanceOf(DbError);
    await expect(store.approve("a-b", { actor: "operator:1", paths: Array.from({ length: 51 }, (_, i) => `/p${i}`), at: AT })).rejects.toBeInstanceOf(DbError);
    await expect(store.revoke("a-b", { actor: "operator:1", reason: "Bad Reason", at: AT })).rejects.toBeInstanceOf(DbError);
    await expect(store.revoke("a-b", { actor: "operator:1", reason: "operator", at: new Date("nope") })).rejects.toBeInstanceOf(DbError);
    expect(await store.state("a-b")).toEqual(NOT_APPROVED);
  });

  it("reads strictly: a half record (one column) is not approved, and an unknown event action is dropped", async () => {
    writeFileSync(join(dir, "half.json"), JSON.stringify({ slug: "half", approvedAt: AT.toISOString(), approvedBy: null, events: [{ action: "bless" }] }), "utf8");
    const store = filesIndexingStore({ indexingRoot: dir });
    expect(await store.state("half")).toEqual(NOT_APPROVED);
    expect(await store.events("half")).toEqual([]);
  });

  it("indexingStore() reads the files root from NORTHLIGHT_INDEXING_DIR, and an installed store wins", async () => {
    process.env.NORTHLIGHT_INDEXING_DIR = dir;
    await indexingStore().approve("alpha-roofing", { actor: "operator:op_1", paths: ["/"], at: AT });
    expect(await filesIndexingStore({ indexingRoot: dir }).state("alpha-roofing")).toMatchObject({ approvedBy: "operator:op_1" });
    const other = filesIndexingStore({ indexingRoot: join(dir, "other") });
    installIndexingStore(other);
    expect(await indexingStore().state("alpha-roofing")).toEqual(NOT_APPROVED);
  });

  it("postgres mode with a Db that carries no adapter helpers fails closed: reads throw, so serving reads not approved", async () => {
    process.env.DATA_BACKEND = "postgres";
    const { setStoreDbForTests } = await import("@/app/_lib/data-backend");
    const { fakeDb } = await import("@/lib/providers/db/fake");
    setStoreDbForTests(fakeDb());
    try {
      await expect(indexingStore().state("alpha-roofing")).rejects.toThrow(/unavailable/);
      const { indexApproval } = await import("./approve");
      expect(await indexApproval("alpha-roofing")).toEqual(NOT_APPROVED);
    } finally {
      setStoreDbForTests(null);
    }
  });
});
