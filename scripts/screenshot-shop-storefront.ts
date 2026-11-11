/**
 * Visual proof for the storefront and the no-JavaScript cart (issue #176,
 * Shop 3 of 8).
 *
 * Runs the real code with no server and no database: a fictional apparel and
 * print shop rendered by `renderSite` in the apparel_print pack, in two
 * themes, the catalog in memory, and the shop, product and cart pages built by
 * the same serve step the tenant route calls (`serveShopPage`,
 * `serveWithShop`). The cart is filled through `applyCartOp` and signed into
 * the cookie the pages read, exactly as `/_cart` does.
 *
 * Every business, product and photo is SYNTHETIC: "Birch Lane Print Co." is
 * fictional, its phone is a 555 number, and the photos are flat shapes drawn
 * here with sharp. No real business, no network, no secrets. The browser runs
 * with JavaScript disabled. Shoots 390 and 1280 and exits nonzero if a page
 * scrolls sideways, an image is broken, or a page carries a script that is
 * not JSON-LD.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-shop-storefront.ts
 *
 * Writes out/screenshots/shop-storefront/<theme>-<page>.html and
 * .helm/screenshots/issue-176/<theme>-<page>-<width>.png.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { renderSite } from "@/lib/render/html";
import { BusinessFacts, Section, SitePlan, type SitePage } from "@/lib/schemas/site";
import type { ThemeId } from "@/lib/design/themes";
import { fontFileForPath } from "@/lib/design/fonts/serve";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { CART_COOKIE, EMPTY_CART, applyCartOp, encodeCart, type Cart } from "@/app/_lib/shop/cart";
import { serveShopPage, serveWithShop, type StorefrontDeps } from "@/app/_lib/shop/storefront-serve";

const SLUG = "birch-lane-print";
const SITE = `https://${SLUG}.customerready.app`;
const SECRET = "screenshot-only-not-a-real-secret-0000";
const THEMES: readonly ThemeId[] = ["harbor", "heritage"];
const WIDTHS = [390, 1280] as const;
const OUT_HTML = "out/screenshots/shop-storefront";
const OUT_PNG = ".helm/screenshots/issue-176";
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

const ACT = { by: "owner:demo", at: new Date("2026-11-11T12:00:00Z") };

/** A synthetic garment on a plain ground. Drawn, not photographed. */
function garment(hue: number, light: number, kind: "shirt" | "cap" | "tote"): string {
  const fill = `hsl(${hue},22%,${light}%)`;
  const shape =
    kind === "shirt"
      ? `<path d="M420 260 L520 220 Q600 280 680 220 L780 260 L960 420 L880 520 L800 470 L800 980 L400 980 L400 470 L320 520 L240 420 Z" fill="${fill}"/><rect x="520" y="560" width="160" height="90" rx="12" fill="hsl(${hue},22%,${Math.min(light + 30, 90)}%)"/>`
      : kind === "cap"
        ? `<path d="M300 700 Q300 380 600 380 Q900 380 900 700 Z" fill="${fill}"/><path d="M560 700 L1000 700 Q1010 760 940 770 L560 770 Z" fill="hsl(${hue},22%,${light - 8}%)"/>`
        : `<rect x="380" y="420" width="440" height="520" rx="10" fill="${fill}"/><path d="M480 420 Q480 260 600 260 Q720 260 720 420" stroke="${fill}" stroke-width="30" fill="none"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="hsl(40,18%,93%)"/>${shape}</svg>`;
}

function facts(): BusinessFacts {
  return BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-000000000176",
    legalName: "Birch Lane Print Co. LLC",
    displayName: "Birch Lane Print Co.",
    phone: "(248) 555-0176",
    city: "Ferndale",
    region: "MI",
    hours: { Monday: "10am to 6pm", Tuesday: "10am to 6pm", Wednesday: "10am to 6pm", Thursday: "10am to 6pm", Friday: "10am to 6pm", Saturday: "10am to 2pm" },
    services: [{ name: "Screen printing" }, { name: "Embroidery" }],
  });
}

