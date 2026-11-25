/**
 * Issue #126: shoots every email preview in docs/email-previews/126/after at
 * 390 and 1280, plus contact sheets that put all of them on a few pages.
 * Reads local files only: the two brand images are served from public/, and
 * every other request is refused, so nothing reaches the network.
 * Exits nonzero if a preview scrolls sideways or an image does not load.
 *
 *   node scripts/screenshot-email-previews.mjs
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";

const BASE = resolve("docs/email-previews/126");
const OUT = join(BASE, "screenshots");
const ORIGIN = "https://customerready.app";
const names = readdirSync(join(BASE, "after")).filter((f) => f.endsWith(".html")).map((f) => f.slice(0, -5)).sort();
const groups = [
  ["customer-1", names.filter((n) => !/^(ops_alert|outbound)-/.test(n)).slice(0, 8)],
  ["customer-2", names.filter((n) => !/^(ops_alert|outbound)-/.test(n)).slice(8)],
  ["ops", names.filter((n) => n.startsWith("ops_alert-"))],
  ["outbound", names.filter((n) => n.startsWith("outbound-"))],
];

const write = async (path, png) => writeFileSync(path, await sharp(png).png({ palette: true, colors: 128, compressionLevel: 9 }).toBuffer());

const browser = await chromium.launch();
const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
await page.route("**/*", (route) => {
  const url = route.request().url();
  if (url.startsWith("data:")) return route.continue();
  const { origin, pathname } = new URL(url);
  if (origin !== ORIGIN || !/^\/brand\/[a-z-]+\.png$/.test(pathname)) return route.abort();
  return route.fulfill({ path: join(resolve("public"), pathname) });
});

let bad = 0;
const shots = new Map();
for (const width of [390, 1280]) {
  for (const name of names) {
    await page.setViewportSize({ width, height: 200 });
    await page.setContent(readFileSync(join(BASE, "after", `${name}.html`), "utf8"), { waitUntil: "load" });
    const { scroll, broken } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      broken: [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).length,
    }));
    if (scroll > width || broken > 0) {
      bad += 1;
      console.log(`${name} ${width}: scrollWidth ${scroll}, broken images ${broken}`);
    }
    const png = await page.screenshot({ fullPage: true });
    shots.set(`${name}.${width}`, png.toString("base64"));
    await write(join(OUT, `${name}.after.${width}.png`), png);
  }
  for (const [group, members] of groups) {
    const cell = width === 390 ? 390 : 900;
    const cols = Math.min(width === 390 ? 4 : 2, members.length);
    await page.setViewportSize({ width: cols * (cell + 24) + 24, height: 200 });
    const cells = members.map((n) => `<figure><figcaption>${n}</figcaption><img width="${cell}" src="data:image/png;base64,${shots.get(`${n}.${width}`)}"></figure>`).join("");
    await page.setContent(
      `<!doctype html><style>body{margin:24px;font:bold 18px Arial;background:#cfd4d1;display:grid;grid-template-columns:repeat(${cols},${cell}px);gap:24px;align-items:start}figure{margin:0}figcaption{padding:0 0 6px}img{display:block}</style>${cells}`,
      { waitUntil: "load" },
    );
    await write(join(OUT, `contact-sheet-${group}.${width}.png`), await page.screenshot({ fullPage: true }));
  }
}
await browser.close();
console.log(`${names.length} previews at 390 and 1280, ${bad} problems`);
process.exit(bad ? 1 : 0);
