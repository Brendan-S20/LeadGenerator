import { beforeEach, describe, expect, it } from "vitest";
import { memoryCatalogStore, type Catalog, type CatalogProduct, type CatalogStore } from "@/lib/providers/db/shop-catalog";
import { hoodieDraft } from "./testing";
import {
  CART_LIMITS,
  EMPTY_CART,
  applyCartOp,
  cartSecret,
  cartView,
  decodeCart,
  encodeCart,
  parseCartForm,
  type Cart,
  type CartOp,
} from "./cart";

const A = "alpha-apparel";
const B = "bravo-apparel";
const SECRET = "s".repeat(40);
const ACT = { by: "owner:test", at: new Date("2026-11-11T12:00:00Z") };

let store: CatalogStore;
let catalog: Catalog;
let hoodie: CatalogProduct;

const opt = (p: CatalogProduct, kind: "size" | "color", value: string) => p.options.find((o) => o.kind === kind && o.value === value)!.id;
const add = (over: Partial<Extract<CartOp, { op: "add" }>> = {}): CartOp => ({
  op: "add",
  productId: hoodie.id,
  sizeId: opt(hoodie, "size", "L"),
  colorId: opt(hoodie, "color", "Black"),
  qty: 1,
  personalization: "",
  ...over,
});

beforeEach(async () => {
  store = memoryCatalogStore();
  hoodie = await store.saveProduct(A, hoodieDraft(), ACT);
  catalog = await store.catalog(A);
});

describe("the cart cookie (issue #176)", () => {
  const cart: Cart = { lines: [{ productId: "00000000-0000-4000-8000-000000000001", variantId: "00000000-0000-4000-8000-000000000002", qty: 2, personalization: "Sam" }] };

  it("round-trips on the tenant it was minted for", () => {
    expect(decodeCart(A, encodeCart(A, cart, SECRET), SECRET)).toEqual(cart);
  });

  it("reads as empty on another tenant's host: the MAC is keyed on the slug", () => {
    expect(decodeCart(B, encodeCart(A, cart, SECRET), SECRET)).toBe(EMPTY_CART);
  });

  it("reads as empty when tampered with, unsigned, or with no secret", () => {
    const value = encodeCart(A, cart, SECRET);
    const [v, body, sig] = value.split(".") as [string, string, string];
    const forged = Buffer.from(JSON.stringify({ t: A, l: [[cart.lines[0]!.productId, cart.lines[0]!.variantId, 20, null]] })).toString("base64url");
    expect(decodeCart(A, `${v}.${forged}.${sig}`, SECRET)).toBe(EMPTY_CART);
    expect(decodeCart(A, `${v}.${body}.`, SECRET)).toBe(EMPTY_CART);
    expect(decodeCart(A, value, "t".repeat(40))).toBe(EMPTY_CART);
    expect(decodeCart(A, value, null)).toBe(EMPTY_CART);
    expect(decodeCart(A, "garbage", SECRET)).toBe(EMPTY_CART);
  });

  it("needs a secret of at least 32 characters", () => {
    expect(cartSecret({ SHOP_CART_SECRET: "short" })).toBeNull();
    expect(cartSecret({})).toBeNull();
    expect(cartSecret({ SHOP_CART_SECRET: SECRET })).toBe(SECRET);
  });

  it("stays under 4 KB at the line limit with full personalization", () => {
    const full: Cart = {
      lines: Array.from({ length: CART_LIMITS.lines }, (_, i) => ({
        productId: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`,
        variantId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`,
        qty: CART_LIMITS.qtyPerLine,
        personalization: "x".repeat(100),
      })),
    };
    const value = encodeCart(A, full, SECRET);
    expect(value.length + "cr_cart=".length).toBeLessThan(4000);
    expect(decodeCart(A, value, SECRET)).toEqual(full);
  });
});

