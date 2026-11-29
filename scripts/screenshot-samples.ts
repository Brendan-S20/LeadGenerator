/**
 * Full-page shots of the three served samples at 390, 768 and 1280, the visual
 * proof for issue #196 (the CR #43 demo redesign) and any later change to a
 * demo. Builds the samples in process at `SAMPLE_SHOT_AT` (`readySamples`: the full gate and the
 * document checks, so a refused sample makes no image) rather than at the
 * clock when this script runs, serves them on a local port with the page's
 * own fonts and photos, and shoots each home page
 * in Chromium. Fails on a page with sideways scroll, on a sample bar that is
 * not the body's first element, or on any request that leaves the origin.
 *
 *   npx tsx scripts/screenshot-samples.ts .helm/screenshots/issue-196/after
 *
 * Makes no outside request. Runs by hand, never on a request.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { chromium } from "playwright";
import { FONT_RESPONSE_HEADERS, fontFileForPath } from "../src/lib/design/fonts/serve";
import { readySamples, SAMPLE_SHOT_AT } from "../src/app/control/samples/_lib/build";
import { SAMPLE_FIXTURES } from "../src/lib/pipeline/fixture-samples";

const OUT = process.argv[2] ?? ".helm/screenshots/issue-196";
const FRAMES = [
  { name: "390", width: 390, height: 844 },
  { name: "768", width: 768, height: 1024 },
  { name: "1280", width: 1280, height: 800 },
] as const;

const MIME: Record<string, string> = { webp: "image/webp", avif: "image/avif", png: "image/png", svg: "image/svg+xml" };

async function main(): Promise<void> {
  const samples = new Map(readySamples(undefined, SAMPLE_SHOT_AT).map((s) => [s.slug, s]));
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const font = fontFileForPath(path);
    if (font) {
      res.writeHead(200, FONT_RESPONSE_HEADERS);
      res.end(font);
      return;
    }
    const m = /^\/samples\/([a-z0-9-]+)(\/[a-z0-9/-]*)?$/.exec(path);
    if (m) {
      const page = samples.get(m[1]!)?.pages[m[2] && m[2] !== "/" ? m[2] : "/"];
      res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
      res.end(page ?? "not found");
      return;
    }
    const file = join(process.cwd(), "public", path);
    const ext = path.split(".").pop() ?? "";
    if (path.startsWith("/marketing/") && !path.includes("..") && existsSync(file) && MIME[ext]) {
      res.writeHead(200, { "content-type": MIME[ext]! });
      res.end(readFileSync(file));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const report: string[] = [];
  try {
    for (const { slug } of SAMPLE_FIXTURES) {
      if (!samples.has(slug)) throw new Error(`${slug}: not ready, so no shot`);
      for (const frame of FRAMES) {
        const page = await browser.newPage({ viewport: { width: frame.width, height: frame.height }, deviceScaleFactor: 1 });
        const outside: string[] = [];
        page.on("request", (r) => {
          if (!r.url().startsWith(origin)) outside.push(r.url());
        });
        await page.goto(`${origin}/samples/${slug}`, { waitUntil: "networkidle" });
        await page.evaluate(() => document.fonts.ready);
        /* Walk the page so every lazy photo loads before the full-page shot, then go back to the top. */
        await page.evaluate(async () => {
          for (let y = 0; y < document.documentElement.scrollHeight; y += 600) {
            window.scrollTo({ top: y, behavior: "instant" });
            await new Promise((r) => setTimeout(r, 40));
          }
          window.scrollTo({ top: 0, behavior: "instant" });
          await Promise.all(Array.from(document.images).map((img) => (img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; }))));
        });
        await page.waitForLoadState("networkidle");
        const m = await page.evaluate(() => ({
          bar: document.body.firstElementChild?.classList.contains("sample-bar") ?? false,
          scrollWidth: document.documentElement.scrollWidth,
          height: document.documentElement.scrollHeight,
          phoneInFold: Array.from(document.querySelectorAll('a[href^="tel:"]')).some((a) => {
            const r = a.getBoundingClientRect();
            return r.top >= 0 && r.bottom <= window.innerHeight && r.width > 0;
          }),
        }));
        if (!m.bar) throw new Error(`${slug} ${frame.name}: the SG4(a) bar is not the body's first element`);
        if (m.scrollWidth > frame.width) throw new Error(`${slug} ${frame.name}: sideways scroll, ${m.scrollWidth}px`);
        if (outside.length > 0) throw new Error(`${slug} ${frame.name}: requests off the origin: ${outside.join(", ")}`);
        const file = join(OUT, `${slug}-${frame.name}.png`);
        await page.screenshot({ path: file, fullPage: true, type: "png" });
        report.push(`${slug} ${frame.name}: ${m.height}px tall, phone in first viewport: ${m.phoneInFold}`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  writeFileSync(join(OUT, "report.txt"), `${report.join("\n")}\n`);
  for (const line of report) console.log(line);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
