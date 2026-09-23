/**
 * Visual proof for the verifier. Renders a generated preview at phone and
 * desktop widths. Mobile first, because that is where the owner-operator and
 * their customers read everything.
 *
 *   npx tsx scripts/preview-demo.ts <fixture>
 *   node scripts/screenshot.mjs <fixture> [page]
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";

const fixture = process.argv[2] ?? "vandenberg-roofing";
const page = process.argv[3] ?? "index";
const url = `file://${process.cwd()}/out/preview/${fixture}/${page}.html`;
const outDir = `out/screenshots/${fixture}`;
mkdirSync(outDir, { recursive: true });

/**
 * Launch Chromium.
 *
 * The sandbox this was built in ships a browser at a fixed path and blocks
 * downloads; a normal machine has Playwright's own. Try the explicit path, then
 * fall back, so `npm run shots` works on a laptop without ceremony.
 */
async function launch() {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  try {
    if (existsSync(explicit)) return await chromium.launch({ executablePath: explicit });
  } catch {
    // fall through to Playwright's own browser
  }
  try {
    return await chromium.launch();
  } catch (err) {
    console.error(
      "Could not launch Chromium. Run `npx playwright install chromium`, or set CHROMIUM_PATH.",
    );
    throw err;
  }
}

const browser = await launch();

for (const [name, viewport, fullPage] of [
  ["mobile", { width: 390, height: 844 }, true],
  ["fold", { width: 390, height: 844 }, false],
  ["desktop", { width: 1280, height: 900 }, false],
]) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  await p.goto(url, { waitUntil: "load" });
  await p.screenshot({ path: `${outDir}/${page}-${name}.png`, fullPage });
  // No horizontal overflow is a measurement, not an impression, and it is
  // the one thing a screenshot scaled to fit will hide from you.
  const scrollWidth = await p.evaluate(() => document.documentElement.scrollWidth);
  await p.close();
  console.log(`${outDir}/${page}-${name}.png  scrollWidth=${scrollWidth} viewport=${viewport.width}`);
}

await browser.close();
