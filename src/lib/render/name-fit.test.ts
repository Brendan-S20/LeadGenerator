import { describe, expect, it } from "vitest";
import { readySamples, SAMPLE_SHOT_AT } from "@/app/control/samples/_lib/build";

/**
 * Issue #384: on a 320px phone the sticky header clipped one long word of the
 * business name mid word (HALVERNOO, Cobbanridg). Below 360px the name and the
 * call button now give up a little room so the longest word fits.
 */
const NARROW =
  /@media \(max-width:359px\)\{\s*\.bname\{font-size:14px\}\s*\.hcall\{font-size:13px;padding:10px 9px\}\s*\}/;

describe("#384: the header name fits on a 320px phone", () => {
  const samples = readySamples(undefined, SAMPLE_SHOT_AT);

  it("every sample page carries the narrow-phone header rule once", () => {
    let pages = 0;
    for (const s of samples) {
      for (const [path, html] of Object.entries(s.pages)) {
        expect(html.match(new RegExp(NARROW.source, "g"))?.length, `${s.slug}${path}`).toBe(1);
        pages++;
      }
    }
    expect(pages).toBeGreaterThanOrEqual(15);
  });

  it("the narrow rule comes after the base header rules it overrides", () => {
    const html = Object.values(samples[0]?.pages ?? {})[0] ?? "";
    const base = html.indexOf(".hcall{justify-self:end");
    const narrow = html.search(NARROW);
    expect(base).toBeGreaterThan(-1);
    expect(narrow).toBeGreaterThan(base);
  });
});
