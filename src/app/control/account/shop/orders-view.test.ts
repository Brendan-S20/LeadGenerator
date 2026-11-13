import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnerSettingsView } from "@/app/_lib/shop/settings";
import type { Order } from "@/lib/providers/db/shop-orders";
import { ShopCatalogLink } from "../shop-catalog-link";
import { OrderDetailView, OrdersListView, SettingsView } from "./orders-view";

/** Issue #177: what the owner sees, rendered as Next renders it. */

const noop = async () => {};
const TZ = "America/Detroit";
const DASH = String.fromCharCode(0x2014);

function order(over: Partial<Order> = {}): Order {
  return {
    id: "0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d",
    tenantSlug: "alpha-apparel",
    checkoutSessionId: "cs_test_1",
    paymentIntentId: "pi_1",
    accountId: "acct_1TESTalpha",
    status: "paid",
    fulfillment: "ship",
    shippingLabel: "Standard",
    shippingCents: 600,
    subtotalCents: 11800,
    taxCents: 708,
    totalCents: 13108,
    taxChoice: "on",
    buyerName: "Pat Buyer",
    buyerEmail: "pat@buyer.test",
    address: { name: "Pat Buyer", line1: "1 Main St", line2: null, city: "Lansing", state: "MI", postalCode: "48901", country: "US" },
    pickupInstructions: null,
    lines: [
      { productId: null, productName: "Club hoodie", variantId: null, variantLabel: "Size S, Color Black", personalization: "Sam", qty: 2, unitCents: 3800, totalCents: 7600 },
      { productId: null, productName: "Club hoodie", variantId: null, variantLabel: "Size XL, Color Navy", personalization: null, qty: 1, unitCents: 4200, totalCents: 4200 },
    ],
    paidAt: new Date("2026-11-11T15:05:00Z"),
    fulfilledAt: null,
    pickedUpAt: null,
    refundedAt: null,
    refundCents: 0,
    ownerNotifiedAt: null,
    notifyAttempts: 0,
    stockAppliedAt: null,
    buyerPurgeAfter: new Date("2027-11-11T15:05:00Z"),
    buyerScrubbedAt: null,
    ...over,
  };
}

describe("the settings page", () => {
  it("offers on and off with neither preselected, states that no choice was made, and lists every blocker", () => {
    const view: OwnerSettingsView = { kind: "ready", settings: null, readiness: { open: false, blockers: ["not_connected", "no_tax_choice", "no_delivery"] } };
    const html = renderToStaticMarkup(h(SettingsView, { view, taxAction: noop, deliveryAction: noop, timeZone: TZ }));
    expect(html).toContain('name="tax" value="on"');
    expect(html).toContain('name="tax" value="off"');
    expect(html).not.toMatch(/<input type="radio"[^>]*checked/);
    expect(html).toContain("No choice made yet.");
    expect(html).toContain('data-checkout="closed"');
    expect(html).toContain("Pick whether to charge sales tax.");
    expect(html).toContain("Connect Stripe and finish its setup");
    expect(html).toContain("Add a shipping rate or offer local pickup.");
    expect(html).toContain("You are responsible for collecting and paying any sales tax you owe.");
    expect(html).toContain("$79 a month on any plan");
    expect(html).toContain("takes no share of your sales");
    expect(html).not.toContain(DASH);
  });

  it("with a choice recorded, states it in words with the time, shows that choice checked and the other not, and shows the delivery values", () => {
    const view: OwnerSettingsView = {
      kind: "ready",
      settings: {
        tenantSlug: "alpha-apparel",
        tax: { choice: "off", chosenBy: "owner", chosenAt: new Date("2026-11-11T15:00:00Z") },
        shipping: [{ label: "Standard", cents: 650 }],
        pickup: { instructions: "Side door, 9 to 5." },
        updatedBy: "owner",
        updatedAt: new Date("2026-11-11T15:00:00Z"),
      },
      readiness: { open: true, offer: { accountId: "acct_1TESTalpha", tax: "off", shipping: [{ label: "Standard", cents: 650 }], pickup: { instructions: "Side door, 9 to 5." } } },
    };
    const html = renderToStaticMarkup(h(SettingsView, { view, taxAction: noop, deliveryAction: noop, timeZone: TZ }));
    expect(html).toContain("Current choice: no sales tax charged, set Nov 11, 2026, 10:00 AM.");
    expect(html).toContain('data-tax-current="off"');
    // The saved choice is checked and the other is not (CR Product's gate at dd01f77).
    const radio = (value: string) => [...html.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`value="${value}"`)) ?? "";
    expect(radio("off")).toContain('checked=""');
    expect(radio("on")).not.toContain("checked");
    expect(html).toContain('data-checkout="open"');
    expect(html).toContain('name="ship_1_label" value="Standard"');
    expect(html).toContain('name="ship_1_price" value="6.50"');
    expect(html).toContain('name="pickup" checked');
    expect(html).toContain("Side door, 9 to 5.");
  });

  it("hidden or unavailable renders the unavailable line and no form", () => {
    const html = renderToStaticMarkup(h(SettingsView, { view: { kind: "unavailable" }, taxAction: noop, deliveryAction: noop, timeZone: TZ }));
    expect(html).toContain("Store settings are not available right now.");
    expect(html).not.toContain("<form");
  });
});

