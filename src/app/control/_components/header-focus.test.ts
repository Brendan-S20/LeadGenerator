import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { START_CSS } from "../start/start-css";
import { SITE_CHROME_CSS } from "./site-chrome";

/** Issue #696: a focused control under the sticky header counts as out of view. */

const LANDING = readFileSync(join(process.cwd(), "src/app/control/_components/landing.tsx"), "utf8");

describe("the sticky header never hides keyboard focus", () => {
  it("pads the scrollport by the header's height on every page with the header", () => {
    expect(SITE_CHROME_CSS).toContain(":root{scroll-padding-top:80px}");
  });

  it("adds no second header-sized margin that would double the gap on a jump", () => {
    // /start's one exception is not for the header: it is room for the label
    // and help that sit above a field, which the scroll padding cannot know.
    const start = START_CSS.replace(/\.st-field \.np-input,\.st-radios input\{scroll-margin-top:\d+px\}/, "");
    for (const css of [SITE_CHROME_CSS, start, LANDING]) expect(css).not.toMatch(/scroll-margin-top:[1-9]\d+px/);
  });
});
