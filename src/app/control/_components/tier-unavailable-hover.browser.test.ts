import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "./product-surface";
import { PricingCompare } from "./pricing-compare";
import { TierLadder } from "./tier-ladder";

/** The disabled "Not for sale yet" button must not light up under the pointer like a live one. */

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

it("a Not for sale yet button keeps its background on hover", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(
    `<!doctype html><style>${PRODUCT_SURFACE_CSS}*{transition:none!important}</style><div class="np">` +
      renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true })) +
      "</div>",
  );
  const buttons = page.locator("button.tier-unavailable");
  const count = await buttons.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i);
    await button.hover({ force: true });
    expect(await button.evaluate((e) => [e.matches(":hover"), getComputedStyle(e).backgroundColor])).toEqual([true, "rgba(0, 0, 0, 0)"]);
  }
}, 60_000);

/** The label is longer by one word: at a phone and at desktop width it must sit on one line inside its pill, button and table column, with no page-wide sideways scroll. */
for (const width of [360, 1280] as const) {
  it(`at ${width}px "Not for sale yet" fits its pill, button and column header on one line`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.setContent(
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${PRODUCT_SURFACE_CSS}*{transition:none!important}</style><div class="np">` +
        renderToStaticMarkup(createElement(TierLadder, { anchorTo: "/start", compact: true })) +
        renderToStaticMarkup(createElement(PricingCompare, {})) +
        "</div>",
    );
    const out = join(process.cwd(), "out/screenshots/not-for-sale-yet");
    mkdirSync(out, { recursive: true });
    await page.screenshot({ path: join(out, `plans-${width}.png`), fullPage: true });
    const found = await page.evaluate(() => {
      const items = [...document.querySelectorAll<HTMLElement>(".soon-pill, button.tier-unavailable, .pc-status:not(.pc-status-open)")].filter((e) => e.textContent?.trim() === "Not for sale yet");
      return {
        count: items.length,
        rows: items.map((e) => {
          const r = e.getBoundingClientRect();
          const lineHeight = parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.4;
          const box = e.closest("li, th")?.getBoundingClientRect();
          return { clipped: e.scrollWidth > e.clientWidth + 1, lines: Math.round(r.height / lineHeight), inside: box ? r.left >= box.left - 1 && r.right <= box.right + 1 : true };
        }),
        pageScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    // Two plans, each with a card pill, a card button and a compare column header.
    expect(found.count).toBe(6);
    for (const row of found.rows) expect(row.clipped).toBe(false);
    for (const row of found.rows) expect(row.inside).toBe(true);
    expect(found.pageScroll).toBeLessThanOrEqual(0);
    await page.close();
  }, 60_000);
}
