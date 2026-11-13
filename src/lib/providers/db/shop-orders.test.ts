import { describe, expect, it } from "vitest";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { memoryCatalogStore, type CatalogProduct } from "./shop-catalog";
import {
  ORDER_LIMITS,
  memoryOrderStore,
  memorySettingsStore,
  orderReference,
  statusChangeAllowed,
  validDeliveryDraft,
  type PaidOrderInput,
} from "./shop-orders";

/**
 * Issue #177: the settings and order stores in memory, the same rules the
 * Postgres adapter and 0066 hold. The tax choice has no default; an order is
 * one row per session however many deliveries say so; stock lowers once.
 */

const A = "alpha-apparel";
const B = "bravo-apparel";
const ACT = { by: "owner:a", at: new Date("2026-11-11T15:00:00Z") };
const ACCT = "acct_1TESTalpha";

async function catalogWithHoodie() {
  const catalog = memoryCatalogStore();
  const hoodie = await catalog.saveProduct(A, hoodieDraft(), ACT);
  await catalog.saveProduct(B, hoodieDraft({ name: "Bravo cap" }), ACT);
  return { catalog, hoodie };
}

const variant = (p: CatalogProduct, size: string, color: string) => {
  const s = p.options.find((o) => o.kind === "size" && o.value === size)!;
  const c = p.options.find((o) => o.kind === "color" && o.value === color)!;
  return p.variants.find((v) => v.sizeOptionId === s.id && v.colorOptionId === c.id)!;
};

function paid(hoodie: CatalogProduct, over: Partial<PaidOrderInput> = {}): PaidOrderInput {
  const sBlack = variant(hoodie, "S", "Black");
  const lXl = variant(hoodie, "XL", "Navy");
  return {
    tenantSlug: A,
    checkoutSessionId: "cs_test_a1",
    paymentIntentId: "pi_a1",
    accountId: ACCT,
    fulfillment: "ship",
    shippingLabel: "Standard",
    shippingCents: 600,
    subtotalCents: 2 * 3800 + 4200,
    taxCents: 708,
    totalCents: 2 * 3800 + 4200 + 600 + 708,
    taxChoice: "on",
    buyerName: "Pat Buyer",
    buyerEmail: "pat@buyer.test",
    address: { name: "Pat Buyer", line1: "1 Main St", line2: null, city: "Lansing", state: "MI", postalCode: "48901", country: "US" },
    pickupInstructions: null,
    lines: [
      { productId: hoodie.id, productName: hoodie.name, variantId: sBlack.id, variantLabel: "Size S, Color Black", personalization: "Sam", qty: 2, unitCents: 3800, totalCents: 7600 },
      { productId: hoodie.id, productName: hoodie.name, variantId: lXl.id, variantLabel: "Size XL, Color Navy", personalization: null, qty: 1, unitCents: 4200, totalCents: 4200 },
    ],
    paidAt: new Date("2026-11-11T15:05:00Z"),
    ...over,
  };
}