function sitePages(): { plan: SitePlan; pages: SitePage[] } {
  const s = (o: Record<string, unknown>) => Section.parse(o);
  const pages: SitePage[] = [
    {
      path: "/",
      title: "Birch Lane Print Co. | Shirts, hoodies and hats in Ferndale",
      metaDescription: "Screen printed and embroidered shirts, hoodies and hats from a shop in Ferndale. Order online or bring us your custom order.",
      sections: [
        s({
          kind: "hero",
          heading: "Shirts, hoodies and hats, printed in Ferndale",
          body: "Order from the shop online, or bring us your own design for a custom run.",
          actions: [
            { label: "Shop Now", href: "/shop", kind: "anchor" },
            { label: "Call", href: "tel:+12485550176", kind: "call" },
          ],
        }),
        s({ kind: "catalog", eyebrow: "In the shop", heading: "What we have ready to order", body: "Pick a size and color. We print and stitch each order here." }),
        s({
          kind: "services",
          heading: "Need your own logo on 24 shirts?",
          body: "Custom orders start with a call. Tell us the garment, the colors and the count.",
          items: [
            { title: "Screen printing", text: "Best for runs of a dozen or more in one or two colors." },
            { title: "Embroidery", text: "Names and logos stitched on hoodies, hats and polos." },
          ],
        }),
        s({ kind: "faq", heading: "Questions before you order", items: [{ title: "Can I pick up instead of shipping?", text: "Yes. Pick up at the counter during open hours." }] }),
        s({ kind: "cta", heading: "Ready when you are", actions: [{ label: "Shop Now", href: "/shop", kind: "anchor" }] }),
      ],
    },
  ];
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "harbor",
    pack: "apparel_print",
    pages: [{ path: "/", title: pages[0]!.title, navLabel: "Home", purpose: "Sell online and take custom orders", sections: ["hero", "catalog", "services", "faq", "cta"] }],
  });
  return { plan, pages };
}

