/**
 * The public opt-in screenshot for the B5 campaign (issue #12 follow-up 6).
 * /account is behind sign-in, so the carrier reviewer cannot see the opt-in;
 * this renders the REAL `OwnerAlertsSection`, off state, inside the account
 * page's real header and CSS, over fictional data only (Alder Creek Plumbing,
 * an .example address, no number entered). No server, no network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json --require ./scripts/asset-stub.cjs scripts/screenshot-owner-optin.tsx
 *
 * Writes the public image `OWNER_OPT_IN_SCREENSHOT_FILE` (1280 wide, cropped
 * to the page's content) and .helm/screenshots/issue-12-b5-optin/<width>.png
 * at 390 and 1280. Exits nonzero if a page scrolls sideways or the rendered
 * checkbox text is not `OWNER_OPT_IN_CHECKBOX_TEXT`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { ACCOUNT_CSS } from "@/app/control/account/view";
import { OwnerAlertsSection } from "@/app/control/account/owner-alerts";
import { OWNER_OPT_IN_CHECKBOX_TEXT, ownerOptInStatement } from "@/app/_lib/growth-sms/copy";

/** The public image this script writes, and the fictional business on it. */
const OWNER_OPT_IN_SCREENSHOT_FILE = "public/marketing/sms/owner-alerts-opt-in.png";
const SAMPLE = { business: "Alder Creek Plumbing" } as const;

const SHOTS = ".helm/screenshots/issue-12-b5-optin";
const HTML = join("out", "screenshots", "issue-12-b5-optin.html");
mkdirSync(SHOTS, { recursive: true });
mkdirSync(dirname(HTML), { recursive: true });
mkdirSync(dirname(OWNER_OPT_IN_SCREENSHOT_FILE), { recursive: true });
const noop = async () => {};

const section = renderToStaticMarkup(
  <OwnerAlertsSection
    view={{ kind: "ready", setting: null, statement: ownerOptInStatement(), platformReady: true, growthNumber: null }}
    timeZone="America/Detroit"
    onAction={noop}
    offAction={noop}
    numberAction={noop}
  />,
);
const body = renderToStaticMarkup(
  <main className="account np-container-narrow">
    <style>{ACCOUNT_CSS}</style>
    <header>
      <a href="/" className="np-eyebrow">
        CustomerReady
      </a>
      <h1 className="np-h1">{SAMPLE.business}</h1>
      <div className="signed-in">
        <p className="np-small signed-in-as">Signed in as owner@aldercreek.example</p>
      </div>
    </header>
    <div id="alerts-slot" />
  </main>,
).replace('<div id="alerts-slot"></div>', section);

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Text alerts opt-in</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${body}</body></html>`;
writeFileSync(HTML, html, "utf8");

async function main(): Promise<void> {
  const browser = await chromium.launch();
  let failed = false;
  for (const width of [390, 1280] as const) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
    await page.goto(`file://${join(process.cwd(), HTML)}`, { waitUntil: "load" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    const shown = await page.evaluate(() => {
      const label = document.querySelector(".alerts-agree span")?.textContent ?? "";
      const links = document.querySelector(".alerts-links")?.textContent ?? "";
      return `${label} ${links}`.replace(/\s+/g, " ").trim();
    });
    if (overflow) {
      console.error(`${width}: scrolls sideways`);
      failed = true;
    }
    if (shown !== OWNER_OPT_IN_CHECKBOX_TEXT) {
      console.error(`${width}: rendered checkbox text differs:\n${shown}`);
      failed = true;
    }
    await page.screenshot({ path: join(SHOTS, `${width}.png`), fullPage: true });
    if (width === 1280) {
      const main = page.locator("main.account");
      await main.screenshot({ path: OWNER_OPT_IN_SCREENSHOT_FILE });
    }
    await page.close();
    console.log(`${width}: ok`);
  }
  await browser.close();
  if (failed) process.exit(1);
  console.log(`wrote ${OWNER_OPT_IN_SCREENSHOT_FILE} and ${SHOTS}/{390,1280}.png`);
}

void main();
