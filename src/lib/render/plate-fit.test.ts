import { describe, expect, it } from "vitest";
import { readySamples, SAMPLE_SHOT_AT } from "@/app/control/samples/_lib/build";
import { tpCap } from "./html";

/**
 * Issue #398: from 760 up the type plate sits in a hero column, but its word
 * was sized off the viewport, so 88px "Plumbing" broke mid-letter at 768
 * ("Plumb|ing") and "Heating" at 1024 ("Heatin|g"). The word is now capped by
 * the plate's own width (cqi). Phones keep their vw size.
 *
 * Widest words in em at letter-spacing -.035em, measured in Chromium with the
 * vendored faces: 8 letters (the plain size, "Plumbing", "Painting") and 13
 * letters (the mid size, "Waterproofing").
 */
const WIDEST = {
  uppercase: { word: 5.44, mid: 8.91 }, // Archivo 800 (ironwood)
  none: { word: 4.45, mid: 6.7 }, // Archivo 800 (marquee); the other faces set narrower
} as const;

describe("#398: the plate word fits its plate from 760 up", () => {
  it("each cap leaves the widest word of its class on one line", () => {
    for (const transform of ["uppercase", "none"] as const) {
      const cap = tpCap({ font: { headingTransform: transform } });
      expect(cap.word * WIDEST[transform].word, transform).toBeLessThan(100);
      expect(cap.mid * WIDEST[transform].mid, transform).toBeLessThan(100);
    }
  });

  it("every sample contact page caps the word by the plate, only from 760 up", () => {
    let plates = 0;
    for (const s of readySamples(undefined, SAMPLE_SHOT_AT)) {
      for (const [path, html] of Object.entries(s.pages)) {
        if (!html.includes('class="visual tplate"')) continue;
        plates++;
        const at760 = html.slice(html.indexOf("@media (min-width:760px){\n  .hero.split .visual.tplate"));
        const block = at760.slice(0, at760.indexOf("\n}"));
        expect(block, `${s.slug}${path}`).toContain(".visual.tplate{container-type:inline-size}");
        expect(block, `${s.slug}${path}`).toMatch(/\.tp-word\{font-size:min\(88px, [\d.]+cqi\)\}/);
        expect(block, `${s.slug}${path}`).toMatch(/\.tp-word\.mid\{font-size:min\(68px, [\d.]+cqi\)\}/);
        // The phone size stays the viewport clamp.
        expect(html, `${s.slug}${path}`).toContain(".tp-word{font-family:");
        expect(html, `${s.slug}${path}`).toContain("font-size:clamp(40px, 12vw, 88px)");
      }
    }
    expect(plates).toBeGreaterThanOrEqual(3);
  });
});
