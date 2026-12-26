import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertProductionError, defaultErrorAlertDeps, type ErrorAlertInput } from "@/app/_lib/ops/error-alert";
import { defaultShopRefundSummaryDeps, runShopRefusedOrderAlert } from "@/app/_lib/ops/shop-refund-summary";
import type { EmailMessage } from "@/lib/providers/email";
import { renderMail } from "@/lib/providers/email/smtp";
import { deliver, KEY, local, order, parsed, rand, SECRET, shop, small, sql, URL_, type Shop } from "./db-testing";
import { defaultOrderDeps, handleOrderEvent, type OrderDeps } from "./orders";
import { appOrderStore } from "./orders-wiring";
import { appConnectStore } from "./wiring";

/**
 * A saved order whose stock step the database refuses: the owner is still
 * emailed, the operator told, and stock is lowered once when it can be. Every
 * refusal here comes from the database. See `db-testing.ts` for the stack.
 */

const HOUR = 3_600_000;
const aged = <E extends { created: number }>(event: E, hours: number): E => ({ ...event, created: event.created - hours * 3600 });
const reload = "notify pgrst, 'reload schema'";
const tenantOf = (s: Shop) => sql(`select id from tenants where slug = '${s.slug}'`);
const stockOf = (s: Shop) => Number(sql(`select stock_count from shop_product_variants where id = '${small(s.hoodie).id}'`));
/** "stock applied | owner emailed | send attempts" */
const row = (session: string) => sql(`select (stock_applied_at is not null), (owner_notified_at is not null), notify_attempts from shop_orders where checkout_session_id = '${session}'`);

/** A CHECK that refuses any change to these shops' stock while `run` does. */
async function withStockRefused(shops: readonly Shop[], run: () => Promise<void>) {
  const name = `ledger_${rand()}`;
  const ids = shops.map((s) => `'${tenantOf(s)}'`).join(",");
  sql(`alter table shop_product_variants add constraint ${name} check (tenant_id not in (${ids})) not valid; ${reload}`);
  try {
    await run();
  } finally {
    sql(`alter table shop_product_variants drop constraint ${name}; ${reload}`);
  }
}

