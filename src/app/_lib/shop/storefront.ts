import { jsonForScript } from "@/lib/render/html";
import {
  variantPriceCents,
  variantSoldOut,
  type Catalog,
  type CatalogCategory,
  type CatalogProduct,
  type ProductOption,
  type ProductVariant,
} from "@/lib/providers/db/shop-catalog";
import type { Order } from "@/lib/providers/db/shop-orders";
import { CART_LIMITS, CART_PAGE_PATH, CART_PATH, cartCount, productPath, type Cart, type CartLineView, type CartNotice, type CartView } from "./cart";
import { CANCELED_PATH, CHECKOUT_PATH, THANKS_PATH } from "./checkout";
import {
  BACK_TO_CART,
  BACK_TO_SHOP,
  CANCELED_LINE,
  CANCELED_TITLE,
  CART_CHECKOUT_CLOSED,
  CART_CHECKOUT_OPEN_TAX_OFF,
  CART_CHECKOUT_OPEN_TAX_ON,
  CART_DELIVERY_LEGEND,
  CART_PAY_BUTTON,
  CART_PAY_NOTE,
  CART_PICKUP_LABEL,
  CART_SHIP_LABEL,
  THANKS_PAID,
  THANKS_PENDING,
  THANKS_PICKUP_HEADING,
  THANKS_REFERENCE,
  THANKS_SHIP_LINE,
  THANKS_TITLE,
} from "./order-copy";
import type { CheckoutOffer } from "./settings";

/**
 * Issue #176, Shop 3 of 8: the storefront on a tenant site. Shop, category,
 * product and cart pages are built per request from the live catalog and the
 * site's own home page, the way the legal pages are (`tenantLegalHtml`): the
 * home page's header, footer and theme, with its `<main>` replaced. Nothing
 * here is stored, so a hidden or sold-out flag takes effect on the next view.
 *
 * No JavaScript. Size and color are radio buttons, quantity is a number
 * field, and every change is a form post to `/_cart` that answers with a 303
 * back to a page. The CSP keeps `script-src 'none'`; the two pages that carry
 * a form are served with `form-action 'self'` (`SHOP_FORM_CSP`).
 *
 * Buyable means: the product is not hidden, not marked sold out, and the
 * chosen size and color combination is not sold out and not at a tracked
 * stock of zero. A hidden product is absent everywhere, its own URL included.
 * A sold-out one may show, marked sold out, with no add-to-cart form.
 *
 * Checkout (issue #177): the cart page carries one more form, posting to
 * `/_checkout`, only while `checkoutReadiness` says the shop may take an
 * order; otherwise it says checkout is not open and links nowhere. The
 * thank-you and canceled pages are Stripe's return paths on the tenant host.
 */

export const SHOP_PATH = "/shop";

