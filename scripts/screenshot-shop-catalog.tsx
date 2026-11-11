/**
 * Visual proof for the product editor (issue #175, Shop 2 of 8).
 *
 * Runs the real code with no server and no database: the catalog store in
 * memory, the editor's own form posted through `applyCatalogOp` (the same
 * dispatcher the owner's server action and the /ops write route call), and
 * the real /account/shop and /ops/shop/catalog renders with their CSS.
 *
 * Every product and photo is SYNTHETIC: "Club hoodie" is fictional, and the
 * photos are flat shapes drawn here with sharp, no camera, no person, no real
 * business (docs/03 INV-14). Fonts load from the site's own /_fonts files.
 * Shoots 390, 820, 1024, 1280 and 1440 and exits nonzero if a page scrolls
 * sideways or an image is broken. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-shop-catalog.tsx
 *
 * Writes out/screenshots/shop-catalog/<name>.html and .helm/screenshots/issue-175/<name>-<width>.png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { CatalogListView, ProductEditorView, type CatalogTarget } from "@/app/control/account/shop/editor";
import { catalogView, pickablePhotos, type SaveDeps } from "@/app/_lib/shop/catalog";
import { applyCatalogOp } from "@/app/_lib/shop/catalog-dispatch";
import { catalogMessage } from "@/app/_lib/shop/catalog-copy";
import { hoodieForm } from "@/app/_lib/shop/testing";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { fontFileForPath } from "@/lib/design/fonts/serve";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";

const SLUG = "demo-apparel";
const OUT_HTML = "out/screenshots/shop-catalog";
const OUT_PNG = ".helm/screenshots/issue-175";
const WIDTHS = [390, 820, 1024, 1280, 1440] as const;
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

/** A synthetic garment on a plain ground: a body and two sleeves. Drawn, not photographed. */
function garment(hue: number, light: number): string {
  const fill = `hsl(${hue},18%,${light}%)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="hsl(40,20%,92%)"/>
<path d="M420 260 L520 220 Q600 280 680 220 L780 260 L960 420 L880 520 L800 470 L800 980 L400 980 L400 470 L320 520 L240 420 Z" fill="${fill}"/>
<rect x="520" y="620" width="160" height="90" rx="12" fill="hsl(${hue},18%,${light - 8}%)"/></svg>`;
}

