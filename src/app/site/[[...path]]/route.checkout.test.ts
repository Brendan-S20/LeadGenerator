import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { saveProspect } from "@/app/_lib/sites/store";
import { ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { setStorefrontDepsForTests, type CheckoutDeps, type StorefrontDeps } from "@/app/_lib/shop/storefront-serve";
import { CART_COOKIE, encodeCart } from "@/app/_lib/shop/cart";
import type { GoodsCheckoutArgs } from "@/lib/providers/billing/stripe-goods-checkout";
import { memoryCatalogStore, type CatalogProduct, type CatalogStore } from "@/lib/providers/db/shop-catalog";
import { memoryOrderStore, memorySettingsStore, type ShopOrderStore, type ShopSettingsStore } from "@/lib/providers/db/shop-orders";
import { memoryConnectStore, type ConnectStore } from "@/lib/providers/db/stripe-connect";
import { GET } from "./route";
import { POST } from "../%5Fcheckout/route";

/**
 * Issue #177 at the tenant route, files mode, no JavaScript and no Stripe:
 * the cart page offers checkout only once the shop is ready, its one
 * checkout form posts to `/_checkout`, the answer is a 303 to the hosted
 * page the (mocked) adapter returned, the CSP names Stripe's origin on that
 * page alone, and the return pages render.
 */

const A = "alpha-apparel";
const B = "bravo-apparel";
const ACCT = "acct_1TESTalpha";
const SECRET = "c".repeat(40);
const ACT = { by: "owner:test", at: new Date("2026-11-11T12:00:00Z") };
let dir: string;
let store: CatalogStore;
let settings: ShopSettingsStore;
let connect: ConnectStore;
let orders: ShopOrderStore;
let hoodie: CatalogProduct;
let created: GoodsCheckoutArgs[];

const hostOf = (slug: string) => `${slug}.customerready.app`;

function deps(): StorefrontDeps {
  const checkout: CheckoutDeps = {
    settings,
    connect,
    orders,
    provider: {
      async createSession(args) {
        created.push(args);
        return { sessionId: "cs_test_route1", url: "https://checkout.stripe.com/c/pay/cs_test_route1#x" };
      },
    },
    originFor: (_req, host) => `https://${host}`,
    newKey: () => "k1",
  };
  return { enabled: true, store, secret: SECRET, checkout, business: async (slug) => (slug === A ? "Alpha Shirts" : "Bravo Shirts") };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-shop-checkout-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  useFixtureModels();
  store = memoryCatalogStore();
  settings = memorySettingsStore();
  connect = memoryConnectStore();
  orders = memoryOrderStore({ catalog: store });
  created = [];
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
  return new NextRequest(new URL(`https://${host}${path}`), {
    headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": slug, "x-forwarded-proto": "https", ...(cookie ? { cookie } : {}) }),
  });
}

function post(slug: string, body: URLSearchParams, cookie?: string, extra: Record<string, string> = {}): NextRequest {
  const host = hostOf(slug);
  return new NextRequest(new URL(`https://${host}/_checkout`), {
    method: "POST",
    body: body.toString(),
    headers: new Headers({
      host,
      "x-northlight-host": host,
      "x-northlight-slug": slug,
      "x-forwarded-proto": "https",
      origin: `https://${host}`,
      "content-type": "application/x-www-form-urlencoded",
      ...(cookie ? { cookie } : {}),
      ...extra,
    }),
  });
}

async function page(slug: string, path: string, cookie?: string): Promise<{ status: number; html: string; csp: string; robots: string }> {
  const res = await GET(get(slug, path, cookie), params(path.split("?")[0] as string));
  return { status: res.status, html: await res.text(), csp: res.headers.get("content-security-policy") ?? "", robots: res.headers.get("x-robots-tag") ?? "" };
}

const variant = (size: string, color: string) => {
  const s = hoodie.options.find((o) => o.kind === "size" && o.value === size)!;
  const c = hoodie.options.find((o) => o.kind === "color" && o.value === color)!;
  return hoodie.variants.find((v) => v.sizeOptionId === s.id && v.colorOptionId === c.id)!;
};

const fullCart = () =>
  `${CART_COOKIE}=${encodeCart(A, { lines: [{ productId: hoodie.id, variantId: variant("S", "Black").id, qty: 2, personalization: "Sam" }, { productId: hoodie.id, variantId: variant("XL", "Navy").id, qty: 1, personalization: null }] }, SECRET)}`;

async function ready(): Promise<void> {
  await connect.saveAccount(A, { accountId: ACCT, chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, disabledReason: null, livemode: false }, ACT.at);
  await settings.chooseTax(A, "on", ACT);
  await settings.saveDelivery(A, { shipping: [{ label: "Standard", cents: 600 }], pickup: { instructions: "Side door, 9 to 5." } }, ACT);
}

/** What a browser with scripting off submits for the checkout form: hidden inputs and the checked radio. */
function serializeCheckout(html: string, change: Record<string, string> = {}): URLSearchParams {
  const form = /<form method="post" action="\/_checkout" class="checkout">([\s\S]*?)<\/form>/.exec(html);
  if (!form) throw new Error("no checkout form");
  const out = new URLSearchParams();
  for (const m of (form[1] as string).matchAll(/<input\b[^>]*>/g)) {
    const tag = m[0];
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    const type = / type="([^"]*)"/.exec(tag)?.[1] ?? "text";
    if (!name) continue;
    if (type === "radio" && !/ checked/.test(tag)) continue;
    out.append(name, / value="([^"]*)"/.exec(tag)?.[1] ?? "");
  }
  for (const [k, v] of Object.entries(change)) out.set(k, v);
  return out;
}

