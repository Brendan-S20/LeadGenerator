import { describe, expect, it } from "vitest";
import { CheckoutSessionObject, HANDLED_CONNECT_EVENT_TYPES, readConnectWebhook, type ConnectEvent } from "./stripe-connect-webhook";
import { stripeSignatureHeader } from "./webhook-signature";

/**
 * Issue #177: the two order events on the Connect endpoint, mapped from a
 * signed body. Only what the order needs is kept; a subscription session, an
 * unpaid session and a live-mode event never become an order.
 */

const SECRET = "whsec_test_connect_endpoint_secret";
const ENV = { STRIPE_CONNECT_WEBHOOK_SECRET: SECRET, STRIPE_WEBHOOK_SECRET: "whsec_test_platform_endpoint_secret" };
const ACCT = "acct_1TESTalpha";
const NOW = new Date("2026-11-11T15:05:00Z");
const created = Math.floor(NOW.getTime() / 1000);

function read(body: unknown) {
  const raw = JSON.stringify(body);
  return readConnectWebhook({ rawBody: raw, signature: stripeSignatureHeader(raw, SECRET, created), env: ENV, now: NOW });
}

const completed = (over: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}) => ({
  id: "evt_order1",
  object: "event",
  type: "checkout.session.completed",
  livemode: false,
  created,
  account: ACCT,
  data: {
    object: {
      id: "cs_test_a1",
      object: "checkout.session",
      mode: "payment",
      status: "complete",
      payment_status: "paid",
      livemode: false,
      client_reference_id: "alpha-apparel",
      payment_intent: "pi_a1",
      currency: "usd",
      amount_subtotal: 11800,
      amount_total: 13108,
      total_details: { amount_discount: 0, amount_shipping: 600, amount_tax: 708 },
      metadata: { v: "1", slug: "alpha-apparel", fulfillment: "ship", tax: "on" },
      customer_details: { name: "Pat Buyer", email: "pat@buyer.test", phone: "+15555550100", tax_ids: [] },
      collected_information: { shipping_details: { name: "Pat Buyer", address: { line1: "1 Main St", line2: null, city: "Lansing", state: "MI", postal_code: "48901", country: "US" } } },
      payment_method_types: ["card"],
      customer: "cus_123",
      ...over,
    },
  },
  ...envelope,
});

describe("checkout.session.completed", () => {
  it("maps a paid payment-mode session to order.paid with the amounts, the metadata, the buyer and the address", () => {
    const out = read(completed());
    expect(out.outcome).toBe("event");
    const event = (out as { event: ConnectEvent }).event;
    expect(event.type).toBe("order.paid");
    if (event.type !== "order.paid") throw new Error("type");
    expect(event.accountId).toBe(ACCT);
    expect(event.occurredAt).toEqual(NOW);
    expect(event.session).toEqual({
      sessionId: "cs_test_a1",
      paymentIntentId: "pi_a1",
      tenantSlug: "alpha-apparel",
      currency: "usd",
      subtotalCents: 11800,
      shippingCents: 600,
      taxCents: 708,
      totalCents: 13108,
      metadata: { v: "1", slug: "alpha-apparel", fulfillment: "ship", tax: "on" },
      buyerName: "Pat Buyer",
      buyerEmail: "pat@buyer.test",
      shipping: { name: "Pat Buyer", line1: "1 Main St", line2: null, city: "Lansing", state: "MI", postalCode: "48901", country: "US" },
    });
    // Nothing of the card, the customer id or the phone survives.
    expect(JSON.stringify(event)).not.toMatch(/cus_123|\+1555|card/);
  });

  it("S11 (ruling 2026-11-12): the parsed session carries no phone, billing address or tax id, even where Stripe sends them", () => {
    const parsed = CheckoutSessionObject.parse(
      completed({
        customer_details: { name: "Pat", email: "pat@buyer.test", phone: "+15555550100", tax_ids: [{ type: "us_ein", value: "12-3456789" }], address: { line1: "9 Billing Rd", postal_code: "48000" } },
        collected_information: { shipping_details: { name: "Pat", address: { line1: "1 Main St", city: "Lansing", state: "MI", postal_code: "48901", country: "US", extra: "x" }, phone: "+15555550100" }, tax_ids: ["x"] },
        total_details: { amount_shipping: 600, amount_tax: 708, breakdown: { taxes: [{ rate: "txr_1" }] } },
      }).data.object,
    );
    expect(JSON.stringify(parsed)).not.toMatch(/\+1555|us_ein|12-3456789|Billing Rd|48000|txr_1|"extra"/);
  });

  it("reads the older shipping_details shape too, and a pickup session has no address", () => {
    const old = read(completed({ collected_information: null, shipping_details: { name: "P", address: { line1: "2 Elm", city: "Flint", state: "MI", postal_code: "48502", country: "US" } } }));
    expect((old as { event: Extract<ConnectEvent, { type: "order.paid" }> }).event.session.shipping?.line1).toBe("2 Elm");
    const pickup = read(completed({ collected_information: null, total_details: { amount_shipping: 0, amount_tax: 708 }, amount_total: 12508 }));
    expect((pickup as { event: Extract<ConnectEvent, { type: "order.paid" }> }).event.session.shipping).toBeNull();
  });

  it("ignores a subscription session and an unpaid session, refuses a live-mode one and one with no account", () => {
    expect(read(completed({ mode: "subscription" }))).toMatchObject({ outcome: "ignored", type: "checkout.session.completed" });
    expect(read(completed({ payment_status: "unpaid" }))).toMatchObject({ outcome: "ignored" });
    expect(read(completed({ livemode: true }))).toMatchObject({ outcome: "refused", problem: "live_mode" });
    expect(read(completed({}, { livemode: true }))).toMatchObject({ outcome: "refused", problem: "live_mode" });
    expect(read(completed({}, { account: undefined }))).toMatchObject({ outcome: "refused", problem: "not_an_event" });
    expect(read(completed({ id: "not_a_session" }))).toMatchObject({ outcome: "refused", problem: "not_an_event" });
  });
});

