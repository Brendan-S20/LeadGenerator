import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LANDING_CSS } from "./landing";
import { PricingCompare } from "./pricing-compare";

/**
 * Issue #716: the plus and minus on the home page's question rows are background
 * gradients. Windows high contrast (forced colours) drops background images,
 * so each row was left with an empty circle.
 */

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

describe("question rows in forced colours (#716)", () => {
  const html = [
    `<style>${LANDING_CSS}</style><details class="faq-item"><summary>Question</summary><p>Answer</p></details>`,
    renderToStaticMarkup(createElement(PricingCompare)),
  ].join("");

  for (const scheme of ["light", "dark"] as const) {
    it(`draws a plus when closed and a minus when open, ${scheme}`, async () => {
      const context = await browser.newContext({ forcedColors: "active", colorScheme: scheme });
      const page = await context.newPage();
      await page.setContent(html);
      const marks = () =>
        page.evaluate(() =>
          [...document.querySelectorAll("summary")].map(
            (s) => getComputedStyle(s, "::after").backgroundImage.split("linear-gradient").length - 1,
          ),
        );
      const closed = await marks();
      expect(closed.length).toBeGreaterThan(1);
      expect(closed).toEqual(closed.map(() => 2));
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
      expect(await marks()).toEqual(closed.map(() => 1));
      await context.close();
    });
  }
});
