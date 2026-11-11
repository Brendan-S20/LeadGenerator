import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { SHOP_FORM_CSP, TENANT_SITE_CSP, LIVE_LEAD_FORM_CSP } from "@/app/site/csp";
import { memoryCatalogStore, type Catalog, type CatalogProduct, type CatalogStore } from "@/lib/providers/db/shop-catalog";
import { PACKS } from "@/lib/industry/packs";
import { EMPTY_CART } from "./cart";
import { hoodieDraft } from "./testing";
import {
  categorySlugs,
  productBuyable,
  productJsonLd,
  productPage,
  shopDocument,
  shopRouteOf,
  shopSitemapPaths,
  tenantSitemapXml,
  withFeaturedProducts,
  type ShopInput,
} from "./storefront";
import { shopSitemap, serveShopPage, type StorefrontDeps } from "./storefront-serve";

const SLUG = "alpha-apparel";
const ACT = { by: "owner:test", at: new Date("2026-11-11T12:00:00Z") };
let store: CatalogStore;
let hoodie: CatalogProduct;
let catalog: Catalog;

const HOME = `<!doctype html><html><head><meta charset="utf-8"><title>Alpha</title><meta name="description" content="x"><link rel="canonical" href="https://alpha.example/">
<script type="application/ld+json">{"@type":"LocalBusiness"}</script></head><body><header><nav aria-label="Main"><a href="/" aria-current="page">Home</a></nav></header>
<main id="main">
<section id="hero" class="band"><div class="wrap"><div class="band-head"><h1>Alpha</h1></div></div></section>
<section id="catalog" class="band k-catalog alt">
    <div class="wrap">
      <div class="band-head">
      <h2>Shirts we print every week</h2>
      </div>
      <div class="band-body"><ul><li>written list</li></ul></div>
    </div>
  </section>
</main><footer></footer></body></html>`;

const input = (over: Partial<ShopInput> = {}): ShopInput => ({ business: "Alpha Shirts", origin: "https://alpha.example", catalog, cart: EMPTY_CART, notice: null, ...over });

beforeEach(async () => {
  store = memoryCatalogStore();
  hoodie = await store.saveProduct(SLUG, hoodieDraft(), ACT);
  catalog = await store.catalog(SLUG);
});

describe("shop routes", () => {
  it("names only the four shop shapes", () => {
    expect(shopRouteOf("/shop")).toEqual({ kind: "shop" });
    expect(shopRouteOf("/cart")).toEqual({ kind: "cart" });
    expect(shopRouteOf("/shop/c/team-wear")).toEqual({ kind: "category", slug: "team-wear" });
    expect(shopRouteOf(`/shop/p/${hoodie.id}`)).toEqual({ kind: "product", id: hoodie.id });
    for (const p of ["/shop/", "/shop/p/nope", "/shop/c/Team", "/shop/c/a/b", "/cart/x", "/", "/shopping"]) expect(shopRouteOf(p), p).toBeNull();
  });

  it("gives categories unique slugs in the owner's order", () => {
    const slugs = categorySlugs([
      { id: "00000000-0000-4000-8000-000000000001", name: "T-shirts", position: 0 },
      { id: "00000000-0000-4000-8000-000000000002", name: "T shirts", position: 1 },
    ]);
    expect([...slugs.values()]).toEqual(["t-shirts", "t-shirts-00000000"]);
  });
});

describe("buyable", () => {
  it("is false for hidden, sold out, or every combination at zero", async () => {
    expect(productBuyable(hoodie)).toBe(true);
    expect(productBuyable({ ...hoodie, hidden: true })).toBe(false);
    expect(productBuyable({ ...hoodie, soldOut: true })).toBe(false);
    expect(productBuyable({ ...hoodie, variants: hoodie.variants.map((v) => ({ ...v, stockCount: 0 })) })).toBe(false);
  });

  it("draws no add-to-cart form for a product with every combination sold out", () => {
    const allOut = { ...catalog, products: [{ ...hoodie, variants: hoodie.variants.map((v) => ({ ...v, soldOut: true })) }] };
    const page = productPage(input({ catalog: allOut }), hoodie.id)!;
    expect(page.form).toBe(false);
    expect(page.main).not.toContain("<form");
    expect(page.main).toContain("Sold out");
  });
});

