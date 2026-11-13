#!/usr/bin/env node
/**
 * The served samples' stock photo files, from a Pexels original. Issue #82,
 * issue #196. One master per photo, cropped to 3:2 at 1920x1280 around the
 * frame's point of attention, then the owner variant widths (640, 1280,
 * 1920) in WebP and AVIF under public/marketing/samples/<slug>/stock/pexels-<id>/,
 * the shape `src/app/control/samples/_lib/photos.ts` serves and
 * `photos.test.ts` checks for.
 *
 *   node scripts/sample-stock-variants.mjs <dir of <id>.jpg originals> <slug> <id> [<id>...]
 *
 * The originals are downloaded by hand from images.pexels.com (the only
 * provider INV-29 allows) and are not committed. Runs by hand, makes no
 * request.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [src, slug, ...ids] = process.argv.slice(2);
if (!src || !slug || ids.length === 0) {
  console.error("usage: node scripts/sample-stock-variants.mjs <originals dir> <slug> <pexels id>...");
  process.exit(1);
}
const ROOT = join(process.cwd(), "public", "marketing", "samples", slug, "stock");
for (const id of ids) {
  if (!/^\d+$/.test(id)) throw new Error(`not a Pexels id: ${id}`);
  const dir = join(ROOT, `pexels-${id}`);
  mkdirSync(dir, { recursive: true });
  const master = await sharp(join(src, `${id}.jpg`))
    .rotate()
    .resize({ width: 1920, height: 1280, fit: "cover", position: sharp.strategy.attention })
    .toBuffer();
  for (const w of [640, 1280, 1920]) {
    const h = Math.round((w * 2) / 3);
    await sharp(master).resize({ width: w, height: h }).webp({ quality: 80 }).toFile(join(dir, `${w}.webp`));
    await sharp(master).resize({ width: w, height: h }).avif({ quality: 55 }).toFile(join(dir, `${w}.avif`));
  }
  console.log(`wrote ${dir}`);
}
