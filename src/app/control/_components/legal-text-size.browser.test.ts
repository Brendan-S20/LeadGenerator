import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import PrivacyPage from "../privacy/page";
import TermsPage from "../terms/page";
import { PRODUCT_SURFACE_CSS } from "./product-surface";

/** With a larger browser text size, a heading on /terms or /privacy must not end up smaller than the text under it. */

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

const PAGES = { terms: TermsPage, privacy: PrivacyPage };

describe.each(["terms", "privacy"] as const)("/%s", (name) => {
  it.each([320, 390, 1280])("headings stay larger than the text and the page fits at %ipx", async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const body = renderToStaticMarkup(createElement(PAGES[name]));
    for (const root of [16, 20, 24, 32]) {
      await page.setContent(`<!doctype html><style>html{font-size:${root}px}${PRODUCT_SURFACE_CSS}</style><div class="np">${body}</div>`);
      const got = await page.evaluate(() => {
        const size = (s: string) => [...document.querySelectorAll(`.legal ${s}`)].map((e) => parseFloat(getComputedStyle(e).fontSize));
        return {
          text: Math.max(...size("p")),
          headings: Math.min(...size("h1"), ...size("h2"), ...size("h3")),
          cells: size("td"),
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(got.text).toBe(root);
      expect(got.headings, `text size ${root}`).toBeGreaterThan(got.text);
      for (const cell of got.cells) expect(cell).toBeCloseTo((root * 15) / 16, 1);
      expect(got.sideways, `text size ${root}`).toBe(0);
    }
    await page.close();
  }, 60_000);
});
