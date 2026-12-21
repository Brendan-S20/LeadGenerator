import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TOWN_PATH, autoRepairFacts, detroit, request, seedAutoRepair, setClock, setupDirs, teardownDirs } from "@/app/site/[[...path]]/auto-repair-e2e.testing";

vi.mock("@/app/_lib/domains/serving", () => ({ customDomainStillServes: async () => "serve" }));
vi.mock("@/app/_lib/ops/domains", () => ({ tenantDomainForOps: async () => null, listTenantDomains: async () => null }));

/**
 * Issue #487: the served auto repair town page, with the open now line on it,
 * in Chromium at a phone (390) and a desktop (1280) width. The page is the
 * route's own answer for a published, approved made-up tenant. Per width: no
 * sideways scroll, nothing asked of another host (the page loads under a
 * request guard that fails on any non-local request), and the line, the H1 and
 * the Call bar are on screen. Screenshots go to out/screenshots/auto-repair-town.
 */

const SHOP = "dunmore-auto-repair";
const OUT = join(process.cwd(), "out/screenshots/auto-repair-town");
const WIDTHS = [390, 1280] as const;
let dir: string;
let html: string;
let browser: Browser;

beforeAll(async () => {
  dir = setupDirs();
  await seedAutoRepair(SHOP, autoRepairFacts());
  setClock(detroit("10:30"));
  html = await (await request(SHOP, TOWN_PATH)).text();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "town.html"), html, "utf8");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  teardownDirs(dir);
});

describe("the served auto repair town page in Chromium", () => {
  for (const width of WIDTHS) {
    it(`at ${width}px: no sideways scroll, no request to another host, the line and a Call link show`, async () => {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const foreign: string[] = [];
      const own: string[] = [];
      await page.route("**/*", async (route) => {
        const url = route.request().url();
        if (url.startsWith("data:") || url.startsWith("about:")) return route.continue();
        // The shop's own host is answered by the route itself; anything else is a request to another host.
        const u = new URL(url);
        if (u.host === `${SHOP}.customerready.app`) {
          own.push(u.pathname);
          const res = await request(SHOP, u.pathname + u.search);
          return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: Buffer.from(await res.arrayBuffer()) });
        }
        foreign.push(url);
        return route.abort();
      });
      await page.goto(`http://${SHOP}.customerready.app${TOWN_PATH}`, { waitUntil: "load" });
      await page.screenshot({ path: join(OUT, `town-${width}.png`), fullPage: true });
      const m = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        h1: document.querySelector("h1")?.textContent?.trim(),
        near: [...document.querySelectorAll("p")].find((p) => /Open now until/.test(p.textContent ?? ""))?.textContent,
        call: (document.querySelector<HTMLAnchorElement>(".callbar a[href^='tel:']")?.getBoundingClientRect().height ?? 0),
        headerCall: [...document.querySelectorAll<HTMLAnchorElement>("header a[href^='tel:']")].some((a) => a.getBoundingClientRect().height > 0),
      }));
      expect(m.scrollW).toBeLessThanOrEqual(m.clientW);
      expect(foreign).toEqual([]);
      expect(own.every((p) => p === TOWN_PATH || p.startsWith("/_"))).toBe(true);
      expect(m.h1).toBe("Auto repair in Allen Park");
      expect(m.near).toMatch(/is an auto repair shop in Allen Park\. Call us to set up a visit\. Open now until 6 pm\.$/);
      // Phone: the scroll-following Call bar. Desktop: the bar is not drawn and the header number is.
      if (width < 760) expect(m.call).toBeGreaterThan(0);
      else expect(m.headerCall).toBe(true);
      await ctx.close();
    }, 60_000);
  }
});
