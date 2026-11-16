import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_TABS, renderPortalDocument } from "./portal-fixture";

/**
 * Issue #172, the viewport rule: at 390 and 1440 every portal tab, for a TEST
 * subscriber with items pending and one with nothing pending, scrolls nowhere
 * sideways, shows all six tabs on screen with the current one marked, and
 * keeps its main action inside the viewport width. Needs a Chromium:
 * Playwright's own or CHROMIUM_PATH; with neither it fails, it does not skip.
 */

const OUT = join(process.cwd(), "out/screenshots/portal-spec");

async function launch(): Promise<Browser> {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  try {
    return existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  } catch (err) {
    throw new Error(`The portal viewport spec needs Chromium. Run \`npx playwright install chromium\` or set CHROMIUM_PATH. ${String(err)}`);
  }
}

let browser: Browser;
let page: Page;
const KINDS = ["pending", "clear"] as const;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  for (const kind of KINDS) for (const tab of ALL_TABS) writeFileSync(join(OUT, `${kind}-${tab}.html`), renderPortalDocument(kind, tab), "utf8");
  browser = await launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.each([390, 1440])("the portal at %i", (width) => {
  it("scrolls nowhere sideways on any tab, with and without items", async () => {
    await page.setViewportSize({ width, height: 900 });
    for (const kind of KINDS) {
      for (const tab of ALL_TABS) {
        await page.goto(`file://${join(OUT, `${kind}-${tab}.html`)}`, { waitUntil: "load" });
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrollWidth, `${kind} ${tab}`).toBeLessThanOrEqual(width);
      }
    }
  });

  it("shows all six tabs inside the viewport, the current one marked", async () => {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of ALL_TABS) {
      await page.goto(`file://${join(OUT, `pending-${tab}.html`)}`, { waitUntil: "load" });
      const boxes = await page.$$eval(".portal-nav a", (links) =>
        links.map((a) => {
          const r = a.getBoundingClientRect();
          return { id: a.getAttribute("data-tab"), left: r.left, right: r.right, top: r.top, current: a.getAttribute("aria-current") };
        }),
      );
      expect(boxes.map((b) => b.id)).toEqual(ALL_TABS);
      for (const b of boxes) {
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(width);
        expect(b.top).toBeLessThan(400);
      }
      expect(boxes.filter((b) => b.current === "page").map((b) => b.id)).toEqual([tab]);
    }
  });

  it("keeps each tab's main action inside the viewport width", async () => {
    await page.setViewportSize({ width, height: 900 });
    const main: Record<string, string> = {
      overview: "[data-waiting] a",
      site: ".publish-form button",
      requests: ".change-form button",
      plan: ".cancel-btn",
      help: "[data-link=export-mail]",
    };
    for (const [tab, selector] of Object.entries(main)) {
      await page.goto(`file://${join(OUT, `pending-${tab}.html`)}`, { waitUntil: "load" });
      const box = await page.$eval(selector, (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      });
      expect(box.left, tab).toBeGreaterThanOrEqual(0);
      expect(box.right, tab).toBeLessThanOrEqual(width);
    }
  });
});
