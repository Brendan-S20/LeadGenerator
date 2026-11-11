import { createHmac, timingSafeEqual } from "node:crypto";
import {
  isCatalogId,
  variantPriceCents,
  variantSoldOut,
  type Catalog,
  type CatalogProduct,
  type ProductOption,
  type ProductVariant,
} from "@/lib/providers/db/shop-catalog";

/**
 * Issue #176, Shop 3 of 8: the cart on a tenant site. A tenant site runs no
 * JavaScript (`script-src 'none'`, `src/app/site/csp.ts`), so the cart lives
 * in one cookie and changes only by plain form posts to `/_cart` on the
 * tenant's own host.
 *
 * The cookie holds ids and quantities, never a price: every price, stock
 * state and option label is read again from the live catalog on each view, so
 * an owner's price change or a sold-out flag reaches a cart already filled.
 *
 * Tenant scope, twice over. The cookie is host-only (no Domain attribute), so
 * a browser never sends one tenant's cart to another's host. And the MAC is
 * keyed on the tenant slug as well as the secret, so a cart copied by hand
 * onto another tenant's host fails the check and reads as empty.
 *
 * Signed with SHOP_CART_SECRET (at least 32 characters). With no secret the
 * cart refuses every change and reads as empty: it fails closed.
 */

export const CART_COOKIE = "cr_cart";
export const CART_PATH = "/_cart";
export const CART_PAGE_PATH = "/cart";
export const CART_SECRET_ENV = "SHOP_CART_SECRET";
/** Thirty days. A cart is a convenience; nothing in it is reserved. */
export const CART_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export const CART_LIMITS = Object.freeze({
  /** Twelve lines keep the cookie well under the 4 KB a browser keeps, personalization included. */
  lines: 12,
  qtyPerLine: 20,
});

export interface CartLine {
  readonly productId: string;
  readonly variantId: string;
  readonly qty: number;
  /** What the buyer typed into the product's personalization field, or null. */
  readonly personalization: string | null;
}

export interface Cart {
  readonly lines: readonly CartLine[];
}

export const EMPTY_CART: Cart = Object.freeze({ lines: Object.freeze([]) as readonly CartLine[] });

const VERSION = "v1";

export function cartSecret(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const raw = env[CART_SECRET_ENV]?.trim();
  return raw && raw.length >= 32 ? raw : null;
}

function mac(secret: string, slug: string, body: string): Buffer {
  return createHmac("sha256", secret).update(`customerready-cart.${VERSION}:${slug}:${body}`).digest();
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

/** The cookie value for this tenant's cart. */
export function encodeCart(slug: string, cart: Cart, secret: string): string {
  const body = b64(JSON.stringify({ t: slug, l: cart.lines.map((l) => [l.productId, l.variantId, l.qty, l.personalization]) }));
  return `${VERSION}.${body}.${mac(secret, slug, body).toString("base64url")}`;
}

function validLine(raw: unknown): CartLine | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [productId, variantId, qty, personalization] = raw as unknown[];
  if (!isCatalogId(productId) || !isCatalogId(variantId)) return null;
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > CART_LIMITS.qtyPerLine) return null;
  if (personalization !== null && (typeof personalization !== "string" || cleanPersonalization(personalization, 100) !== personalization)) return null;
  return { productId, variantId, qty, personalization };
}

/**
 * The cart a cookie carries on this tenant's host, or the empty cart. Any
 * failure reads as empty and never throws: a missing secret, a bad MAC, a
 * cookie minted for another tenant, a malformed line.
 */
export function decodeCart(slug: string, value: string | null | undefined, secret: string | null): Cart {
  if (!secret || !value) return EMPTY_CART;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return EMPTY_CART;
  const [, body, sig] = parts as [string, string, string];
  let given: Buffer;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return EMPTY_CART;
  }
  const want = mac(secret, slug, body);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return EMPTY_CART;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { t?: unknown; l?: unknown };
    if (parsed.t !== slug || !Array.isArray(parsed.l) || parsed.l.length > CART_LIMITS.lines) return EMPTY_CART;
    const lines = parsed.l.map(validLine);
    if (lines.some((l) => l === null)) return EMPTY_CART;
    return { lines: lines as CartLine[] };
  } catch {
    return EMPTY_CART;
  }
}

export const cartCount = (cart: Cart): number => cart.lines.reduce((n, l) => n + l.qty, 0);

/** Trimmed, inner whitespace collapsed, no control characters. Null when empty or over the limit. */
export function cleanPersonalization(value: string, maxLength: number): string | null {
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ");
  if (text.length === 0 || text.length > maxLength) return null;
  return text;
}

// ------------------------------------------------------------- the form ops