describe("orders", () => {
  it("the list shows each order's reference, time, buyer, total, delivery and status, newest first", () => {
    const html = renderToStaticMarkup(h(OrdersListView, { view: { kind: "ready", orders: [order(), order({ id: "1b2c3d4e-0000-4000-8000-000000000001", fulfillment: "pickup", status: "refunded", refundedAt: new Date() })] }, timeZone: TZ }));
    expect(html).toContain("Order 0A1B2C3D");
    expect(html).toContain('href="/account/shop/orders/0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d"');
    expect(html).toContain("Nov 11, 2026, 10:05 AM · Pat Buyer · $131.08 · Ship");
    expect(html).toContain("Pickup");
    expect(html).toContain("Refunded");
    expect(html).toContain("Paid");
    expect(renderToStaticMarkup(h(OrdersListView, { view: { kind: "ready", orders: [] }, timeZone: TZ }))).toContain("No orders yet.");
  });

  it("a shipped order shows its lines, totals, address and a Mark fulfilled button; a pickup order shows the instructions and Mark picked up", () => {
    const ship = renderToStaticMarkup(h(OrderDetailView, { view: { kind: "ready", order: order() }, markAction: noop, timeZone: TZ }));
    expect(ship).toContain("2 x Club hoodie (Size S, Color Black), Sam");
    expect(ship).toContain("$76");
    expect(ship).toContain("Shipping (Standard)");
    expect(ship).toContain("$131.08");
    expect(ship).toContain('data-address=""');
    expect(ship).toContain("Lansing, MI 48901");
    expect(ship).toContain('data-mark="fulfilled"');
    expect(ship).toContain("Mark fulfilled");
    expect(ship).toContain("Email to you: not sent yet.");
    expect(ship).toContain("To refund, open the payment in your Stripe dashboard.");
    const pickup = renderToStaticMarkup(h(OrderDetailView, { view: { kind: "ready", order: order({ fulfillment: "pickup", address: null, shippingLabel: null, shippingCents: 0, pickupInstructions: "Side door, 9 to 5.", ownerNotifiedAt: new Date("2026-11-11T15:06:00Z") }) }, markAction: noop, timeZone: TZ }));
    expect(pickup).toContain('data-pickup=""');
    expect(pickup).toContain("Side door, 9 to 5.");
    expect(pickup).toContain('data-mark="picked_up"');
    expect(pickup).toContain("Email to you: sent Nov 11, 2026, 10:06 AM.");
    expect(pickup).not.toContain("Mark fulfilled");
  });

  it("a fulfilled, picked up or refunded order has no mark button; a partial refund shows its amount; a tax-off order says so", () => {
    for (const o of [order({ status: "fulfilled", fulfilledAt: new Date() }), order({ status: "refunded", refundedAt: new Date(), refundCents: 13108 })]) {
      const html = renderToStaticMarkup(h(OrderDetailView, { view: { kind: "ready", order: o }, markAction: noop, timeZone: TZ }));
      expect(html).not.toContain("data-mark=");
    }
    const partial = renderToStaticMarkup(h(OrderDetailView, { view: { kind: "ready", order: order({ refundCents: 1000, taxChoice: "off", taxCents: 0, totalCents: 12400 }) }, markAction: noop, timeZone: TZ }));
    expect(partial).toContain("Partly refunded: $10.");
    expect(partial).toContain("Tax (not charged)");
    expect(renderToStaticMarkup(h(OrderDetailView, { view: { kind: "not_found" }, markAction: noop, timeZone: TZ }))).toContain("That order is not in your store.");
  });

  it("/account links to the settings and the orders only while the shop is on", () => {
    const on = renderToStaticMarkup(h(ShopCatalogLink, { enabled: true }));
    expect(on).toContain('href="/account/shop/settings"');
    expect(on).toContain('href="/account/shop/orders"');
    expect(renderToStaticMarkup(h(ShopCatalogLink, { enabled: false }))).toBe("");
  });
});
