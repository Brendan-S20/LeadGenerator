/**
 * Renders the same business in every theme and captures both viewports.
 * Run after `npm run preview <fixture> <theme>` for each theme.
 */
import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";

const fixture = process.argv[2] ?? "vandenberg-roofing";
const themes = process.argv.slice(3);
mkdirSync("out/screenshots/themes", { recursive: true });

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

for (const theme of themes) {
  const url = `file://${process.cwd()}/out/preview/${fixture}-${theme}/index.html`;
  for (const [name, viewport, fullPage] of [
    ["mobile", { width: 390, height: 844 }, true],
    ["desktop", { width: 1280, height: 1000 }, false],
  ]) {
    const p = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    await p.goto(url, { waitUntil: "networkidle" });
    await p.screenshot({ path: `out/screenshots/themes/${theme}-${name}.png`, fullPage });
    await p.close();
  }
  console.log(theme);
}
await browser.close();