export type ShopRoute =
  | { readonly kind: "shop" }
  | { readonly kind: "category"; readonly slug: string }
  | { readonly kind: "product"; readonly id: string }
  | { readonly kind: "cart" }
  | { readonly kind: "thanks" }
  | { readonly kind: "canceled" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The shop route a path names, or null for any other path. */
export function shopRouteOf(path: string): ShopRoute | null {
  if (path === SHOP_PATH) return { kind: "shop" };
  if (path === CART_PAGE_PATH) return { kind: "cart" };
  if (path === THANKS_PATH) return { kind: "thanks" };
  if (path === CANCELED_PATH) return { kind: "canceled" };
  const c = /^\/shop\/c\/([^/]+)$/.exec(path);
  if (c && SLUG.test(c[1] as string) && (c[1] as string).length <= 80) return { kind: "category", slug: c[1] as string };
  const p = /^\/shop\/p\/([^/]+)$/.exec(path);
  if (p && UUID.test(p[1] as string)) return { kind: "product", id: p[1] as string };
  return null;
}

// ------------------------------------------------------------- the rules

export const visibleProducts = (catalog: Catalog): CatalogProduct[] => catalog.products.filter((p) => !p.hidden);

/** At least one size and color combination may be added to a cart. */
export function productBuyable(product: CatalogProduct): boolean {
  return !product.hidden && !product.soldOut && product.variants.some((v) => !variantSoldOut(product, v));
}

const byKind = (product: CatalogProduct, kind: ProductOption["kind"]) => product.options.filter((o) => o.kind === kind).sort((a, b) => a.position - b.position);

/** An option is offered when some buyable combination uses it. */
function optionOpen(product: CatalogProduct, option: ProductOption): boolean {
  const key = option.kind === "size" ? "sizeOptionId" : "colorOptionId";
  return product.variants.some((v) => v[key] === option.id && !variantSoldOut(product, v));
}

/** Slugs for each category, unique in the owner's order; a repeat takes a piece of its id. */
export function categorySlugs(categories: readonly CatalogCategory[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const c of [...categories].sort((a, b) => a.position - b.position)) {
    const base = c.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "category";
    const slug = taken.has(base) ? `${base}-${c.id.slice(0, 8)}` : base;
    taken.add(slug);
    out.set(c.id, slug);
  }
  return out;
}

/** Categories that hold at least one visible product, with their slugs. */
export function shownCategories(catalog: Catalog): { category: CatalogCategory; slug: string; count: number }[] {
  const slugs = categorySlugs(catalog.categories);
  const visible = visibleProducts(catalog);
  return [...catalog.categories]
    .sort((a, b) => a.position - b.position)
    .map((category) => ({ category, slug: slugs.get(category.id) as string, count: visible.filter((p) => p.categoryId === category.id).length }))
    .filter((c) => c.count > 0);
}

/** Every shop URL a sitemap lists: the shop, each shown category, each visible product. */
export function shopSitemapPaths(catalog: Catalog): string[] {
  const visible = visibleProducts(catalog);
  if (visible.length === 0) return [];
  return [SHOP_PATH, ...shownCategories(catalog).map((c) => `/shop/c/${c.slug}`), ...visible.map((p) => productPath(p.id))];
}

/** A plain sitemap: the site's own pages and the shop's, on the site's own origin. */
export function tenantSitemapXml(origin: string, paths: readonly string[]): string {
  const base = origin.replace(/\/$/, "");
  const urls = [...new Set(paths)].map((p) => `  <url><loc>${esc(`${base}${p === "/" ? "/" : p}`)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

// ------------------------------------------------------------- formatting

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);
}

export function money(cents: number): string {
  const dollars = Math.floor(cents / 100);
  return `$${dollars.toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
}

const decimal = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

const photoSrc = (mediaId: string, width: 640 | 1280) => `/_media/${mediaId}/${width}.webp`;

function photoImg(mediaId: string, alt: string, sizes: string, eager = false): string {
  return `<img src="${photoSrc(mediaId, 640)}" srcset="${photoSrc(mediaId, 640)} 640w, ${photoSrc(mediaId, 1280)} 1280w" sizes="${sizes}" alt="${esc(alt)}" width="640" height="640"${eager ? "" : ' loading="lazy"'} decoding="async">`;
}

/** Lowest and highest price across the combinations still buyable, or across all when none is. */
function priceRange(product: CatalogProduct): { low: number; high: number } {
  const open = product.variants.filter((v) => !variantSoldOut(product, v));
  const prices = (open.length ? open : product.variants).map((v) => variantPriceCents(product, v));
  if (prices.length === 0) return { low: product.basePriceCents, high: product.basePriceCents };
  return { low: Math.min(...prices), high: Math.max(...prices) };
}

function priceLabel(product: CatalogProduct): string {
  const { low, high } = priceRange(product);
  return low === high ? money(low) : `From ${money(low)}`;
}

const optionLabel = (product: CatalogProduct, v: ProductVariant): string =>
  [v.sizeOptionId, v.colorOptionId]
    .map((id) => product.options.find((o) => o.id === id)?.value)
    .filter((x): x is string => Boolean(x))
    .join(", ");

/** Price differences named plainly: "XL: $42.00" when a whole size differs, the combination otherwise. */
function priceNotes(product: CatalogProduct): string[] {
  const odd = product.variants.filter((v) => v.priceCents !== null && v.priceCents !== product.basePriceCents);
  if (odd.length === 0) return [];
  const notes: string[] = [];
  const done = new Set<string>();
  for (const size of byKind(product, "size")) {
    const all = product.variants.filter((v) => v.sizeOptionId === size.id);
    const prices = new Set(all.map((v) => variantPriceCents(product, v)));
    if (all.length > 0 && prices.size === 1 && !prices.has(product.basePriceCents)) {
      notes.push(`${size.value}: ${money([...prices][0] as number)}`);
      for (const v of all) done.add(v.id);
    }
  }
  for (const v of odd) if (!done.has(v.id)) notes.push(`${optionLabel(product, v)}: ${money(variantPriceCents(product, v))}`);
  return notes;
}

// ------------------------------------------------------------- the pieces

function card(product: CatalogProduct, categoryName: string | null): string {
  const photo = product.photos[0];
  const media = photo
    ? `<span class="pc-photo">${photoImg(photo.mediaId, product.name, "(max-width: 640px) 50vw, 300px")}</span>`
    : `<span class="pc-photo pc-none" aria-hidden="true">${esc(product.name.slice(0, 1).toUpperCase())}</span>`;
  const state = productBuyable(product) ? "" : '<span class="pc-tag">Sold out</span>';
  return `<li class="pc"><a href="${productPath(product.id)}">${media}<span class="pc-name">${esc(product.name)}</span>${categoryName ? `<span class="pc-cat">${esc(categoryName)}</span>` : ""}<span class="pc-price">${esc(priceLabel(product))}</span>${state}</a></li>`;
}

function grid(products: readonly CatalogProduct[], catalog: Catalog, showCategory: boolean): string {
  const names = new Map(catalog.categories.map((c) => [c.id, c.name]));
  return `<ul class="pgrid">${products.map((p) => card(p, showCategory && p.categoryId ? (names.get(p.categoryId) ?? null) : null)).join("")}</ul>`;
}

function shopBar(cart: Cart, crumbs: readonly { href?: string; label: string }[]): string {
  const n = cartCount(cart);
  const trail = crumbs
    .map((c, i) => (c.href && i < crumbs.length - 1 ? `<a href="${esc(c.href)}">${esc(c.label)}</a>` : `<span aria-current="page">${esc(c.label)}</span>`))
    .join('<span class="sep" aria-hidden="true">/</span>');
  return `<div class="shopbar"><nav aria-label="Breadcrumb" class="crumbs">${trail}</nav><a class="cartlink" href="${CART_PAGE_PATH}">Cart${n > 0 ? `<span class="count">&nbsp;(${n})</span>` : ""}</a></div>`;
}

const NOTICE_COPY: Readonly<Record<CartNotice, string>> = {
  added: "Added to your cart.",
  updated: "Cart updated.",
  removed: "Removed from your cart.",
  choose: "That size and color combination is not offered. Pick another.",
  sold_out: "That one just sold out. Pick another size or color.",
  stock: "There are not enough of that one left for the quantity asked.",
  personalization: "The personalization is too long. Shorten it and add again.",
  full: `Your cart holds up to ${CART_LIMITS.lines} different items.`,
  gone: "That product is no longer in the shop.",
  invalid: "The cart changed in another tab. Here it is as it stands now.",
  unavailable: "The cart is not available right now. Try again shortly.",
  checkout_closed: "Online checkout is not open right now. Nothing was charged.",
  choose_delivery: "Pick shipping or pickup, then pay.",
  nothing_buyable: "Nothing in your cart can be bought right now. Check the items marked above.",
  checkout_failed: "Stripe did not answer. Nothing was charged. Please try again in a minute.",
  checkout_canceled: CANCELED_LINE,
};

export function noticeOf(value: string | null): CartNotice | null {
  return value !== null && Object.prototype.hasOwnProperty.call(NOTICE_COPY, value) ? (value as CartNotice) : null;
}

function noticeHtml(notice: CartNotice | null): string {
  if (notice === null) return "";
  const bad = !["added", "updated", "removed", "checkout_canceled"].includes(notice);
  return `<p class="shop-notice${bad ? " bad" : ""}" role="status">${esc(NOTICE_COPY[notice])}</p>`;
}

function pickers(product: CatalogProduct, kind: ProductOption["kind"], legend: string): string {
  const options = byKind(product, kind);
  if (options.length === 0) return "";
  const firstOpen = options.find((o) => optionOpen(product, o));
  const inputs = options
    .map((o) => {
      const open = optionOpen(product, o);
      const id = `${kind}-${o.id}`;
      return `<input type="radio" id="${id}" name="${kind}" value="${o.id}"${o === firstOpen ? " checked" : ""}${open ? "" : " disabled"} required><label for="${id}">${esc(o.value)}${open ? "" : '<span class="vh"> (sold out)</span>'}</label>`;
    })
    .join("");
  return `<fieldset class="pick pick-${kind}"><legend>${legend}</legend><div class="chips">${inputs}</div></fieldset>`;
}

function soldOutCombos(product: CatalogProduct): string {
  const sizes = byKind(product, "size");
  const colors = byKind(product, "color");
  if (sizes.length === 0 || colors.length === 0) return "";
  const out = product.variants.filter((v) => variantSoldOut(product, v)).map((v) => optionLabel(product, v));
  if (out.length === 0 || out.length === product.variants.length) return "";
  return `<p class="combo-note">Sold out right now: ${esc(out.join("; "))}.</p>`;
}

function addForm(product: CatalogProduct): string {
  if (!productBuyable(product)) return '<p class="stock out">Sold out</p>';
  const p = product.personalization;
  const personal = p
    ? `<p class="field"><label for="personalization">${esc(p.label)} <span class="opt">(optional, up to ${p.maxLength} characters)</span></label><input type="text" id="personalization" name="personalization" maxlength="${p.maxLength}" autocomplete="off"></p>`
    : "";
  const partly = product.variants.some((v) => variantSoldOut(product, v));
  return `<p class="stock in">${partly ? "In stock in some sizes and colors" : "In stock"}</p>
<form class="addform" method="post" action="${CART_PATH}">
<input type="hidden" name="op" value="add"><input type="hidden" name="product" value="${product.id}">
${pickers(product, "size", "Size")}${pickers(product, "color", "Color")}${soldOutCombos(product)}${personal}
<p class="field qty"><label for="qty">Quantity</label><input type="number" id="qty" name="qty" value="1" min="1" max="${CART_LIMITS.qtyPerLine}" inputmode="numeric"></p>
<button class="btn solid" type="submit"><span>Add to Cart</span></button>
</form>`;
}

/** Product and Offer structured data, one Offer per combination, from the catalog alone. */
export function productJsonLd(product: CatalogProduct, origin: string, seller: string): Record<string, unknown> {
  const url = `${origin}${productPath(product.id)}`;
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    ...(product.description ? { description: product.description } : {}),
    ...(product.photos.length ? { image: product.photos.map((p) => `${origin}${photoSrc(p.mediaId, 1280)}`) } : {}),
    url,
    offers: product.variants.map((v) => ({
      "@type": "Offer",
      ...(optionLabel(product, v) ? { name: optionLabel(product, v) } : {}),
      ...(v.sku ? { sku: v.sku } : {}),
      price: decimal(variantPriceCents(product, v)),
      priceCurrency: "USD",
      availability: variantSoldOut(product, v) ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      url,
      seller: { "@type": "Organization", name: seller },
    })),
  };
}

// ------------------------------------------------------------- the pages

export interface ShopPage {
  readonly title: string;
  readonly description: string;
  readonly path: string;
  readonly main: string;
  readonly jsonLd?: Record<string, unknown>;
  /** True when the page carries a form that posts to /_cart. */
  readonly form: boolean;
  /** True when the page carries the checkout form (issue #177): its CSP names Stripe's checkout origin. */
  readonly checkout?: boolean;
}

export interface ShopInput {
  readonly business: string;
  readonly origin: string;
  readonly catalog: Catalog;
  readonly cart: Cart;
  readonly notice: CartNotice | null;
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}.`);

export function shopPage(input: ShopInput): ShopPage {
  const { catalog, business, cart } = input;
  const visible = visibleProducts(catalog);
  const cats = shownCategories(catalog);
  const chips = cats.length > 1 ? `<ul class="catlist">${cats.map((c) => `<li><a href="/shop/c/${c.slug}">${esc(c.category.name)}</a></li>`).join("")}</ul>` : "";
  return {
    title: clip(`Shop | ${business}`, 70),
    description: clip(`Order from ${business} online: ${visible.slice(0, 3).map((p) => p.name).join(", ")}.`, 160),
    path: SHOP_PATH,
    form: false,
    main: `<section class="shop"><div class="wrap">${shopBar(cart, [{ label: "Shop" }])}${noticeHtml(input.notice)}<h1>Shop</h1>${chips}${grid(visible, catalog, cats.length > 1)}</div></section>`,
  };
}

export function categoryPage(input: ShopInput, slug: string): ShopPage | null {
  const { catalog, business, cart } = input;
  const found = shownCategories(catalog).find((c) => c.slug === slug);
  if (!found) return null;
  const products = visibleProducts(catalog).filter((p) => p.categoryId === found.category.id);
  return {
    title: clip(`${found.category.name} | ${business}`, 70),
    description: clip(`${found.category.name} from ${business}: ${products.slice(0, 3).map((p) => p.name).join(", ")}.`, 160),
    path: `/shop/c/${slug}`,
    form: false,
    main: `<section class="shop"><div class="wrap">${shopBar(cart, [{ href: SHOP_PATH, label: "Shop" }, { label: found.category.name }])}<h1>${esc(found.category.name)}</h1>${grid(products, catalog, false)}</div></section>`,
  };
}

export function productPage(input: ShopInput, id: string): ShopPage | null {
  const { catalog, business, cart, origin } = input;
  const product = visibleProducts(catalog).find((p) => p.id === id);
  if (!product) return null;
  const cat = product.categoryId ? shownCategories(catalog).find((c) => c.category.id === product.categoryId) : undefined;
  const crumbs = [{ href: SHOP_PATH, label: "Shop" }, ...(cat ? [{ href: `/shop/c/${cat.slug}`, label: cat.category.name }] : []), { label: product.name }];
  const photos = product.photos.length
    ? `<div class="pd-photos${product.photos.length > 1 ? " many" : ""}">${product.photos.map((p, i) => photoImg(p.mediaId, i === 0 ? product.name : `${product.name}, photo ${i + 1}`, i === 0 ? "(max-width: 760px) 100vw, 560px" : "(max-width: 760px) 50vw, 270px", i === 0)).join("")}</div>`
    : `<div class="pd-photos"><span class="pc-photo pc-none" aria-hidden="true">${esc(product.name.slice(0, 1).toUpperCase())}</span></div>`;
  const notes = priceNotes(product);
  const description = product.description
    ? product.description.split(/\n{2,}/).map((para) => `<p>${esc(para).replace(/\n/g, "<br>")}</p>`).join("")
    : "";
  return {
    title: clip(`${product.name} | ${business}`, 70),
    description: clip(product.description.replace(/\s+/g, " ") || `${product.name} from ${business}.`, 160),
    path: productPath(product.id),
    form: productBuyable(product),
    jsonLd: productJsonLd(product, origin, business),
    main: `<section class="shop"><div class="wrap">${shopBar(cart, crumbs)}${noticeHtml(input.notice)}<div class="pd">${photos}<div class="pd-info"><h1>${esc(product.name)}</h1><p class="pd-price">${esc(priceLabel(product))}</p>${notes.length ? `<p class="pd-notes">${esc(notes.join(". "))}.</p>` : ""}${addForm(product)}<div class="pd-desc">${description}</div></div></div></div></section>`,
  };
}

function lineOptions(l: CartLineView, kind: ProductOption["kind"], label: string): string {
  const product = l.product as CatalogProduct;
  const options = byKind(product, kind);
  if (options.length === 0) return "";
  const current = kind === "size" ? l.size : l.color;
  const id = `l${l.index}-${kind}`;
  return `<p class="field"><label for="${id}">${label}</label><select id="${id}" name="${kind}">${options
    .map((o) => `<option value="${o.id}"${o.id === current?.id ? " selected" : ""}${optionOpen(product, o) || o.id === current?.id ? "" : " disabled"}>${esc(o.value)}${optionOpen(product, o) ? "" : " (sold out)"}</option>`)
    .join("")}</select></p>`;
}

function cartLineHtml(l: CartLineView): string {
  const remove = `<form method="post" action="${CART_PATH}" class="rm"><input type="hidden" name="op" value="remove"><input type="hidden" name="line" value="${l.index}"><input type="hidden" name="variant" value="${l.line.variantId}"><button class="linkbtn" type="submit">Remove</button></form>`;
  if (l.state === "gone" || !l.product || !l.variant) {
    return `<li class="cl gone"><div class="cl-main"><p class="cl-name">No longer available</p><p class="cl-state">This item left the shop. It is not counted in the total.</p>${remove}</div></li>`;
  }
  const product = l.product;
  const photo = product.photos[0];
  const thumb = photo ? `<a class="cl-photo" href="${productPath(product.id)}" tabindex="-1" aria-hidden="true">${photoImg(photo.mediaId, "", "96px")}</a>` : '<span class="cl-photo pc-none" aria-hidden="true"></span>';
  const picked = [l.size ? `Size ${l.size.value}` : "", l.color ? `Color ${l.color.value}` : ""].filter(Boolean).join(", ");
  const personal = l.line.personalization && product.personalization ? `<p class="cl-meta">${esc(product.personalization.label)}: ${esc(l.line.personalization)}</p>` : "";
  const state =
    l.state === "sold_out"
      ? '<p class="cl-state">Sold out. Pick another size or color, or remove it. Not counted in the total.</p>'
      : l.state === "short"
        ? `<p class="cl-state">Only ${l.variant.stockCount ?? 0} left. Lower the quantity. Not counted in the total.</p>`
        : "";
  return `<li class="cl${l.state === "ok" ? "" : " warn"}">${thumb}<div class="cl-main"><p class="cl-name"><a href="${productPath(product.id)}">${esc(product.name)}</a></p>${picked ? `<p class="cl-meta">${esc(picked)}</p>` : ""}${personal}<p class="cl-meta">${esc(money(l.unitCents))} each</p>${state}
<form method="post" action="${CART_PATH}" class="upd"><input type="hidden" name="op" value="update"><input type="hidden" name="line" value="${l.index}"><input type="hidden" name="variant" value="${l.line.variantId}">${lineOptions(l, "size", "Size")}${lineOptions(l, "color", "Color")}<p class="field qty"><label for="l${l.index}-qty">Quantity</label><input type="number" id="l${l.index}-qty" name="qty" value="${l.line.qty}" min="0" max="${CART_LIMITS.qtyPerLine}" inputmode="numeric"></p><button class="btn ghost" type="submit"><span>Update</span></button></form>${remove}</div><p class="cl-total">${l.state === "ok" ? esc(money(l.totalCents)) : ""}</p></li>`;
}

/** The delivery choice and the pay button, or the closed line. Only "ok" lines are paid for, as only they are counted. */
function checkoutHtml(view: CartView, offer: CheckoutOffer | null): string {
  if (offer === null || view.buyableCount === 0) return `<p class="sum-note">${esc(CART_CHECKOUT_CLOSED)}</p>`;
  const ship = offer.shipping.length > 0;
  const pickup = offer.pickup !== null;
  const rates = offer.shipping.map((o) => `${esc(o.label)} ${esc(money(o.cents))}`).join(", ");
  let delivery = "";
  if (ship && pickup) {
    delivery = `<fieldset class="pick pick-delivery"><legend>${esc(CART_DELIVERY_LEGEND)}</legend><div class="chips">
<input type="radio" id="f-ship" name="fulfillment" value="ship" required><label for="f-ship">${esc(CART_SHIP_LABEL)}<span class="rate"> (${rates})</span></label>
<input type="radio" id="f-pickup" name="fulfillment" value="pickup" required><label for="f-pickup">${esc(CART_PICKUP_LABEL)}</label></div></fieldset>`;
  } else if (ship) {
    delivery = `<input type="hidden" name="fulfillment" value="ship"><p class="sum-note">${esc(CART_SHIP_LABEL)}: ${rates}.</p>`;
  } else {
    delivery = `<input type="hidden" name="fulfillment" value="pickup"><p class="sum-note">${esc(CART_PICKUP_LABEL)}.</p>`;
  }
  return `<p class="sum-note">${esc(offer.tax === "on" ? CART_CHECKOUT_OPEN_TAX_ON : CART_CHECKOUT_OPEN_TAX_OFF)}</p>
<form method="post" action="${CHECKOUT_PATH}" class="checkout">${delivery}<button class="btn solid" type="submit"><span>${esc(CART_PAY_BUTTON)}</span></button><p class="sum-note pay-note">${esc(CART_PAY_NOTE)}</p></form>`;
}

export function cartPage(input: ShopInput, view: CartView, offer: CheckoutOffer | null = null): ShopPage {
  const { cart, business } = input;
  const open = offer !== null && view.buyableCount > 0;
  const body =
    view.lines.length === 0
      ? `<p class="cart-empty">Your cart is empty.</p><p><a class="btn solid" href="${SHOP_PATH}"><span>${esc(BACK_TO_SHOP)}</span></a></p>`
      : `<ul class="cartlines">${view.lines.map(cartLineHtml).join("")}</ul>
<div class="cart-sum"><p class="sub"><span>Subtotal</span><strong>${esc(money(view.subtotalCents))}</strong></p>${checkoutHtml(view, offer)}<p><a class="btn ghost" href="${SHOP_PATH}"><span>Keep Shopping</span></a></p></div>`;
  return {
    title: clip(`Your cart | ${business}`, 70),
    description: clip(`Your cart at ${business}.`, 160),
    path: CART_PAGE_PATH,
    form: view.lines.length > 0,
    checkout: open,
    main: `<section class="shop"><div class="wrap">${shopBar(cart, [{ href: SHOP_PATH, label: "Shop" }, { label: "Cart" }])}${noticeHtml(input.notice)}<h1>Your cart</h1>${body}</div></section>`,
  };
}

/**
 * Stripe's return after payment (issue #177). With the order already
 * recorded by the webhook, its reference, lines and the pickup instructions
 * it was placed under; before the webhook lands, a plain thank-you. Never
 * indexable, never a form. Nothing here reads Stripe.
 */
export function thanksPage(input: ShopInput, order: Order | null): ShopPage {
  const { business } = input;
  let detail = `<p>${esc(THANKS_PENDING)}</p>`;
  if (order) {
    const ref = order.id.slice(0, 8).toUpperCase();
    const lines = order.lines
      .map((l) => `<li>${l.qty} x ${esc(l.productName)}${l.variantLabel ? ` (${esc(l.variantLabel)})` : ""}${l.personalization ? `, ${esc(l.personalization)}` : ""} <span class="cl-total">${esc(money(l.totalCents))}</span></li>`)
      .join("");
    const how =
      order.fulfillment === "pickup"
        ? `<h2>${esc(THANKS_PICKUP_HEADING)}</h2>${order.pickupInstructions ? order.pickupInstructions.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("") : ""}`
        : `<p>${esc(THANKS_SHIP_LINE)}</p>`;
    // The receipt adds up on the page: the lines, then subtotal, shipping
    // (when there was any), tax, and the total (CustomerReady Product's gate
    // on PR #193).
    const sums = [
      `<p class="sum"><span>Subtotal</span><span>${esc(money(order.subtotalCents))}</span></p>`,
      order.fulfillment === "ship" ? `<p class="sum"><span>Shipping${order.shippingLabel ? ` (${esc(order.shippingLabel)})` : ""}</span><span>${esc(money(order.shippingCents))}</span></p>` : "",
      `<p class="sum"><span>Tax</span><span>${esc(money(order.taxCents))}</span></p>`,
      `<p class="sub"><span>Total paid</span><strong>${esc(money(order.totalCents))}</strong></p>`,
    ].join("");
    detail = `<p>${esc(THANKS_PAID)}</p><p class="order-ref">${esc(THANKS_REFERENCE.replace("{ref}", ref))}</p><ul class="order-lines">${lines}</ul>${sums}${how}`;
  }
  return {
    title: clip(`${THANKS_TITLE} | ${business}`, 70),
    description: clip(`Your order at ${business}.`, 160),
    path: THANKS_PATH,
    form: false,
    main: `<section class="shop"><div class="wrap">${shopBar(EMPTY_BAR_CART, [{ href: SHOP_PATH, label: "Shop" }, { label: THANKS_TITLE }])}<h1>${esc(THANKS_TITLE)}</h1><div class="thanks">${detail}</div><p><a class="btn ghost" href="${SHOP_PATH}"><span>${esc(BACK_TO_SHOP)}</span></a></p></div></section>`,
  };
}

const EMPTY_BAR_CART: Cart = { lines: [] };

/** Stripe's return when the buyer backs out. The cart is untouched. */
export function canceledPage(input: ShopInput): ShopPage {
  const { business, cart } = input;
  return {
    title: clip(`${CANCELED_TITLE} | ${business}`, 70),
    description: clip(`Checkout at ${business} was canceled.`, 160),
    path: CANCELED_PATH,
    form: false,
    main: `<section class="shop"><div class="wrap">${shopBar(cart, [{ href: SHOP_PATH, label: "Shop" }, { label: CANCELED_TITLE }])}<h1>${esc(CANCELED_TITLE)}</h1><p>${esc(CANCELED_LINE)}</p><p><a class="btn solid" href="${CART_PAGE_PATH}"><span>${esc(BACK_TO_CART)}</span></a></p></div></section>`,
  };
}

// ------------------------------------------------------------- the chrome

/**
 * Theme tokens only, so the shop reads as the business's own site in every
 * theme and presentation. Touch targets are at least 44px. Radio chips are
 * styled from `:checked` and `:focus-visible`, so the picker needs no script.
 */
export const SHOP_CSS =
  ".shop{padding:28px 0 72px;text-align:left}.shop h1{font-size:var(--f-h2);line-height:1.15;margin:8px 0 20px}" +
  ".shopbar{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between;padding:4px 0 8px;border-bottom:1px solid var(--line);margin-bottom:16px}" +
  ".shopbar .crumbs{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-start;flex:1 1 12rem;margin:0;padding:0;border:0;background:none;position:static;color:var(--ink-muted);min-width:0;text-align:left}.shopbar .crumbs a{color:inherit;text-decoration:underline;padding:10px 0}.shopbar .crumbs span[aria-current]{color:var(--ink);overflow-wrap:anywhere}.shopbar .crumbs .sep{opacity:.6}" +
  ".cartlink{margin-left:auto;display:inline-flex;align-items:center;min-height:44px;color:var(--ink);font-weight:600;text-decoration:underline}" +
  ".shop-notice{margin:0 0 16px;padding:12px 14px;border:1px solid var(--line);border-left:4px solid var(--accent);background:var(--surface-alt);color:var(--ink)}.shop-notice.bad{border-left-color:var(--ink)}" +
  ".catlist{list-style:none;display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px;padding:0}.catlist a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:var(--radius);color:var(--ink);text-decoration:none}" +
  ".pgrid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 16px}@media(min-width:760px){.pgrid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(min-width:1100px){.pgrid{grid-template-columns:repeat(4,minmax(0,1fr))}}" +
  ".pc a{display:flex;flex-direction:column;gap:4px;color:var(--ink);text-decoration:none}.pc a:hover .pc-name{text-decoration:underline}" +
  ".pc-photo{display:block;aspect-ratio:1/1;overflow:hidden;border-radius:var(--radius);background:var(--surface-alt);border:1px solid var(--line)}.pc-photo img{width:100%;height:100%;object-fit:cover;display:block}" +
  ".pc-none{display:flex;align-items:center;justify-content:center;font-size:2.4em;color:var(--ink-muted)}" +
  ".pc-name{font-weight:600;margin-top:6px;overflow-wrap:anywhere}.pc-cat{color:var(--ink-muted);font-size:.9em}.pc-price{color:var(--ink)}.pc-tag{align-self:flex-start;font-size:.85em;padding:2px 8px;border:1px solid var(--ink);border-radius:var(--radius);color:var(--ink)}" +
  ".pd{display:grid;gap:24px}@media(min-width:760px){.pd{grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:40px;align-items:start}}" +
  ".pd-photos{display:grid;gap:10px}.pd-photos.many{grid-template-columns:1fr 1fr}.pd-photos.many img:first-child{grid-column:1/-1}.pd-photos img{width:100%;height:auto;aspect-ratio:1/1;object-fit:cover;border-radius:var(--radius);border:1px solid var(--line);display:block}" +
  ".pd-info h1{margin-top:0}.pd-price{font-size:1.4em;font-weight:700;margin:0 0 6px;color:var(--ink)}.pd-notes,.combo-note{color:var(--ink-muted);margin:0 0 12px}" +
  ".stock{margin:0 0 14px;font-weight:600}.stock.out{display:inline-block;padding:6px 12px;border:1px solid var(--ink);border-radius:var(--radius)}" +
  ".pick{border:0;margin:0 0 14px;padding:0}.pick legend{font-weight:600;margin-bottom:8px;padding:0}.chips{position:relative;display:flex;flex-wrap:wrap;gap:8px}" +
  ".chips input{position:absolute;opacity:0;width:1px;height:1px}.chips label{display:inline-flex;align-items:center;justify-content:center;min-width:48px;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);color:var(--ink);cursor:pointer}" +
  ".chips input:checked+label{border:2px solid var(--ink);font-weight:700;box-shadow:inset 0 0 0 1px var(--surface)}.chips input:focus-visible+label{outline:3px solid var(--accent);outline-offset:2px}" +
  ".chips input:disabled+label{color:var(--ink-muted);text-decoration:line-through;cursor:not-allowed;background:var(--surface-alt)}" +
  ".vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}" +
  ".field{margin:0 0 14px;display:flex;flex-direction:column;gap:6px}.field label{font-weight:600}.field .opt{font-weight:400;color:var(--ink-muted)}" +
  ".field input,.field select{font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--ink-muted);border-radius:var(--radius);min-height:44px;padding:0 12px;max-width:100%}.field.qty input{width:96px}" +
  ".field input:focus-visible,.field select:focus-visible{outline:3px solid var(--accent);outline-offset:2px}" +
  "button.btn{font:inherit;cursor:pointer}.addform button.btn{margin-top:4px}" +
  ".pd-desc{margin-top:24px;color:var(--ink);max-width:62ch}.pd-desc p{margin:0 0 12px}" +
  ".cartlines{list-style:none;margin:0 0 24px;padding:0;border-top:1px solid var(--line)}" +
  ".cl{display:grid;grid-template-columns:72px minmax(0,1fr);gap:12px 16px;padding:16px 0;border-bottom:1px solid var(--line)}@media(min-width:760px){.cl{grid-template-columns:96px minmax(0,1fr) auto}}" +
  ".cl.gone{grid-template-columns:minmax(0,1fr)}.cl-photo{display:block;width:72px;height:72px;overflow:hidden;border-radius:var(--radius);border:1px solid var(--line);background:var(--surface-alt)}@media(min-width:760px){.cl-photo{width:96px;height:96px}}.cl-photo img{width:100%;height:100%;object-fit:cover}" +
  ".cl-name{font-weight:700;margin:0 0 4px;overflow-wrap:anywhere}.cl-name a{color:var(--ink)}.cl-meta{margin:0 0 4px;color:var(--ink-muted);overflow-wrap:anywhere}.cl-state{margin:6px 0;font-weight:600;color:var(--ink)}" +
  ".cl-total{margin:0;font-weight:700;grid-column:2}@media(min-width:760px){.cl-total{grid-column:3;grid-row:1;text-align:right}}" +
  ".upd{display:flex;flex-wrap:wrap;gap:0 12px;align-items:flex-end;margin-top:10px}.upd .field{margin-bottom:10px}.upd .btn{margin-bottom:10px}" +
  ".rm{margin:0}.linkbtn{font:inherit;background:none;border:0;padding:10px 0;min-height:44px;color:var(--ink);text-decoration:underline;cursor:pointer}" +
  ".checkout{margin:0 0 16px}.checkout .pick{margin-bottom:12px}.checkout .rate{color:var(--ink-muted)}.pay-note{margin-top:10px}.thanks{max-width:560px;margin:0 0 20px}.thanks h2{font-size:var(--f-h3,1.2em);margin:18px 0 8px}.order-ref{font-weight:700}.order-lines{list-style:none;margin:0 0 12px;padding:0}.order-lines li{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--line)}.thanks .sum{display:flex;justify-content:space-between;margin:0 0 6px;color:var(--ink-muted)}.thanks .sub{display:flex;justify-content:space-between;font-size:1.1em;margin:6px 0 12px}" +
  ".cart-sum{max-width:420px;margin-left:auto}.cart-sum .sub{display:flex;justify-content:space-between;font-size:1.2em;margin:0 0 8px}.sum-note{color:var(--ink-muted);margin:0 0 16px}.cart-empty{margin:0 0 16px}" +
  ".featured .pgrid{margin-bottom:20px}";

const MAIN_OPEN = '<main id="main">';
const NAV_OPEN = '<nav aria-label="Main">';

/** The page with a Shop link at the end of the main menu, current on a shop page. */
export function withShopNavLink(html: string, current: boolean): string {
  const open = html.indexOf(NAV_OPEN);
  if (open === -1) return html;
  const close = html.indexOf("</nav>", open);
  if (close === -1) return html;
  let nav = html.slice(open, close);
  if (nav.includes(`href="${SHOP_PATH}"`)) return html;
  if (current) nav = nav.replace(' aria-current="page"', "");
  return `${html.slice(0, open)}${nav}<a href="${SHOP_PATH}"${current ? ' aria-current="page"' : ""}>Shop</a>${html.slice(close)}`;
}

/**
 * The shop page inside the site's own chrome: the home page as it serves,
 * its `<main>` replaced, title, description and canonical set to this page,
 * the home's structured data and claim block dropped, and the product's own
 * JSON-LD added. Null when the home does not have the renderer's shape.
 */
export function shopDocument(home: string, page: ShopPage): string | null {
  const open = home.indexOf(MAIN_OPEN);
  const close = home.indexOf("</main>", open);
  if (open === -1 || close === -1 || !home.includes("</head>") || !/<title>[\s\S]*?<\/title>/.test(home)) return null;
  let out = `${home.slice(0, open)}${MAIN_OPEN}\n${page.main}\n</main>${home.slice(close + "</main>".length)}`;
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(page.title)}</title>`);
  out = out.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(page.description)}">`);
  out = out.replace(/<link rel="canonical" href="([^"]*)">/, (_w, href: string) => `<link rel="canonical" href="${href.replace(/\/$/, "")}${page.path}">`);
  out = out.replace(/\n?<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
  out = out.replace(/\n?<aside class="ownerblock"[\s\S]*?<\/aside>/, "");
  out = withShopNavLink(out, true);
  const ld = page.jsonLd ? `<script type="application/ld+json">${jsonForScript(page.jsonLd)}</script>\n` : "";
  return out.replace("</head>", `<style>${SHOP_CSS}</style>\n${ld}</head>`);
}

