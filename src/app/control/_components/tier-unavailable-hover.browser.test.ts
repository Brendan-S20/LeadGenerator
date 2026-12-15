import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "./product-surface";
import { TierLadder } from "./tier-ladder";

/** The disabled "Not for sale" button must not light up under the pointer like a live one. */

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

it("a Not for sale button keeps its background on hover", async () => {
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
