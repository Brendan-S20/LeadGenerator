import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ErrorAlertInput } from "@/app/_lib/ops/error-alert";
import { appCatalogStore } from "./catalog-wiring";
import { CART_COOKIE, encodeCart } from "./cart";
import { handleCheckoutPost } from "./checkout-post";
import { clearHook, deliver, intercept, KEY, local, order, parsed, SECRET, shop, small, sql, URL_, type Shop } from "./db-testing";
import { defaultOrderDeps, handleOrderEvent } from "./orders";
import { appOrderStore, appSettingsStore } from "./orders-wiring";
import { hoodieDraft } from "./testing";
import { appConnectStore } from "./wiring";

/**
 * What a row of 0066 cannot hold: a total over its limit, characters Postgres
 * text refuses, and any other value the database turns down. In every case
 * here the database itself is what refuses. See `db-testing.ts` for the stack.
 */

const CART_SECRET = "k".repeat(40);
type Session = Record<string, unknown> & { metadata: Record<string, string> };

/** The paid event of a fresh order, with its session changed by `change`. */
function paid(s: Shop, change: (session: Session) => void) {
  const o = order(s);
  const event = o.paid();
  change(event.data.object as Session);
  return { ...o, event };
}
const overLimit = (x: Session) => {
  const line = JSON.parse(x.metadata.line_0!) as unknown[];
  line[2] = 11;
  line[6] = 10_000_000;
  x.metadata = { ...x.metadata, line_0: JSON.stringify(line) };
  Object.assign(x, { amount_subtotal: 110_000_000, amount_total: 110_000_000 });
};
/** The event as it reads once the retry window for a schema rule has closed. */
const old = <E extends { created: number }>(event: E): E => ({ ...event, created: event.created - 25 * 3600 });
const noted = (eventId: string) => Number(sql(`select count(*) from shop_order_events where event_id = 'evt_refused_${eventId.slice(4)}'`));
const orders = (session: string) => Number(sql(`select count(*) from shop_orders where checkout_session_id = '${session}'`));