/** The site's own origin, from the canonical link the renderer writes. */
export function canonicalOrigin(home: string): string | null {
  const m = /<link rel="canonical" href="(https?:\/\/[^"/]+)[^"]*">/.exec(home);
  return m ? (m[1] as string).replace(/&amp;/g, "&") : null;
}

const CATALOG_BAND = '<section id="catalog" ';
const BAND_HEAD = '<div class="band-head">';

function closingDivEnd(html: string, from: number): number {
  const tag = /<div\b|<\/div>/g;
  tag.lastIndex = from;
  let depth = 0;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return -1;
}

export const FEATURED_COUNT = 4;

/**
 * The home page's catalog band (the apparel pack leads with it) with its body
 * replaced by the shop's first visible products and a link to the shop. The
 * band keeps its id, tone, heading and lead. Buyable products come first, in
 * the owner's order; a page with no catalog band is returned unchanged.
 */
export function withFeaturedProducts(html: string, catalog: Catalog): string {
  const start = html.indexOf(CATALOG_BAND);
  if (start === -1) return html;
  const visible = visibleProducts(catalog);
  if (visible.length === 0) return html;
  const end = html.indexOf("</section>", start);
  const head = html.indexOf(BAND_HEAD, start);
  const headClose = head < 0 || head > end ? -1 : closingDivEnd(html, head);
  if (end < 0 || headClose < 0 || headClose > end) return html;
  const featured = [...visible.filter(productBuyable), ...visible.filter((p) => !productBuyable(p))].slice(0, FEATURED_COUNT);
  const body = `
      <div class="band-body featured">${grid(featured, catalog, false)}<div class="actions"><a class="btn solid" href="${SHOP_PATH}"><span>See the Whole Shop</span></a></div></div>
    </div>
  `;
  const out = `${html.slice(0, headClose)}${body}${html.slice(end)}`;
  return out.replace("</head>", `<style>${SHOP_CSS}</style>\n</head>`);
}