async function main(): Promise<void> {
  const store = memoryCatalogStore();
  const bytes = new Map<string, Buffer>();
  const photo = async (hue: number, light: number, kind: "shirt" | "cap" | "tote") => {
    const id = randomUUID();
    const png = await sharp(Buffer.from(garment(hue, light, kind))).resize(1280).webp({ quality: 72 }).toBuffer();
    bytes.set(id, png);
    return id;
  };

  const hoodies = await store.saveCategory(SLUG, { name: "Hoodies" });
  const hats = await store.saveCategory(SLUG, { name: "Hats" });
  const tees = await store.saveCategory(SLUG, { name: "Tees" });
  const hoodie = await store.saveProduct(SLUG, hoodieDraft({ categoryId: hoodies.id, photoMediaIds: [await photo(0, 18, "shirt"), await photo(210, 62, "shirt"), await photo(222, 28, "shirt")] }), ACT);
  const tee = await store.saveProduct(
    SLUG,
    {
      ...hoodieDraft({ name: "Ferndale block tee", categoryId: tees.id, basePriceCents: 2200, personalization: null, description: "Soft ringspun cotton, printed one color on the front.", photoMediaIds: [await photo(140, 40, "shirt")] }),
      colors: ["Forest", "Sand"],
      variants: [],
    },
    ACT,
  );
  const cap = await store.saveProduct(
    SLUG,
    { ...hoodieDraft({ name: "Logo cap", categoryId: hats.id, basePriceCents: 2400, personalization: null, description: "Six-panel cotton twill.", photoMediaIds: [await photo(30, 55, "cap")] }), sizes: [], colors: ["Tan", "Black"], variants: [] },
    ACT,
  );
  await store.saveProduct(SLUG, { ...hoodieDraft({ name: "Market tote", categoryId: null, basePriceCents: 1850, personalization: null, description: "Heavy canvas.", photoMediaIds: [await photo(45, 70, "tote")] }), sizes: [], colors: [], variants: [] }, ACT);
  const draft = await store.saveProduct(SLUG, { ...hoodieDraft({ name: "Unreleased jersey" }), variants: [] }, ACT);
  await store.setProductFlags(SLUG, draft.id, { hidden: true }, ACT);
  await store.setProductFlags(SLUG, cap.id, { soldOut: true }, ACT);

  const catalog = await store.catalog(SLUG);
  const opt = (p: typeof hoodie, kind: "size" | "color", value: string) => p.options.find((o) => o.kind === kind && o.value === value)!.id;
  let cart: Cart = EMPTY_CART;
  cart = applyCartOp(cart, { op: "add", productId: hoodie.id, sizeId: opt(hoodie, "size", "L"), colorId: opt(hoodie, "color", "Black"), qty: 2, personalization: "Coach Rivera" }, catalog).cart;
  cart = applyCartOp(cart, { op: "add", productId: tee.id, sizeId: opt(tee, "size", "XL"), colorId: opt(tee, "color", "Sand"), qty: 1, personalization: "" }, catalog).cart;
  if (cart.lines.length !== 2) throw new Error("cart setup refused");
  const cookie = encodeCart(SLUG, cart, SECRET);

  const deps: StorefrontDeps = { enabled: true, store, secret: SECRET, business: async () => facts().displayName };
  const { plan, pages } = sitePages();
  const docs: { name: string; html: string }[] = [];
  for (const theme of THEMES) {
    const home = renderSite({ facts: facts(), plan: { ...plan, theme }, pages, activePath: "/", siteUrl: SITE, previewBanner: false });
    docs.push({ name: `${theme}-home`, html: await serveWithShop(home, SLUG, deps) });
    const shots: [string, string, string | null, string | null][] = [
      ["shop", "/shop", null, null],
      ["product", `/shop/p/${hoodie.id}`, null, null],
      ["product-sold-out", `/shop/p/${cap.id}`, null, null],
      ["cart", "/cart", cookie, "added"],
      ["cart-empty", "/cart", null, null],
    ];
    for (const [name, path, c, notice] of shots) {
      const r = await serveShopPage(SLUG, path, home, { cookie: c, notice }, deps);
      if (!r || r.kind !== "page") throw new Error(`${name}: ${r?.kind ?? "null"}`);
      docs.push({ name: `${theme}-${name}`, html: r.html });
    }
  }
  // A full-page capture never scrolls, so lazy images below the fold would
  // stay blank. The copy written for the camera loads them eagerly; the
  // served bytes (and the script check below) are untouched.
  for (const d of docs) writeFileSync(join(OUT_HTML, `${d.name}.html`), d.html.replaceAll(' loading="lazy"', ""), "utf8");

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  // JavaScript off, as the tenant CSP has it anyway.
  const context = await browser.newContext({ deviceScaleFactor: 2, javaScriptEnabled: false });
  await context.route("file:///_fonts/**", async (route) => {
    const body = fontFileForPath(new URL(route.request().url()).pathname);
    if (body) await route.fulfill({ status: 200, contentType: "font/woff2", body });
    else await route.abort();
  });
  await context.route("file:///_media/**", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/")[2] ?? "";
    const body = bytes.get(id);
    if (body) await route.fulfill({ status: 200, contentType: "image/webp", body });
    else await route.abort();
  });
  await context.route("file:///_icon/**", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" }));
  const tab = await context.newPage();
  for (const d of docs) {
    const scripts = [...d.html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
    if (scripts.some((s) => s !== ' type="application/ld+json"')) {
      console.error(`${d.name}: a script that is not JSON-LD`);
      process.exitCode = 1;
    }
    for (const width of WIDTHS) {
      await tab.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await tab.goto(`file://${join(process.cwd(), OUT_HTML, `${d.name}.html`)}`, { waitUntil: "load" });
      await tab.screenshot({ path: join(OUT_PNG, `${d.name}-${width}.png`), fullPage: true });
      const { scrollWidth, broken, forms } = await tab.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        broken: [...document.querySelectorAll("img")].filter((i) => i.getBoundingClientRect().top < 4000 && (!(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0)).length,
        forms: [...document.querySelectorAll("form")].map((f) => f.getAttribute("action")),
      }));
      console.log(`${d.name} ${width}: scrollWidth=${scrollWidth} brokenImages=${broken} forms=${JSON.stringify(forms)}`);
      if (scrollWidth > width || broken > 0) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log(`cookie ${CART_COOKIE} length ${cookie.length}`);
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
