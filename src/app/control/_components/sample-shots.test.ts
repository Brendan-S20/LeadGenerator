import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { SampleBusinessFacts } from "@/lib/schemas/sample";
import { readySamples } from "../samples/_lib/build";
import { sampleRegistry } from "../samples/_lib/registry";
import { SAMPLE_SHOTS } from "./sample-shots";

/**
 * C8 (docs/03, ruling mm1): the shots are pinned to what they show. The
 * manifest `scripts/sample-shots.ts` writes records each sample's facts
 * digest and a hash of its served home page; this re-renders and fails when
 * either changes, so a renderer, fixture or photo change cannot leave a stale
 * shot on `/samples` or the landing. The fix is to rerun the script.
 */

const MANIFEST = JSON.parse(readFileSync(join(process.cwd(), "src/app/control/_components/sample-shots.manifest.json"), "utf8")) as Record<
  string,
  { factsSha256: string; homeSha256: string }
>;

describe("C8: the sample shots match the samples", () => {
  it("the manifest covers exactly the listed shots, which are exactly the served samples", () => {
    expect(Object.keys(MANIFEST).sort()).toEqual(SAMPLE_SHOTS.map((s) => s.slug).sort());
    expect(SAMPLE_SHOTS.map((s) => s.slug).sort()).toEqual(SAMPLE_FIXTURES.map((f) => f.slug).sort());
  });

  it.each(SAMPLE_SHOTS.map((s) => s.slug))("%s: facts digest and home page hash are what the shots were taken from (rerun scripts/sample-shots.ts if not)", (slug) => {
    const sample = readySamples().find((s) => s.slug === slug);
    expect(sample, slug).toBeDefined();
    const entry = sampleRegistry().find((e) => e.slug === slug);
    expect(factsDigest(SampleBusinessFacts.parse(entry?.facts))).toBe(MANIFEST[slug]?.factsSha256);
    const home = sample!.pages["/"] as string;
    expect(createHash("sha256").update(home).digest("hex")).toBe(MANIFEST[slug]?.homeSha256);
  });

  it("each shot names the sample's own trade and made-up name", () => {
    for (const shot of SAMPLE_SHOTS) {
      const sample = readySamples().find((s) => s.slug === shot.slug);
      expect(shot.trade).toBe(sample?.trade);
      expect(shot.name).toBe(sample?.name);
    }
  });
});
