import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import * as postgres from "./postgres";
import { runImportCli } from "./import-cli";
import type { StoreRoots } from "./store";

/**
 * The prospect import script's logic, against the in-memory fake. Independent
 * of DATA_BACKEND: it reads the files layout and writes the database directly.
 */

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

let dir: string;
let roots: StoreRoots;
let db: FakeDb;
let out: string[];
let err: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-import-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  db = fakeDb();
  out = [];
  err = [];
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function seed(slug: string, opts: { proof?: boolean; seed?: string } = {}): void {
  const pdir = join(roots.prospectsRoot, slug);
  mkdirSync(pdir, { recursive: true });
  copyFileSync(join(FIXTURE, "facts.json"), join(pdir, "facts.json"));
  if (opts.proof) copyFileSync(join(FIXTURE, "proof.json"), join(pdir, "proof.json"));
  if (opts.seed) writeFileSync(join(pdir, "meta.json"), JSON.stringify({ seed: opts.seed }));
}

const run = (argv: string[]) => runImportCli(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, { db: () => db, roots });

describe("scripts/import-prospect.ts", () => {
  it("imports a named record as a preview tenant, facts, proof and seed intact", async () => {
    seed("op-3fa2c1d0", { proof: true, seed: "other-identity" });
    expect(await run(["op-3fa2c1d0"])).toBe(0);
    expect(out).toEqual(["imported        op-3fa2c1d0"]);

    const record = await postgres.loadProspect(db, "op-3fa2c1d0");
    expect(record?.seed).toBe("other-identity");
    expect(record?.proof?.reviews.length).toBeGreaterThan(0);
    expect((await db.tenants.getBySlug("op-3fa2c1d0"))?.status).toBe("preview");
  });

  it("re-importing updates the same row", async () => {
    seed("op-3fa2c1d0");
    await run(["op-3fa2c1d0"]);
    out = [];
    expect(await run(["op-3fa2c1d0"])).toBe(0);
    expect(out).toEqual(["updated         op-3fa2c1d0"]);
    expect(db.counts().tenants).toBe(1);
  });

  it("exits 1 for a slug with no record or an unreadable one, and prints no fact value", async () => {
    seed("op-good0001");
    const bad = join(roots.prospectsRoot, "op-broken01");
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, "facts.json"), JSON.stringify({ displayName: "Secret Business Name" }));
    expect(await run(["op-good0001", "op-missing1", "op-broken01"])).toBe(1);
    expect(out[0]).toBe("imported        op-good0001");
    expect(out[1]).toMatch(/^no record\s+op-missing1/);
    expect(out[2]).toMatch(/^unreadable\s+op-broken01\s+ZodError/);
    expect(out.join("\n")).not.toContain("Secret Business Name");
  });

  it("exits 2 with no slug or a flag", async () => {
    expect(await run([])).toBe(2);
    expect(await run(["--all"])).toBe(2);
  });
});
