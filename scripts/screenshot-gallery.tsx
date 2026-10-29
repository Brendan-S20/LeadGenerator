/**
 * Visual proof for the before and after gallery (issue #66).
 *
 * Runs the real code with no server and no database: `addOwnerPair` and
 * `removeOwnerPair` over the in-memory gallery world, `serveWithOwnerGallery`
 * on a page the pipeline rendered from a fixture (run `npx tsx
 * scripts/preview-demo.ts cobbanridge-roofing` first), and the real /account
 * `OwnerGallerySection` with its CSS.
 *
 * Every photo is SYNTHETIC: flat stripes drawn here with sharp, no camera, no
 * person, no real job. docs/03 INV-14: no real owner's photo lands in a
 * committed file, and proof uses synthetic images. Fonts load from the site's
 * own /_fonts files and the photos from these synthetic bytes through
 * Playwright routes, as on a tenant host. Shoots 390 and 1280 and exits
 * nonzero if a page scrolls sideways. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-gallery.tsx
 *
 * Writes out/screenshots/gallery/<name>.html and .helm/screenshots/issue-66/<name>-<width>.png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { GALLERY_CSS, OwnerGallerySection, galleryDraft, galleryMessage, type GalleryDraft } from "@/app/control/account/gallery";
import { addOwnerPair, ownerGalleryView, removeOwnerPair } from "@/app/_lib/owner-gallery/store";
import { serveWithOwnerGallery, type GalleryServeDeps } from "@/app/_lib/owner-gallery/serve";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { fontFileForPath } from "@/lib/design/fonts/serve";
import { loadFixture } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";

const FIXTURE = "cobbanridge-roofing";
const SLUG = FIXTURE;
const OUT_HTML = "out/screenshots/gallery";
const OUT_PNG = ".helm/screenshots/issue-66";
const PREVIEW = join("out/preview", FIXTURE);
const WIDTHS = [390, 1280] as const;
const NOW = new Date("2026-10-29T18:00:00.000Z");
const PACK = "trades_replacement" as const;
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

/** A synthetic "roof": stripes, worn and patchy before, even after. Drawn, not photographed. */
function stripes(kind: "before" | "after", hue: number): string {
  const rows = Array.from({ length: 16 }, (_, i) => {
    const y = i * 75;
    const shade = kind === "before" ? 38 + ((i * 37) % 23) : 30 + (i % 2) * 6;
    const sat = kind === "before" ? 8 : 22;
    const patches =
      kind === "before"
        ? Array.from({ length: 5 }, (_, j) => `<rect x="${(i * 211 + j * 337) % 1500}" y="${y + 8}" width="${60 + ((i + j) * 53) % 140}" height="58" fill="hsl(${hue + 18},14%,${shade + 14}%)"/>`).join("")
        : "";
    return `<rect x="0" y="${y}" width="1600" height="72" fill="hsl(${hue},${sat}%,${shade}%)"/>${patches}<rect x="0" y="${y + 72}" width="1600" height="3" fill="hsl(${hue},10%,18%)"/>`;
  }).join("");
  const sky = kind === "before" ? "hsl(210,10%,70%)" : "hsl(205,45%,72%)";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="${sky}"/><g transform="translate(0,260) skewY(-6)">${rows}</g></svg>`;
}

async function main(): Promise<void> {
  if (!existsSync(join(PREVIEW, "index.html"))) throw new Error(`run: npx tsx scripts/preview-demo.ts ${FIXTURE}`);
  const facts = BusinessFacts.parse(loadFixture(join(process.cwd(), "src/lib/pipeline/__fixtures__", FIXTURE), "facts.json"));

  const world = galleryWorld();
  const growth = { state: "active" as const, tier: "growth" as const };
  const ctx = { facts, packId: PACK, tables: world.tables, store: world.store, now: NOW };
  const deps = (tier: "foundation" | "growth"): GalleryServeDeps => ({
    store: () => world.store,
    tables: () => world.tables,
    subscription: async () => ({ state: "active", tier }),
    record: async () => ({ facts, packId: PACK }),
  });

  // Synthetic bytes per media id, both formats at 640 and 1280 (the master is 1600 wide).
  const bytes = new Map<string, Buffer>();
  const media = async (id: string, kind: "before" | "after", hue: number) => {
    const svg = Buffer.from(stripes(kind, hue));
    for (const w of [640, 1280]) {
      bytes.set(`${id}/${w}.webp`, await sharp(svg).resize(w).webp({ quality: 70 }).toBuffer());
      bytes.set(`${id}/${w}.avif`, await sharp(svg).resize(w).avif({ quality: 50 }).toBuffer());
    }
  };

  const pages: { name: string; html: string; site: boolean }[] = [];
  const account = async (name: string, message?: ReturnType<typeof galleryMessage>, draft?: GalleryDraft) => {
    const view = await ownerGalleryView(SLUG, growth, PACK, world.tables, world.store, facts, NOW);
    const body = renderToStaticMarkup(
      <main className="account np-container-narrow">
        <OwnerGallerySection
          view={view}
          addAction={async () => {}}
          captionAction={async () => {}}
          moveAction={async () => {}}
          removeAction={async () => {}}
          message={message}
          draft={draft}
        />
      </main>,
    );
    pages.push({
      name,
      site: false,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Gallery ${name}</title><style>${PRODUCT_SURFACE_CSS}${GALLERY_CSS}</style></head><body class="np">${body}</body></html>`,
    });
  };

  // 01: a Growth owner before any photo is approved, while the photo link cannot reach a real owner.
  await account("01-account-no-photos");

  // Three jobs' photos, approved under a live grant (in memory), synthetic bytes.
  const ids: Record<string, string> = {};
  for (const [job, hue] of [[1, 18], [2, 200], [3, 30]] as const) {
    ids[`b${job}`] = world.photo(SLUG, `job${job}_before`, { width: 1600, height: 1200 });
    ids[`a${job}`] = world.photo(SLUG, `job${job}_after`, { width: 1600, height: 1200 });
    await media(ids[`b${job}`]!, "before", hue);
    await media(ids[`a${job}`]!, "after", hue);
  }

  // 02: a caption with an invented claim is refused, the owner's entries come back.
  const bad = "Best roof in Cobbanridge, $9,800 with a lifetime warranty";
  const refused = await addOwnerPair(SLUG, growth, { beforeMediaId: ids.b1!, afterMediaId: ids.a1!, caption: bad, setBy: "acct_demo" }, ctx);
  if (refused.ok) throw new Error("the refused caption was saved");
  await account(
    "02-account-caption-refused",
    galleryMessage(refused.reason, refused.reasons?.join(",")),
    galleryDraft({ g_caption: bad, g_before: ids.b1, g_after: ids.a1 }),
  );

  // Three pairs, through the same function the server action calls. Captions are the fixture's confirmed job lines.
  for (const [job, caption] of [
    [1, "Full tear-off and new architectural shingles on a two-story house"],
    [2, "Leak around a chimney fixed with new flashing"],
    [3, "Old gutters taken down and new seamless gutters put up"],
  ] as const) {
    const added = await addOwnerPair(SLUG, growth, { beforeMediaId: ids[`b${job}`]!, afterMediaId: ids[`a${job}`]!, caption, setBy: "acct_demo" }, ctx);
    if (!added.ok) throw new Error(`pair ${job} refused: ${added.reason} ${added.reasons?.join(",") ?? ""}`);
  }
  await account("03-account-three-pairs", galleryMessage("added", undefined));

  const home = readFileSync(join(PREVIEW, "index.html"), "utf8");
  pages.push({ name: "04-site-growth-three-pairs", site: true, html: await serveWithOwnerGallery(home, SLUG, NOW, deps("growth")) });
  pages.push({ name: "05-site-foundation-unchanged", site: true, html: await serveWithOwnerGallery(home, SLUG, NOW, deps("foundation")) });

  // The owner takes the middle pair off; the next request draws two.
  const middle = (await world.store.list(SLUG))[1]!;
  if (!(await removeOwnerPair(SLUG, middle.id, world.store)).ok) throw new Error("remove failed");
  await account("06-account-after-remove", galleryMessage("removed", undefined));
  pages.push({ name: "07-site-growth-after-remove", site: true, html: await serveWithOwnerGallery(home, SLUG, NOW, deps("growth")) });

  // An after photo taken down (an operator withdraw): its pair is off the site, and /account says why.
  world.withdraw(ids.a3!);
  pages.push({ name: "08-site-after-photo-withdrawn", site: true, html: await serveWithOwnerGallery(home, SLUG, NOW, deps("growth")) });
  await account("09-account-photo-taken-down");

  for (const p of pages) writeFileSync(join(OUT_HTML, `${p.name}.html`), p.html, "utf8");

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  await context.route("file:///_fonts/**", async (route) => {
    const body = fontFileForPath(new URL(route.request().url()).pathname);
    if (body) await route.fulfill({ status: 200, contentType: "font/woff2", body });
    else await route.abort();
  });
  await context.route("file:///_media/**", async (route) => {
    const key = new URL(route.request().url()).pathname.replace(/^\/_media\//, "");
    const body = bytes.get(key);
    if (body) await route.fulfill({ status: 200, contentType: key.endsWith(".avif") ? "image/avif" : "image/webp", body });
    else await route.abort();
  });
  await context.route("file:///account/gallery-photo/**", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    const body = bytes.get(`${id}/640.webp`);
    if (body) await route.fulfill({ status: 200, contentType: "image/webp", body });
    else await route.abort();
  });
  const page = await context.newPage();
  for (const p of pages) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(`file://${join(process.cwd(), OUT_HTML, `${p.name}.html`)}`, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      const shot = join(OUT_PNG, `${p.name}-${width}.png`);
      if (p.site) {
        // The gallery band, every image loaded first. The site header is sticky; it is
        // set static for the capture only, so it does not sit over the band in the shot.
        await page.addStyleTag({ content: "header{position:static!important}" });
        const band = page.locator("section#gallery");
        await band.scrollIntoViewIfNeeded();
        await page.evaluate(async () => {
          await Promise.all([...document.querySelectorAll("#gallery img")].map((img) => (img as HTMLImageElement).decode().catch(() => undefined)));
        });
        await band.screenshot({ path: shot });
      } else {
        await page.screenshot({ path: shot, fullPage: true });
      }
      const { scrollWidth, pairs, broken } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        pairs: document.querySelectorAll(".og-pair").length,
        broken: [...document.querySelectorAll("img")].filter((i) => !(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0).length,
      }));
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth} pairs=${pairs} brokenImages=${broken}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
