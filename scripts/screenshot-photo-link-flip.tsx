/**
 * Visual proof for the U2/U7 flip (issue #66): every surface that reads
 * `realOwnerConditionsMet()` and that a person sees.
 *
 *   landing        `/`, through `landingStateFromEnv` and `photoLinkShips`:
 *                  the "A link to add photos from your phone." card and the
 *                  photo sentence in the last step.
 *   checkout       the Foundation order summary (`tierSummary("foundation")`).
 *   account        the /account gallery section's empty state (`photoLinkOn`),
 *                  for a Growth owner with no approved photos yet.
 *
 * Renders the real views with the real CSS from whatever the code holds at
 * the commit it runs on, so the "before" set comes from the commit before the
 * flip and the "after" set from the flip commit. No network, no server, no
 * database, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-photo-link-flip.tsx <before|after>
 *
 * Writes .helm/screenshots/issue-66-flip/<label>-<surface>-<width>.png (the
 * landing page as its two changed sections, deliverables and steps) and
 * exits nonzero if a page scrolls sideways.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tierById } from "@/lib/providers/billing";
import { tierSummary } from "@/app/_lib/billing/copy";
import { realOwnerConditionsMet } from "@/app/_lib/photos/copy";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { landingStateFromEnv } from "@/app/control/_components/landing-conditions";
import { CheckoutView } from "@/app/control/checkout/checkout-view";
import { GALLERY_CSS, OwnerGallerySection } from "@/app/control/account/gallery";
import { OWNER_GALLERY_MAX_PAIRS } from "@/lib/providers/db/owner-gallery";
import { fontFileForPath } from "@/lib/design/fonts/serve";

const label = process.argv[2];
if (label !== "before" && label !== "after") {
  process.stderr.write("usage: screenshot-photo-link-flip.tsx <before|after>\n");
  process.exit(2);
}
const OUT_HTML = "out/screenshots/photo-link-flip";
const OUT_PNG = ".helm/screenshots/issue-66-flip";
const WIDTHS = [390, 1280] as const;
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });
const noop = async () => {};

const doc = (title: string, css: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${css}</style></head><body class="np">${body}</body></html>`;

// The landing header imports a .webp as Next's static image object. Outside
// Next, answer that import with the same shape, pointing at the public file.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeRequire = require as unknown as { extensions: Record<string, (m: { exports: unknown }, file: string) => void> };
nodeRequire.extensions[".webp"] = (m, file) => {
  m.exports = { src: `file://${file}`, width: 600, height: 120 };
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Landing } = require("@/app/control/_components/landing") as typeof import("@/app/control/_components/landing");

const foundation = tierById("foundation");
const pages: { name: string; html: string }[] = [
  {
    name: "landing",
    // The production render path: `landingStateFromEnv` with no billing env.
    html: doc("Landing", "", renderToStaticMarkup(<Landing state={landingStateFromEnv({ sent: false }, {})} />)),
  },
  {
    name: "checkout-foundation",
    html: doc(
      "Checkout",
      "",
      renderToStaticMarkup(
        <CheckoutView tier={foundation} summary={tierSummary("foundation")} live={false} hosted={true} failed={false} leftLine={null} action={noop} />,
      ),
    ),
  },
  {
    name: "account-gallery-empty",
    html: doc(
      "Account gallery",
      GALLERY_CSS,
      `<main class="np-container-narrow" style="padding:24px 16px">${renderToStaticMarkup(
        <OwnerGallerySection
          view={{ pairs: [], befores: [], afters: [], max: OWNER_GALLERY_MAX_PAIRS, photoLinkOn: realOwnerConditionsMet(), available: true }}
          addAction={noop}
          captionAction={noop}
          moveAction={noop}
          removeAction={noop}
        />,
      )}</main>`,
    ),
  },
];

async function main(): Promise<void> {
  for (const p of pages) writeFileSync(join(OUT_HTML, `${label}-${p.name}.html`), p.html, "utf8");
  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  await context.route("file:///_fonts/**", async (route) => {
    const body = fontFileForPath(new URL(route.request().url()).pathname);
    if (body) await route.fulfill({ status: 200, contentType: "font/woff2", body });
    else await route.abort();
  });
  let failed = false;
  for (const p of pages) {
    for (const width of WIDTHS) {
      const page = await context.newPage();
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(`file://${join(process.cwd(), OUT_HTML, `${label}-${p.name}.html`)}`, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      // The whole landing page is about 30,000 pixels tall at 2x; only its two changed sections are kept.
      if (p.name !== "landing") await page.screenshot({ path: join(OUT_PNG, `${label}-${p.name}-${width}.png`), fullPage: true });
      if (p.name === "landing") {
        // The two sections the flip changes, cropped, so the difference reads without the full page.
        // The sticky header would sit over a cropped section; pin it to the top of the page for the crops.
        await page.addStyleTag({ content: "header{position:static!important}" });
        for (const [crop, id] of [["deliverables", "what-you-get"], ["steps", "how-it-works"]] as const) {
          await page.locator(`section#${id}`).screenshot({ path: join(OUT_PNG, `${label}-landing-${crop}-${width}.png`) });
        }
      }
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      if (scrollWidth > width) {
        process.stderr.write(`${p.name} at ${width}: scrolls sideways (${scrollWidth})\n`);
        failed = true;
      }
      await page.close();
    }
  }
  await browser.close();
  process.stdout.write(`${label}: photo link on = ${realOwnerConditionsMet()}; wrote ${pages.length * WIDTHS.length} shots to ${OUT_PNG}\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(3);
});