export type CartOp =
  | {
      readonly op: "add";
      readonly productId: string;
      readonly sizeId: string | null;
      readonly colorId: string | null;
      readonly qty: number;
      readonly personalization: string;
    }
  | {
      readonly op: "update";
      readonly line: number;
      /** The variant the form was drawn for, so a stale form never changes the wrong line. */
      readonly variantId: string;
      readonly sizeId: string | null;
      readonly colorId: string | null;
      readonly qty: number;
    }
  | { readonly op: "remove"; readonly line: number; readonly variantId: string };

const field = (form: FormData, name: string): string => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

const optionalId = (v: string): string | null | undefined => (v === "" ? null : isCatalogId(v) ? v : undefined);

function int(v: string, min: number, max: number): number | null {
  if (!/^\d{1,3}$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return n >= min && n <= max ? n : null;
}

/** The op a cart form posted, or null for anything malformed. */
export function parseCartForm(form: FormData): CartOp | null {
  const op = field(form, "op");
  if (op === "add") {
    const productId = field(form, "product");
    const sizeId = optionalId(field(form, "size"));
    const colorId = optionalId(field(form, "color"));
    const qty = field(form, "qty") === "" ? 1 : int(field(form, "qty"), 1, CART_LIMITS.qtyPerLine);
    if (!isCatalogId(productId) || sizeId === undefined || colorId === undefined || qty === null) return null;
    return { op, productId, sizeId, colorId, qty, personalization: field(form, "personalization").slice(0, 400) };
  }
  if (op === "update" || op === "remove") {
    const line = int(field(form, "line"), 0, CART_LIMITS.lines - 1);
    const variantId = field(form, "variant");
    if (line === null || !isCatalogId(variantId)) return null;
    if (op === "remove") return { op, line, variantId };
    const sizeId = optionalId(field(form, "size"));
    const colorId = optionalId(field(form, "color"));
    // Quantity 0 on the cart page is a remove.
    const qty = int(field(form, "qty"), 0, CART_LIMITS.qtyPerLine);
    if (sizeId === undefined || colorId === undefined || qty === null) return null;
    return { op, line, variantId, sizeId, colorId, qty };
  }
  return null;
}

export type CartNotice =
  | "added"
  | "updated"
  | "removed"
  | "choose"
  | "sold_out"
  | "stock"
  | "personalization"
  | "full"
  | "gone"
  | "invalid"
  | "unavailable"
  // Issue #177, from /_checkout and Stripe's cancel return.
  | "checkout_closed"
  | "choose_delivery"
  | "nothing_buyable"
  | "checkout_failed"
  | "checkout_canceled";

export interface CartOutcome {
  readonly cart: Cart;
  readonly notice: CartNotice;
  /** Where the browser goes next: the cart, or back to the product on a refusal. */
  readonly back: string;
}

export const productPath = (productId: string) => `/shop/p/${productId}`;

/** A product a buyer may see: present and not hidden. Hidden reads as not there. */
export function visibleProduct(catalog: Catalog, productId: string): CatalogProduct | null {
  const p = catalog.products.find((x) => x.id === productId);
  return p && !p.hidden ? p : null;
}

/** The variant for this size and color, by option id. A product with no sizes takes null for size. */
export function variantFor(product: CatalogProduct, sizeId: string | null, colorId: string | null): ProductVariant | null {
  return product.variants.find((v) => v.sizeOptionId === sizeId && v.colorOptionId === colorId) ?? null;
}

const sameLine = (a: CartLine, b: Pick<CartLine, "productId" | "variantId" | "personalization">) =>
  a.productId === b.productId && a.variantId === b.variantId && a.personalization === b.personalization;

/** Units of a variant across the cart, the line at `skip` left out. */
const unitsOf = (cart: Cart, variantId: string, skip = -1) =>
  cart.lines.reduce((n, l, i) => (i !== skip && l.variantId === variantId ? n + l.qty : n), 0);

function stockAllows(variant: ProductVariant, units: number): boolean {
  return variant.stockCount === null || units <= variant.stockCount;
}

/**
 * The cart after one form post, decided against the live catalog. A refusal
 * leaves the cart exactly as it was. Never adds a hidden product, a sold-out
 * variant, or more units than a tracked stock count.
 */
export function applyCartOp(cart: Cart, op: CartOp, catalog: Catalog): CartOutcome {
  const keep = (notice: CartNotice, back = CART_PAGE_PATH): CartOutcome => ({ cart, notice, back });

  if (op.op === "add") {
    const product = visibleProduct(catalog, op.productId);
    if (!product) return keep("gone");
    const back = productPath(product.id);
    const variant = variantFor(product, op.sizeId, op.colorId);
    if (!variant) return keep("choose", back);
    if (variantSoldOut(product, variant)) return keep("sold_out", back);
    let personalization: string | null = null;
    if (product.personalization && op.personalization.trim() !== "") {
      personalization = cleanPersonalization(op.personalization, product.personalization.maxLength);
      if (personalization === null) return keep("personalization", back);
    }
    if (!stockAllows(variant, unitsOf(cart, variant.id) + op.qty)) return keep("stock", back);
    const key = { productId: product.id, variantId: variant.id, personalization };
    const at = cart.lines.findIndex((l) => sameLine(l, key));
    if (at >= 0) {
      const qty = (cart.lines[at] as CartLine).qty + op.qty;
      if (qty > CART_LIMITS.qtyPerLine) return keep("stock", back);
      return { cart: { lines: cart.lines.map((l, i) => (i === at ? { ...l, qty } : l)) }, notice: "added", back: CART_PAGE_PATH };
    }
    if (cart.lines.length >= CART_LIMITS.lines) return keep("full", back);
    return { cart: { lines: [...cart.lines, { ...key, qty: op.qty }] }, notice: "added", back: CART_PAGE_PATH };
  }

  const current = cart.lines[op.line];
  if (!current || current.variantId !== op.variantId) return keep("invalid");
  const without = { lines: cart.lines.filter((_, i) => i !== op.line) };

  if (op.op === "remove" || op.qty === 0) return { cart: without, notice: "removed", back: CART_PAGE_PATH };

  const product = visibleProduct(catalog, current.productId);
  if (!product) return keep("gone");
  const variant = variantFor(product, op.sizeId, op.colorId);
  if (!variant) return keep("choose");
  if (variantSoldOut(product, variant)) return keep("sold_out");
  if (!stockAllows(variant, unitsOf(cart, variant.id, op.line) + op.qty)) return keep("stock");
  const changed: CartLine = { ...current, variantId: variant.id, qty: op.qty };
  // A size change that lands on a line already in the cart joins it.
  const twin = cart.lines.findIndex((l, i) => i !== op.line && sameLine(l, changed));
  if (twin >= 0) {
    const qty = (cart.lines[twin] as CartLine).qty + changed.qty;
    if (qty > CART_LIMITS.qtyPerLine) return keep("stock");
    return {
      cart: { lines: cart.lines.flatMap((l, i) => (i === op.line ? [] : i === twin ? [{ ...l, qty }] : [l])) },
      notice: "updated",
      back: CART_PAGE_PATH,
    };
  }
  return { cart: { lines: cart.lines.map((l, i) => (i === op.line ? changed : l)) }, notice: "updated", back: CART_PAGE_PATH };
}

// ------------------------------------------------------------- the cart view

export type CartLineState = "ok" | "sold_out" | "short" | "gone";

export interface CartLineView {
  readonly index: number;
  readonly line: CartLine;
  readonly state: CartLineState;
  readonly product: CatalogProduct | null;
  readonly variant: ProductVariant | null;
  readonly size: ProductOption | null;
  readonly color: ProductOption | null;
  readonly unitCents: number;
  readonly totalCents: number;
}

export interface CartView {
  readonly lines: readonly CartLineView[];
  /** Lines in state "ok" only. Nothing sold out, short or gone is ever counted. */
  readonly subtotalCents: number;
  readonly buyableCount: number;
}

const optionOf = (product: CatalogProduct, id: string | null) => (id === null ? null : (product.options.find((o) => o.id === id) ?? null));

/** The cart read against the live catalog: prices, labels and stock as they are now. */
export function cartView(cart: Cart, catalog: Catalog): CartView {
  const lines = cart.lines.map((line, index): CartLineView => {
    const product = visibleProduct(catalog, line.productId);
    const variant = product?.variants.find((v) => v.id === line.variantId) ?? null;
    if (!product || !variant) {
      return { index, line, state: "gone", product, variant: null, size: null, color: null, unitCents: 0, totalCents: 0 };
    }
    const unitCents = variantPriceCents(product, variant);
    const state: CartLineState = variantSoldOut(product, variant)
      ? "sold_out"
      : !stockAllows(variant, unitsOf(cart, variant.id))
        ? "short"
        : "ok";
    return {
      index,
      line,
      state,
      product,
      variant,
      size: optionOf(product, variant.sizeOptionId),
      color: optionOf(product, variant.colorOptionId),
      unitCents,
      totalCents: unitCents * line.qty,
    };
  });
  const ok = lines.filter((l) => l.state === "ok");
  return { lines, subtotalCents: ok.reduce((n, l) => n + l.totalCents, 0), buyableCount: ok.reduce((n, l) => n + l.line.qty, 0) };
}
