import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PricingCompare } from "./pricing-compare";

/**
 * Issue #726: with wider text spacing (WCAG 1.4.12) "Foundation", the prices and
 * "business days" spilled out of their columns on phones, because a fixed table
 * cannot widen a column to fit its words.
 */

const SPACING = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}";

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

describe("compare table under wider text spacing (#726)", () => {
  for (const width of [320, 340, 360, 375, 390, 414] as const) {
    it(`keeps every word inside its cell at ${width}px`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await context.newPage();
      await page.setContent(
        `<!doctype html><style>body{margin:0;padding:0 20px;font-family:sans-serif}${SPACING}</style>` +
          renderToStaticMarkup(createElement(PricingCompare)),
      );
      const found = await page.evaluate(() => {
        const out: string[] = [];
        for (const cell of document.querySelectorAll(".pc-table th,.pc-table td")) {
          const box = cell.getBoundingClientRect();
          const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
          let node: Node | null;
          while ((node = walker.nextNode())) {
            if (node.parentElement!.closest(".pc-sr")) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const r of range.getClientRects()) {
              if (Math.max(r.right - box.right, box.left - r.left) > 0.5) out.push(node.textContent!.trim());
            }
          }
        }
        const scroll = document.querySelector(".pc-scroll")!;
        if (scroll.scrollWidth > scroll.clientWidth) out.push(`table ${scroll.scrollWidth} > ${scroll.clientWidth}`);
        return out;
      });
      expect(found).toEqual([]);
      await context.close();
    }, 60_000);
  }
});