describe("buyer fields longer than the order row holds", () => {
  it("records the sale with each one shortened, and no address at all rather than a cut email", () => {
    const long = "x".repeat(300);
    const address = { line1: long, line2: long, city: long, state: long, postal_code: long, country: long };
    const out = read(completed({ customer_details: { name: `${"n".repeat(199)}\u{1F600}`, email: `${"a".repeat(250)}@buyer.test` }, collected_information: { shipping_details: { name: long, address } } }));
    expect(out.outcome).toBe("event");
    const { session } = (out as { event: Extract<ConnectEvent, { type: "order.paid" }> }).event;
    expect(session.buyerName).toBe("n".repeat(199));
    expect(session.buyerEmail).toBeNull();
    const cut = "x".repeat(200);
    expect(session.shipping).toEqual({ name: cut, line1: cut, line2: cut, city: cut, state: cut, postalCode: cut, country: cut });
  });
});

describe("checkout.session.async_payment_succeeded", () => {
  it("records a delayed payment that arrives anyway: unpaid at completion, paid later", () => {
    const later = { type: "checkout.session.async_payment_succeeded", id: "evt_async1" };
    expect(read(completed({ payment_status: "unpaid" }))).toMatchObject({ outcome: "ignored" });
    expect(read(completed({}, later))).toMatchObject({ outcome: "event", event: { type: "order.paid", eventId: "evt_async1", session: { sessionId: "cs_test_a1", totalCents: 13108 } } });
    expect(read(completed({ livemode: true }, later))).toMatchObject({ outcome: "refused", problem: "live_mode" });
    expect(HANDLED_CONNECT_EVENT_TYPES).toContain("checkout.session.async_payment_succeeded");
  });
});

describe("charge.refunded", () => {
  const refunded = (over: Record<string, unknown> = {}) => ({
    id: "evt_refund1",
    object: "event",
    type: "charge.refunded",
    livemode: false,
    created,
    account: ACCT,
    data: { object: { id: "ch_a1", object: "charge", livemode: false, payment_intent: "pi_a1", amount: 13108, amount_refunded: 13108, refunded: true, payment_method_details: { card: { last4: "4242" } }, ...over } },
  });

  it("maps a refund to order.refunded with the payment intent, the amount and whether it is full", () => {
    const out = read(refunded());
    expect(out).toMatchObject({ outcome: "event", event: { type: "order.refunded", accountId: ACCT, chargeId: "ch_a1", paymentIntentId: "pi_a1", refundCents: 13108, fully: true } });
    expect(JSON.stringify(out)).not.toContain("4242");
    const partial = read(refunded({ amount_refunded: 1000, refunded: false, payment_intent: { id: "pi_a1", object: "payment_intent" } }));
    expect(partial).toMatchObject({ outcome: "event", event: { type: "order.refunded", paymentIntentId: "pi_a1", refundCents: 1000, fully: false } });
  });

  it("refuses a live-mode charge and a body that is not a charge", () => {
    expect(read(refunded({ livemode: true }))).toMatchObject({ outcome: "refused", problem: "live_mode" });
    expect(read(refunded({ object: "refund" }))).toMatchObject({ outcome: "refused", problem: "not_an_event" });
  });
});