describe.skipIf(!local)("what the order tables refuse", () => {
  let s: Shop;

  beforeEach(async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("SUPABASE_URL", URL_);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY);
    vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test_platform_endpoint_secret");
    vi.stubEnv("SHOP_ENABLED", "true");
    s = await shop();
  });
  afterEach(() => {
    clearHook();
    vi.unstubAllEnvs();
  });

  /** A cart of `qty` $100,000 hoodies posted to checkout; answers where it was sent and what Stripe was asked for. */
  async function checkout(qty: number, choice: "ship" | "pickup", tax: "on" | "off") {
    const draft = hoodieDraft({ basePriceCents: 10_000_000, variants: [{ size: "S", color: "Black", priceCents: null, stockCount: null, sku: null, soldOut: false }] });
    const product = await appCatalogStore()!.saveProduct(s.slug, draft, { by: "owner:a", at: new Date() });
    const act = { by: "owner:a", at: new Date() };
    await appSettingsStore()!.chooseTax(s.slug, tax, act);
    await appSettingsStore()!.saveDelivery(s.slug, { shipping: [{ label: "Ground", cents: 1 }], pickup: { instructions: "Side door." } }, act);
    const asked: unknown[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const host = `${s.slug}.customerready.app`;
    const cookie = encodeCart(s.slug, { lines: [{ productId: product.id, variantId: small(product).id, qty, personalization: null }] }, CART_SECRET);
    const res = await handleCheckoutPost(
      new Request(`https://${host}/_checkout`, { method: "POST", headers: { "x-northlight-slug": s.slug, "x-northlight-host": host, cookie: `${CART_COOKIE}=${cookie}`, "content-type": "application/x-www-form-urlencoded" }, body: `fulfillment=${choice}` }),
      {
        enabled: true,
        store: appCatalogStore(),
        secret: CART_SECRET,
        business: async () => "Test Shop",
        checkout: {
          settings: appSettingsStore(),
          connect: appConnectStore(),
          orders: appOrderStore(),
          provider: { createSession: async (args: unknown) => (asked.push(args), { id: "cs_test_x", url: "https://checkout.stripe.test/x" }) } as never,
          originFor: () => `https://${host}`,
          newKey: () => "k1",
        },
      },
    );
    const logged = warn.mock.calls.map((c) => c.join(" "));
    warn.mockRestore();
    return { to: res.headers.get("location"), asked: asked.length, logged, slug: s.slug };
  }

  for (const [qty, choice, tax, allowed] of [
    [10, "pickup", "off", true],
    [10, "ship", "off", false],
    [11, "pickup", "off", false],
    [7, "pickup", "on", true],
    [8, "pickup", "on", false],
  ] as const) {
    it(`1: ${qty} at $100,000, ${choice}, tax ${tax} is ${allowed ? "sent to Stripe" : "refused before Stripe"}`, async () => {
      const got = await checkout(qty, choice, tax);
      expect(got).toMatchObject(allowed ? { to: "https://checkout.stripe.test/x", asked: 1 } : { to: "/cart?cart=checkout_closed", asked: 0 });
      expect(got.logged).toEqual(allowed ? [] : [`[shop] checkout refused (shop ${got.slug}, reason total_over_limit)`]);
    });
  }

  it("2: text holding NUL or a lone surrogate is cleaned and the pickup order recorded", async () => {
    const o = paid(s, (x) => {
      const line = JSON.parse(x.metadata.line_0!) as unknown[];
      Object.assign(line, { 3: "Sa\u0000m\ud800", 4: "Club\udc00 hoodie\u0000", 5: "Size\u0000 S" });
      x.metadata = { ...x.metadata, line_0: JSON.stringify(line), pickup: "Side\u0000 door.\udfff" };
      x.customer_details = { name: "Pa\u0000t \ud800Buyer\udc00 \u{1F600}", email: "pat\u0000@buyer\ud800.test" };
    });
    expect(await deliver(o.event)).toBe(200);
    expect(sql(`select o.buyer_name, o.buyer_email, o.pickup_instructions, l.personalization, l.product_name, l.variant_label from shop_orders o join shop_order_lines l on l.order_id = o.id where o.checkout_session_id = '${o.session}'`)).toBe(
      "Pat Buyer \u{1F600}|pat@buyer.test|Side door.|Sam|Club hoodie|Size S",
    );
    expect(noted(o.event.id)).toBe(0);
  });

  it("2: the address and shipping label of a shipped order are cleaned too", async () => {
    const o = paid(s, (x) => {
      x.metadata = { ...x.metadata, fulfillment: "ship", ship_0: JSON.stringify(["Gro\u0000und\ud800", 0]) };
      const bad = (v: string) => `${v}\u0000\udc00`;
      x.collected_information = { shipping_details: { name: bad("Pat"), address: { line1: bad("1 Main"), line2: bad("Apt 2"), city: bad("Dayton"), state: bad("OH"), postal_code: bad("45402"), country: bad("US") } } };
    });
    expect(await deliver(o.event)).toBe(200);
    expect(sql(`select shipping_label, address_name, address_line1, address_line2, address_city, address_state, address_postal_code, address_country from shop_orders where checkout_session_id = '${o.session}'`)).toBe(
      "Ground|Pat|1 Main|Apt 2|Dayton|OH|45402|US",
    );
  });

  it("2: NUL and the surrogates are the only characters the database has no room for", () => {
    expect(sql("select count(chr(i)) from generate_series(1, 1114111) i where i not between 55296 and 57343")).toBe("1112063");
    for (const i of [0, 55296, 57343]) expect(() => sql(`select chr(${i})`)).toThrow();
  });

  it("3: a paid total over the limit is noted, alerted with no buyer detail, then answered 200 and counted", async () => {
    const o = paid(s, overLimit);
    expect(await deliver(o.event)).toBe(500);
    o.event = old(o.event);
    const alerts: ErrorAlertInput[] = [];
    const deps = { ...defaultOrderDeps({ orders: appOrderStore(), connect: appConnectStore() }), alert: async (i: ErrorAlertInput) => void alerts.push(i), log: () => undefined };
    expect(await handleOrderEvent(parsed(o.event), deps)).toBe("refused");
    expect(await deliver(o.event)).toBe(200);
    expect(orders(o.session)).toBe(0);
    expect(noted(o.event.id)).toBe(1);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ failure: "shop_order_refused", slug: s.slug, eventId: o.event.id });
    expect(JSON.stringify([alerts, String(alerts[0]!.error)])).not.toMatch(/Pat Buyer|pat@buyer/);
    const counted = await appOrderStore()!.refusedOrders(new Date(Date.now() - 3_600_000));
    expect(counted.filter((r) => r.eventId === o.event.id)).toHaveLength(1);
  });

  for (const [table, column, value, saved] of [
    ["shop_orders", "buyer_name", "Pat Buyer", 0],
    ["shop_order_lines", "product_name", "Club hoodie", 1],
  ] as const) {
    it(`3: a rule on ${table} that refuses the sale is noted, and a retry after the fix records it`, async () => {
      const o = paid(s, () => undefined);
      // Only rows written while the rule stands are checked, and only this test's tenant.
      const rule = `ledger_${s.slug.replace(/-/g, "_")}`;
      const tenant = sql(`select id from tenants where slug = '${s.slug}'`);
      sql(`alter table ${table} add constraint ${rule} check (tenant_id <> '${tenant}' or ${column} is distinct from '${value}') not valid; notify pgrst, 'reload schema'`);
      try {
        expect(await deliver(o.event)).toBe(500);
      } finally {
        sql(`alter table ${table} drop constraint ${rule}`);
      }
      expect(noted(o.event.id)).toBe(1);
      expect(orders(o.session)).toBe(saved);
      expect(await deliver(o.event)).toBe(200);
      expect(sql(`select count(*) from shop_orders o join shop_order_lines l on l.order_id = o.id where o.checkout_session_id = '${o.session}'`)).toBe("1");
    });
  }

  const down = (status: number, code?: string) => async () => new Response(JSON.stringify({ message: "down", ...(code ? { code } : {}) }), { status });
  for (const [name, status, code] of [["503", 503, undefined], ["a statement timeout", 500, "57014"], ["a lost connection", 503, "PGRST002"]] as const) {
    it(`3: ${name} on the order write still answers 500 and notes nothing`, async () => {
      const o = paid(s, () => undefined);
      intercept((url, method) => method === "POST" && url.includes("/shop_orders"), down(status, code));
      expect(await deliver(o.event)).toBe(500);
      expect(noted(o.event.id)).toBe(0);
    });
  }

  it("3: a refused order whose note cannot be written is asked for again", async () => {
    const o = paid(s, overLimit);
    o.event = old(o.event);
    intercept((url, method) => method === "POST" && url.includes("/shop_order_events"), down(503));
    expect(await deliver(o.event)).toBe(500);
    clearHook();
    expect(await deliver(o.event)).toBe(200);
    expect(noted(o.event.id)).toBe(1);
  });
});
