import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { scanText } from "@/lib/compliance/maps-content-scan";
import type { DiscoverResult } from "@/lib/schemas/discover";
import { discover, MapsContentInCrawlError } from "./discover";
import { DomainLimiter } from "./fetcher";
import { InvalidSlugError, readCandidates, writeCandidates } from "./store";
import { fakeClock, siteTransport } from "./testing";

/**
 * The store writer lands a crawl at `data/prospects/<slug>/candidates.json`.
 * Tests write to a temp root, never into the tracked `data/` directory.
 */

const root = mkdtempSync(join(tmpdir(), "northlight-discover-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function crawl(origin = "https://lakeshore-roofing.test/?utm_source=gmaps&lead=91") {
  const s = siteTransport("lakeshore-roofing", "lakeshore-roofing.test");
  return discover(origin, { transport: s.transport, resolver: s.resolver, clock: fakeClock(), limiter: new DomainLimiter() });
}

describe("writeCandidates", () => {
  it("writes candidates with per-field provenance and reads them back", async () => {
    const result = await crawl();
    const path = writeCandidates("lakeshore-roofing", result, root);
    expect(path).toBe(join(root, "lakeshore-roofing", "candidates.json"));
    const back = readCandidates("lakeshore-roofing", root);
    expect(back?.schemaVersion).toBe(1);
    expect(back?.domain).toBe("lakeshore-roofing.test");
    expect(back?.candidates).toEqual(result.candidates);
    for (const c of back?.candidates ?? []) {
      expect(c).toMatchObject({ source: "own_site" });
      expect(typeof c.sourceUrl).toBe("string");
      expect(typeof c.crawledAt).toBe("string");
    }
  });

  it("persists nothing of the pointer beyond the registered domain", async () => {
    const result = await crawl();
    const path = writeCandidates("pointer-check", result, root);
    const text = readFileSync(path, "utf8");
    expect(text).not.toContain("utm_source");
    expect(text).not.toContain("lead=91");
    const log = JSON.stringify(JSON.parse(text).log);
    expect(log).not.toContain("https://");
    expect(log).toContain('"domain":"lakeshore-roofing.test"');
  });

  it("the written file is clean under the same scan fixture-provenance runs at rest", async () => {
    const path = writeCandidates("scan-check", await crawl(), root);
    expect(scanText(readFileSync(path, "utf8"), "candidates.json")).toEqual([]);
  });

  it("refuses a hand-assembled result carrying a Maps marker, and writes nothing", async () => {
    const result = await crawl();
    const first = result.candidates[0];
    if (!first) throw new Error("fixture produced no candidates");
    const tampered: DiscoverResult = {
      ...result,
      candidates: [...result.candidates, { ...first, field: "displayName", value: "ChIJN1t0tDeuEmsRUsoyG83frY4" }],
    };
    expect(() => writeCandidates("tampered", tampered, root)).toThrow(MapsContentInCrawlError);
    expect(existsSync(join(root, "tampered", "candidates.json"))).toBe(false);
  });

  it("refuses a hand-assembled result carrying prose, and writes nothing", async () => {
    const result = await crawl();
    const first = result.candidates[0];
    if (!first) throw new Error("fixture produced no candidates");
    const tampered = {
      ...result,
      candidates: [{ ...first, field: "services", value: "We are the most trusted roofer in Michigan" }],
    } as DiscoverResult;
    expect(() => writeCandidates("prose", tampered, root)).toThrow();
    expect(existsSync(join(root, "prose", "candidates.json"))).toBe(false);
  });

  it("refuses a slug that could escape the root", async () => {
    const result = await crawl();
    for (const slug of ["../escape", "a/b", "", "UPPER", "-lead", "x".repeat(70)]) {
      expect(() => writeCandidates(slug, result, root), slug).toThrow(InvalidSlugError);
    }
  });

  it("readCandidates returns null for a slug with no crawl", () => {
    expect(readCandidates("never-crawled", root)).toBeNull();
  });
});
