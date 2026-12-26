import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertProductionError, defaultErrorAlertDeps, type ErrorAlertDeps, type ErrorAlertInput } from "@/app/_lib/ops/error-alert";
import type { OrderEvent, PaidSession } from "@/lib/providers/billing/stripe-connect-webhook";
import { memoryCatalogStore, type CatalogProduct, type CatalogStore } from "@/lib/providers/db/shop-catalog";
import { memoryOrderStore, memorySettingsStore, type ShopOrderStore } from "@/lib/providers/db/shop-orders";
import { memoryConnectStore, type ConnectStore } from "@/lib/providers/db/stripe-connect";
import { fakeTransactionalEmailProvider, silentEmailLogger, type EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { cartView, encodeCart, type Cart } from "./cart";
import { decodeCheckoutMetadata, parseCheckoutForm, planCheckout } from "./checkout";
import { handleOrderEvent, REFUND_ALERT_WAIT_MS, REFUND_RETRY_HOURS, type OrderDeps } from "./orders";
import { checkoutReadiness, type CheckoutOffer } from "./settings";
import { hoodieDraft } from "./testing";

/**
 * Issue #177's done criteria, from the cart to the recorded order, with the
 * in-memory stores and no Stripe: a test-mode order with two items, flat
 * shipping and tax runs end to end and the owner's email is built; a pickup
 * order says pickup in the order and the email; the charged amount comes
 * from the catalog whatever a cookie says; stock lowers once however many
 * times the webhook lands; a refund shows as refunded.
 */

const A = "alpha-apparel";
const ACCT = "acct_1TESTalpha";
const SECRET = "s".repeat(40);
const NOW = new Date("2026-11-11T15:05:00Z");
const ACT = { by: "owner:a", at: NOW };

let catalog: CatalogStore;
let hoodie: CatalogProduct;
let connect: ConnectStore;
let orders: ShopOrderStore;
let sent: EmailMessage[];
let saved: string | undefined;

const variant = (p: CatalogProduct, size: string, color: string) => {
  const s = p.options.find((o) => o.kind === "size" && o.value === size)!;
  const c = p.options.find((o) => o.kind === "color" && o.value === color)!;
  return p.variants.find((v) => v.sizeOptionId === s.id && v.colorOptionId === c.id)!;
};

/** A capturing sender: the real gate is proven apart (shop-order.test.ts); here the words themselves are checked. */
const capture: TransactionalEmail = {
  kind: "transactional",
  async send(message) {
    sent.push(message);
  },
};

function deps(over: Partial<OrderDeps> = {}): OrderDeps {
  return {
    orders,
    connect,
    enabled: true,
    ownerAddress: async () => "owner@alpha.test",
    businessName: async () => "Alpha Shirts",
    sender: () => capture,
    controlOrigin: () => "https://customerready.app",
    now: () => NOW,
    findSession: async () => null,
    alert: async () => undefined,
    log: () => undefined,
    ...over,
  };
}

const offer = (over: Partial<CheckoutOffer> = {}): CheckoutOffer => ({ accountId: ACCT, tax: "on", shipping: [{ label: "Standard", cents: 600 }], pickup: { instructions: "Side door, 9 to 5." }, ...over });

/** The cart as the buyer filled it: two S Black with a name, one XL Navy. */
function cart(): Cart {
  return {
    lines: [
      { productId: hoodie.id, variantId: variant(hoodie, "S", "Black").id, qty: 2, personalization: "Sam" },
      { productId: hoodie.id, variantId: variant(hoodie, "XL", "Navy").id, qty: 1, personalization: null },
    ],
  };
}

/** What Stripe would send once the session our plan made was paid: amounts from the plan's lines, our metadata back. */
function paidEvent(id: string, choice: "ship" | "pickup", over: Partial<PaidSession> = {}): OrderEvent {
  const view = cartView(cart(), { categories: [], products: [hoodie] });
  const plan = planCheckout({ tenantSlug: A, origin: "https://alpha-apparel.customerready.app", view, offer: offer(), choice, idempotencyKey: "cr-checkout:alpha-apparel:k1" })!;
  const subtotal = plan.lines.reduce((n, l) => n + l.totalCents, 0);
  const shipping = choice === "ship" ? 600 : 0;
  const tax = 708;
  return {
    type: "order.paid",
    eventId: id,
    accountId: ACCT,
    occurredAt: NOW,
    session: {
      sessionId: "cs_test_a1",
      paymentIntentId: "pi_a1",
      tenantSlug: A,
      currency: "usd",
      subtotalCents: subtotal,
      shippingCents: shipping,
      taxCents: tax,
      totalCents: subtotal + shipping + tax,
      metadata: plan.args.metadata,
      buyerName: "Pat Buyer",
      buyerEmail: "pat@buyer.test",
      shipping: choice === "ship" ? { name: "Pat Buyer", line1: "1 Main St", line2: null, city: "Lansing", state: "MI", postalCode: "48901", country: "US" } : null,
      ...over,
    },
  };
}

beforeEach(async () => {
  saved = process.env.SHOP_ENABLED;
  catalog = memoryCatalogStore();
  hoodie = await catalog.saveProduct(A, hoodieDraft(), ACT);
  connect = memoryConnectStore();
  await connect.saveAccount(A, { accountId: ACCT, chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, disabledReason: null, livemode: false }, NOW);
  orders = memoryOrderStore({ catalog });
  sent = [];
});

afterEach(() => {
  if (saved === undefined) delete process.env.SHOP_ENABLED;
  else process.env.SHOP_ENABLED = saved;
});

describe("a test-mode order with two items, flat shipping and tax, end to end", () => {
  it("records the order and its two lines, the shipping label, the tax, the address, and builds the owner's email", async () => {
    expect(await handleOrderEvent(paidEvent("evt_1", "ship"), deps())).toBe("recorded");
    const [order] = await orders.forTenant(A);
    expect(order).toBeDefined();
    expect(order!.status).toBe("paid");
    expect(order!.fulfillment).toBe("ship");
    expect(order!.lines.map((l) => [l.productName, l.variantLabel, l.qty, l.personalization, l.unitCents])).toEqual([
      ["Club hoodie", "Size S, Color Black", 2, "Sam", 3800],
      ["Club hoodie", "Size XL, Color Navy", 1, null, 4200],
    ]);
    expect(order!.subtotalCents).toBe(11800);
    expect(order!.shippingLabel).toBe("Standard");
    expect(order!.shippingCents).toBe(600);
    expect(order!.taxCents).toBe(708);
    expect(order!.totalCents).toBe(13108);
    expect(order!.taxChoice).toBe("on");
    expect(order!.address?.city).toBe("Lansing");
    expect(order!.ownerNotifiedAt).toEqual(NOW);
    expect(sent).toHaveLength(1);
    const email = sent[0]!;
    expect(email.template).toBe("shop_order_paid");
    expect(email.to).toBe("owner@alpha.test");
    expect((email as { replyTo?: string }).replyTo).toBe("pat@buyer.test");
    const text = (email.data as { text: string }).text;
    expect(text).toContain("Alpha Shirts got a paid order");
    expect(text).toContain("- 2 x Club hoodie (Size S, Color Black), Sam, $76.00");
    expect(text).toContain("- 1 x Club hoodie (Size XL, Color Navy), $42.00");
    expect(text).toContain("Shipping: $6.00 (Standard)");
    expect(text).toContain("Tax: $7.08");
    expect(text).toContain("Total: $131.08");
    expect(text).toContain("1 Main St");
    expect(text).toContain(`https://customerready.app/account/shop/orders/${order!.id}`);
  });

  it("a local pickup order shows pickup in the order and in the email, with the instructions the buyer was shown", async () => {
    expect(await handleOrderEvent(paidEvent("evt_p", "pickup", { sessionId: "cs_test_p1", paymentIntentId: "pi_p1" }), deps())).toBe("recorded");
    const [order] = await orders.forTenant(A);
    expect(order!.fulfillment).toBe("pickup");
    expect(order!.address).toBeNull();
    expect(order!.shippingLabel).toBeNull();
    expect(order!.shippingCents).toBe(0);
    expect(order!.pickupInstructions).toBe("Side door, 9 to 5.");
    const text = (sent[0]!.data as { text: string }).text;
    expect(text).toContain("Pickup: $0.00");
    expect(text).toContain("\nLocal pickup.\n");
    expect(text).not.toContain("Ship to:");
  });

  it("stock lowers once per paid order, however many times the webhook lands, and the email goes once", async () => {
    const before = variant((await catalog.product(A, hoodie.id))!, "S", "Black").stockCount;
    expect(before).toBe(5);
    expect(await handleOrderEvent(paidEvent("evt_1", "ship"), deps())).toBe("recorded");
    expect(await handleOrderEvent(paidEvent("evt_1", "ship"), deps())).toBe("duplicate");
    expect(await handleOrderEvent(paidEvent("evt_2", "ship"), deps())).toBe("already_recorded");
    expect(variant((await catalog.product(A, hoodie.id))!, "S", "Black").stockCount).toBe(3);
    expect(await orders.forTenant(A)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("a refund from Stripe shows as refunded; a partial one keeps the status and shows the amount", async () => {
    await handleOrderEvent(paidEvent("evt_1", "ship"), deps());
    const refund = (id: string, cents: number, fully: boolean, paymentIntentId = "pi_a1"): OrderEvent => ({ type: "order.refunded", eventId: id, accountId: ACCT, occurredAt: NOW, chargeId: "ch_a1", paymentIntentId, refundCents: cents, fully, shopSlug: A });
    expect(await handleOrderEvent(refund("evt_r1", 1000, false), deps())).toBe("refund_applied");
    let [order] = await orders.forTenant(A);
    expect(order!.status).toBe("paid");
    expect(order!.refundCents).toBe(1000);
    expect(await handleOrderEvent(refund("evt_r2", 13108, true), deps())).toBe("refund_applied");
    [order] = await orders.forTenant(A);
    expect(order!.status).toBe("refunded");
    expect(await handleOrderEvent(refund("evt_r2", 13108, true), deps())).toBe("refund_duplicate");
    expect(await handleOrderEvent({ ...(refund("evt_r3", 1, true, "pi_other") as Extract<OrderEvent, { type: "order.refunded" }>), shopSlug: null }, deps())).toBe("refund_unknown_order");
    await expect(handleOrderEvent(refund("evt_r4", 1, true, "pi_later"), deps({ findSession: async () => sessionFor("pi_later") }))).rejects.toThrow("refund before order");
  });

  it("is applied with SHOP_ENABLED off (money moved), refuses a session that is not ours, and throws with no store so the route answers 500", async () => {
    delete process.env.SHOP_ENABLED;
    expect(await handleOrderEvent(paidEvent("evt_1", "ship"), deps({ enabled: undefined }))).toBe("recorded");
    expect(await handleOrderEvent(paidEvent("evt_x", "ship", { sessionId: "cs_test_x", metadata: {} }), deps())).toBe("not_ours");
    expect(await handleOrderEvent(paidEvent("evt_y", "ship", { sessionId: "cs_test_y", tenantSlug: "bravo-apparel" }), deps())).toBe("not_ours");
    // Lines that disagree with Stripe's subtotal are not what was paid for.
    expect(await handleOrderEvent(paidEvent("evt_z", "ship", { sessionId: "cs_test_z", subtotalCents: 1 }), deps())).toBe("not_ours");
    await expect(handleOrderEvent(paidEvent("evt_q", "ship"), deps({ orders: null }))).rejects.toMatchObject({ name: "OrderStoreMissing" });
    expect(await orders.forTenant(A)).toHaveLength(1);
  });

  it("an account we do not hold for that tenant records nothing; the real sender's gate refuses the email but the order stands", async () => {
    expect(await handleOrderEvent({ ...paidEvent("evt_1", "ship"), accountId: "acct_1OTHER" }, deps())).toBe("unknown_account");
    expect(await orders.forTenant(A)).toHaveLength(0);
    const real = fakeTransactionalEmailProvider({ logger: silentEmailLogger });
    expect(await handleOrderEvent(paidEvent("evt_2", "ship"), deps({ sender: () => real }))).toBe("recorded");
    const [order] = await orders.forTenant(A);
    expect(order!.ownerNotifiedAt).toBeNull();
    expect(order!.notifyAttempts).toBe(1);
  });
});

/** The paid session our checkout made, as Stripe would answer the lookup. */
const sessionFor = (paymentIntentId: string): PaidSession => (paidEvent("evt_s", "ship", { paymentIntentId }) as Extract<OrderEvent, { type: "order.paid" }>).session;

describe("a marked refund with no order", () => {
  const refund: OrderEvent = { type: "order.refunded", eventId: "evt_early", accountId: ACCT, occurredAt: NOW, chargeId: "ch_e1", paymentIntentId: "pi_e1", refundCents: 500, fully: false, shopSlug: A };
  const hoursLater = (h: number) => () => new Date(NOW.getTime() + h * 3_600_000);
  let alerts: unknown[];
  let logs: string[];
  const watched = (over: Partial<OrderDeps> = {}) => deps({ alert: async (input) => alerts.push(input), log: (line) => logs.push(line), ...over });
  beforeEach(() => {
    alerts = [];
    logs = [];
  });

  it("is retried while our checkout stands behind it, then answered once the window closes, with an alert", async () => {
    const findSession = async () => sessionFor("pi_e1");
    await expect(handleOrderEvent(refund, watched({ findSession, now: hoursLater(REFUND_RETRY_HOURS - 1) }))).rejects.toThrow("refund before order");
    expect(alerts).toEqual([]);
    expect(await handleOrderEvent(refund, watched({ findSession, now: hoursLater(REFUND_RETRY_HOURS) }))).toBe("refund_unmatched");
    expect(alerts).toEqual([{ failure: "shop_refund_unmatched", route: "/api/shop/stripe-connect", slug: A, scope: A, eventId: "evt_early", error: "retries_ended" }]);
    expect(logs.join("\n")).toContain("event evt_early");
    expect(logs.join("\n")).not.toContain("buyer.test");
  });

  it("is answered 200 once noted, whatever happens to its alert", async () => {
    const findSession = async () => sessionFor("pi_e1");
    for (const status of ["throttled", "send_failed", "no_sender"]) {
      expect(await handleOrderEvent(refund, watched({ findSession, now: hoursLater(48), alert: async () => ({ status }) }))).toBe("refund_unmatched");
    }
    expect(await orders.unmatchedRefunds(new Date(0))).toEqual([{ eventId: "evt_early", accountId: ACCT }]);
  });

  it("two marked charges from one account in the same hour are both answered, the second with its alert held", async () => {
    const statuses: string[] = [];
    const real: ErrorAlertDeps = { ...defaultErrorAlertDeps(), env: { VERCEL_ENV: "production", OPS_ALERT_TO: "alerts@thenorth.example" }, sender: () => ({ send: async () => undefined }), log: () => undefined };
    const alert = async (input: ErrorAlertInput) => {
      const outcome = await alertProductionError(input, real);
      statuses.push(outcome.status);
      return outcome;
    };
    for (const eventId of ["evt_two_a", "evt_two_b"]) {
      expect(await handleOrderEvent({ ...refund, eventId, accountId: "acct_1TWICE" }, watched({ alert }))).toBe("refund_unmatched");
    }
    expect(statuses).toEqual(["sent", "throttled"]);
  });

  it("does not wait on an alert that hangs", async () => {
    vi.useFakeTimers();
    try {
      const run = handleOrderEvent(refund, watched({ alert: () => new Promise(() => undefined) }));
      await vi.advanceTimersByTimeAsync(REFUND_ALERT_WAIT_MS);
      expect(await run).toBe("refund_unmatched");
    } finally {
      vi.useRealTimers();
    }
  });

  it("is applied when the order is recorded after the retries ended, and a resend changes nothing", async () => {
    const findSession = async () => sessionFor("pi_e1");
    await handleOrderEvent(refund, watched({ findSession, now: hoursLater(48) }));
    await handleOrderEvent(paidEvent("evt_paid_late", "ship", { paymentIntentId: "pi_e1" }), watched());
    expect((await orders.forTenant(A))[0]!.refundCents).toBe(500);
    expect(await handleOrderEvent(refund, watched())).toBe("refund_duplicate");
  });

  it("where nothing can be kept (0093 unapplied), still applies if the order is recorded later and the refund is sent again", async () => {
    orders = { ...orders, holdRefund: async () => false };
    const findSession = async () => sessionFor("pi_e1");
    await handleOrderEvent(refund, watched({ findSession, now: hoursLater(48) }));
    await handleOrderEvent(paidEvent("evt_paid_late", "ship", { paymentIntentId: "pi_e1" }), watched());
    expect(await handleOrderEvent(refund, watched())).toBe("refund_applied");
    expect((await orders.forTenant(A))[0]!.refundCents).toBe(500);
  });

  it("is never retried for a charge our checkout did not make, whatever the mark says", async () => {
    for (const findSession of [async () => null, async () => ({ ...sessionFor("pi_e1"), metadata: {} }), async () => ({ ...sessionFor("pi_e1"), subtotalCents: 1 })]) {
      expect(await handleOrderEvent(refund, watched({ findSession }))).toBe("refund_unmatched");
    }
    expect(alerts).toHaveLength(3);
    expect(alerts[0]).toMatchObject({ error: "not_our_checkout" });
    expect(logs.join("\n")).toContain("not a checkout of ours");
  });

  it("is not looked up or retried for an account we do not hold for the marked tenant, and names no tenant", async () => {
    let looked = 0;
    const findSession = async () => {
      looked++;
      return sessionFor("pi_e1");
    };
    expect(await handleOrderEvent({ ...refund, accountId: "acct_1OTHER" }, watched({ findSession }))).toBe("refund_unmatched");
    expect(looked).toBe(0);
    expect(alerts).toEqual([{ failure: "shop_refund_unmatched", route: "/api/shop/stripe-connect", slug: null, scope: "acct_1OTHER", eventId: "evt_early", error: "not_our_checkout" }]);
  });

  it("a lookup that fails is retried inside the window and closed after it", async () => {
    const findSession = async (): Promise<PaidSession> => {
      throw new Error("down");
    };
    await expect(handleOrderEvent(refund, watched({ findSession }))).rejects.toThrow("refund before order");
    expect(await handleOrderEvent(refund, watched({ findSession, now: hoursLater(REFUND_RETRY_HOURS) }))).toBe("refund_unmatched");
    expect(alerts).toHaveLength(1);
  });
});

describe("the charged amount comes from the catalog, never the cookie", () => {
  it("a cookie minted before a price change pays the new price; a cookie with a price field in it reads as empty", async () => {
    const minted = encodeCart(A, cart(), SECRET);
    // The owner raises the price after the cookie was minted.
    await catalog.saveProduct(A, hoodieDraft({ id: hoodie.id, basePriceCents: 5000 }), ACT);
    const after = (await catalog.product(A, hoodie.id))!;
    const { decodeCart } = await import("./cart");
    const view = cartView(decodeCart(A, minted, SECRET), { categories: [], products: [after] });
    const plan = planCheckout({ tenantSlug: A, origin: "https://alpha-apparel.customerready.app", view, offer: offer(), choice: "ship", idempotencyKey: "cr-checkout:alpha-apparel:k2" })!;
    expect(plan.args.lines.map((l) => l.unitCents)).toEqual([5000, 4200]);
    expect(plan.lines.map((l) => l.unitCents)).toEqual([5000, 4200]);
    // A forged cookie carrying a fifth element per line (a "price") fails the line shape and reads as empty.
    const forged = Buffer.from(JSON.stringify({ t: A, l: [[hoodie.id, variant(hoodie, "S", "Black").id, 2, null, 1]] })).toString("base64url");
    expect(decodeCart(A, `v1.${forged}.x`, SECRET).lines).toEqual([]);
    // And no field of the session carries a price the metadata could override: the webhook rebuilds unit prices from the metadata we wrote.
    const decoded = decodeCheckoutMetadata(plan.args.metadata)!;
    expect(decoded.lines.map((l) => l.unitCents)).toEqual([5000, 4200]);
  });

  it("the metadata round trips every line, the delivery choice, the tax choice and the pickup instructions, and refuses a malformed line", () => {
    const view = cartView(cart(), { categories: [], products: [hoodie] });
    const ship = planCheckout({ tenantSlug: A, origin: "https://alpha-apparel.customerready.app", view, offer: offer(), choice: "ship", idempotencyKey: "cr-checkout:alpha-apparel:k3" })!;
    expect(ship.args.successUrl).toBe("https://alpha-apparel.customerready.app/shop/thanks?session={CHECKOUT_SESSION_ID}");
    expect(ship.args.cancelUrl).toBe("https://alpha-apparel.customerready.app/cart?cart=checkout_canceled");
    expect(ship.args.automaticTax).toBe(true);
    expect(ship.args.shipping).toEqual({ kind: "ship", options: [{ label: "Standard", cents: 600 }] });
    const d = decodeCheckoutMetadata(ship.args.metadata)!;
    expect(d).toMatchObject({ tenantSlug: A, fulfillment: "ship", tax: "on", shipping: [{ label: "Standard", cents: 600 }], pickupInstructions: null });
    expect(d.lines).toEqual(ship.lines);
    const pickup = planCheckout({ tenantSlug: A, origin: "https://alpha-apparel.customerready.app", view, offer: offer({ tax: "off" }), choice: "pickup", idempotencyKey: "cr-checkout:alpha-apparel:k4" })!;
    expect(pickup.args.shipping).toEqual({ kind: "pickup" });
    expect(pickup.args.automaticTax).toBe(false);
    expect(decodeCheckoutMetadata(pickup.args.metadata)).toMatchObject({ fulfillment: "pickup", tax: "off", pickupInstructions: "Side door, 9 to 5.", shipping: [] });
    expect(decodeCheckoutMetadata({ ...ship.args.metadata, line_0: "[1,2,3]" })).toBeNull();
    expect(decodeCheckoutMetadata({ ...ship.args.metadata, v: "2" })).toBeNull();
    expect(decodeCheckoutMetadata({})).toBeNull();
  });

  it("leaves out lines that are sold out, short or gone, and refuses an empty plan", async () => {
    await catalog.saveProduct(A, hoodieDraft({ id: hoodie.id, variants: [{ size: "S", color: "Black", priceCents: null, stockCount: 1, sku: null, soldOut: false }] }), ACT);
    const after = (await catalog.product(A, hoodie.id))!;
    const view = cartView(cart(), { categories: [], products: [after] });
    expect(view.lines.map((l) => l.state)).toEqual(["short", "ok"]);
    const plan = planCheckout({ tenantSlug: A, origin: "https://a.customerready.app", view, offer: offer(), choice: "ship", idempotencyKey: "cr-checkout:alpha-apparel:k5" })!;
    expect(plan.lines).toHaveLength(1);
    expect(plan.lines[0]!.variantLabel).toBe("Size XL, Color Navy");
    const empty = cartView({ lines: [] }, { categories: [], products: [after] });
    expect(planCheckout({ tenantSlug: A, origin: "https://a.customerready.app", view: empty, offer: offer(), choice: "ship", idempotencyKey: "cr-checkout:alpha-apparel:k6" })).toBeNull();
  });

  it("the delivery form: a choice is required when both are offered, implied when one is, and refused when not offered", () => {
    const form = (v: string | null) => ({ get: (name: string) => (name === "fulfillment" ? v : null) });
    expect(parseCheckoutForm(form(null), offer())).toBeNull();
    expect(parseCheckoutForm(form("ship"), offer())).toBe("ship");
    expect(parseCheckoutForm(form("pickup"), offer())).toBe("pickup");
    expect(parseCheckoutForm(form("courier"), offer())).toBeNull();
    expect(parseCheckoutForm(form(null), offer({ pickup: null }))).toBe("ship");
    expect(parseCheckoutForm(form(null), offer({ shipping: [] }))).toBe("pickup");
    expect(parseCheckoutForm(form("ship"), offer({ shipping: [] }))).toBeNull();
    expect(parseCheckoutForm(form("pickup"), offer({ pickup: null }))).toBeNull();
  });
});

describe("checkout readiness: the shop cannot go live until the tax choice is made", () => {
  it("names every blocker, and opens only with charges enabled, a recorded choice and a delivery option", async () => {
    const settings = memorySettingsStore();
    const fresh = memoryConnectStore();
    expect(await checkoutReadiness(A, { settings, connect: fresh, enabled: true })).toEqual({ open: false, blockers: ["not_connected", "no_tax_choice", "no_delivery"] });
    await fresh.saveAccount(A, { accountId: ACCT, chargesEnabled: true, payoutsEnabled: false, detailsSubmitted: true, disabledReason: null, livemode: false }, NOW);
    await settings.saveDelivery(A, { shipping: [], pickup: { instructions: "Side door." } }, ACT);
    expect(await checkoutReadiness(A, { settings, connect: fresh, enabled: true })).toEqual({ open: false, blockers: ["no_tax_choice"] });
    await settings.chooseTax(A, "off", ACT);
    expect(await checkoutReadiness(A, { settings, connect: fresh, enabled: true })).toEqual({ open: true, offer: { accountId: ACCT, tax: "off", shipping: [], pickup: { instructions: "Side door." } } });
    expect(await checkoutReadiness(A, { settings, connect: fresh, enabled: false })).toEqual({ open: false, blockers: ["disabled"] });
    expect(await checkoutReadiness(A, { settings: null, connect: fresh, enabled: true })).toEqual({ open: false, blockers: ["unavailable"] });
    delete process.env.SHOP_ENABLED;
    expect(await checkoutReadiness(A, { settings, connect: fresh })).toEqual({ open: false, blockers: ["disabled"] });
  });
});