describe("cart form ops against the live catalog", () => {
  it("adds a buyable combination and merges a second add of the same line", () => {
    const one = applyCartOp(EMPTY_CART, add(), catalog);
    expect(one.notice).toBe("added");
    expect(one.cart.lines).toHaveLength(1);
    const two = applyCartOp(one.cart, add({ qty: 2 }), catalog);
    expect(two.cart.lines).toEqual([expect.objectContaining({ qty: 3 })]);
  });

  it("keeps lines with different personalization apart, and refuses one over the product's limit", () => {
    const one = applyCartOp(EMPTY_CART, add({ personalization: "  Sam   Lee " }), catalog);
    expect(one.cart.lines[0]!.personalization).toBe("Sam Lee");
    const two = applyCartOp(one.cart, add({ personalization: "Jo" }), catalog);
    expect(two.cart.lines).toHaveLength(2);
    const long = applyCartOp(two.cart, add({ personalization: "x".repeat(13) }), catalog);
    expect(long.notice).toBe("personalization");
    expect(long.cart).toBe(two.cart);
  });

  it("refuses a sold-out combination (stock 0) and more than a tracked stock", () => {
    const navyM = applyCartOp(EMPTY_CART, add({ sizeId: opt(hoodie, "size", "M"), colorId: opt(hoodie, "color", "Navy") }), catalog);
    expect(navyM.notice).toBe("sold_out");
    expect(navyM.cart.lines).toHaveLength(0);
    const blackS = add({ sizeId: opt(hoodie, "size", "S"), colorId: opt(hoodie, "color", "Black") });
    const five = applyCartOp(EMPTY_CART, { ...blackS, qty: 5 } as CartOp, catalog);
    expect(five.notice).toBe("added");
    expect(applyCartOp(five.cart, blackS, catalog).notice).toBe("stock");
  });

  it("never adds a hidden or sold-out product", async () => {
    await store.setProductFlags(A, hoodie.id, { hidden: true }, ACT);
    expect(applyCartOp(EMPTY_CART, add(), await store.catalog(A)).notice).toBe("gone");
    await store.setProductFlags(A, hoodie.id, { hidden: false, soldOut: true }, ACT);
    expect(applyCartOp(EMPTY_CART, add(), await store.catalog(A)).notice).toBe("sold_out");
  });

  it("refuses a combination the product does not offer", () => {
    expect(applyCartOp(EMPTY_CART, add({ sizeId: null }), catalog).notice).toBe("choose");
  });

  it("changes a line's size, joining an identical line when it lands on one", () => {
    const l = add();
    const xl = add({ sizeId: opt(hoodie, "size", "XL") });
    let cart = applyCartOp(EMPTY_CART, l, catalog).cart;
    cart = applyCartOp(cart, xl, catalog).cart;
    expect(cart.lines).toHaveLength(2);
    const changed = applyCartOp(cart, { op: "update", line: 0, variantId: cart.lines[0]!.variantId, sizeId: opt(hoodie, "size", "XL"), colorId: opt(hoodie, "color", "Black"), qty: 2 }, catalog);
    expect(changed.notice).toBe("updated");
    expect(changed.cart.lines).toHaveLength(1);
    expect(changed.cart.lines[0]!.qty).toBe(3);
  });

  it("changes size and quantity, and prices the line from the catalog, XL at its own price", () => {
    const cart = applyCartOp(EMPTY_CART, add(), catalog).cart;
    const next = applyCartOp(cart, { op: "update", line: 0, variantId: cart.lines[0]!.variantId, sizeId: opt(hoodie, "size", "XL"), colorId: opt(hoodie, "color", "Black"), qty: 2 }, catalog).cart;
    const view = cartView(next, catalog);
    expect(view.lines[0]!.size?.value).toBe("XL");
    expect(view.subtotalCents).toBe(2 * 4200);
  });

  it("removes a line, by the remove op or by quantity 0, and ignores a stale form", () => {
    const cart = applyCartOp(EMPTY_CART, add(), catalog).cart;
    const variantId = cart.lines[0]!.variantId;
    expect(applyCartOp(cart, { op: "remove", line: 0, variantId }, catalog).cart.lines).toHaveLength(0);
    expect(applyCartOp(cart, { op: "update", line: 0, variantId, sizeId: null, colorId: null, qty: 0 }, catalog).cart.lines).toHaveLength(0);
    const stale = applyCartOp(cart, { op: "remove", line: 0, variantId: "00000000-0000-4000-8000-0000000000ff" }, catalog);
    expect(stale.notice).toBe("invalid");
    expect(stale.cart).toBe(cart);
  });

  it("counts nothing sold out, short or gone in the subtotal", async () => {
    const cart = applyCartOp(EMPTY_CART, add({ qty: 2 }), catalog).cart;
    expect(cartView(cart, catalog).subtotalCents).toBe(7600);
    await store.setProductFlags(A, hoodie.id, { soldOut: true }, ACT);
    const after = cartView(cart, await store.catalog(A));
    expect(after.lines[0]!.state).toBe("sold_out");
    expect(after.subtotalCents).toBe(0);
    await store.setProductFlags(A, hoodie.id, { soldOut: false, hidden: true }, ACT);
    expect(cartView(cart, await store.catalog(A)).lines[0]!.state).toBe("gone");
  });

  it("reads a product as gone on another tenant's catalog", async () => {
    const cart = applyCartOp(EMPTY_CART, add(), catalog).cart;
    expect(cartView(cart, await store.catalog(B)).lines[0]!.state).toBe("gone");
  });
});

describe("parseCartForm", () => {
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  const id = "00000000-0000-4000-8000-000000000001";

  it("reads the three ops and refuses anything malformed", () => {
    expect(parseCartForm(form({ op: "add", product: id, size: id, color: "", qty: "2" }))).toMatchObject({ op: "add", sizeId: id, colorId: null, qty: 2 });
    expect(parseCartForm(form({ op: "remove", line: "0", variant: id }))).toEqual({ op: "remove", line: 0, variantId: id });
    expect(parseCartForm(form({ op: "update", line: "1", variant: id, size: id, qty: "0" }))).toMatchObject({ op: "update", qty: 0 });
    expect(parseCartForm(form({ op: "add", product: "nope" }))).toBeNull();
    expect(parseCartForm(form({ op: "add", product: id, qty: "21" }))).toBeNull();
    expect(parseCartForm(form({ op: "add", product: id, qty: "-1" }))).toBeNull();
    expect(parseCartForm(form({ op: "add", product: id, price: "1" }))).not.toHaveProperty("price");
    expect(parseCartForm(form({ op: "drop" }))).toBeNull();
  });
});