describe("escaping", () => {
  it("escapes owner text in the page and keeps the JSON-LD inert", async () => {
    const evil = await store.saveProduct(SLUG, { ...hoodieDraft({ name: `</script><script>alert(1)</script>"<b>` }), variants: [] }, ACT);
    const cat = await store.catalog(SLUG);
    const page = productPage(input({ catalog: cat }), evil.id)!;
    const html = shopDocument(HOME, page)!;
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<b>");
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect((JSON.parse(ld) as { name: string }).name).toBe(`</script><script>alert(1)</script>"<b>`);
  });
});

describe("the shop page in the site's chrome", () => {
  it("replaces main, sets title and canonical, drops the home's LocalBusiness and adds a current Shop link", () => {
    const html = shopDocument(HOME, productPage(input(), hoodie.id)!)!;
    expect(html).toContain("<title>Club hoodie | Alpha Shirts</title>");
    expect(html).toContain(`<link rel="canonical" href="https://alpha.example/shop/p/${hoodie.id}">`);
    expect(html).not.toContain("LocalBusiness");
    expect(html).toContain('<a href="/">Home</a><a href="/shop" aria-current="page">Shop</a></nav>');
    expect(html).not.toContain("written list");
  });

  it("writes one Offer per combination, prices in dollars, availability from stock", () => {
    const ld = productJsonLd(hoodie, "https://alpha.example", "Alpha Shirts");
    expect(ld["@type"]).toBe("Product");
    const offers = ld.offers as { price: string; availability: string }[];
    expect(offers).toHaveLength(12);
    expect(new Set(offers.map((o) => o.price))).toEqual(new Set(["38.00", "42.00"]));
  });
});

describe("featured products on the home page", () => {
  it("fills the catalog band with products and a link to the shop, keeping its heading", () => {
    const html = withFeaturedProducts(HOME, catalog);
    expect(html).toContain("<h2>Shirts we print every week</h2>");
    expect(html).toContain(`href="/shop/p/${hoodie.id}"`);
    expect(html).toContain('<a class="btn solid" href="/shop"><span>See the Whole Shop</span></a>');
    expect(html).not.toContain("written list");
    expect(html.match(/<\/section>/g)).toHaveLength(2);
  });

  it("leaves a page with no catalog band, or a shop with nothing visible, unchanged", async () => {
    expect(withFeaturedProducts(HOME.replace('id="catalog"', 'id="services"'), catalog)).toBe(HOME.replace('id="catalog"', 'id="services"'));
    await store.setProductFlags(SLUG, hoodie.id, { hidden: true }, ACT);
    expect(withFeaturedProducts(HOME, await store.catalog(SLUG))).toBe(HOME);
  });
});

describe("sitemap", () => {
  it("lists the shop, shown categories and visible products, never a hidden one or the cart", async () => {
    const cat = await store.saveCategory(SLUG, { name: "Team wear" });
    const tee = await store.saveProduct(SLUG, { ...hoodieDraft({ name: "Team tee", categoryId: cat.id }), variants: [] }, ACT);
    const hidden = await store.saveProduct(SLUG, { ...hoodieDraft({ name: "Draft" }), variants: [] }, ACT);
    await store.setProductFlags(SLUG, hidden.id, { hidden: true }, ACT);
    const paths = shopSitemapPaths(await store.catalog(SLUG));
    expect(paths).toEqual(["/shop", "/shop/c/team-wear", `/shop/p/${hoodie.id}`, `/shop/p/${tee.id}`]);
    const xml = tenantSitemapXml("https://alpha.example", ["/", "/about", ...paths]);
    expect(xml).toContain("<loc>https://alpha.example/</loc>");
    expect(xml).toContain(`<loc>https://alpha.example/shop/p/${tee.id}</loc>`);
    expect(xml).not.toContain(hidden.id);
    expect(xml).not.toContain("/cart");
  });

  it("is null while the shop does not serve", async () => {
    const off: StorefrontDeps = { enabled: false, store, secret: null, business: async () => "Alpha" };
    expect(await shopSitemap(SLUG, HOME, ["/"], true, off)).toBeNull();
    expect(await shopSitemap(SLUG, HOME, ["/"], true, { ...off, enabled: true })).toContain("/shop/p/");
  });

  it("is null for a site that is not indexable, with the shop on and products visible (#41)", async () => {
    const on: StorefrontDeps = { enabled: true, store, secret: null, business: async () => "Alpha" };
    expect(await shopSitemap(SLUG, HOME, ["/", "/about"], false, on)).toBeNull();
    // The catalog is not even read for a noindex site.
    const unread: CatalogStore = { ...store, catalog: async () => { throw new Error("read"); } };
    expect(await shopSitemap(SLUG, HOME, ["/"], false, { ...on, store: unread })).toBeNull();
  });
});

