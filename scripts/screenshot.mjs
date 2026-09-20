/**
 * Visual proof for the verifier. Renders a generated preview at phone and
 * desktop widths. Mobile first, because that is where the owner-operator and
 * their customers read everything.
 *
 *   npx tsx scripts/preview-demo.ts <fixture>
 *   node scripts/screenshot.mjs <fixture> [page]
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const fixture = process.argv[2] ?? "vandenberg-roofing";
const page = process.argv[3] ?? "index";
const url = `file://${process.cwd()}/out/preview/${fixture}/${page}.html`;
const outDir = `out/screenshots/${fixture}`;
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
});

for (const [name, viewport, fullPage] of [
  ["mobile", { width: 390, height: 844 }, true],
  ["desktop", { width: 1280, height: 900 }, false],
]) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  await p.goto(url, { waitUntil: "load" });
  await p.screenshot({ path: `${outDir}/${page}-${name}.png`, fullPage });
  await p.close();
  console.log(`${outDir}/${page}-${name}.png`);
}

await browser.close();
