/**
 * The /samples card thumbnails and the landing's sample shots, made from the
 * served samples. docs/design/landing-v6-visuals.md section 4, docs/03 C8,
 * MM1-F2, issue #82.
 *
 *   npm run build && DATA_BACKEND=files npx next start -p 3178   (another shell)
 *   npx tsx scripts/sample-shots.ts
 *
 * For each `SAMPLE_FIXTURES` slug it takes the sample from `readySamples()`
 * at `SAMPLE_SHOT_AT`, not the clock when this script runs, so the manifest
 * hash stays the one C8 pins. The page it loads is whatever the dev server
 * generated at that server's own build (`readySamples()` with no clock,
 * `force-static`), and the served-equals-built check passes only while that
 * build still prints the same coupon. The in-process sample is taken after
 * `gateSample`, `gateServedBytes` and `sampleDocumentProblems`; a refused
 * sample makes no image. It loads `/samples/<slug>` from the running server,
 * refuses unless the served bytes are the built bytes plus the route's serve-time
 * share-image tags (`servedMatchesBuilt`, issue #280; the route adds og:image
 * after the build, so the built bytes are compared after the same transform,
 * and `homeSha256` stays a hash of the built bytes), and
 * captures the first screen at 1280x800 and 390x844. Before writing, it
 * asserts the SG4(a) bar is the body's first element and lies inside the
 * frame. It encodes WebP at quality 74 (laptop 1280 and 640, phone 390 and
 * 240) under `public/marketing/samples/<slug>/`, and writes the manifest the
 * C8 drift test reads (`src/app/control/_components/sample-shots.manifest.json`:
 * the facts digest and a hash of the served home page). The manifest lives in
 * `src/`, not beside the images, so it is never served.
 *
 * Runs by hand. Never on a request. Makes no outside request: the page loads
 * only its own origin (fonts at `/_fonts`, photos under `/marketing/samples`).
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import { readySamples, SAMPLE_SHOT_AT } from "../src/app/control/samples/_lib/build";
import { servedMatchesBuilt } from "../src/app/control/samples/_lib/document";
import { sampleRegistry } from "../src/app/control/samples/_lib/registry";
import { factsDigest } from "../src/app/_lib/sites/inputs";
import { SampleBusinessFacts } from "../src/lib/schemas/sample";
import { SAMPLE_FIXTURES } from "../src/lib/pipeline/fixture-samples";

const BASE = (process.env.SAMPLE_SHOTS_BASE ?? "http://localhost:3178").replace(/\/+$/, "");
const PUBLIC_ROOT = join(process.cwd(), "public", "marketing", "samples");
const MANIFEST = join(process.cwd(), "src", "app", "control", "_components", "sample-shots.manifest.json");

const FRAMES = [
  { name: "laptop", width: 1280, height: 800, outputs: [1280, 640] },
  { name: "phone", width: 390, height: 844, outputs: [390, 240] },
] as const;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function main(): Promise<void> {
  const ready = new Map(readySamples(undefined, SAMPLE_SHOT_AT).map((s) => [s.slug, s]));
  const registry = new Map(sampleRegistry().map((e) => [e.slug, e]));
  const manifest: Record<string, { factsSha256: string; homeSha256: string }> = {};
  const browser = await chromium.launch();
  try {
    for (const { slug } of SAMPLE_FIXTURES) {
      const sample = ready.get(slug);
      if (!sample) throw new Error(`${slug}: not ready, so no shot (C8: capture refuses a sample that failed its gates)`);
      const home = sample.pages["/"];
      if (typeof home !== "string") throw new Error(`${slug}: no home page`);
      const served = await (await fetch(`${BASE}/samples/${slug}`)).text();
      if (!servedMatchesBuilt(served, home, slug)) throw new Error(`${slug}: the served page is not the built page; rebuild the server first`);

      const dir = join(PUBLIC_ROOT, slug);
      mkdirSync(dir, { recursive: true });
      for (const frame of FRAMES) {
        const page = await browser.newPage({ viewport: { width: frame.width, height: frame.height }, deviceScaleFactor: 1 });
        const outside: string[] = [];
        page.on("request", (r) => {
          if (!r.url().startsWith(BASE)) outside.push(r.url());
        });
        await page.goto(`${BASE}/samples/${slug}`, { waitUntil: "networkidle" });
        await page.evaluate(() => document.fonts.ready);
        const bar = await page.evaluate(() => {
          const first = document.body.firstElementChild;
          const r = first?.getBoundingClientRect();
          return { isBar: first?.classList.contains("sample-bar") ?? false, top: r?.top ?? -1, bottom: r?.bottom ?? -1 };
        });
        if (!bar.isBar) throw new Error(`${slug} ${frame.name}: the SG4(a) bar is not the body's first element`);
        if (bar.top < 0 || bar.bottom > frame.height) throw new Error(`${slug} ${frame.name}: the SG4(a) bar is not inside the frame`);
        if (outside.length > 0) throw new Error(`${slug} ${frame.name}: requests off the origin: ${outside.join(", ")}`);
        const png = await page.screenshot({ type: "png" });
        await page.close();
        for (const w of frame.outputs) {
          const out = join(dir, `${frame.name}-${w}.webp`);
          await sharp(png).resize({ width: w }).webp({ quality: 74 }).toFile(out);
          console.log(`wrote ${out}`);
        }
      }
      const entry = registry.get(slug);
      manifest[slug] = { factsSha256: factsDigest(SampleBusinessFacts.parse(entry?.facts)), homeSha256: sha256(home) };
    }
  } finally {
    await browser.close();
  }
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote ${MANIFEST}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