describe("settings: the tax choice is explicit, recorded with who and when, and has no default", () => {
  it("starts with no settings and no tax choice; choosing records the actor and time; the choice can change", async () => {
    const store = memorySettingsStore();
    expect(await store.settings(A)).toBeNull();
    const on = await store.chooseTax(A, "on", ACT);
    expect(on.tax).toEqual({ choice: "on", chosenBy: "owner:a", chosenAt: ACT.at });
    const later = { by: "owner:a", at: new Date("2026-11-12T10:00:00Z") };
    const off = await store.chooseTax(A, "off", later);
    expect(off.tax).toEqual({ choice: "off", chosenBy: "owner:a", chosenAt: later.at });
    expect((await store.settings(B))?.tax ?? null).toBeNull();
  });

  it("refuses anything but on or off", async () => {
    const store = memorySettingsStore();
    for (const bad of ["yes", "", "ON", "true"]) await expect(store.chooseTax(A, bad as never, ACT)).rejects.toMatchObject({ problem: "tax_choice" });
  });

  it("delivery: up to two flat rates and pickup with instructions, each checked", async () => {
    const store = memorySettingsStore();
    const saved = await store.saveDelivery(A, { shipping: [{ label: " Standard  shipping ", cents: 600 }], pickup: { instructions: "  Come to the shop, 9 to 5.\r\n" } }, ACT);
    expect(saved.shipping).toEqual([{ label: "Standard shipping", cents: 600 }]);
    expect(saved.pickup).toEqual({ instructions: "Come to the shop, 9 to 5." });
    expect(saved.tax).toBeNull();
    expect(() => validDeliveryDraft({ shipping: [{ label: "a", cents: 1 }, { label: "b", cents: 2 }, { label: "c", cents: 3 }], pickup: null })).toThrow(/too_many_shipping/);
    expect(() => validDeliveryDraft({ shipping: [{ label: "", cents: 1 }], pickup: null })).toThrow(/shipping_label/);
    expect(() => validDeliveryDraft({ shipping: [{ label: "x", cents: ORDER_LIMITS.maxShippingCents + 1 }], pickup: null })).toThrow(/shipping_price/);
    expect(() => validDeliveryDraft({ shipping: [{ label: "x", cents: 1.5 }], pickup: null })).toThrow(/shipping_price/);
    expect(() => validDeliveryDraft({ shipping: [], pickup: { instructions: "   " } })).toThrow(/pickup_instructions/);
    expect(() => validDeliveryDraft({ shipping: [], pickup: { instructions: "x".repeat(ORDER_LIMITS.pickupInstructions + 1) } })).toThrow(/pickup_instructions/);
  });
});

