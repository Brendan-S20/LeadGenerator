import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLAN_EXTRAS_OFF, type PlanExtras } from "./plan-extras";
import { pricingPageHtml, type PricingPageKind } from "./plan-extras-pages";

/**
 * Issue #181, the browser side: the landing band and the /account picker in
 * Chromium at 390 and 1280. With the flags on (tests only) the add-on note,
 * the compare rows and the add-on box fit with no sideways scroll, the box is
 * a 44px tap target and starts unticked; with the flags off none of it is on
 * the page. Needs a Chromium: /opt/pw-browsers/chromium, CHROMIUM_PATH, or
 * Playwright's own. It does not skip.
 */

const ON: PlanExtras = { shop: true, social: true };
const WIDTHS = [390, 1280] as const;
let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
}, 120_000); // closing Chromium is slow on a loaded machine; the default hook timeout is 10s (#559)

async function open(kind: PricingPageKind, extras: PlanExtras, width: number) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  await page.setContent(pricingPageHtml(kind, extras), { waitUntil: "load" });
  return page;
}

describe("the pricing surfaces in Chromium", () => {
  for (const width of WIDTHS) {
    it(`flags on at ${width}: no sideways scroll, the note shows, every Choose form has an unticked 44px add-on box`, async () => {
      for (const kind of ["landing", "account"] as const) {
        const page = await open(kind, ON, width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${kind} ${width}`).toBeLessThanOrEqual(width);
        await expect(page.locator(".addon-note").innerText()).resolves.toContain("$79 a month");
        if (kind === "account") {
          const boxes = page.locator('input[name="shop_addon"]');
          expect(await boxes.count()).toBe(3);
          for (let i = 0; i < 3; i++) expect(await boxes.nth(i).isChecked()).toBe(false);
          const label = await page.locator(".addon-choice").first().boundingBox();
          expect(label?.height ?? 0).toBeGreaterThanOrEqual(44);
          await page.locator(".addon-choice").first().click();
          expect(await boxes.first().isChecked()).toBe(true);
        } else {
          await expect(page.locator("table").innerText()).resolves.toContain("Store add-on, no cut of your sales");
        }
        await page.close();
      }
    }, 60_000);

    it(`flags off at ${width}: no add-on or social markup on either surface`, async () => {
      for (const kind of ["landing", "account"] as const) {
        const page = await open(kind, PLAN_EXTRAS_OFF, width);
        expect(await page.locator('.addon-note, .addon-choice, input[name="shop_addon"]').count()).toBe(0);
        expect(await page.content()).not.toContain("$79");
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.close();
      }
    }, 60_000);
  }
});
