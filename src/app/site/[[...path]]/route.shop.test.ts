import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { saveProspect } from "@/app/_lib/sites/store";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { INDEXABLE_HEADER } from "@/middleware";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { setStorefrontDepsForTests, type StorefrontDeps } from "@/app/_lib/shop/storefront-serve";
import { CART_COOKIE, encodeCart } from "@/app/_lib/shop/cart";
import { memoryCatalogStore, type CatalogProduct, type CatalogStore } from "@/lib/providers/db/shop-catalog";
import { GET } from "./route";
import { POST } from "../%5Fcart/route";

/**
 * Issue #176's done criteria at the tenant route, files mode end to end, with
 * no JavaScript anywhere: every change is the page's own form, serialized the
 * way a browser with scripting off submits it (hidden inputs, the checked
 * radio of each group, the selected option of each select, each text and
 * number field's value), posted to `/_cart`, and the 303 followed by a GET
 * carrying the cookie the answer set.
 */

const A = "alpha-roofing";
const B = "bravo-roofing";
const SECRET = "c".repeat(40);
const ACT = { by: "owner:test", at: new Date("2026-11-11T12:00:00Z") };
let dir: string;
let store: CatalogStore;
let hoodie: CatalogProduct;
let enabled = true;

const hostOf = (slug: string) => `${slug}.customerready.app`;

function deps(): StorefrontDeps {
  return { enabled, store, secret: SECRET, business: async (slug) => (slug === A ? "Alpha Shirts" : "Bravo Shirts") };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-shop-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  useFixtureModels();
  enabled = true;
  store = memoryCatalogStore();
  hoodie = await store.saveProduct(A, hoodieDraft(), ACT);
  await store.saveProduct(B, hoodieDraft({ name: "Bravo cap" }), ACT);
  setStorefrontDepsForTests(deps());
  for (const slug of [A, B]) {
    await saveProspect({ slug, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
    expect((await GET(get(slug, "/"), params("/"))).status).toBe(200);
  }
});

afterEach(() => {
  setStorefrontDepsForTests(undefined);
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR"]) delete process.env[k];
});

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });

function get(slug: string, path: string, cookie?: string): NextRequest {
  const host = hostOf(slug);
  return new NextRequest(new URL(`http://${host}${path}`), {
    headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": slug, ...(cookie ? { cookie } : {}) }),
  });
}

function post(slug: string, body: URLSearchParams, cookie?: string, extra: Record<string, string> = {}): NextRequest {
  const host = hostOf(slug);
  return new NextRequest(new URL(`http://${host}/_cart`), {
    method: "POST",
    body: body.toString(),
    headers: new Headers({
      host,
      "x-northlight-host": host,
      "x-northlight-slug": slug,
      origin: `http://${host}`,
      "content-type": "application/x-www-form-urlencoded",
      ...(cookie ? { cookie } : {}),
      ...extra,
    }),
  });
}

async function page(slug: string, path: string, cookie?: string): Promise<{ status: number; html: string; csp: string }> {
  const res = await GET(get(slug, path.split("?")[0] === path ? path : path, cookie), params(path.split("?")[0] as string));
  return { status: res.status, html: await res.text(), csp: res.headers.get("content-security-policy") ?? "" };
}

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