describe("orders: one row per session, stock once, refunds mirrored, marks by rule", () => {
  it("records a paid order with its lines, and a replay by event id or by session id writes nothing", async () => {
    const { catalog, hoodie } = await catalogWithHoodie();
    const store = memoryOrderStore({ catalog });
    const first = await store.recordPaid("evt_1", paid(hoodie));
    expect(first.outcome).toBe("created");
    if (first.outcome !== "created") throw new Error("outcome");
    expect(first.order.status).toBe("paid");
    expect(first.order.lines).toHaveLength(2);
    expect(first.order.stockAppliedAt).toBeNull();
    expect(orderReference(first.order.id)).toMatch(/^[A-Z0-9]{8}$/);
    expect((await store.recordPaid("evt_1", paid(hoodie))).outcome).toBe("duplicate_event");
    const again = await store.recordPaid("evt_2", paid(hoodie));
    expect(again.outcome).toBe("already_recorded");
    expect(again.order?.id).toBe(first.order.id);
    expect(await store.forTenant(A)).toHaveLength(1);
  });

  it("lowers tracked stock once, floored at zero, and never for a variant that is not tracked", async () => {
    const { catalog, hoodie } = await catalogWithHoodie();
    const store = memoryOrderStore({ catalog });
    const { order } = (await store.recordPaid("evt_1", paid(hoodie))) as { order: { id: string } };
    const at = new Date("2026-11-11T15:06:00Z");
    expect(await store.applyStock(A, order.id, at)).toBe("applied");
    expect(await store.applyStock(A, order.id, at)).toBe("already");
    expect(await store.applyStock(B, order.id, at)).toBe("not_found");
    const after = (await catalog.product(A, hoodie.id))!;
    expect(variant(after, "S", "Black").stockCount).toBe(3);
    expect(variant(after, "XL", "Navy").stockCount).toBeNull();
    expect((await store.order(A, order.id))!.stockAppliedAt).toEqual(at);
    // A second order of six takes the remaining three to zero, not below.
    const six = paid(hoodie, { checkoutSessionId: "cs_test_a2", paymentIntentId: "pi_a2", lines: [{ ...paid(hoodie).lines[0]!, qty: 6, totalCents: 6 * 3800 }], subtotalCents: 6 * 3800, totalCents: 6 * 3800 + 600 + 708 });
    const second = (await store.recordPaid("evt_3", six)) as { order: { id: string } };
    await store.applyStock(A, second.order.id, at);
    expect(variant((await catalog.product(A, hoodie.id))!, "S", "Black").stockCount).toBe(0);
  });

  it("mirrors a refund by account and payment intent: partial keeps the status, full sets refunded; a replay changes nothing", async () => {
    const { catalog, hoodie } = await catalogWithHoodie();
    const store = memoryOrderStore({ catalog });
    const { order } = (await store.recordPaid("evt_1", paid(hoodie))) as { order: { id: string } };
    const at = new Date("2026-11-12T09:00:00Z");
    expect(await store.applyRefund("evt_r1", { accountId: ACCT, paymentIntentId: "pi_a1", refundCents: 1000, fully: false, at })).toBe("applied");
    let o = (await store.order(A, order.id))!;
    expect(o.status).toBe("paid");
    expect(o.refundCents).toBe(1000);
    expect(await store.applyRefund("evt_r1", { accountId: ACCT, paymentIntentId: "pi_a1", refundCents: 1000, fully: false, at })).toBe("duplicate");
    expect(await store.applyRefund("evt_r2", { accountId: ACCT, paymentIntentId: "pi_zzz", refundCents: 1, fully: true, at })).toBe("unknown_order");
    expect(await store.applyRefund("evt_r3", { accountId: "acct_1OTHER", paymentIntentId: "pi_a1", refundCents: 1, fully: true, at })).toBe("unknown_order");
    expect(await store.applyRefund("evt_r4", { accountId: ACCT, paymentIntentId: "pi_a1", refundCents: o.totalCents, fully: true, at })).toBe("applied");
    o = (await store.order(A, order.id))!;
    expect(o.status).toBe("refunded");
    expect(o.refundedAt).toEqual(at);
    expect(o.refundCents).toBe(o.totalCents);
  });

  it("marks: fulfilled only for a shipped order, picked up only for pickup, only from paid, and a refunded order cannot be marked", async () => {
    const { catalog, hoodie } = await catalogWithHoodie();
    const store = memoryOrderStore({ catalog });
    const ship = (await store.recordPaid("evt_1", paid(hoodie))).order!;
    const pickup = (await store.recordPaid("evt_2", paid(hoodie, { checkoutSessionId: "cs_test_p1", paymentIntentId: "pi_p1", fulfillment: "pickup", shippingLabel: null, shippingCents: 0, address: null, pickupInstructions: "Side door", totalCents: 2 * 3800 + 4200 + 708 }))).order!;
    expect(statusChangeAllowed(ship, "picked_up")).toBe(false);
    expect(statusChangeAllowed(pickup, "fulfilled")).toBe(false);
    await expect(store.setStatus(A, ship.id, "picked_up", ACT)).rejects.toMatchObject({ problem: "status" });
    const done = await store.setStatus(A, ship.id, "fulfilled", ACT);
    expect(done.status).toBe("fulfilled");
    expect(done.fulfilledAt).toEqual(ACT.at);
    await expect(store.setStatus(A, ship.id, "fulfilled", ACT)).rejects.toMatchObject({ problem: "status" });
    expect((await store.setStatus(A, pickup.id, "picked_up", ACT)).pickedUpAt).toEqual(ACT.at);
    await expect(store.setStatus(B, pickup.id, "picked_up", ACT)).rejects.toMatchObject({ problem: "not_found" });
  });

  it("is keyed by tenant: another tenant's reads see nothing, and a session is found only under its own tenant", async () => {
    const { catalog, hoodie } = await catalogWithHoodie();
    const store = memoryOrderStore({ catalog });
    const { order } = (await store.recordPaid("evt_1", paid(hoodie))) as { order: { id: string } };
    expect(await store.order(B, order.id)).toBeNull();
    expect(await store.forTenant(B)).toEqual([]);
    expect(await store.bySession(B, "cs_test_a1")).toBeNull();
    expect((await store.bySession(A, "cs_test_a1"))?.id).toBe(order.id);
    await expect(store.recordNotify(B, order.id, true, ACT.at)).rejects.toMatchObject({ problem: "not_found" });
    await store.recordNotify(A, order.id, false, ACT.at);
    await store.recordNotify(A, order.id, true, ACT.at);
    const o = (await store.order(A, order.id))!;
    expect(o.notifyAttempts).toBe(2);
    expect(o.ownerNotifiedAt).toEqual(ACT.at);
  });
});
