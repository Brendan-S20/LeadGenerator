import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderHomeDocument } from "./home-fixture";

/**
 * Issue #169, the viewport rule: at 390 and 1280 the shell and Home scroll
 * nowhere sideways, the six destinations are all on screen, and the first
 * row's action button is reachable without horizontal scrolling. Measured in
 * Chromium on the same document the screenshot script shoots, so the proof
 * and the picture cannot drift. Needs a Chromium: Playwright's own or
 * CHROMIUM_PATH. With neither it fails and says so; it does not skip (the
 * standing rule of `src/lib/render/fold.browser.test.ts`).
 */

const OUT = join(process.cwd(), "out/screenshots/ops-redesign-spec");

async function launch(): Promise<Browser> {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  try {
    return existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  } catch (err) {
    throw new Error(`The ops viewport spec needs Chromium. Run \`npx playwright install chromium\` or set CHROMIUM_PATH. ${String(err)}`);
  }
}

let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "home-items.html"), renderHomeDocument("items"), "utf8");
  writeFileSync(join(OUT, "home-empty.html"), renderHomeDocument("empty"), "utf8");
  browser = await launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

async function open(name: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
}

describe.each([390, 1280])("Home at %i", (width) => {
  it("scrolls nowhere sideways, with and without items", async () => {
    for (const name of ["home-items", "home-empty"]) {
      await open(name, width);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth, name).toBeLessThanOrEqual(width);
    }
  });

  it("shows all six destinations inside the viewport, Home marked current", async () => {
    await open("home-items", width);
    const boxes = await page.$$eval(".ops-nav a", (links) =>
      links.map((a) => {
        const r = a.getBoundingClientRect();
        return { text: a.textContent, left: r.left, right: r.right, top: r.top, current: a.getAttribute("aria-current") };
      }),
    );
    expect(boxes.map((b) => b.text)).toEqual(["Home", "Requests", "Businesses", "Work queue", "Media", "Settings"]);
    for (const b of boxes) {
      expect(b.left, b.text ?? "").toBeGreaterThanOrEqual(0);
      expect(b.right, b.text ?? "").toBeLessThanOrEqual(width);
      expect(b.top, b.text ?? "").toBeLessThan(400);
    }
    expect(boxes.filter((b) => b.current === "page").map((b) => b.text)).toEqual(["Home"]);
  });

  it("makes Sign out and every destination link at least 44 px tall", async () => {
    await open("home-items", width);
    const sizes = await page.$$eval(".ops-nav a, .ops-signout button", (els) =>
      els.map((e) => ({ text: (e.textContent ?? "").trim(), h: Math.round(e.getBoundingClientRect().height * 10) / 10 })),
    );
    expect(sizes.map((s) => s.text)).toContain("Sign out");
    expect(sizes.filter((s) => s.h < 44)).toEqual([]);
  });

  it("puts the first row's action button inside the viewport width, above the fold's reach of one scroll", async () => {
    await open("home-items", width);
    const box = await page.$eval(".ops-actions li:first-child .ops-btn-primary", (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, text: el.textContent };
    });
    expect(box.text).toBe("Open the business");
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(width);
    expect(box.top).toBeLessThan(1400);
  });

  it("reads the problem, then the overdue rows first", async () => {
    await open("home-items", width);
    const text = await page.$eval(".ops-actions li:first-child", (el) => el.textContent ?? "");
    expect(text).toContain("Harrowgate Pest Control");
    expect(text).toContain("late");
  });
});