/** What a browser with scripting off submits for the nth form posting to /_cart: no script decides anything. */
function serialize(html: string, nth = 0, change: Record<string, string> = {}): URLSearchParams {
  const forms = [...html.matchAll(/<form\b[^>]*action="\/_cart"[^>]*>([\s\S]*?)<\/form>/g)];
  const form = forms[nth];
  if (!form) throw new Error(`no cart form ${nth}`);
  const out = new URLSearchParams();
  const body = form[1] as string;
  for (const m of body.matchAll(/<input\b[^>]*>/g)) {
    const tag = m[0];
    const name = attr(tag, "name");
    const type = attr(tag, "type") ?? "text";
    if (!name || / disabled/.test(tag)) continue;
    if (type === "radio" && !/ checked/.test(tag)) continue;
    out.append(name, attr(tag, "value") ?? "");
  }
  for (const m of body.matchAll(/<select\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const selected = /<option value="([^"]*)"[^>]* selected/.exec(m[2] as string) ?? /<option value="([^"]*)"/.exec(m[2] as string);
    out.append(m[1] as string, selected?.[1] ?? "");
  }
  for (const [k, v] of Object.entries(change)) out.set(k, v);
  return out;
}

/** The cookie pair the 303 set, as the browser sends it back, or null when it cleared the cart. */
function cookieFrom(res: Response): string | null {
  const set = res.headers.get("set-cookie");
  if (!set) throw new Error("no set-cookie");
  const pair = set.split(";")[0] as string;
  return /Max-Age=0/.test(set) ? null : pair;
}

const opt = (kind: "size" | "color", value: string) => hoodie.options.find((o) => o.kind === kind && o.value === value)!.id;
const scripts = (html: string) => [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);

describe("the shop with JavaScript off (issue #176)", () => {
  it("add to cart, change size, view and remove, each by a plain form post", async () => {
    const product = await page(A, `/shop/p/${hoodie.id}`);
    expect(product.status).toBe(200);
    expect(product.html).toContain('<form class="addform" method="post" action="/_cart">');
    expect(product.html).toContain("Name to embroider");

    // Add: the page's own form, the first open size (S) and color (Black) checked by the markup.
    const added = await POST(post(A, serialize(product.html, 0, { personalization: "Sam", qty: "2" })));
    expect(added.status).toBe(303);
    expect(added.headers.get("location")).toBe("/cart?cart=added");
    const set = added.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^cr_cart=v1\./);
    expect(set).toContain("HttpOnly");
    expect(set).toMatch(/SameSite=Lax/i);
    expect(set).not.toMatch(/Domain=/i);
    let cookie = cookieFrom(added)!;

    // View.
    let cart = await page(A, "/cart?cart=added", cookie);
    expect(cart.status).toBe(200);
    expect(cart.html).toContain("Added to your cart.");
    expect(cart.html).toContain("Club hoodie");
    expect(cart.html).toContain("Size S, Color Black");
    expect(cart.html).toContain("Name to embroider: Sam");
    expect(cart.html).toContain("$76.00");

    // Change size: the line's own update form with the size select set to XL.
    const changed = await POST(post(A, serialize(cart.html, 0, { size: opt("size", "XL") }), cookie));
    expect(changed.headers.get("location")).toBe("/cart?cart=updated");
    cookie = cookieFrom(changed)!;
    cart = await page(A, "/cart", cookie);
    expect(cart.html).toContain("Size XL, Color Black");
    expect(cart.html).toContain("$84.00");

    // Remove: the line's remove form.
    const removed = await POST(post(A, serialize(cart.html, 1), cookie));
    expect(removed.headers.get("location")).toBe("/cart?cart=removed");
    expect(cookieFrom(removed)).toBeNull();
    cart = await page(A, "/cart?cart=removed");
    expect(cart.html).toContain("Your cart is empty.");
  });

  it("a cart cookie from one tenant is ignored on another tenant's host", async () => {
    const product = await page(A, `/shop/p/${hoodie.id}`);
    const cookie = cookieFrom(await POST(post(A, serialize(product.html))))!;
    expect((await page(A, "/cart", cookie)).html).toContain("Club hoodie");

    const onB = await page(B, "/cart", cookie);
    expect(onB.status).toBe(200);
    expect(onB.html).toContain("Your cart is empty.");
    expect(onB.html).not.toContain("Club hoodie");

    // Posting A's line ids to B changes nothing in B's cart: B's catalog has no such product.
    const res = await POST(post(B, serialize(product.html), cookie));
    expect(res.headers.get("location")).toBe("/cart?cart=gone");
    expect(res.headers.get("set-cookie")).toBeNull();

    // And a cookie minted for A with A's ids, pasted onto B's host, reads as empty there.
    const forged = `${CART_COOKIE}=${encodeCart(A, { lines: [{ productId: hoodie.id, variantId: hoodie.variants[0]!.id, qty: 1, personalization: null }] }, SECRET)}`;
    expect((await page(B, "/cart", forged)).html).toContain("Your cart is empty.");
  });

  it("keeps script-src 'none' on every shop answer; only pages with a cart form allow form-action 'self'", async () => {
    const product = await page(A, `/shop/p/${hoodie.id}`);
    const cookie = cookieFrom(await POST(post(A, serialize(product.html))))!;
    const answers = {
      shop: await page(A, "/shop"),
      product,
      cartFull: await page(A, "/cart", cookie),
      cartEmpty: await page(A, "/cart"),
      home: await page(A, "/"),
      missing: await page(A, "/shop/p/00000000-0000-4000-8000-0000000000aa"),
    };
    for (const [name, a] of Object.entries(answers)) {
      expect(a.csp, name).toContain("script-src 'none'");
      expect(a.csp, name).toContain("default-src 'none'");
      expect(a.csp, name).not.toContain("checkout.stripe.com");
      // The only script element is JSON-LD data, which never executes.
      for (const s of scripts(a.html)) expect(s, name).toBe(' type="application/ld+json"');
      expect(a.html, name).not.toMatch(/\son[a-z]+="/);
    }
    expect(answers.product.csp).toContain("form-action 'self'");
    expect(answers.cartFull.csp).toContain("form-action 'self'");
    expect(answers.shop.csp).toContain("form-action 'none'");
    expect(answers.cartEmpty.csp).toContain("form-action 'none'");
    expect(answers.missing.status).toBe(404);
    expect(answers.missing.html).toContain('<a href="/">Back to the site</a>'); // #811
  });

  it("never shows a hidden product, and shows a sold-out one with no way to buy it", async () => {
    await store.setProductFlags(A, hoodie.id, { soldOut: true }, ACT);
    const soldOut = await page(A, `/shop/p/${hoodie.id}`);
    expect(soldOut.status).toBe(200);
    expect(soldOut.html).toContain('<p class="stock out">Sold out</p>');
    expect(soldOut.html).not.toContain("<form");
    expect(soldOut.html).toContain('"availability":"https://schema.org/OutOfStock"');
    expect(soldOut.csp).toContain("form-action 'none'");
    // A post anyway (a stale form) is refused and the cart is left alone.
    const res = await POST(post(A, new URLSearchParams({ op: "add", product: hoodie.id, size: opt("size", "L"), color: opt("color", "Black"), qty: "1" })));
    expect(res.headers.get("location")).toBe(`/shop/p/${hoodie.id}?cart=sold_out`);
    expect(res.headers.get("set-cookie")).toBeNull();

    const second = await store.saveProduct(A, { ...hoodieDraft({ name: "Team tee" }), variants: [] }, ACT);
    await store.setProductFlags(A, hoodie.id, { soldOut: false, hidden: true }, ACT);
    expect((await page(A, `/shop/p/${hoodie.id}`)).status).toBe(404);
    const shop = await page(A, "/shop");
    expect(shop.html).not.toContain(hoodie.id);
    expect(shop.html).toContain(second.id);
    const hidden = await POST(post(A, new URLSearchParams({ op: "add", product: hoodie.id, size: opt("size", "L"), color: opt("color", "Black") })));
    expect(hidden.headers.get("location")).toBe("/cart?cart=gone");
  });

  it("marks a sold-out size and color combination as not pickable", async () => {
    const html = (await page(A, `/shop/p/${hoodie.id}`)).html;
    expect(html).toContain("Sold out right now: M, Navy.");
    // M stays pickable: M in Black and Heather Gray are open.
    expect(html).toMatch(new RegExp(`id="size-${opt("size", "M")}" name="size" value="${opt("size", "M")}" required>`));
  });

  it("writes Product and Offer JSON-LD from the catalog", async () => {
    const html = (await page(A, `/shop/p/${hoodie.id}`)).html;
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1] as string) as Record<string, unknown>);
    expect(ld).toHaveLength(1);
    const product = ld[0]!;
    expect(product["@type"]).toBe("Product");
    expect(product.name).toBe("Club hoodie");
    const offers = product.offers as Record<string, unknown>[];
    expect(offers).toHaveLength(12);
    expect(offers.every((o) => o["@type"] === "Offer" && o.priceCurrency === "USD")).toBe(true);
    expect(offers.find((o) => o.name === "XL, Black")?.price).toBe("42.00");
    expect(offers.find((o) => o.name === "M, Navy")?.availability).toBe("https://schema.org/OutOfStock");
    expect(offers.find((o) => o.name === "S, Black")?.sku).toBe("HOOD-S-BLK");
  });

  it("links the shop from the main menu on every page while the shop serves", async () => {
    expect((await page(A, "/")).html).toMatch(/<nav aria-label="Main">[\s\S]*?<a href="\/shop">Shop<\/a><\/nav>/);
    expect((await page(A, "/shop")).html).toMatch(/<a href="\/shop" aria-current="page">Shop<\/a><\/nav>/);
  });

  it("is the ordinary 404 everywhere with SHOP_ENABLED off, and the menu carries no Shop link", async () => {
    enabled = false;
    setStorefrontDepsForTests(deps());
    for (const path of ["/shop", "/cart", `/shop/p/${hoodie.id}`]) expect((await page(A, path)).status, path).toBe(404);
    expect((await page(A, "/")).html).not.toContain('href="/shop"');
    expect((await POST(post(A, new URLSearchParams({ op: "add", product: hoodie.id })))).status).toBe(404);
  });

  it("refuses a cross-site post", async () => {
    const product = await page(A, `/shop/p/${hoodie.id}`);
    expect((await POST(post(A, serialize(product.html), undefined, { origin: "https://evil.example" }))).status).toBe(404);
    expect((await POST(post(A, serialize(product.html), undefined, { origin: `http://${hostOf(A)}`, "sec-fetch-site": "cross-site" }))).status).toBe(404);
  });
});

