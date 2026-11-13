/**
 * Visual proof for checkout, orders, shipping, pickup and the Stripe Tax
 * choice (issue #177, Shop 4 of 8).
 *
 * Runs the real code with no server, no database and no Stripe: the
 * settings, Connect and order stores in memory, the real /account/shop/settings
 * and /account/shop/orders renders with the product surface CSS, and the
 * tenant site's /shop/thanks and /shop/canceled pages built by the same serve
 * step the tenant route calls (`serveShopPage`). The shop is enabled for this
 * process only, through the deps every page takes (`enabled: true`): no
 * environment variable is read or set, and SHOP_ENABLED stays off everywhere.
 *
 * Every business, buyer and order is SYNTHETIC: "Birch Lane Print Co." is
 * fictional with a 555 number, the buyer is "Sample Buyer" at an example.test
 * address on "Example St", the Stripe ids are made up and test-shaped. No real
 * business, no network, no secrets. Shoots 390 and 1280 and exits nonzero if a
 * page scrolls sideways.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-shop-checkout.tsx
 *
 * Writes out/screenshots/shop-checkout/<name>.html and
 * .helm/screenshots/issue-177/<name>-<width>.png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OrderDetailView, OrdersListView, SettingsView } from "@/app/control/account/shop/orders-view";
import { orderMessage, settingsMessage } from "@/app/_lib/shop/order-copy";
import { ownerOrderView, ownerOrdersView } from "@/app/_lib/shop/orders";
import { ownerSettingsView } from "@/app/_lib/shop/settings";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { serveShopPage, type StorefrontDeps } from "@/app/_lib/shop/storefront-serve";
import { fontFileForPath } from "@/lib/design/fonts/serve";
import { renderSite } from "@/lib/render/html";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { memoryOrderStore, memorySettingsStore, type PaidOrderInput } from "@/lib/providers/db/shop-orders";
import { memoryConnectStore } from "@/lib/providers/db/stripe-connect";
import { BusinessFacts, Section, SitePlan, type SitePage } from "@/lib/schemas/site";

const SLUG = "birch-lane-print";
const SITE = `https://${SLUG}.customerready.app`;
const SECRET = "screenshot-only-not-a-real-secret-0000";
const TZ = "America/Detroit";
const WIDTHS = [390, 1280] as const;
const OUT_HTML = "out/screenshots/shop-checkout";
const OUT_PNG = ".helm/screenshots/issue-177";
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

const at = (s: string) => new Date(s);
const ACT = { by: "owner:demo", at: at("2026-11-12T14:00:00Z") };
const noop = async () => {};

function facts(): BusinessFacts {
  return BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-000000000177",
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
      metaDescription: "Screen printed and embroidered shirts, hoodies and hats from a shop in Ferndale.",
      sections: [
        s({ kind: "hero", heading: "Shirts, hoodies and hats, printed in Ferndale", body: "Order from the shop online.", actions: [{ label: "Shop Now", href: "/shop", kind: "anchor" }] }),
        s({ kind: "catalog", eyebrow: "In the shop", heading: "What we have ready to order", body: "Pick a size and color." }),
        s({ kind: "cta", heading: "Ready when you are", actions: [{ label: "Shop Now", href: "/shop", kind: "anchor" }] }),
      ],
    },
  ];
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "harbor",
    pack: "apparel_print",
    pages: [{ path: "/", title: pages[0]!.title, navLabel: "Home", purpose: "Sell online", sections: ["hero", "catalog", "cta"] }],
  });
  return { plan, pages };
}

async function main(): Promise<void> {
  const catalog = memoryCatalogStore();
  const hoodie = await catalog.saveProduct(SLUG, hoodieDraft(), ACT);
  const settings = memorySettingsStore();
  const connect = memoryConnectStore();
  const orders = memoryOrderStore({ catalog });
  await connect.saveAccount(SLUG, { accountId: "acct_1SAMPLEonly00", chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, disabledReason: null, livemode: false }, ACT.at);

  // The sample order: a shipped hoodie order, paid in test mode, from a fictional buyer.
  const sBlack = hoodie.variants.find((v) => hoodie.options.find((o) => o.id === v.sizeOptionId)?.value === "S" && hoodie.options.find((o) => o.id === v.colorOptionId)?.value === "Black")!;
  const xlNavy = hoodie.variants.find((v) => hoodie.options.find((o) => o.id === v.sizeOptionId)?.value === "XL" && hoodie.options.find((o) => o.id === v.colorOptionId)?.value === "Navy")!;
  const paid: PaidOrderInput = {
    tenantSlug: SLUG,
    checkoutSessionId: "cs_test_SAMPLEonly0000000000001",
    paymentIntentId: "pi_SAMPLEonly0000000000001",
    accountId: "acct_1SAMPLEonly00",
    fulfillment: "ship",
    shippingLabel: "Standard shipping",
    shippingCents: 600,
    subtotalCents: 11800,
    taxCents: 708,
    totalCents: 13108,
    taxChoice: "on",
    buyerName: "Sample Buyer",
    buyerEmail: "sample.buyer@example.test",
    address: { name: "Sample Buyer", line1: "123 Example St", line2: "Apt 4", city: "Ferndale", state: "MI", postalCode: "48220", country: "US" },
    pickupInstructions: null,
    lines: [
      { productId: hoodie.id, productName: hoodie.name, variantId: sBlack.id, variantLabel: "Size S, Color Black", personalization: "Coach Rivera", qty: 2, unitCents: 3800, totalCents: 7600 },
      { productId: hoodie.id, productName: hoodie.name, variantId: xlNavy.id, variantLabel: "Size XL, Color Navy", personalization: null, qty: 1, unitCents: 4200, totalCents: 4200 },
    ],
    paidAt: at("2026-11-12T15:05:00Z"),
  };
  const recorded = await orders.recordPaid("evt_SAMPLEonly1", paid);
  if (recorded.outcome !== "created") throw new Error("sample order refused");
  await orders.recordNotify(SLUG, recorded.order.id, true, at("2026-11-12T15:06:00Z"));
  // A second, pickup order, already picked up, so the list shows two states.
  const pickup = await orders.recordPaid("evt_SAMPLEonly2", {
    ...paid,
    checkoutSessionId: "cs_test_SAMPLEonly0000000000002",
    paymentIntentId: "pi_SAMPLEonly0000000000002",
    fulfillment: "pickup",
    shippingLabel: null,
    shippingCents: 0,
    totalCents: 12508,
    buyerName: "Pat Example",
    buyerEmail: "pat@example.test",
    address: null,
    pickupInstructions: "Side door on Nine Mile, weekdays 10 to 6. Bring your order reference.",
    paidAt: at("2026-11-11T18:30:00Z"),
  });
  if (pickup.outcome !== "created") throw new Error("pickup order refused");
  await orders.setStatus(SLUG, pickup.order.id, "picked_up", { by: "owner:demo", at: at("2026-11-12T16:00:00Z") });

  const pages: { name: string; html: string }[] = [];
  const page = (name: string, body: React.ReactElement) => {
    pages.push({
      name,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Store ${name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${renderToStaticMarkup(body)}</body></html>`,
    });
  };

  // /account/shop/settings, before any choice: every blocker named, no radio preselected.
  const closed = await ownerSettingsView(SLUG, { settings, connect, enabled: true });
  page("01-settings-nothing-chosen", <SettingsView view={closed} taxAction={noop} deliveryAction={noop} timeZone={TZ} />);

  // The owner picks Stripe Tax on and sets one flat rate plus pickup: checkout open.
  await settings.chooseTax(SLUG, "on", ACT);
  await settings.saveDelivery(SLUG, { shipping: [{ label: "Standard shipping", cents: 600 }], pickup: { instructions: "Side door on Nine Mile, weekdays 10 to 6. Bring your order reference." } }, ACT);
  const open = await ownerSettingsView(SLUG, { settings, connect, enabled: true });
  page("02-settings-checkout-open", <SettingsView view={open} taxAction={noop} deliveryAction={noop} message={settingsMessage("delivery_saved")} timeZone={TZ} />);

  // /account/shop/orders: the list, then the shipped order's own page.
  page("03-orders-list", <OrdersListView view={await ownerOrdersView(SLUG, { store: orders, enabled: true })} timeZone={TZ} />);
  page("04-order-shipped", <OrderDetailView view={await ownerOrderView(SLUG, recorded.order.id, { store: orders, enabled: true })} markAction={noop} timeZone={TZ} />);
  page("05-order-picked-up", <OrderDetailView view={await ownerOrderView(SLUG, pickup.order.id, { store: orders, enabled: true })} markAction={noop} message={orderMessage("picked_up")} timeZone={TZ} />);

  // The tenant site's return pages, through the same serve step the route calls.
  const deps: StorefrontDeps = {
    enabled: true,
    store: catalog,
    secret: SECRET,
    business: async () => facts().displayName,
    checkout: {
      settings,
      connect,
      orders,
      provider: { createSession: async () => { throw new Error("never called by a screenshot"); } },
      originFor: () => SITE,
      newKey: () => "shot",
    },
  };
  const { plan, pages: sitePageList } = sitePages();
  const home = renderSite({ facts: facts(), plan, pages: sitePageList, activePath: "/", siteUrl: SITE, previewBanner: false });
  const tenant: [string, string, string | null][] = [
    ["06-thanks-pickup-order", "/shop/thanks", pickup.order.checkoutSessionId],
    ["07-thanks-before-webhook", "/shop/thanks", "cs_test_SAMPLEnotYetRecorded0"],
    ["08-canceled", "/shop/canceled", null],
  ];
  for (const [name, path, session] of tenant) {
    const r = await serveShopPage(SLUG, path, home, { cookie: null, notice: null, session }, deps);
    if (!r || r.kind !== "page") throw new Error(`${name}: ${r?.kind ?? "null"}`);
    pages.push({ name, html: r.html });
  }

  for (const p of pages) writeFileSync(join(OUT_HTML, `${p.name}.html`), p.html, "utf8");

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
  await context.route("file:///_media/**", (route) => route.abort());
  const tab = await context.newPage();
  for (const p of pages) {
    for (const width of WIDTHS) {
      await tab.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await tab.goto(`file://${join(process.cwd(), OUT_HTML, `${p.name}.html`)}`, { waitUntil: "load" });
      await tab.screenshot({ path: join(OUT_PNG, `${p.name}-${width}.png`), fullPage: true });
      const scrollWidth = await tab.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth}`);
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
