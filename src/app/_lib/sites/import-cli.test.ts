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

/** `pack`: the record's `vertical.json` (issue #221); null writes none. */
function seed(slug: string, opts: { proof?: boolean; seed?: string; pack?: string | null } = {}): void {
  const pdir = join(roots.prospectsRoot, slug);
  mkdirSync(pdir, { recursive: true });
  copyFileSync(join(FIXTURE, "facts.json"), join(pdir, "facts.json"));
  if (opts.proof) copyFileSync(join(FIXTURE, "proof.json"), join(pdir, "proof.json"));
  if (opts.seed) writeFileSync(join(pdir, "meta.json"), JSON.stringify({ seed: opts.seed }));
  const pack = opts.pack === undefined ? "trades_replacement" : opts.pack;
  if (pack !== null) writeFileSync(join(pdir, "vertical.json"), JSON.stringify({ pack }));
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
    seed("op-3fa2c1d0", { proof: true });
    await run(["op-3fa2c1d0"]);
    out = [];
    expect(await run(["op-3fa2c1d0"])).toBe(0);
    expect(out).toEqual(["updated         op-3fa2c1d0"]);
    expect(db.counts().tenants).toBe(1);
  });

  it("exits 1 for a slug with no record or an unreadable one, and prints no fact value", async () => {
    seed("op-good0001", { proof: true });
    const bad = join(roots.prospectsRoot, "op-broken01");
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, "facts.json"), JSON.stringify({ displayName: "Secret Business Name" }));
    expect(await run(["op-good0001", "op-missing1", "op-broken01"])).toBe(1);
    expect(out[0]).toBe("imported        op-good0001");
    expect(out[1]).toMatch(/^no record\s+op-missing1/);
    expect(out[2]).toMatch(/^unreadable\s+op-broken01\s+ZodError/);
    expect(out.join("\n")).not.toContain("Secret Business Name");
  });

  it("exits 2 with no slug or an unknown flag", async () => {
    expect(await run([])).toBe(2);
    expect(await run(["--all"])).toBe(2);
    expect(await run(["--no-proof"])).toBe(2);
    expect(await run(["--no-proof", "--all", "op-3fa2c1d0"])).toBe(2);
    expect(err.every((l) => l.startsWith("usage:"))).toBe(true);
  });
});

describe("scripts/import-prospect.ts: a record with no proof.json (INV-22)", () => {
  it("refuses without --no-proof, loudly, naming the QA gate and the 503, and writes nothing", async () => {
    seed("op-noproof1");
    expect(await run(["op-noproof1"])).toBe(1);
    expect(out).toEqual(["refused         op-noproof1  (no proof.json; pass --no-proof to import anyway)"]);
    const warning = err.join("\n");
    expect(warning).toMatch(/^WARNING: op-noproof1 has no proof\.json\./);
    expect(warning).toMatch(/QA gate under INV-22/);
    expect(warning).toMatch(/reviews-no-proof-feed/);
    expect(warning).toMatch(/serve 503/);
    expect(db.counts().tenants).toBe(0);
  });

  it("imports with --no-proof, still warning, flag in any position", async () => {
    seed("op-noproof1");
    seed("op-noproof2");
    expect(await run(["op-noproof1", "--no-proof", "op-noproof2"])).toBe(0);
    expect(out).toEqual(["imported        op-noproof1", "imported        op-noproof2"]);
    expect(err.filter((l) => l.startsWith("WARNING:"))).toEqual([
      "WARNING: op-noproof1 has no proof.json.",
      "WARNING: op-noproof2 has no proof.json.",
    ]);
    expect((await postgres.loadProspect(db, "op-noproof1"))?.proof).toBeUndefined();
  });

  it("with proof present, behaves exactly as before: no warning, and the flag changes nothing", async () => {
    seed("op-proofed1", { proof: true });
    expect(await run(["op-proofed1"])).toBe(0);
    expect(await run(["--no-proof", "op-proofed1"])).toBe(0);
    expect(out).toEqual(["imported        op-proofed1", "updated         op-proofed1"]);
    expect(err).toEqual([]);
  });

  it("issue #221: carries the record's pack into tenants.vertical", async () => {
    seed("op-pack", { proof: true, pack: "trades_emergency" });
    expect(await run(["op-pack"])).toBe(0);
    expect((await db.tenants.getBySlug("op-pack"))?.vertical).toBe("trades_emergency");
    expect(err).toEqual([]);
  });

  it("issue #221: a record with no pack still imports, with a loud warning, and the vertical stays null", async () => {
    seed("op-nopack", { proof: true, pack: null });
    expect(await run(["op-nopack"])).toBe(0);
    expect(out).toEqual(["imported        op-nopack"]);
    expect(err[0]).toBe("WARNING: op-nopack records no industry pack (no vertical.json or plan.json).");
    expect(err[1]).toContain("photo link will be refused (no_pack)");
    expect((await db.tenants.getBySlug("op-nopack"))?.vertical).toBeNull();
  });

  it("issue #221: a pack that is not one of ours is not written", async () => {
    seed("op-badpack", { proof: true, pack: "roofing" });
    expect(await run(["op-badpack"])).toBe(0);
    expect((await db.tenants.getBySlug("op-badpack"))?.vertical).toBeNull();
    expect(err.join("\n")).toContain("records no industry pack");
  });

  it("refuses only the proofless slug in a mixed run and imports the rest", async () => {
    seed("op-proofed1", { proof: true });
    seed("op-noproof1");
    expect(await run(["op-proofed1", "op-noproof1"])).toBe(1);
    expect(out[0]).toBe("imported        op-proofed1");
    expect(out[1]).toMatch(/^refused\s+op-noproof1/);
    expect(db.counts().tenants).toBe(1);
  });
});
