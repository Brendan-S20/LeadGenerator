import { loadProspect } from "@/app/_lib/sites/store";
import type { GoodsCheckoutProvider } from "@/lib/providers/billing/stripe-goods-checkout";
import type { Catalog, CatalogStore } from "@/lib/providers/db/shop-catalog";
import { CHECKOUT_SESSION_ID, type Order, type ShopOrderStore, type ShopSettingsStore } from "@/lib/providers/db/shop-orders";
import type { ConnectStore } from "@/lib/providers/db/stripe-connect";
import { cartSecret, cartView, decodeCart } from "./cart";
import { secureRequest } from "./cart-post";
import { appCatalogStore } from "./catalog-wiring";
import { shopEnabled } from "./flag";
import { appGoodsCheckoutProvider, appOrderStore, appSettingsStore } from "./orders-wiring";
import { checkoutReadiness, type CheckoutOffer } from "./settings";
import { appConnectStore } from "./wiring";
import {
  canceledPage,
  canonicalOrigin,
  cartPage,
  categoryPage,
  noticeOf,
  productPage,
  shopDocument,
  shopPage,
  shopRouteOf,
  shopSitemapPaths,
  tenantSitemapXml,
  thanksPage,
  visibleProducts,
  withFeaturedProducts,
  withShopNavLink,
  type ShopInput,
  type ShopPage,
} from "./storefront";

/**
 * Issue #176: the storefront's serve step, between the tenant route and the
 * pure pages in `./storefront`. Every answer here is "not a shop request"
 * unless all three hold: SHOP_ENABLED is exactly `true`, a catalog store is
 * wired (in postgres mode, not until migration 0056 is applied), and the
 * tenant has at least one product that is not hidden. Otherwise the route
 * carries on exactly as before, so `/shop` is the ordinary 404.
 *
 * Who may see the page is decided upstream, as for every tenant page: the
 * preview share token in the middleware, or the published host's SQL rule.
 */

/**
 * Issue #177: what the cart page and `/_checkout` need beyond the catalog.
 * Absent (a test's deps, or files mode before the stores exist), checkout is
 * closed and the cart says so.
 */
export interface CheckoutDeps {
  readonly settings: ShopSettingsStore | null;
  readonly connect: ConnectStore | null;
  readonly orders: ShopOrderStore | null;
  readonly provider: GoodsCheckoutProvider;
  /** The tenant's own origin for Stripe's return URLs: the request's scheme and host. */
  originFor(req: Request, host: string): string;
  /** A fresh idempotency key part per attempt. */
  newKey(): string;
}

export interface StorefrontDeps {
  readonly enabled: boolean;
  readonly store: CatalogStore | null;
  readonly secret: string | null;
  readonly checkout?: CheckoutDeps;
  business(slug: string): Promise<string | null>;
}

export function defaultCheckoutDeps(): CheckoutDeps {
  return {
    settings: appSettingsStore(),
    connect: appConnectStore(),
    orders: appOrderStore(),
    provider: appGoodsCheckoutProvider(),
    originFor: (req, host) => `${secureRequest(req) ? "https" : "http"}://${host}`,
    newKey: () => globalThis.crypto.randomUUID(),
  };
}

export function defaultStorefrontDeps(): StorefrontDeps {
  return {
    enabled: shopEnabled(),
    store: appCatalogStore(),
    secret: cartSecret(),
    checkout: defaultCheckoutDeps(),
    business: async (slug) => (await loadProspect(slug))?.facts.displayName ?? null,
  };
}

let override: StorefrontDeps | undefined;

/** Test hook. `undefined` restores the real deps. */
export function setStorefrontDepsForTests(deps: StorefrontDeps | undefined): void {
  override = deps;
}

export const storefrontDeps = (): StorefrontDeps => override ?? defaultStorefrontDeps();

/** The tenant's catalog when the shop serves at all, else null. A read error throws. */
async function liveCatalog(slug: string, deps: StorefrontDeps): Promise<Catalog | null> {
  if (!deps.enabled || !deps.store) return null;
  const catalog = await deps.store.catalog(slug);
  return visibleProducts(catalog).length > 0 ? catalog : null;
}

export type ShopServe =
  | { readonly kind: "page"; readonly html: string; readonly form: boolean; readonly checkout: boolean }
  | { readonly kind: "not_found" }
  | { readonly kind: "error" };

/**
 * A shop page for this path, or null when the path is not a shop path or the
 * shop does not serve for this tenant. `cookie` is the raw cart cookie; a
 * cart from another tenant or with a bad signature reads as empty.
 */
