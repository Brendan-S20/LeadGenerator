import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TradePage } from "./_components/trade-page";
import { TRADE_PAGES, type TradeSlug } from "./_components/trade-pages-copy";

/**
 * Forced colours (Windows high contrast) paint every fill in the system
 * background, so the "Get your site started" button, drawn by its fill alone,
 * became bare text on the three trade pages. Issue #888, the same fault as #712.
 */

let browser: Browser;

beforeAll(async () => {
  const path = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(path) ? { executablePath: path } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

async function readButton(slug: TradeSlug, forcedColors: "active" | "none", focus = false, at = 0) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, forcedColors });
  try {
    const page = await context.newPage();
    await page.setContent(`<!doctype html><html lang="en"><body>${renderToStaticMarkup(createElement(TradePage, { slug }))}</body></html>`);
    const all = page.locator(".trade-cta");
    // One under the H1, one at the foot of the page.
    expect(await all.count()).toBe(2);
    const cta = all.nth(at);
    if (focus) {
      await page.keyboard.press("Tab");
      await cta.focus();
    }
    return await cta.evaluate((el) => {
      const s = getComputedStyle(el);
      const { width, height } = el.getBoundingClientRect();
      return { style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset, box: [width, height] };
    });
  } finally {
    await context.close();
  }
}

describe("trade page button in forced colours", () => {
  for (const slug of Object.keys(TRADE_PAGES) as TradeSlug[]) {
    it(`${slug}: keeps an edge, at the same size, and only in forced colours`, async () => {
      const plain = await readButton(slug, "none");
      const forced = await readButton(slug, "active");
      expect(plain.style).toBe("none");
      expect(forced).toMatchObject({ style: "solid", width: "2px", offset: "-2px" });
      expect(forced.box).toEqual(plain.box);
      expect(await readButton(slug, "active", false, 1)).toMatchObject({ style: "solid", width: "2px", offset: "-2px" });
    });
  }

  it("leaves the keyboard focus ring as it was", async () => {
    expect(await readButton("plumbers", "active", true)).toMatchObject({ style: "solid", width: "3px", offset: "3px" });
  });
});
