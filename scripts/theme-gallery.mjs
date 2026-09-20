/**
 * Renders the same business in every theme and captures both viewports.
 * Run after `npm run preview <fixture> <theme>` for each theme.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const fixture = process.argv[2] ?? "vandenberg-roofing";
const themes = process.argv.slice(3);
mkdirSync("out/screenshots/themes", { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
});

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
