import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/shop/stripe-connect/route";
import { stripeSignatureHeader } from "@/lib/providers/billing";
import { readConnectWebhook, type OrderEvent } from "@/lib/providers/billing/stripe-connect-webhook";
import type { CatalogProduct } from "@/lib/providers/db/shop-catalog";
import type { TransactionalEmail } from "@/lib/providers/types";
import { cartView } from "./cart";
import { appCatalogStore } from "./catalog-wiring";
import { planCheckout } from "./checkout";
import { defaultOrderDeps, handleOrderEvent, type OrderDeps } from "./orders";
import { appOrderStore } from "./orders-wiring";
import { hoodieDraft } from "./testing";
import { appConnectStore } from "./wiring";

/**
 * The paid and refund events against a real database (0055, 0056, 0066), with
 * deliveries that really overlap. Runs only against a throwaway local stack:
 * set SHOP_STACK_URL, SHOP_STACK_SERVICE_KEY and SHOP_STACK_DB_URL. It writes
 * rows and leaves them. Skips without them.
 */

const URL_ = process.env.SHOP_STACK_URL ?? "";
const KEY = process.env.SHOP_STACK_SERVICE_KEY ?? "";
const DB = process.env.SHOP_STACK_DB_URL ?? "";
const local = [URL_, DB].every((u) => /(127\.0\.0\.1|localhost)[:/]/.test(u)) && KEY !== "";
if (!local) console.warn("SKIPPED shop/order-events.db.test.ts: no local SHOP_STACK_* stack.");

const SECRET = "whsec_test_connect_endpoint_secret";
const sql = (q: string) => execFileSync("psql", [DB, "-v", "ON_ERROR_STOP=1", "-Atc", q], { encoding: "utf8" }).trim();
const rand = () => randomBytes(6).toString("hex");

interface Shop {
  slug: string;
  account: string;
  hoodie: CatalogProduct;
}

async function shop(): Promise<Shop> {
  const id = rand();
  const slug = `ev-${id}`;
  sql(`insert into organizations (name) values ('Org ${slug}'); insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'Org ${slug}';`);
  const account = `acct_1T${id}`;
  await appConnectStore()!.saveAccount(slug, { accountId: account, chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, disabledReason: null, livemode: false }, new Date());
  const hoodie = await appCatalogStore()!.saveProduct(slug, hoodieDraft(), { by: "owner:a", at: new Date() });
  return { slug, account, hoodie };
}

const small = (p: CatalogProduct) => {
  const s = p.options.find((o) => o.kind === "size" && o.value === "S")!;
  const c = p.options.find((o) => o.kind === "color" && o.value === "Black")!;
  return p.variants.find((v) => v.sizeOptionId === s.id && v.colorOptionId === c.id)!;
};