describe.skipIf(!local)("a refused stock step", () => {
  let s: Shop;
  let owner: EmailMessage[];
  let ops: EmailMessage[];
  let alerts: ErrorAlertInput[];

  beforeEach(async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("SUPABASE_URL", URL_);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY);
    vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test_platform_endpoint_secret");
    vi.stubEnv("SHOP_ENABLED", "true");
    s = await shop();
    [owner, ops, alerts] = [[], [], []];
  });
  afterEach(() => vi.unstubAllEnvs());

  /** The real alert, with its mail caught and an hour of its own so no other run has used the slots. */
  function deps(at = new Date(Date.now() + (1 + Math.floor(Math.random() * 1_000_000)) * HOUR)): OrderDeps {
    const env = { VERCEL_ENV: "preview", OPS_ALERT_TO: "alerts@thenorth.example" };
    return {
      ...defaultOrderDeps({ orders: appOrderStore(), connect: appConnectStore() }),
      log: () => undefined,
      ownerAddress: async () => "owner@shop.test",
      businessName: async () => "Test Shop",
      sender: () => ({ kind: "test", send: async (m: EmailMessage) => void owner.push(m) }) as never,
      alert: (input) => {
        alerts.push(input);
        return alertProductionError(input, { ...defaultErrorAlertDeps(), env, now: () => at, sender: () => ({ send: async (m) => void ops.push(m) }) });
      },
    };
  }

  async function summary() {
    const logs: string[] = [];
    let input: ErrorAlertInput | null = null;
    await runShopRefusedOrderAlert({ ...defaultShopRefundSummaryDeps(), store: appOrderStore, alert: async (i) => ((input = i), { status: "sent" }), log: (line) => logs.push(line) });
    return { listed: logs.join("\n"), input: input as ErrorAlertInput | null };
  }

  it("emails the owner once, alerts, lists the order, and lowers stock once when a retry succeeds", async () => {
    const o = order(s);
    const event = o.paid();
    const d = deps();
    const before = stockOf(s);
    await withStockRefused([s], async () => {
      await expect(handleOrderEvent(parsed(event), d)).rejects.toThrow("db shopOrders.applyStock");
      await expect(handleOrderEvent(parsed(event), d)).rejects.toThrow("db ");
      expect(row(o.session)).toBe("f|t|1");
      expect((await summary()).listed).toContain(event.id);
    });
    expect(stockOf(s)).toBe(before);
    expect(owner).toHaveLength(1);
    expect(ops).toHaveLength(1);
    const mail = renderMail(ops[0]!);
    expect(mail.subject).toBe("CustomerReady ops alert: a paid shop order's stock was not lowered");
    expect(mail.text).toContain("THE ORDER IS SAVED, BUT ITS STOCK HAS NOT BEEN LOWERED.");
    expect(mail.text).toContain("If stock is still not lowered after that, resend this event.");
    expect(mail.text).not.toMatch(/has not been emailed|Pat Buyer|pat@buyer/);

    expect(await handleOrderEvent(parsed(event), d)).toBe("duplicate");
    expect(await handleOrderEvent(parsed(event), d)).toBe("duplicate");
    expect(row(o.session)).toBe("t|t|1");
    expect(stockOf(s)).toBe(before - 2);
    expect(owner).toHaveLength(1);
    expect((await summary()).listed).not.toContain(event.id);
  });

  it("answers 500 for a day, then 200, and keeps listing the order however old the note", async () => {
    const o = order(s);
    const event = o.paid();
    const before = stockOf(s);
    await withStockRefused([s], async () => {
      expect(await deliver(event)).toBe(500);
      expect(await deliver(aged(event, 23))).toBe(500);
      expect(await deliver(aged(event, 25))).toBe(200);
      sql(`update shop_order_events set received_at = now() - interval '45 days' where account_id = '${s.account}' and event_id like 'evt\\_stock\\_%'`);
      expect((await summary()).listed).toContain(event.id);
    });
    // Resent by hand once the cause is fixed.
    expect(await deliver(aged(event, 25))).toBe(200);
    expect(stockOf(s)).toBe(before - 2);
    expect((await summary()).listed).not.toContain(event.id);
  });

  it("lists one order once, though it was sent under two event ids", async () => {
    const o = order(s);
    const [first, second] = [o.paid(`evt_a${rand()}`), o.paid(`evt_b${rand()}`)];
    await withStockRefused([s], async () => {
      expect(await deliver(first)).toBe(500);
      expect(await deliver(second)).toBe(500);
      const { listed } = await summary();
      expect([first.id, second.id].filter((id) => listed.includes(id))).toHaveLength(1);
    });
    expect(await deliver(second)).toBe(200);
  });

  it("alerts each of two shops failing together", async () => {
    const other = await shop();
    const events = [s, s, other, other].map((shopOf) => order(shopOf).paid(`evt_${rand()}`));
    const d = deps();
    await withStockRefused([s, other], async () => {
      const results = await Promise.allSettled(events.map((e) => handleOrderEvent(parsed(e), d)));
      expect(results.map((r) => r.status)).toEqual(["rejected", "rejected", "rejected", "rejected"]);
      expect(ops.map((m) => (m.data as { slug: string }).slug).sort()).toEqual([s.slug, other.slug].sort());
      const { listed, input } = await summary();
      for (const e of events) expect(listed).toContain(e.id);
      expect(input!.unstocked).toBeGreaterThanOrEqual(4);
    });
    expect(owner).toHaveLength(4);
    for (const e of events) expect(await deliver(e)).toBe(200);
  });

  it("on an order already refunded, lowers stock once and sends nothing more", async () => {
    const o = order(s);
    const event = o.paid();
    const d = deps();
    const before = stockOf(s);
    await withStockRefused([s], async () => {
      await expect(handleOrderEvent(parsed(event), d)).rejects.toThrow("db ");
      expect(owner).toHaveLength(1);
      expect(await deliver(o.refund(7600))).toBe(200);
      await expect(handleOrderEvent(parsed(event), d)).rejects.toThrow("db ");
    });
    expect(await handleOrderEvent(parsed(event), d)).toBe("duplicate");
    expect(stockOf(s)).toBe(before - 2);
    expect(owner).toHaveLength(1);
    expect(sql(`select status from shop_orders where checkout_session_id = '${o.session}'`)).toBe("refunded");
  });
});