describe("serveShopPage", () => {
  const on = (): StorefrontDeps => ({ enabled: true, store, secret: "k".repeat(40), business: async () => "Alpha Shirts" });

  it("is null for a non-shop path, the shop off, no store, or nothing visible", async () => {
    const req = { cookie: null, notice: null };
    expect(await serveShopPage(SLUG, "/about", HOME, req, on())).toBeNull();
    expect(await serveShopPage(SLUG, "/shop", HOME, req, { ...on(), enabled: false })).toBeNull();
    expect(await serveShopPage(SLUG, "/shop", HOME, req, { ...on(), store: null })).toBeNull();
    expect(await serveShopPage("someone-else", "/shop", HOME, req, on())).toBeNull();
    expect(await serveShopPage(SLUG, "/shop", HOME, req, on())).toMatchObject({ kind: "page", form: false });
  });

  it("answers a catalog read error as an error, not a page", async () => {
    const broken: CatalogStore = { ...store, catalog: async () => { throw new Error("db down"); } };
    expect(await serveShopPage(SLUG, "/shop", HOME, { cookie: null, notice: null }, { ...on(), store: broken })).toEqual({ kind: "error" });
  });
});

describe("the CSP and the gate (issue #176)", () => {
  beforeAll(() => {
    process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  });

  it("the shop form policy keeps script-src 'none' and posts to its own origin only", () => {
    expect(SHOP_FORM_CSP).toContain("script-src 'none'");
    expect(SHOP_FORM_CSP).toContain("form-action 'self'");
    expect(SHOP_FORM_CSP).not.toContain("stripe");
    expect(TENANT_SITE_CSP).toContain("script-src 'none'");
    expect(SHOP_FORM_CSP).toBe(LIVE_LEAD_FORM_CSP);
  });

  it("refuses /_cart on the control host", async () => {
    const res = await middleware(new NextRequest(new URL("http://customerready.app/_cart"), { method: "POST", headers: new Headers({ host: "customerready.app" }) }));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("keeps the share-token gate on a preview host's shop and cart", async () => {
    const host = "alpha-apparel.customerready.app";
    for (const path of ["/shop", "/cart", "/_cart"]) {
      const res = await middleware(new NextRequest(new URL(`http://${host}${path}`), { headers: new Headers({ host }) }));
      expect(res.status, path).toBe(404);
      expect(res.headers.get("X-Robots-Tag"), path).toBe("noindex, nofollow");
    }
    const token = await mintPreviewToken("alpha-apparel");
    const admitted = await middleware(new NextRequest(new URL(`http://${host}/_cart`), { method: "POST", headers: new Headers({ host, cookie: `${PREVIEW_COOKIE}=${token}` }) }));
    expect(new URL(admitted.headers.get("x-middleware-rewrite") ?? "http://x/").pathname).toBe("/site/_cart");
    expect(admitted.headers.get("Cache-Control")).toBe("no-store, private");
  });
});

describe("the apparel and print pack", () => {
  it("leads with the catalog band, never a call-us plumber order, and draws no quote form until #178", () => {
    const p = PACKS.apparel_print;
    expect(p.home.slice(0, 2)).toEqual(["hero", "catalog"]);
    expect(p.home).toEqual(expect.arrayContaining(["services", "about", "reviews", "faq"]));
    expect(p.cta.primary).toBe("Shop Now");
    expect(p.home).not.toContain("availability");
    expect(p.leadForm).toBeNull();
  });
});
