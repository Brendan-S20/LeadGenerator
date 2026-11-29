import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { SampleBusinessFacts } from "@/lib/schemas/sample";
import { servedMatchesBuilt, withSampleShareImage } from "../samples/_lib/document";
import { buildSample, readySamples, SAMPLE_SHOT_AT } from "../samples/_lib/build";
import { sampleRegistry } from "../samples/_lib/registry";
import { SAMPLE_SHOTS } from "./sample-shots";

/**
 * C8 (docs/03, ruling mm1): the shots are pinned to what they show. The
 * manifest `scripts/sample-shots.ts` writes records each sample's facts
 * digest and a hash of its served home page; this re-renders and fails when
 * either changes, so a renderer, fixture or photo change cannot leave a stale
 * shot on `/samples` or the landing. The fix is to rerun the script.
 *
 * The render clock is `SAMPLE_SHOT_AT`, not the wall clock. The Halvernook
 * coupon's year is part of the home-page hash, and that year drops on
 * 1 January UTC; the coupon itself leaves after 31 January 2027. Re-rendering
 * on either of those days must still match this manifest.
 */

let captured: ReturnType<typeof readySamples> | undefined;
function samplesAtCapture(): ReturnType<typeof readySamples> {
  captured ??= readySamples(undefined, SAMPLE_SHOT_AT);
  return captured;
}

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
    const sample = samplesAtCapture().find((s) => s.slug === slug);
    expect(sample, slug).toBeDefined();
    const entry = sampleRegistry().find((e) => e.slug === slug);
    expect(factsDigest(SampleBusinessFacts.parse(entry?.facts))).toBe(MANIFEST[slug]?.factsSha256);
    const home = sample!.pages["/"] as string;
    expect(createHash("sha256").update(home).digest("hex")).toBe(MANIFEST[slug]?.homeSha256);
  });

  it("each shot names the sample's own trade and made-up name", () => {
    for (const shot of SAMPLE_SHOTS) {
      const sample = samplesAtCapture().find((s) => s.slug === shot.slug);
      expect(shot.trade).toBe(sample?.trade);
      expect(shot.name).toBe(sample?.name);
    }
  });

  it.each(SAMPLE_SHOTS.map((s) => s.slug))("%s: issue #280, the capture's served-equals-built check accepts the route's bytes and nothing else", (slug) => {
    const built = samplesAtCapture().find((s) => s.slug === slug)!.pages["/"] as string;
    const served = withSampleShareImage(built, slug);
    expect(served, "the route adds share tags the built bytes lack").not.toBe(built);
    expect(servedMatchesBuilt(served, built, slug)).toBe(true);
    expect(servedMatchesBuilt(built, built, slug)).toBe(false);
    expect(servedMatchesBuilt(served.replace("<title>", "<title>x"), built, slug)).toBe(false);
  });

  it("keeps the Halvernook home hash when the clock crosses into 2027 or the offer has ended", () => {
    const slug = "halvernook-heating-cooling";
    const pinned = samplesAtCapture().find((s) => s.slug === slug)!.pages["/"] as string;
    expect(pinned).toContain("Ends Jan 31, 2027.");
    expect(pinned).toContain("from $189");
    expect(createHash("sha256").update(pinned).digest("hex")).toBe(MANIFEST[slug]?.homeSha256);

    const entry = sampleRegistry().find((e) => e.slug === slug)!;
    const newYear = buildSample(entry, undefined, new Date("2027-01-01T00:01:00.000Z"));
    expect(newYear.status).toBe("ready");
    if (newYear.status !== "ready") return;
    const dropped = newYear.pages["/"] as string;
    expect(dropped).toContain("Ends Jan 31.");
    expect(dropped).not.toContain(", 2027");
    expect(createHash("sha256").update(dropped).digest("hex")).not.toBe(MANIFEST[slug]?.homeSha256);

    const expired = buildSample(entry, undefined, new Date("2027-02-02T17:00:00.000Z"));
    expect(expired.status).toBe("ready");
    if (expired.status !== "ready") return;
    const gone = expired.pages["/"] as string;
    expect(gone).not.toContain("coupon-end");
    expect(createHash("sha256").update(gone).digest("hex")).not.toBe(MANIFEST[slug]?.homeSha256);
  });
});
