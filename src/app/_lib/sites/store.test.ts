import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadProspect,
  readFailure,
  readStoredSite,
  writeFailure,
  writeStoredSite,
  type StoreRoots,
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

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

let dir: string;
let roots: StoreRoots;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-store-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function seedProspect(slug: string, opts: { proof?: boolean; seed?: string } = {}): void {
  const pdir = join(roots.prospectsRoot, slug);
  mkdirSync(pdir, { recursive: true });
  copyFileSync(join(FIXTURE, "facts.json"), join(pdir, "facts.json"));
  if (opts.proof !== false) {
    copyFileSync(join(FIXTURE, "proof.json"), join(pdir, "proof.json"));
  }
  if (opts.seed) writeFileSync(join(pdir, "meta.json"), JSON.stringify({ seed: opts.seed }));
}

describe("prospect store", () => {
  it("returns null for a slug with no record", async () => {
    expect(await loadProspect("nobody", roots)).toBeNull();
  });

  it("loads facts, proof and no seed when meta.json is absent", async () => {
    seedProspect("vandenberg-roofing");
    const record = await loadProspect("vandenberg-roofing", roots);
    expect(record).not.toBeNull();
    expect(record?.facts.displayName).toBe("Vandenberg Roofing");
    expect(record?.proof?.reviews.length).toBeGreaterThan(0);
    expect(record?.seed).toBeUndefined();
  });

  it("loads with no proof when proof.json is absent", async () => {
    seedProspect("bare", { proof: false });
    const record = await loadProspect("bare", roots);
    expect(record?.proof).toBeUndefined();
  });

  it("honors a seed override in meta.json", async () => {
    seedProspect("vandenberg-roofing", { seed: "some-other-identity" });
    const record = await loadProspect("vandenberg-roofing", roots);
    expect(record?.seed).toBe("some-other-identity");
  });

  it("throws on an unparseable facts.json rather than reporting no record", async () => {
    const pdir = join(roots.prospectsRoot, "broken");
    mkdirSync(pdir, { recursive: true });
    writeFileSync(join(pdir, "facts.json"), JSON.stringify({ displayName: "Missing everything else" }));
    await expect(loadProspect("broken", roots)).rejects.toThrow();
  });
});

describe("site store", () => {
  const generation = {
    channel: "fixture-replay",
    costUsd: 0,
    ms: 3,
    startedAt: "2026-09-21T00:00:00.000Z",
    finishedAt: "2026-09-21T00:00:00.010Z",
    qa: { passed: true, metrics: { words: 100, readingGrade: 6, sections: 4 }, findings: [] },
  };

  it("reports no stored site until both pages.json and generation.json exist", async () => {
    expect(await readStoredSite("acme", roots)).toBeNull();
    mkdirSync(join(roots.sitesRoot, "acme"), { recursive: true });
    writeFileSync(join(roots.sitesRoot, "acme", "pages.json"), JSON.stringify({ "/": "<html></html>" }));
    // generation.json still missing: a write in progress, not a finished site.
    expect(await readStoredSite("acme", roots)).toBeNull();
    expect(existsSync(join(roots.sitesRoot, "acme", "pages.json"))).toBe(true);
  });

  it("round trips a stored site byte for byte", async () => {
    const pages = { "/": "<html>home</html>", "/about": "<html>about</html>" };
    await writeStoredSite("acme", { pages, generation }, roots);
    const stored = await readStoredSite("acme", roots);
    expect(stored?.pages).toEqual(pages);
    expect(stored?.generation).toEqual(generation);
  });

  it("round trips a failure record", async () => {
    expect(await readFailure("acme", roots)).toBeNull();
    const failure = { error: "boom", at: "2026-09-21T00:00:00.000Z" };
    await writeFailure("acme", failure, roots);
    expect(await readFailure("acme", roots)).toEqual(failure);
  });
});
