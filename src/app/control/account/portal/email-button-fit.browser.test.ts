import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTACT_INBOX } from "../../_components/launch-flags";
import { renderPortalDocument } from "./portal-fixture";

/**
 * The support address is a button and also sits in a sentence. At 320 px the button and its
 * paragraph overhung their card by 8.6 px on the Help and Photos tabs. At 320, 375 and 414 the
 * address must stay whole (not wrapped, not clipped), inside its card, and no shorter than it is today (44 px: `.portal-btn` sets the min-height after `.np-btn`'s 48).
 */

const OUT = join(process.cwd(), "out/screenshots/portal-email-button");
const WIDTHS = [320, 375, 414] as const;
const TABS = ["help", "photos"] as const;

let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  for (const tab of TABS) writeFileSync(join(OUT, `${tab}.html`), renderPortalDocument("pending", tab), "utf8");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.each(WIDTHS)("the support address button at %i px", (width) => {
  it.each(TABS)("stays whole, tall enough and inside its card on the %s tab", async (tab) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${tab}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${tab}-${width}.png`), fullPage: true });
    // An empty or malformed constant must not let an empty button match below.
    expect(CONTACT_INBOX, "the inbox constant is an address").toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    const found = await page.evaluate((inbox) => {
      const buttons = Array.from(document.querySelectorAll<HTMLAnchorElement>("a.portal-btn")).filter((a) => a.getAttribute("href")?.startsWith(`mailto:${inbox}`) && (a.textContent ?? "").trim() === inbox);
      return buttons.map((a) => {
        const card = a.closest(".portal-card")!.getBoundingClientRect();
        const b = a.getBoundingClientRect();
        const p = a.parentElement!.querySelector("p")!;
        const pr = (() => {
          const range = document.createRange();
          range.selectNodeContents(p);
          return range.getBoundingClientRect();
        })();
        const lines = Math.round(b.height / parseFloat(getComputedStyle(a).lineHeight));
        return {
          buttonOver: Math.round((b.right - card.right) * 10) / 10,
          paragraphOver: Math.round((pr.right - card.right) * 10) / 10,
          height: Math.round(b.height * 10) / 10,
          lines,
          clipped: a.scrollWidth > a.clientWidth + 1,
          docOver: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
    }, CONTACT_INBOX);
    expect(found.length, "the support address button is on the page").toBe(1);
    const f = found[0]!;
    expect(f.buttonOver, "button past its card (px)").toBeLessThanOrEqual(0.5);
    expect(f.paragraphOver, "paragraph past its card (px)").toBeLessThanOrEqual(0.5);
    expect(f.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(f.height, "tap height").toBeGreaterThanOrEqual(44);
    expect(f.clipped, "address clipped").toBe(false);
  });
});
