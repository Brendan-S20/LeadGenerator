import { describe, expect, it } from "vitest";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { memoryOrderStore, type ShopOrderStore } from "@/lib/providers/db/shop-orders";
import type { PaidOrderInput } from "@/lib/providers/db/shop-orders";
import type { ErrorAlertInput } from "./error-alert";
import { runShopOwnerEmailAlert, shopEmailStatusOf, type ShopEmailAlertDeps } from "./shop-email-alert";

const NOW = new Date("2026-11-11T15:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

/** A memory store that records each order at the time it was paid, unless told otherwise. */
function clockedStore() {
  const clock = { at: null as Date | null };
  let paidAt = NOW;
  const store = memoryOrderStore({ catalog: memoryCatalogStore(), now: () => clock.at ?? paidAt });
  const record: ShopOrderStore["recordPaid"] = (eventId, input) => {
    paidAt = input.paidAt;
    return store.recordPaid(eventId, input);
  };
  return { clock, store: { ...store, recordPaid: record } };
}

const paid = (n: number, paidAt: Date): PaidOrderInput => ({
  tenantSlug: "alpha-apparel",
  checkoutSessionId: `cs_test_${n}`,
  paymentIntentId: `pi_${n}`,
  accountId: "acct_1TESTalpha",
  fulfillment: "pickup",
  shippingLabel: null,
  shippingCents: 0,
  subtotalCents: 100,
  taxCents: 0,
  totalCents: 100,
  taxChoice: "off",
  buyerName: "Pat Buyer",
  buyerEmail: "pat@buyer.test",
  address: null,
  pickupInstructions: "Side door.",
  lines: [],
  paidAt,
});

function harness(store: ShopOrderStore | null, over: Partial<ShopEmailAlertDeps> = {}) {
  const alerts: ErrorAlertInput[] = [];
  const logs: string[] = [];
  const deps: ShopEmailAlertDeps = {
    store: () => store,
    enabled: () => true,
    now: () => NOW,
    alert: async (input) => {
      alerts.push(input);
      return { status: "sent" };
    },
    log: (line) => logs.push(line),
    ...over,
  };
  return { alerts, logs, deps };
}

describe("unsent shop owner emails", () => {
  it("reports an order claimed and never marked sent, once it is past the grace, with no buyer detail", async () => {
    const { store } = clockedStore();
    const died = (await store.recordPaid("evt_1", paid(1, ago(120)))).order!;
    await store.claimNotify(died);
    const sent = (await store.recordPaid("evt_2", paid(2, ago(120)))).order!;
    await store.claimNotify(sent);
    await store.recordNotify("alpha-apparel", sent.id, true, NOW);
    await store.recordPaid("evt_3", paid(3, ago(5)));
    await store.recordPaid("evt_4", paid(4, ago(72 * 60)));
    const h = harness(store);
    expect(await runShopOwnerEmailAlert(h.deps)).toEqual({ status: "sent", count: 1 });
    expect(h.alerts).toEqual([{ failure: "shop_owner_email", route: "/api/cron/unnotified", slug: "alpha-apparel", error: "unsent", orders: 1, shops: 1 }]);
    expect(h.logs.join("\n")).toContain(died.id);
    expect(JSON.stringify([h.alerts, h.logs])).not.toMatch(/Pat|buyer\.test/);
  });

  it("reports an order recorded late, however long ago it was paid, and counts orders and shops", async () => {
    const { clock, store } = clockedStore();
    clock.at = ago(90);
    await store.recordPaid("evt_late", paid(1, ago(72 * 60)));
    await store.recordPaid("evt_2", paid(2, ago(120)));
    await store.recordPaid("evt_3", { ...paid(3, ago(120)), tenantSlug: "beta-bakery" });
    const h = harness(store);
    expect(await runShopOwnerEmailAlert(h.deps)).toEqual({ status: "sent", count: 3 });
    expect(h.alerts[0]).toMatchObject({ orders: 3, shops: 2 });
  });

  it("is quiet with nothing unsent or no store, and fails the run only when the shop is on and cannot be read", async () => {
    expect(await runShopOwnerEmailAlert(harness(memoryOrderStore({ catalog: memoryCatalogStore() })).deps)).toEqual({ status: "none_unsent" });
    expect(await runShopOwnerEmailAlert(harness(null).deps)).toEqual({ status: "none_unsent" });
    const broken = (): never => {
      throw new Error("down");
    };
    const on = await runShopOwnerEmailAlert(harness(null, { store: broken }).deps);
    const off = await runShopOwnerEmailAlert(harness(null, { store: broken, enabled: () => false }).deps);
    expect([on.status, shopEmailStatusOf(on), off.status, shopEmailStatusOf(off)]).toEqual(["read_failed", 500, "unavailable", 200]);
  });
});
