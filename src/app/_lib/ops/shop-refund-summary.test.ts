import { describe, expect, it } from "vitest";
import { buildProductionErrorAlert } from "@/lib/providers/email";
import { renderMail } from "@/lib/providers/email/smtp";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { memoryOrderStore, type ShopOrderStore } from "@/lib/providers/db/shop-orders";
import type { ErrorAlertInput, ErrorAlertOutcome } from "./error-alert";
import { runShopRefundSummaryAlert, runShopRefusedOrderAlert, SHOP_REFUND_LISTED_IDS, shopRefundSummaryStatusOf, type ShopRefundSummaryDeps } from "./shop-refund-summary";

const NOW = new Date("2026-11-11T15:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

function harness(store: ShopOrderStore | null, over: Partial<ShopRefundSummaryDeps> = {}) {
  const alerts: ErrorAlertInput[] = [];
  const logs: string[] = [];
  const deps: ShopRefundSummaryDeps = {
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

function noted() {
  const clock = { at: hoursAgo(1) };
  return { clock, store: memoryOrderStore({ catalog: memoryCatalogStore(), now: () => clock.at }) };
}

describe("the unmatched refund summary", () => {
  it("sends one alert with whole counts, and a capped list one account cannot fill", async () => {
    const { clock, store } = noted();
    for (let i = 0; i < 1500; i++) await store.noteUnmatchedRefund(`evt_many${i}`, "acct_1MANY");
    await store.noteUnmatchedRefund("evt_real1", "acct_1REALa");
    await store.noteUnmatchedRefund("evt_real2", "acct_1REALb");
    await store.noteUnmatchedRefund("evt_real2", "acct_1REALb");
    clock.at = hoursAgo(25);
    await store.noteUnmatchedRefund("evt_old", "acct_1OLD");
    const h = harness(store);
    expect(await runShopRefundSummaryAlert(h.deps)).toEqual({ status: "sent", count: 1502, accounts: 3 });
    expect(h.alerts).toEqual([{ failure: "shop_refund_summary", route: "/api/cron/unnotified", slug: null, error: "unmatched", refunds: 1502, accounts: 3 }]);
    const listed = h.logs[0]!.split("listed: ")[1]!.split(", ");
    expect(listed).toHaveLength(SHOP_REFUND_LISTED_IDS);
    expect(listed).toContain("evt_real1");
    expect(listed).toContain("evt_real2");
    expect(h.logs[0]).not.toContain("evt_old");
  });

  it("reports a row on every run for a day, so a failed run loses nothing", async () => {
    const { clock, store } = noted();
    clock.at = hoursAgo(23);
    await store.noteUnmatchedRefund("evt_1", "acct_1A");
    const h = harness(store);
    expect(await runShopRefundSummaryAlert(h.deps)).toMatchObject({ count: 1 });
  });

  it("says nothing when there is nothing", async () => {
    const h = harness(noted().store);
    expect(await runShopRefundSummaryAlert(h.deps)).toEqual({ status: "none_unmatched" });
    expect(h.alerts).toEqual([]);
  });

  it("a read that fails fails the run only while the shop is on", async () => {
    const broken = { ...noted().store, unmatchedRefunds: async () => Promise.reject(new Error("no table")) };
    for (const [on, status, code] of [[true, "read_failed", 500], [false, "unavailable", 200]] as const) {
      const outcome = await runShopRefundSummaryAlert(harness(broken, { enabled: () => on }).deps);
      expect(outcome).toEqual({ status });
      expect(shopRefundSummaryStatusOf(outcome)).toBe(code);
    }
  });

  it("an unsent summary fails the run; a held one does not", async () => {
    const { store } = noted();
    await store.noteUnmatchedRefund("evt_1", "acct_1A");
    for (const [status, code] of [["send_failed", 500], ["throttled", 200]] as const) {
      const alert = async () => ({ status, error: "x" }) as ErrorAlertOutcome;
      expect(shopRefundSummaryStatusOf(await runShopRefundSummaryAlert(harness(store, { alert }).deps))).toBe(code);
    }
  });

  it("is an email the sender accepts, carrying the two counts", () => {
    const message = buildProductionErrorAlert(
      { kind: "production_error", failure: "shop_refund_summary", route: "/api/cron/unnotified", slug: null, errorClass: "unmatched", at: NOW, refunds: 1502, accounts: 3 },
      { OPS_ALERT_TO: "alerts@thenorth.example" },
    )!;
    expect(message).not.toBeNull();
    expect(JSON.stringify(message)).toContain("1502");
  });
});

describe("the refused order summary", () => {
  it("counts the noted orders and accounts, and says nothing when there are none", async () => {
    const { store } = noted();
    expect(await runShopRefusedOrderAlert(harness(store).deps)).toEqual({ status: "none_unmatched" });
    await store.noteRefusedOrder("evt_1", "acct_1A");
    await store.noteRefusedOrder("evt_1", "acct_1A");
    await store.noteRefusedOrder("evt_2", "acct_1B");
    await store.noteUnmatchedRefund("evt_refund", "acct_1C");
    const h = harness(store);
    expect(await runShopRefusedOrderAlert(h.deps)).toEqual({ status: "sent", count: 2, accounts: 2 });
    expect(h.alerts).toEqual([{ failure: "shop_order_refused", route: "/api/cron/unnotified", slug: null, error: "refused", orders: 2, accounts: 2 }]);
    expect(h.logs[0]).toContain("evt_2");
  });

  it("is an email the sender accepts, at once and in the summary", () => {
    const build = (extra: object) =>
      renderMail(buildProductionErrorAlert({ kind: "production_error", failure: "shop_order_refused", route: "/api/shop/stripe-connect", slug: null, errorClass: "refused", at: NOW, ...extra }, { OPS_ALERT_TO: "alerts@thenorth.example" })!).text;
    expect(build({ eventId: "evt_1ABC", slug: "alpha-shirts" })).toContain("resend this event");
    expect(build({ orders: 2, accounts: 2 })).toContain("Orders affected: 2");
    // Saved orders without their stock are not called unsaved.
    expect(build({ orders: 2, accounts: 2 })).not.toContain("Saved with stock not lowered");
    expect(build({ orders: 2, accounts: 2, unstocked: 2 })).toContain("a paid shop order's stock was not lowered");
    const mixed = build({ orders: 3, accounts: 2, unstocked: 1 });
    expect(mixed).toContain("a paid shop order could not be saved");
    expect(mixed).toContain("Saved with stock not lowered: 1");
    expect(mixed).toContain("and for saved orders whose stock is still not lowered");
  });
});
