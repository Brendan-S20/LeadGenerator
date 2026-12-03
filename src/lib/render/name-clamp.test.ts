import { describe, expect, it } from "vitest";
import { readySamples, SAMPLE_SHOT_AT } from "@/app/control/samples/_lib/build";

/**
 * Issue #388: a two line clamp on the header name hid "Cooling" from
 * "Halvernook Heating and Cooling" on phones. The name now gets three lines,
 * and four below 360px.
 */
const NARROW_CLAMP = /@media \(max-width:359px\)\{\s*\.bname\{-webkit-line-clamp:4\}\s*\}/;

describe("#388: the header name is not cut to two lines", () => {
  const samples = readySamples(undefined, SAMPLE_SHOT_AT);

  it("every sample page clamps the name at three lines, and four below 360px", () => {
    let pages = 0;
    for (const s of samples) {
      for (const [path, html] of Object.entries(s.pages)) {
        const where = `${s.slug}${path}`;
        expect(html, where).toMatch(/\.bname\{[^}]*-webkit-line-clamp:3;/);
        expect(html, where).not.toMatch(/\.bname\{[^}]*-webkit-line-clamp:2;/);
        expect(html.match(new RegExp(NARROW_CLAMP.source, "g"))?.length, where).toBe(1);
        pages++;
      }
    }
    expect(pages).toBeGreaterThanOrEqual(15);
  });

  it("the narrow clamp comes after the base name rule it overrides", () => {
    const html = Object.values(samples[0]?.pages ?? {})[0] ?? "";
    const base = html.indexOf("-webkit-line-clamp:3;");
    const narrow = html.search(NARROW_CLAMP);
    expect(base).toBeGreaterThan(-1);
    expect(narrow).toBeGreaterThan(base);
  });
});
