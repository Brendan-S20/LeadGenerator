import { describe, expect, it } from "vitest";
import { readySamples, SAMPLE_SHOT_AT } from "@/app/control/samples/_lib/build";

/**
 * Issue #704: with wider text spacing (WCAG 1.4.12) the phone header cut the
 * business name mid word. On a phone the brand keeps room for its longest word
 * and the call button wraps under it.
 */
const NOT_STACKED = String.raw`body:not\(\[data-header="stacked"\]\) `;
const RULES = [
  String.raw`\.hbar\{display:flex;flex-wrap:wrap\}`,
  String.raw`\.brand\{flex:1 1 auto;width:min-content;min-width:0;max-width:100%\}`,
  String.raw`\.hcall\{margin-left:auto\}`,
  String.raw`nav\{order:1;flex:0 0 100%\}`,
].map((r) => NOT_STACKED + r);
const PHONE_HEADER = new RegExp(
  String.raw`@media \(max-width:759px\)\{\s*` +
    [...RULES, String.raw`\.bname\{overflow-wrap:break-word;-webkit-line-clamp:4;max-width:100%\}`, String.raw`\.bsub\{white-space:normal;overflow-wrap:break-word;max-width:100%\}[^@]*?`].join(String.raw`\s*`) +
    String.raw`\s*\}`,
);

describe("#704: the header name is not cut under wider text spacing", () => {
  const samples = readySamples(undefined, SAMPLE_SHOT_AT);

  it("every sample page carries the phone header rules after the base rules", () => {
    let pages = 0;
    for (const s of samples) {
      for (const [path, html] of Object.entries(s.pages)) {
        const at = html.search(PHONE_HEADER);
        expect(at, `${s.slug}${path}`).toBeGreaterThan(html.indexOf(".bsub{font-size:10px"));
        pages++;
      }
    }
    expect(pages).toBeGreaterThanOrEqual(15);
  });
});
