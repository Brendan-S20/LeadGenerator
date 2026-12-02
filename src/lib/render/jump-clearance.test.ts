import { describe, expect, it } from "vitest";
import { theme as getTheme } from "@/lib/design/themes";
import { readySamples, SAMPLE_SHOT_AT } from "@/app/control/samples/_lib/build";
import { JUMP_CLEARANCE_CSS } from "./html";
import { leadFormCss } from "./lead-form";

/**
 * Issue #382: on a sample's service pages, tapping the call bar's "Prices"
 * put "What it costs" under the sticky header, because the scroll padding
 * shipped only with the quote form. Every rendered page now carries it once.
 */
describe("#382: a call bar jump lands clear of the sticky header on every page", () => {
  const samples = readySamples(undefined, SAMPLE_SHOT_AT);

  it("renders the three samples", () => {
    expect(samples.length).toBeGreaterThanOrEqual(3);
  });

  it("every sample page has the scroll padding exactly once, form or not", () => {
    let withoutForm = 0;
    for (const s of samples) {
      for (const [path, html] of Object.entries(s.pages)) {
        const where = `${s.slug}${path}`;
        expect(html.match(/html\{scroll-padding-top:128px\}/g)?.length, where).toBe(1);
        if (!html.includes('class="nl-lead"')) withoutForm++;
      }
    }
    // The bug lived on the pages with no form; make sure the test reaches them.
    expect(withoutForm).toBeGreaterThan(0);
  });

  it("uses the same clearance the quote form uses", () => {
    expect(leadFormCss(getTheme("ironwood"))).toContain(JUMP_CLEARANCE_CSS.trim());
  });
});
