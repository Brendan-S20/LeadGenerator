/**
 * Visual proof for issue #66: /ops/gallery, the operator's read-only view of
 * owner before and after pairs, at 390 and 1280. Fixture rows only: no
 * database, no photo upload, no send.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-ops-gallery.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { OpsGalleryView } from "@/app/control/ops/gallery/view";
import type { OpsGalleryRow } from "@/app/_lib/ops/owner-gallery";

const OUT = "out/screenshots/ops-gallery";
const SHOTS = ".helm/screenshots/issue-66-ops";
const WIDTHS = [390, 1280];
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const id = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (slug: string, n: number, caption: string, status: OpsGalleryRow["status"]): OpsGalleryRow => ({
  pair: { id: id(n + 50), slug, beforeMediaId: id(2 * n), afterMediaId: id(2 * n + 1), caption, position: n, setBy: "acct_test", createdAt: "2026-10-29T12:00:00.000Z", updatedAt: "2026-10-29T12:00:00.000Z" },
  status,
});
const ROWS: OpsGalleryRow[] = [
  row("alpha-roofing", 1, "Tear-off and new roof in Okemos", "showing"),
  row("alpha-roofing", 2, "Cedar shake to architectural shingle", "showing"),
  row("alpha-roofing", 3, "Storm damage, two slopes replaced", "photo_off"),
  row("bravo-plumbing-and-sewer-services", 4, "Basement drain line replaced under the slab", "plan"),
  row("charlie-roofing", 5, "Gutters and fascia redone after the ice storm", "caption"),
];

const wrap = (node: React.ReactElement) => <div className="ops">{node}</div>;

async function main(): Promise<void> {
  const shots = [
    { name: "01-ops-gallery", node: wrap(<OpsGalleryView rows={ROWS} />) },
    { name: "02-ops-gallery-empty", node: wrap(<OpsGalleryView rows={[]} />) },
  ];
  const css = `${PRODUCT_SURFACE_CSS}${OPS_CSS}`;
  for (const s of shots) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ops gallery ${s.name}</title><style>${css}</style></head><body class="np">${renderToStaticMarkup(s.node)}</body></html>`;
    writeFileSync(join(OUT, `${s.name}.html`), html, "utf8");
  }
  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  for (const s of shots) {
    await page.goto(`file://${join(process.cwd(), OUT, `${s.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(SHOTS, `${s.name}-${width}.png`), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${s.name} ${width}: page scrollWidth=${scrollWidth}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