describe("the shop sitemap on a published host (issue #176 review, #41)", () => {
  const AT = new Date("2026-10-17T21:00:00.000Z");

  beforeEach(async () => {
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
    process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
    await overwriteSubscription(activePlan(A));
    expect(await confirmReview(A, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
    expect(await publishSite(A, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
  });

  afterEach(() => {
    for (const k of ["NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR"]) delete process.env[k];
  });

  const published = (path: string) => {
    const host = hostOf(A);
    return new NextRequest(new URL(`http://${host}${path}`), {
      headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": A, [INDEXABLE_HEADER]: "1" }),
    });
  };

  it("serves no sitemap for a site that is not indexable, shop on and products visible: the ordinary 404", async () => {
    // The committed flag: no published site is indexable yet.
    expect(PUBLIC_SITES_INDEXABLE).toBe(false);
    const res = await GET(published("/sitemap.xml"), params("/sitemap.xml"));
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/html");
    const body = await res.text();
    expect(body).not.toContain("<urlset");
    expect(body).not.toContain(hoodie.id);
  });

  it("still serves the shop pages on that host, noindex, so only the sitemap is withheld", async () => {
    const res = await GET(published("/shop"), params("/shop"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await res.text()).toContain('<meta name="robots" content="noindex, nofollow">');
  });
});
