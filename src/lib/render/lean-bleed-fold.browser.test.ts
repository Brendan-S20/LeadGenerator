import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readySamples, SAMPLE_SHOT_AT } from "@/app/control/samples/_lib/build";

/**
 * docs/05 7.0: a hero with no photo keeps its call button on the first screen.
 * The bleed direction's sample contact page had it 880px down an 844px screen.
 */
const PAGE = readySamples(undefined, SAMPLE_SHOT_AT).find((s) => s.slug === "cobbanridge-roofing")!.pages["/contact"] as string;

let browser: Browser;
beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
});
afterAll(async () => {
  await browser?.close();
});

describe("lean bleed hero on a phone", () => {
  it("sets the copy first, the plate right under it, and the call button on the first screen", async () => {
    expect(PAGE).toContain('class="hero bleed lean"');
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(PAGE);
    const m = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      return { plate: box(".hero .visual").top, copy: box(".hero .hero-copy").bottom, call: box('.hero a[href^="tel:"]').bottom };
    });
    expect(m.plate).toBeGreaterThanOrEqual(m.copy - 1);
    expect(m.plate - m.copy).toBeLessThan(2);
    expect(m.call).toBeLessThanOrEqual(844);
    await page.close();
  });
});
