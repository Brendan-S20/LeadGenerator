/**
 * Visual proof for the custom order form (issue #178, Shop 5 of 8).
 *
 * Runs the real code with no server and no database: the fictional
 * "Birch Lane Print Co." of the storefront proof (a 555 number, no real
 * business), rendered by `renderSite` in the apparel_print pack, and the
 * custom order page built by the same serve step the tenant route calls
 * (`serveCustomOrderPage`), both inert (as every site serves today) and live
 * (as it would with SHOP_ENABLED, CUSTOM_ORDER_INTAKE_APPROVED and a public,
 * paid, published tenant). The browser runs with JavaScript off. Shoots 390
 * and 1280 and exits nonzero if a page scrolls sideways or carries a script
 * that is not JSON-LD.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-custom-order.ts
 *
 * Writes out/screenshots/custom-order/<theme>-<state>.html and
 * .helm/screenshots/issue-178/<theme>-<state>-<width>.png.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderSite } from "@/lib/render/html";
import { BusinessFacts, Section, SitePlan, type SitePage } from "@/lib/schemas/site";
import type { ThemeId } from "@/lib/design/themes";
import { fontFileForPath } from "@/lib/design/fonts/serve";
import { CUSTOM_ORDER_PAGE_PATH } from "@/lib/schemas/custom-order";
import { memoryCustomOrderFileStore } from "@/lib/providers/db/custom-order-files";
import type { CustomOrderServeDeps } from "@/app/_lib/shop/custom-order-serve";
import Module from "node:module";

// The custom order page reuses the quote form's pinned consent line, whose
// module reaches the control site's chrome and its brand image imports. Next
// bundles those; plain Node cannot, so an image import loads as an empty
// stand-in here. Nothing in the tenant page reads it.
(Module as unknown as { _extensions: Record<string, (m: { exports: unknown }) => void> })._extensions[".webp"] = (m) => {
  m.exports = { src: "", width: 1, height: 1 };
};
for (const ext of [".png", ".jpg", ".svg"]) (Module as unknown as { _extensions: Record<string, (m: { exports: unknown }) => void> })._extensions[ext] = (m) => {
  m.exports = { src: "", width: 1, height: 1 };
};

const SLUG = "birch-lane-print";
const SITE = `https://${SLUG}.customerready.app`;
const THEMES: readonly ThemeId[] = ["harbor", "heritage"];
const WIDTHS = [390, 1280] as const;
const OUT_HTML = "out/screenshots/custom-order";
const OUT_PNG = ".helm/screenshots/issue-178";
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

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
  const { serveCustomOrderPage } = await import("@/app/_lib/shop/custom-order-serve");
  const { plan, pages } = sitePages();
  const base: CustomOrderServeDeps = {
    shopOn: true,
    intakeOn: false,
    pack: async () => "apparel_print",
    business: async () => ({ name: facts().displayName, phone: facts().phone ?? null }),
    state: async () => ({ live: false, reason: "preview" }),
    files: () => null,
    now: () => new Date("2026-11-11T15:00:00Z"),
  };
  const live: CustomOrderServeDeps = {
    ...base,
    intakeOn: true,
    files: () => memoryCustomOrderFileStore(() => true),
    state: async () => ({ live: true, slug: SLUG, pack: "apparel_print", fields: ["name", "phone", "email", "message"], secret: "screenshot-only-not-a-real-secret-0000", store: null as never }),
  };
  const docs: { name: string; html: string }[] = [];
  for (const theme of THEMES) {
    const home = renderSite({ facts: facts(), plan: { ...plan, theme }, pages, activePath: "/", siteUrl: SITE, previewBanner: false });
    for (const [state, deps] of [["inert", base], ["live", live]] as const) {
      const r = await serveCustomOrderPage(SLUG, CUSTOM_ORDER_PAGE_PATH, home, "public", deps);
      if (!r || r.kind !== "page") throw new Error(`${theme} ${state}: ${r?.kind ?? "null"}`);
      if (r.live !== (state === "live")) throw new Error(`${theme} ${state}: live=${r.live}`);
      docs.push({ name: `${theme}-${state}`, html: r.html });
    }
  }
  for (const d of docs) writeFileSync(join(OUT_HTML, `${d.name}.html`), d.html, "utf8");

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 2, javaScriptEnabled: false });
  await context.route("file:///_fonts/**", async (route) => {
    const body = fontFileForPath(new URL(route.request().url()).pathname);
    if (body) await route.fulfill({ status: 200, contentType: "font/woff2", body });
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
      const { scrollWidth, forms, smallTargets } = await tab.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        forms: [...document.querySelectorAll("form")].map((f) => `${f.getAttribute("action")} ${f.getAttribute("enctype")}`),
        smallTargets: [...document.querySelectorAll(".custom-order input:not([type=hidden]):not([tabindex='-1']), .custom-order button")].filter((e) => e.getBoundingClientRect().height < 44).length,
      }));
      console.log(`${d.name} ${width}: scrollWidth=${scrollWidth} forms=${JSON.stringify(forms)} controlsUnder44px=${smallTargets}`);
      if (scrollWidth > width || smallTargets > 0) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