export async function serveShopPage(
  slug: string,
  path: string,
  home: string,
  request: { readonly cookie: string | null | undefined; readonly notice: string | null; readonly session?: string | null },
  deps: StorefrontDeps = storefrontDeps(),
): Promise<ShopServe | null> {
  const route = shopRouteOf(path);
  if (route === null) return null;
  let catalog: Catalog | null;
  let business: string | null;
  try {
    catalog = await liveCatalog(slug, deps);
    if (catalog === null) return null;
    business = await deps.business(slug);
  } catch {
    return { kind: "error" };
  }
  const origin = canonicalOrigin(home);
  if (business === null || origin === null) return { kind: "not_found" };
  const cart = decodeCart(slug, request.cookie, deps.secret);
  const input: ShopInput = { business, origin, catalog, cart, notice: noticeOf(request.notice) };
  let page: ShopPage | null;
  switch (route.kind) {
    case "shop":
      page = shopPage(input);
      break;
    case "category":
      page = categoryPage(input, route.slug);
      break;
    case "product":
      page = productPage(input, route.id);
      break;
    case "cart": {
      let offer: CheckoutOffer | null = null;
      try {
        offer = await checkoutOffer(slug, deps);
      } catch {
        return { kind: "error" };
      }
      page = cartPage(input, cartView(cart, catalog), offer);
      break;
    }
    case "thanks": {
      let order: Order | null = null;
      try {
        order = await recordedOrder(slug, request.session ?? null, deps);
      } catch {
        return { kind: "error" };
      }
      page = thanksPage(input, order);
      break;
    }
    case "canceled":
      page = canceledPage(input);
      break;
  }
  if (page === null) return { kind: "not_found" };
  const html = shopDocument(home, page);
  return html === null ? { kind: "not_found" } : { kind: "page", html, form: page.form, checkout: page.checkout === true };
}

/** The checkout offer for the cart page, or null while checkout is closed for this tenant. */
async function checkoutOffer(slug: string, deps: StorefrontDeps): Promise<CheckoutOffer | null> {
  if (!deps.checkout) return null;
  const readiness = await checkoutReadiness(slug, { settings: deps.checkout.settings, connect: deps.checkout.connect, enabled: deps.enabled });
  return readiness.open ? readiness.offer : null;
}

/** The order the thank-you page shows, by the session id Stripe put in the return URL, this tenant's only. */
async function recordedOrder(slug: string, session: string | null, deps: StorefrontDeps): Promise<Order | null> {
  if (!deps.checkout?.orders || session === null || !CHECKOUT_SESSION_ID.test(session)) return null;
  return deps.checkout.orders.bySession(slug, session);
}

/**
 * A stored page as it serves with the shop on: the Shop link in the main
 * menu (docs/08: a page reached only from a sitemap reads as a doorway) and,
 * on a page with a catalog band, the featured products. Unchanged when the
 * shop does not serve; a catalog read error also leaves the page unchanged,
 * because the page itself is fine without the shop.
 */
export async function serveWithShop(html: string, slug: string, deps: StorefrontDeps = storefrontDeps()): Promise<string> {
  let catalog: Catalog | null;
  try {
    catalog = await liveCatalog(slug, deps);
  } catch {
    return html;
  }
  if (catalog === null) return html;
  return withShopNavLink(withFeaturedProducts(html, catalog), false);
}

/**
 * The shop's sitemap paths for a tenant while the shop serves (issue #41:
 * the one per-tenant sitemap lists them beside the site's own pages, only
 * for an index-approved site, which the tenant route decides). Empty when
 * the shop does not serve. A catalog read error throws, so the route can
 * answer its retry page rather than a sitemap missing half its pages.
 */
export async function shopSitemapPathsFor(slug: string, deps: StorefrontDeps = storefrontDeps()): Promise<string[]> {
  const catalog = await liveCatalog(slug, deps);
  return catalog === null ? [] : shopSitemapPaths(catalog);
}

/**
 * `/sitemap.xml` for a published tenant with the shop on: its own pages and
 * the shop's. Null, so the route keeps its 404, when the site is not
 * indexable or the shop does not serve. A site whose pages are noindex lists
 * nothing (Brendan's #41 decision: only approved sites list pages).
 *
 * `indexable` is the caller's answer for this site, the same one its pages
 * are served with: #185's per-site `siteIndexable`. This module never
 * decides it. The tenant route now builds its one sitemap from
 * `shopSitemapPathsFor`; this stays for the storefront's own tests.
 */
export async function shopSitemap(
  slug: string,
  home: string,
  pagePaths: readonly string[],
  indexable: boolean,
  deps: StorefrontDeps = storefrontDeps(),
): Promise<string | null> {
  if (!indexable) return null;
  const catalog = await liveCatalog(slug, deps);
  const origin = canonicalOrigin(home);
  if (catalog === null || origin === null) return null;
  return tenantSitemapXml(origin, [...pagePaths, ...shopSitemapPaths(catalog)]);
}
