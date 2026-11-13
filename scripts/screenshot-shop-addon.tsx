/**
 * Visual proof for issue #181: the landing pricing band and the /account
 * plan picker with SHOP_ENABLED and SOCIAL_POSTING_LIVE off (what ships, the
 * same bytes as main) and on (tests and this script only). Renders the real
 * components with the real CSS and shoots each at 390 and 1280 with
 * Playwright. Exits nonzero if any page scrolls sideways. No network, no
 * server, no secrets, no flag set.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-shop-addon.tsx
 *
 * Writes .helm/screenshots/issue-181/<surface>-<off|on>-<width>.png.
 */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PLAN_EXTRAS_OFF } from "@/app/_lib/billing/plan-extras";
import { pricingPageHtml } from "@/app/_lib/billing/plan-extras-pages";

const SHOTS = ".helm/screenshots/issue-181";
const WIDTHS = [390, 1280] as const;
mkdirSync(SHOTS, { recursive: true });

const states = [
  { name: "landing-off", kind: "landing", extras: PLAN_EXTRAS_OFF },
  { name: "landing-on", kind: "landing", extras: { shop: true, social: true } },
  { name: "account-off", kind: "account", extras: PLAN_EXTRAS_OFF },
  { name: "account-on", kind: "account", extras: { shop: true, social: true } },
] as const;

async function main() {
  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  for (const s of states) {
    await page.setContent(pricingPageHtml(s.kind, s.extras), { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(SHOTS, `${s.name}-${width}.png`), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${s.name} ${width}: page scrollWidth=${scrollWidth}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
}

void main();