describe("checkout on the tenant site (issue #177)", () => {
  it("before the shop is ready the cart says checkout is not open, carries no checkout form, and /_checkout refuses", async () => {
    const cart = await page(A, "/cart", fullCart());
    expect(cart.status).toBe(200);
    expect(cart.html).toContain("Online checkout is not open yet.");
    expect(cart.html).not.toContain('action="/_checkout"');
    expect(cart.csp).not.toContain("checkout.stripe.com");
    expect(cart.csp).toContain("form-action 'self'");
    const res = await POST(post(A, new URLSearchParams({ fulfillment: "ship" }), fullCart()));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/cart?cart=checkout_closed");
    expect(created).toHaveLength(0);
  });

  it("the tax choice gates it: connected and with delivery set, the cart still says closed until a choice is recorded", async () => {
    await connect.saveAccount(A, { accountId: ACCT, chargesEnabled: true, payoutsEnabled: false, detailsSubmitted: true, disabledReason: null, livemode: false }, ACT.at);
    await settings.saveDelivery(A, { shipping: [{ label: "Standard", cents: 600 }], pickup: null }, ACT);
    expect((await page(A, "/cart", fullCart())).html).toContain("Online checkout is not open yet.");
    await settings.chooseTax(A, "off", ACT);
    const open = await page(A, "/cart", fullCart());
    expect(open.html).toContain('action="/_checkout"');
    expect(open.html).toContain("No sales tax is charged.");
  });

  it("with the shop ready, the cart page offers ship or pickup and the form's 303 goes to Stripe, with the catalog's prices and no price from the cookie", async () => {
    await ready();
    const cart = await page(A, "/cart", fullCart());
    expect(cart.html).toContain('<form method="post" action="/_checkout" class="checkout">');
    expect(cart.html).toContain('name="fulfillment" value="ship"');
    expect(cart.html).toContain('name="fulfillment" value="pickup"');
    expect(cart.html).toContain("Pay with Stripe");
    expect(cart.html).toContain("You pay on Stripe&#39;s secure page.");
    expect(cart.html).not.toMatch(/receipt/i);
    expect(cart.html).toContain("Shipping and sales tax are added at checkout.");
    expect(cart.csp).toBe("default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'");
    // Neither delivery radio is checked: the buyer picks.
    expect(cart.html).not.toMatch(/name="fulfillment"[^>]* checked/);

    const res = await POST(post(A, serializeCheckout(cart.html, { fulfillment: "ship" }), fullCart()));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://checkout.stripe.com/c/pay/cs_test_route1#x");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(created).toHaveLength(1);
    const args = created[0]!;
    expect(args.accountId).toBe(ACCT);
    expect(args.tenantSlug).toBe(A);
    expect(args.lines.map((l) => [l.unitCents, l.qty])).toEqual([[3800, 2], [4200, 1]]);
    expect(args.lines[0]!.description).toBe("Size S, Color Black. Name to embroider: Sam");
    expect(args.shipping).toEqual({ kind: "ship", options: [{ label: "Standard", cents: 600 }] });
    expect(args.automaticTax).toBe(true);
    expect(args.successUrl).toBe("https://alpha-apparel.customerready.app/shop/thanks?session={CHECKOUT_SESSION_ID}");
    expect(args.cancelUrl).toBe("https://alpha-apparel.customerready.app/cart?cart=checkout_canceled");
    expect(args.idempotencyKey).toBe("cr-checkout:alpha-apparel:k1");
    expect(JSON.stringify(args)).not.toContain("cr_cart");
  });

  it("a missing delivery choice, an empty cart, a cross-site post and another tenant's host each refuse without a session", async () => {
    await ready();
    expect((await POST(post(A, new URLSearchParams(), fullCart()))).headers.get("location")).toBe("/cart?cart=choose_delivery");
    expect((await POST(post(A, new URLSearchParams({ fulfillment: "pickup" })))).headers.get("location")).toBe("/cart?cart=nothing_buyable");
    expect((await POST(post(A, new URLSearchParams({ fulfillment: "ship" }), fullCart(), { origin: "https://evil.example" }))).status).toBe(404);
    expect((await POST(post(A, new URLSearchParams({ fulfillment: "ship" }), fullCart(), { "sec-fetch-site": "cross-site" }))).status).toBe(404);
    // B is not ready, and A's cart reads as empty on B's host anyway.
    expect((await POST(post(B, new URLSearchParams({ fulfillment: "ship" }), fullCart()))).headers.get("location")).toBe("/cart?cart=checkout_closed");
    expect(created).toHaveLength(0);
  });

  it("the return pages: thanks shows the recorded order and its pickup instructions, and both are never indexable", async () => {
    await ready();
    const pending = await page(A, "/shop/thanks?session=cs_test_route1");
    expect(pending.status).toBe(200);
    expect(pending.html).toContain("Thank you");
    expect(pending.html).toContain("Your payment went through. Your order will show here in a moment.");
    expect(pending.html).not.toMatch(/receipt/i);
    expect(pending.robots).toBe("noindex, nofollow");
    expect(pending.csp).toContain("form-action 'none'");

    const sBlack = variant("S", "Black");
    await orders.recordPaid("evt_1", {
      tenantSlug: A,
      checkoutSessionId: "cs_test_route1",
      paymentIntentId: "pi_1",
      accountId: ACCT,
      fulfillment: "pickup",
      shippingLabel: null,
      shippingCents: 0,
      subtotalCents: 7600,
      taxCents: 0,
      totalCents: 7600,
      taxChoice: "off",
      buyerName: "Zelda Qwertz",
      buyerEmail: "zelda.qwertz@buyer.test",
      address: null,
      pickupInstructions: "Side door, 9 to 5.",
      lines: [{ productId: hoodie.id, productName: "Club hoodie", variantId: sBlack.id, variantLabel: "Size S, Color Black", personalization: "Sam", qty: 2, unitCents: 3800, totalCents: 7600 }],
      paidAt: ACT.at,
    });
    const thanks = await page(A, "/shop/thanks?session=cs_test_route1");
    expect(thanks.html).toContain("Your order is paid.");
    expect(thanks.html).not.toMatch(/receipt/i);
    expect(thanks.html).toContain("Order reference: ");
    expect(thanks.html).toContain("2 x Club hoodie (Size S, Color Black), Sam");
    // The receipt adds up on the page: subtotal, tax and the total; no shipping line on a pickup order.
    expect(thanks.html).toContain("<span>Subtotal</span><span>$76.00</span>");
    expect(thanks.html).toContain("<span>Tax</span><span>$0.00</span>");
    expect(thanks.html).toContain("<span>Total paid</span><strong>$76.00</strong>");
    expect(thanks.html).not.toContain("<span>Shipping");
    expect(thanks.html).toContain("Side door, 9 to 5.");
    expect(thanks.html).not.toContain("<form");
    // S10 (ruling 2026-11-12): never the buyer's name, email, address or any payment detail.
    expect(thanks.html).not.toMatch(/Zelda|Qwertz|qwertz@|pi_1\b|cs_test_route1|acct_1TESTalpha|\*\*\*\*/);
    // Another tenant's host never shows it.
    expect((await page(B, "/shop/thanks?session=cs_test_route1")).html).not.toContain("Club hoodie");

    const canceled = await page(A, "/shop/canceled", fullCart());
    expect(canceled.status).toBe(200);
    expect(canceled.html).toContain("Nothing was charged.");
    expect(canceled.robots).toBe("noindex, nofollow");
    const back = await page(A, "/cart?cart=checkout_canceled", fullCart());
    expect(back.html).toContain("Nothing was charged. Your cart is as you left it.");
    expect(back.html).toContain("Club hoodie");
  });

  it("GET /_checkout is the plain 404", async () => {
    const { GET: CHECKOUT_GET } = await import("../%5Fcheckout/route");
    expect((await CHECKOUT_GET()).status).toBe(404);
  });
});
