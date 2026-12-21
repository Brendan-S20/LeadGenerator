import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { generateSite } from "@/lib/pipeline/run";
import { renderSite } from "@/lib/render/html";
import { ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { serveWithOpenNow } from "@/app/_lib/town-pages/open-now";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";

/**
 * Issue #487: the per-trade town page, rendered and looked at. At 390 and 1280
 * the title and heading carry the trade, the near-me section is on the page,
 * nothing scrolls sideways, the Call bar is there with no Text button, and
 * nothing loads from another host.
 */
const SIZES = [390, 1280] as const;
const PATH = "/areas/harper-woods";
let browser: Browser;
let html = "";

beforeAll(async () => {
  useFixtureModels();
  const facts = BusinessFacts.parse({ ...vandenbergFacts(), townEvidence: [townEntry("Harper Woods")] });
  const proof = ownerSuppliedProof();
  const result = await generateSite(facts, { proof, surface: "publish", tier: "growth" });
  html = renderSite({ facts, plan: result.plan, pages: result.pages, activePath: PATH, siteUrl: "https://vandenberg-roofing.customerready.app", proof });
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 90_000);
afterAll(async () => {
  await browser?.close();
}, 30_000);

describe.skipIf(!existsSync(chromium.executablePath()) && !existsSync("/opt/pw-browsers/chromium"))("the per-trade town page in Chromium", () => {
  it.each(SIZES)("at %i px: trade heading, near-me section, no sideways scroll, Call bar, no third-party file", async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 600, isMobile: width < 600 });
    try {
      const requested: string[] = [];
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (!url.startsWith("data:") && !url.startsWith("about:")) requested.push(url);
        return route.abort();
      });
      await page.setContent(html, { waitUntil: "domcontentloaded" });
      expect(await page.title()).toMatch(/^Roofer in Harper Woods \| /);
      expect((await page.locator("h1").first().innerText()).toLowerCase()).toBe("roofer in harper woods");
      const near = page.getByRole("heading", { name: /^Roofer near me\? / });
      await near.scrollIntoViewIfNeeded();
      expect(await near.isVisible()).toBe(true);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const bar = await page.evaluate(() => {
        const el = document.querySelector(".callbar");
        return el ? { call: !!el.querySelector('a[href^="tel:"]'), sms: !!el.querySelector('a[href^="sms:"]') } : null;
      });
      expect(bar).toEqual({ call: true, sms: false });
      expect(requested).toEqual([]);
      mkdirSync("out/screenshots/town-page", { recursive: true });
      writeFileSync(`out/screenshots/town-page/town-${width}.html`, html);
      await page.screenshot({ path: `out/screenshots/town-page/town-${width}.png`, fullPage: true });
    } finally {
      await page.close();
    }
  });

  /* The page here is the roofing fixture with its near-me sentence reworded as an auto shop's would be: the layout of the extra sentence is what is looked at. */
  it.each(SIZES)("at %i px: the open-now sentence sits in the near-me paragraph and the page still fits", async (width) => {
    const auto = html.replace(/is a roofing company in Harper Woods\./, "is an auto repair shop in Harper Woods.");
    const shop = BusinessFacts.parse({ ...vandenbergFacts(), region: "MI", postalCode: "48236", hours: { mon: "8:00-17:00" } });
    const served = await serveWithOpenNow(auto, "x", PATH, new Date("2026-12-21T10:30:00-05:00"), async () => shop);
    expect(served).not.toBe(auto);
    const closed = await serveWithOpenNow(auto, "x", PATH, new Date("2026-12-21T20:00:00-05:00"), async () => shop);
    expect(closed).toBe(auto);
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 600, isMobile: width < 600 });
    try {
      await page.route("**/*", (route) => (route.request().url().startsWith("data:") ? route.continue() : route.abort()));
      await page.setContent(served, { waitUntil: "domcontentloaded" });
      const para = page.locator("p", { hasText: "Open now until 5 pm." });
      await para.scrollIntoViewIfNeeded();
      expect(await para.innerText()).toBe("Vandenberg Roofing is an auto repair shop in Harper Woods. Call us to set up a visit. Open now until 5 pm.");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      mkdirSync("out/screenshots/town-page", { recursive: true });
      await para.screenshot({ path: `out/screenshots/town-page/open-now-${width}.png` });
    } finally {
      await page.close();
    }
  });
});
