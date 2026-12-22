/**
 * /account before and after publishing (issue #41), at 390, 820, 1024 and
 * 1440: every portal tab for the two invented TEST subscribers in
 * `portal-fixture.tsx` ("pending" has not published, "clear" is live). No
 * server, store or network. Exits nonzero if a page scrolls sideways.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json --require ./scripts/asset-stub.cjs scripts/screenshot-account.tsx
 *
 * Writes out/screenshots/account/<before|after>-<tab>-<width>.png.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ALL_TABS, renderPortalDocument } from "@/app/control/account/portal/portal-fixture";

const OUT = join(process.cwd(), "out/screenshots/account");
const WIDTHS = [390, 820, 1024, 1440] as const;
const KINDS = [["before", "pending"], ["after", "clear"]] as const;

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const logo = pathToFileURL(join(process.cwd(), "public/brand/customerready-lockup.webp")).href;
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  for (const [name, kind] of KINDS) {
    for (const tab of ALL_TABS) {
      const file = join(OUT, `${name}-${tab}.html`);
      writeFileSync(file, renderPortalDocument(kind, tab, logo), "utf8");
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(pathToFileURL(file).href, { waitUntil: "load" });
        await page.screenshot({ path: join(OUT, `${name}-${tab}-${width}.png`), fullPage: true });
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        const broken = await page.evaluate(() => [...document.images].filter((i) => i.naturalWidth === 0).length);
        console.log(`${name} ${tab} ${width}: scrollWidth=${scrollWidth} brokenImages=${broken}`);
        if (scrollWidth > width || broken > 0) process.exitCode = 1;
      }
    }
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