async function main(): Promise<void> {
  const world = galleryWorld();
  const store = memoryCatalogStore();
  const deps: SaveDeps = { store, photos: world.tables, enabled: true };
  const owner: CatalogTarget = { kind: "owner", action: async () => {}, base: "/account/shop" };
  const ops: CatalogTarget = { kind: "ops", path: "/ops/shop/catalog/act", csrf: "demo-token", slug: SLUG, base: `/ops/shop/catalog/${SLUG}` };

  const bytes = new Map<string, Buffer>();
  const photos: string[] = [];
  for (const [hue, light] of [[0, 18], [210, 62], [222, 28], [30, 70]] as const) {
    const id = world.photo(SLUG, "product", { width: 1200, height: 1200 });
    bytes.set(id, await sharp(Buffer.from(garment(hue, light))).resize(640).webp({ quality: 72 }).toBuffer());
    photos.push(id);
  }

  const pages: { name: string; html: string }[] = [];
  const page = (name: string, body: React.ReactElement) => {
    pages.push({
      name,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Products ${name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${renderToStaticMarkup(body)}</body></html>`,
    });
  };
  const list = async (name: string, target: CatalogTarget, message?: string, title?: string) =>
    page(name, <CatalogListView view={await catalogView(SLUG, deps)} target={target} message={catalogMessage(message)} backHref="/account" backLabel="Back to your account" title={title} />);
  const editor = async (name: string, productId: string | null, message?: string, target: CatalogTarget = owner) => {
    const view = await catalogView(SLUG, deps);
    if (view.kind !== "ready") throw new Error("no catalog");
    const product = productId ? (view.catalog.products.find((p) => p.id === productId) ?? null) : null;
    page(
      name,
      <ProductEditorView
        product={product}
        categories={view.catalog.categories}
        photos={await pickablePhotos(SLUG, world.tables)}
        thumb={(id) => (target.kind === "owner" ? `/account/gallery-photo/${id}` : `/ops/uploads/${SLUG}/${id}`)}
        target={target}
        message={catalogMessage(message)}
      />,
    );
  };
  const post = async (fields: FormData) => {
    const op = fields.get("op");
    const outcome = await applyCatalogOp(SLUG, op as never, fields, "acct_demo", deps);
    return outcome;
  };
  const form = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  await list("01-products-empty", owner);
  await editor("02-product-new", null);

  const cat = await post(form({ op: "category_save", name: "Hoodies" }));
  if (!cat.ok) throw new Error("category refused");
  await post(form({ op: "category_save", name: "Hats" }));
  const categories = (await store.catalog(SLUG)).categories;
  const hoodies = categories.find((c) => c.name === "Hoodies")!.id;
  const hats = categories.find((c) => c.name === "Hats")!.id;

  // The hoodie, posted exactly as the editor's form posts it.
  const created = await post(hoodieForm({ category: hoodies }, [photos[0]!, photos[1]!, photos[2]!]));
  if (!created.ok || !created.productId) throw new Error(`hoodie refused: ${created.code}`);
  await editor("03-product-hoodie-saved", created.productId, "created");

  const refused = await post(hoodieForm({ id: created.productId, v0_stock: "lots" }));
  if (refused.ok) throw new Error("a bad stock count was saved");
  await editor("04-product-refused", created.productId, refused.code);

  const cap = await post(
    form({ op: "save", name: "Logo cap", price: "24", category: hats, description: "Six-panel cotton twill.", sizes: "", colors: "Tan, Black", v_count: "0" }),
  );
  if (!cap.ok) throw new Error(`cap refused: ${cap.code}`);
  await post(form({ op: "save", name: "Tote bag", price: "18.50", category: "", description: "", sizes: "", colors: "", v_count: "0", photo: photos[3]! }));
  const tote = (await store.catalog(SLUG)).products.find((p) => p.name === "Tote bag")!;
  await post(form({ op: "hide", id: tote.id }));
  await post(form({ op: "sold_out", id: cap.productId! }));
  await list("05-products-list", owner, "hidden");
  await list("06-ops-tenant-catalog", ops, undefined, `Products: ${SLUG}`);
  await editor("07-ops-product-hoodie", created.productId, undefined, ops);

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
  const thumbs = async (route: import("playwright").Route) => {
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    const body = bytes.get(id);
    if (body) await route.fulfill({ status: 200, contentType: "image/webp", body });
    else await route.abort();
  };
  await context.route("file:///account/gallery-photo/**", thumbs);
  await context.route("file:///ops/uploads/**", thumbs);
  const tab = await context.newPage();
  for (const p of pages) {
    for (const width of WIDTHS) {
      await tab.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await tab.goto(`file://${join(process.cwd(), OUT_HTML, `${p.name}.html`)}`, { waitUntil: "load" });
      await tab.evaluate(() => document.fonts.ready);
      await tab.evaluate(async () => {
        // The editor's thumbnails are lazy; a full-page shot wants them all.
        for (const img of document.querySelectorAll("img")) (img as HTMLImageElement).loading = "eager";
        await Promise.all([...document.querySelectorAll("img")].map((img) => (img as HTMLImageElement).decode().catch(() => undefined)));
      });
      await tab.screenshot({ path: join(OUT_PNG, `${p.name}-${width}.png`), fullPage: true });
      const { scrollWidth, broken, variants } = await tab.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        broken: [...document.querySelectorAll("img")].filter((i) => !(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0).length,
        variants: document.querySelectorAll("[data-variant]").length,
      }));
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth} variants=${variants} brokenImages=${broken}`);
      if (scrollWidth > width || broken > 0) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
