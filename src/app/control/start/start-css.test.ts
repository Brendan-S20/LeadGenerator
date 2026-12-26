import { describe, expect, it } from "vitest";
import { START_CSS } from "./start-css";

/**
 * Issue #452: WebKit's native menu list drops .np-input's padding and
 * min-height, so Safari drew /start's dropdowns 23px tall beside 48px fields.
 */
describe("START_CSS dropdowns (issue #452)", () => {
  const rule = START_CSS.match(/(?:^|})select\.np-input\.st-select\{([^}]*)\}/)?.[1] ?? "";

  it("turns off the native appearance so the 48px .np-input size applies in WebKit", () => {
    expect(rule).toContain("-webkit-appearance:none");
    expect(rule).toContain("appearance:none");
  });

  it("draws its own chevron in --np-ink and leaves room for it", () => {
    expect(rule).toMatch(/background-image:url\("data:image\/svg\+xml,[^"]*stroke='%23122019'/);
    expect(rule).toContain("background-repeat:no-repeat");
    expect(rule).toContain("padding-right:44px");
  });

  it("keeps the native control under forced colours, where a drawn chevron would vanish", () => {
    expect(START_CSS).toMatch(
      /@media \(forced-colors:active\)\{select\.np-input\.st-select\{[^}]*appearance:auto[^}]*background-image:none/,
    );
  });
});

describe("START_CSS field jumps", () => {
  it("leaves room for the label and help above a field the page scrolls to", () => {
    // Label plus help is up to 102px at 390 and 124px at 320. With the root's
    // 80px padding, 134px or more keeps it below the 65px header at both, with
    // room for one more wrapped line.
    const margin = START_CSS.match(/\.st-field \.np-input,\.st-radios input\{scroll-margin-top:(\d+)px\}/)?.[1];
    expect(Number(margin)).toBeGreaterThanOrEqual(134);
  });
});
