import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { expect } from "vitest";
import { POST } from "@/app/api/shop/stripe-connect/route";
import { stripeSignatureHeader } from "@/lib/providers/billing";
import { readConnectWebhook, type OrderEvent } from "@/lib/providers/billing/stripe-connect-webhook";
import type { CatalogProduct } from "@/lib/providers/db/shop-catalog";
import { cartView } from "./cart";
import { appCatalogStore } from "./catalog-wiring";
import { planCheckout } from "./checkout";
import { hoodieDraft } from "./testing";
import { appConnectStore } from "./wiring";

/**
 * What the shop's database tests share. They run only against a throwaway
 * local stack: set SHOP_STACK_URL, SHOP_STACK_SERVICE_KEY and
 * SHOP_STACK_DB_URL. They write rows and leave them, and skip without them.
 */

export const URL_ = process.env.SHOP_STACK_URL ?? "";
export const KEY = process.env.SHOP_STACK_SERVICE_KEY ?? "";
const DB = process.env.SHOP_STACK_DB_URL ?? "";
export const local = [URL_, DB].every((u) => /(127\.0\.0\.1|localhost)[:/]/.test(u)) && KEY !== "";
if (!local) console.warn("SKIPPED shop order database tests: no local SHOP_STACK_* stack.");

export const SECRET = "whsec_test_connect_endpoint_secret";
export const sql = (q: string) => execFileSync("psql", [DB, "-v", "ON_ERROR_STOP=1", "-Atc", q], { encoding: "utf8" }).trim();
export const rand = () => randomBytes(6).toString("hex");

export interface Shop {
  slug: string;
  account: string;
  hoodie: CatalogProduct;
}

export async function shop(): Promise<Shop> {
  const id = rand();
  const slug = `ev-${id}`;
  sql(`insert into organizations (name) values ('Org ${slug}'); insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'Org ${slug}';`);
  const account = `acct_1T${id}`;
  await appConnectStore()!.saveAccount(slug, { accountId: account, chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, disabledReason: null, livemode: false }, new Date());
  const hoodie = await appCatalogStore()!.saveProduct(slug, hoodieDraft(), { by: "owner:a", at: new Date() });
  return { slug, account, hoodie };
}

export const small = (p: CatalogProduct) => {
  const s = p.options.find((o) => o.kind === "size" && o.value === "S")!;
  const c = p.options.find((o) => o.kind === "color" && o.value === "Black")!;
  return p.variants.find((v) => v.sizeOptionId === s.id && v.colorOptionId === c.id)!;
};

/** Two S Black with a name: subtotal 7600, pickup, no tax. */
export function order(s: Shop) {
  const cart = { lines: [{ productId: s.hoodie.id, variantId: small(s.hoodie).id, qty: 2, personalization: "Sam" }] };
  const offer = { accountId: s.account, tax: "off" as const, shipping: [], pickup: { instructions: "Side door." } };
  const view = cartView(cart, { categories: [], products: [s.hoodie] });
  const plan = planCheckout({ tenantSlug: s.slug, origin: `https://${s.slug}.customerready.app`, view, offer, choice: "pickup", idempotencyKey: `cr-checkout:${s.slug}:k1` })!;
  const id = rand();
  const session = `cs_test_${id}`;
  const intent = `pi_${id}`;
  const envelope = (type: string, eventId: string, object: unknown) => ({ id: eventId, object: "event", type, account: s.account, livemode: false, created: Math.floor(Date.now() / 1000), data: { object } });
  return {
    session,
    paid: (eventId = `evt_p${id}`) =>
      envelope("checkout.session.completed", eventId, {
        id: session,
        object: "checkout.session",
        mode: "payment",
        payment_status: "paid",
        client_reference_id: s.slug,
        payment_intent: intent,
        currency: "usd",
        amount_subtotal: 7600,
        amount_total: 7600,
        metadata: plan.args.metadata,
        customer_details: { name: "Pat Buyer", email: "pat@buyer.test" },
      }),
    refund: (cents: number, eventId = `evt_r${cents}x${id}`) =>
      envelope("charge.refunded", eventId, { id: `ch_${id}`, object: "charge", payment_intent: intent, amount_refunded: cents, refunded: cents === 7600, metadata: { cr_shop: s.slug } }),
  };
}

export function request(event: unknown): NextRequest {
  const body = JSON.stringify(event);
  return new NextRequest("http://localhost/api/shop/stripe-connect", { method: "POST", body, headers: { "stripe-signature": stripeSignatureHeader(body, SECRET, Math.floor(Date.now() / 1000)) } });
}
export const deliver = async (event: unknown) => (await POST(request(event))).status;

export function parsed(event: unknown): OrderEvent {
  const body = JSON.stringify(event);
  const read = readConnectWebhook({ rawBody: body, signature: stripeSignatureHeader(body, SECRET, Math.floor(Date.now() / 1000)), env: process.env, now: new Date() });
  if (read.outcome !== "event") throw new Error(read.outcome);
  return read.event as OrderEvent;
}

const realFetch = globalThis.fetch;
// The stores keep the fetch they were built with, so one wrapper goes in before any of them and takes a hook.
export function clearHook() {
  hook = null;
}
type Hook = (url: string, method: string, pass: () => Promise<Response>) => Promise<Response>;
let hook: Hook | null = null;
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const pass = () => realFetch(input, init);
  return hook ? hook(url, method, pass) : pass();
};
/** Intercept the adapter's requests: `match` picks them, `act` delays or replaces them. */
export function intercept(match: (url: string, method: string) => boolean, act: (n: number, pass: () => Promise<Response>) => Promise<Response>) {
  let n = 0;
  hook = (url, method, pass) => (match(url, method) ? act(++n, pass) : pass());
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