/** Two S Black with a name: subtotal 7600, pickup, no tax. */
function order(s: Shop) {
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

function request(event: unknown): NextRequest {
  const body = JSON.stringify(event);
  return new NextRequest("http://localhost/api/shop/stripe-connect", { method: "POST", body, headers: { "stripe-signature": stripeSignatureHeader(body, SECRET, Math.floor(Date.now() / 1000)) } });
}
const deliver = async (event: unknown) => (await POST(request(event))).status;

function parsed(event: unknown): OrderEvent {
  const body = JSON.stringify(event);
  const read = readConnectWebhook({ rawBody: body, signature: stripeSignatureHeader(body, SECRET, Math.floor(Date.now() / 1000)), env: process.env, now: new Date() });
  if (read.outcome !== "event") throw new Error(read.outcome);
  return read.event as OrderEvent;
}

let sends = 0;
const capture: TransactionalEmail = {
  kind: "transactional",
  async send() {
    await new Promise((r) => setTimeout(r, 200));
    sends++;
  },
};
const deps = (): OrderDeps => ({
  ...defaultOrderDeps({ orders: appOrderStore(), connect: appConnectStore() }),
  ownerAddress: async () => "owner@shop.test",
  businessName: async () => "Test Shop",
  sender: () => capture,
  log: () => undefined,
});

const row = (session: string) => {
  const out = sql(
    `select o.status, o.refund_cents, o.notify_attempts, (o.stock_applied_at is not null), (select count(*) from shop_order_lines l where l.order_id = o.id), (select count(*) from shop_order_lines l where l.order_id = o.id and l.variant_id is null) from shop_orders o where o.checkout_session_id = '${session}'`,
  );
  if (out === "") return null;
  const [status, refund, attempts, stocked, lines, bare] = out.split("|");
  return { status, refund: Number(refund), attempts: Number(attempts), stocked: stocked === "t", lines: Number(lines), bare: Number(bare) };
};
const stock = (s: Shop) => Number(sql(`select stock_count from shop_product_variants where id = '${small(s.hoodie).id}'`));

const realFetch = globalThis.fetch;
// The stores keep the fetch they were built with, so one wrapper goes in before any of them and takes a hook.
type Hook = (url: string, method: string, pass: () => Promise<Response>) => Promise<Response>;
let hook: Hook | null = null;
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const pass = () => realFetch(input, init);
  return hook ? hook(url, method, pass) : pass();
};
/** Intercept the adapter's requests: `match` picks them, `act` delays or replaces them. */
function intercept(match: (url: string, method: string) => boolean, act: (n: number, pass: () => Promise<Response>) => Promise<Response>) {
  let n = 0;
  hook = (url, method, pass) => (match(url, method) ? act(++n, pass) : pass());
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lineWrite = (url: string, method: string) => method === "POST" && url.includes("/shop_order_lines");

describe.skipIf(!local)("shop order events on a real database", () => {
  let s: Shop;

  beforeAll(() => {
    expect(sql("select to_regclass('public.shop_orders')")).toBe("shop_orders");
  });
  beforeEach(async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("SUPABASE_URL", URL_);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY);
    vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test_platform_endpoint_secret");
    vi.stubEnv("SHOP_ENABLED", "true");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_localstub123");
    s = await shop();
    sends = 0;
  });
  /** Stripe's answer to the session lookup: the session behind `o`, or none. No request leaves the process. */
  const stripeHas = (o: ReturnType<typeof order> | null) =>
    intercept(
      (url) => url.startsWith("https://api.stripe.com/"),
      async () => new Response(JSON.stringify({ object: "list", data: o ? [(o.paid() as { data: { object: unknown } }).data.object] : [] }), { status: 200 }),
    );
  const notes = (eventId: string) => Number(sql(`select count(*) from shop_order_events where event_id = 'evt_unmatched_${eventId.slice(4)}'`));
  afterEach(() => {
    hook = null;
    vi.unstubAllEnvs();
  });

  for (const [name, cents, status] of [["partial", 1000, "paid"], ["full", 7600, "refunded"]] as const) {
    it(`1: a ${name} refund before the paid event is asked for again and lands`, async () => {
      const o = order(s);
      stripeHas(o);
      expect(await deliver(o.refund(cents))).toBe(500);
      expect(await deliver(o.paid())).toBe(200);
      expect(await deliver(o.refund(cents))).toBe(200);
      expect(row(o.session)).toMatchObject({ status, refund: cents });
    });

    it(`1: a ${name} refund at the same moment as the paid event ends right after one redelivery`, async () => {
      for (let i = 0; i < 4; i++) {
        const o = order(s);
        stripeHas(o);
        const [paid, first] = await Promise.all([deliver(o.paid()), deliver(o.refund(cents))]);
        expect(paid).toBe(200);
        if (first !== 200) expect(await deliver(o.refund(cents))).toBe(200);
        expect(row(o.session)).toMatchObject({ status, refund: cents });
      }
    });
  }

  it("1: a partial and a full refund landing together keep the full amount", async () => {
    const o = order(s);
    await deliver(o.paid());
    // Hold the partial refund's write until the full one is done.
    let partial = true;
    intercept(
      (url, method) => method === "PATCH" && url.includes("/shop_orders"),
      async (_n, pass) => {
        if (partial) {
          partial = false;
          await sleep(600);
        }
        return pass();
      },
    );
    const slow = deliver(o.refund(1000));
    await sleep(250);
    expect(await Promise.all([slow, deliver(o.refund(7600))])).toEqual([200, 200]);
    expect(row(o.session)).toMatchObject({ status: "refunded", refund: 7600 });
  });

  it("1: a refund of a charge that is not a shop order is answered 200", async () => {
    const event = order(s).refund(500);
    delete (event.data.object as { metadata?: unknown }).metadata;
    expect(await deliver(event)).toBe(200);
  });

  it("1: a marked charge with no checkout of ours is noted once and answered 200", async () => {
    const o = order(s);
    stripeHas(null);
    const event = o.refund(500);
    expect(await deliver(event)).toBe(200);
    expect(await deliver(event)).toBe(200);
    expect(notes(event.id)).toBe(1);
    // The note does not use up the event: once there is an order, the same refund sent again applies.
    expect(await deliver(o.paid())).toBe(200);
    expect(await deliver(event)).toBe(200);
    expect(row(o.session)).toMatchObject({ status: "paid", refund: 500 });
  });

  it("1: a real early refund is given up after the retry window, with a note", async () => {
    const o = order(s);
    stripeHas(o);
    const logged = vi.spyOn(console, "warn");
    const old = { ...o.refund(500), created: Math.floor(Date.now() / 1000) - 25 * 3600 };
    expect(await deliver(old)).toBe(200);
    expect(notes(old.id)).toBe(1);
    expect(logged.mock.calls.join("\n")).toContain("retries ended");
    expect(logged.mock.calls.join("\n")).not.toContain("lookup failed");
    logged.mockRestore();
  });

  it("3: an unsent owner email is read back, a sent one is not", async () => {
    const store = appOrderStore()!;
    const [unsent, sent] = [order(s), order(s)];
    await handleOrderEvent(parsed(unsent.paid()), { ...deps(), sender: () => null });
    await handleOrderEvent(parsed(sent.paid()), deps());
    const ids = (await store.unsentOwnerEmails(new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000))).filter((r) => r.tenantSlug === s.slug).map((r) => r.id);
    expect(ids).toEqual([sql(`select id from shop_orders where checkout_session_id = '${unsent.session}'`)]);
  });

  it("3: an order recorded long after payment is still reported, by when it was recorded", async () => {
    const o = order(s);
    await handleOrderEvent(parsed({ ...o.paid(), created: Math.floor(Date.now() / 1000) - 72 * 3600 }), { ...deps(), sender: () => null });
    const rows = await appOrderStore()!.unsentOwnerEmails(new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000));
    expect(rows.filter((r) => r.tenantSlug === s.slug)).toHaveLength(1);
  });

  it("2: buyer text longer than a column holds is shortened and the sale recorded", async () => {
    const o = order(s);
    const event = o.paid();
    Object.assign(event.data.object as object, { customer_details: { name: "n".repeat(201), email: "pat@buyer.test" } });
    expect(await deliver(event)).toBe(200);
    expect(sql(`select length(buyer_name) from shop_orders where checkout_session_id = '${o.session}'`)).toBe("200");
  });

  it("2: an order from a delayed payment's later event is stored under the event type rule", async () => {
    const o = order(s);
    const event = { ...o.paid(), type: "checkout.session.async_payment_succeeded" };
    expect(await deliver(event)).toBe(200);
    expect(row(o.session)).toMatchObject({ status: "paid", lines: 1, stocked: true });
    expect(sql(`select type from shop_order_events where event_id = '${event.id}'`)).toBe("checkout.session.completed");
    // The rule is in force here: the delayed event's own name would be refused.
    expect(() => sql(`insert into shop_order_events (event_id, account_id, type) values ('evt_${rand()}', '${s.account}', '${event.type}')`)).toThrow();
  });

  it("1: the summary read counts every note, past the server's page, and only notes in the window", async () => {
    const read = async () => {
      const rows = await appOrderStore()!.unmatchedRefunds(new Date(Date.now() - 3_600_000));
      return { refunds: rows.length, accounts: new Set(rows.map((r) => r.accountId)).size, ids: new Set(rows.map((r) => r.eventId)) };
    };
    const before = await read();
    const id = rand();
    sql(`insert into shop_order_events (event_id, account_id, type) select 'evt_unmatched_m${id}' || n, 'acct_1M${id}', 'charge.refunded' from generate_series(1, 2500) n;
      insert into shop_order_events (event_id, account_id, type, received_at) values ('evt_unmatched_old${id}', 'acct_1O${id}', 'charge.refunded', now() - interval '2 hours'), ('evt_notify_${id}_0', 'acct_1N${id}', 'checkout.session.completed', now())`);
    await appOrderStore()!.noteUnmatchedRefund(`evt_real${id}`, s.account);
    const after = await read();
    expect(after.refunds - before.refunds).toBe(2501);
    expect(after.accounts - before.accounts).toBe(2);
    expect(after.ids.has(`evt_real${id}`)).toBe(true);
    expect(after.ids.has(`evt_old${id}`)).toBe(false);
  });

  it("2: an option deleted during checkout keeps the sale with its lines", async () => {
    const o = order(s);
    sql(`delete from shop_product_variants where id = '${small(s.hoodie).id}'`);
    expect(await deliver(o.paid())).toBe(200);
    expect(await deliver(o.paid())).toBe(200);
    expect(row(o.session)).toMatchObject({ lines: 1, bare: 1, stocked: true });
    expect(sql(`select product_name || '/' || variant_label || '/' || qty || '/' || l.total_cents from shop_order_lines l join shop_orders o on o.id = l.order_id where o.checkout_session_id = '${o.session}'`)).toBe("Club hoodie/Size S, Color Black/2/7600");
  });

  it("2: a lost line write is finished by the retry, never reported done before", async () => {
    const o = order(s);
    const down = async () => new Response(JSON.stringify({ message: "down" }), { status: 503 });
    intercept(lineWrite, down);
    expect(await deliver(o.paid())).toBe(500);
    hook = null;
    expect(await deliver(o.paid())).toBe(200);
    expect(row(o.session)).toMatchObject({ lines: 1, stocked: true });
    expect(stock(s)).toBe(3);
  });

  it("2: a lost stock write is finished by the retry of the same event", async () => {
    const o = order(s);
    intercept(
      (url) => url.includes("/rpc/shop_apply_order_stock"),
      async () => new Response(JSON.stringify({ message: "down" }), { status: 503 }),
    );
    expect(await deliver(o.paid())).toBe(500);
    hook = null;
    expect(await deliver(o.paid())).toBe(200);
    expect(row(o.session)).toMatchObject({ lines: 1, stocked: true });
    expect(stock(s)).toBe(3);
  });

  it("3: simultaneous copies of one paid event send one owner email", async () => {
    for (let i = 0; i < 4; i++) {
      const o = order(s);
      sends = 0;
      const event = parsed(o.paid());
      await Promise.all(Array.from({ length: 8 }, () => handleOrderEvent(event, deps())));
      expect(sends).toBe(1);
      expect(row(o.session)).toMatchObject({ attempts: 1, lines: 1 });
    }
  });

  it("4: a second delivery arriving before the lines are saved still lowers stock", async () => {
    const o = order(s);
    // Hold the first line write, and send the second delivery once the first is at it.
    let atLines = () => {};
    const reached = new Promise<void>((r) => (atLines = r));
    intercept(lineWrite, async (n, pass) => {
      if (n === 1) {
        atLines();
        await sleep(1500);
      }
      return pass();
    });
    const first = deliver(o.paid());
    await reached;
    expect(await deliver(o.paid())).toBe(200);
    expect(await first).toBe(200);
    expect(row(o.session)).toMatchObject({ lines: 1, stocked: true });
    expect(stock(s)).toBe(3);
  });

  it("5: with SHOP_ENABLED off, paid, refund, account update and disconnect are still recorded", async () => {
    const o = order(s);
    vi.stubEnv("SHOP_ENABLED", "false");
    expect(await deliver(o.paid())).toBe(200);
    expect(await deliver(o.refund(7600))).toBe(200);
    expect(row(o.session)).toMatchObject({ status: "refunded", refund: 7600, lines: 1, stocked: true });
    const account = (charges: boolean) => ({ id: s.account, object: "account", charges_enabled: charges, payouts_enabled: false, details_submitted: true, livemode: false, requirements: { disabled_reason: null } });
    const event = (type: string, object: unknown, created: number) => ({ id: `evt_${rand()}`, object: "event", type, account: s.account, livemode: false, created, data: { object } });
    const now = Math.floor(Date.now() / 1000) + 5;
    expect(await deliver(event("account.updated", account(false), now))).toBe(200);
    expect(sql(`select charges_enabled from stripe_connect_accounts where account_id = '${s.account}'`)).toBe("f");
    expect(await deliver(event("account.application.deauthorized", { id: "ca_1TEST", object: "application" }, now + 1))).toBe(200);
    expect(sql(`select disconnected_at is not null from stripe_connect_accounts where account_id = '${s.account}'`)).toBe("t");
  });

  it("5: with SHOP_ENABLED off, unsigned and unknown-account events record nothing", async () => {
    const o = order(s);
    vi.stubEnv("SHOP_ENABLED", "false");
    const unsigned = new NextRequest("http://localhost/api/shop/stripe-connect", { method: "POST", body: JSON.stringify(o.paid()) });
    expect((await POST(unsigned)).status).toBe(400);
    expect(await deliver({ ...o.paid(), account: `acct_1X${rand()}` })).toBe(200);
    expect(await deliver({ ...o.refund(7600), account: `acct_1X${rand()}` })).toBe(200);
    expect(row(o.session)).toBeNull();
  });
});
