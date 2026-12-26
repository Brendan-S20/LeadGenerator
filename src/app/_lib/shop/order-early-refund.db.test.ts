import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHook, deliver, intercept, KEY, local, order, parsed, rand, SECRET, shop, sql, URL_, type Shop } from "./db-testing";
import { defaultOrderDeps, handleOrderEvent, type OrderDeps } from "./orders";
import { appOrderStore } from "./orders-wiring";
import { appConnectStore } from "./wiring";

/**
 * A refund that arrives before its order is kept (0093) and applied when the
 * order is recorded. See `db-testing.ts` for the stack; 0093 must be applied
 * on it. The last tests remove and re-apply 0093, so run these files one at a
 * time (`--no-file-parallelism`).
 */

const file = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const UP = "supabase/migrations/0093_shop_held_refunds.sql";
const DOWN = "supabase/rollbacks/0093_shop_held_refunds.down.sql";

const aged = <E extends { created: number }>(event: E, hours: number): E => ({ ...event, created: event.created - hours * 3600 });
const row = (o: { session: string }) => sql(`select status, refund_cents, refunded_at is not null from shop_orders where checkout_session_id = '${o.session}'`);
const held = (s: Shop) => Number(sql(`select count(*) from shop_order_events where account_id = '${s.account}' and event_id like 'evt\\_held\\_%'`));
const tenantOf = (s: Shop) => sql(`select id from tenants where slug = '${s.slug}'`);
const reload = "notify pgrst, 'reload schema'";
const deps = (over: Partial<OrderDeps>): OrderDeps => ({ ...defaultOrderDeps({ orders: appOrderStore(), connect: appConnectStore() }), log: () => undefined, alert: async () => undefined, ...over });

async function withCheck(table: string, rule: string, run: () => Promise<void>) {
  const name = `ledger_${rand()}`;
  sql(`alter table ${table} add constraint ${name} check (${rule}) not valid; ${reload}`);
  try {
    await run();
  } finally {
    sql(`alter table ${table} drop constraint ${name}; ${reload}`);
  }
}

describe.skipIf(!local)("a refund that arrives before its order", () => {
  let s: Shop;

  // A run cut short can leave the rollback in place; 0093 is safe to run again.
  beforeAll(() => void sql(`${file(UP)}; ${reload}`));

  beforeEach(async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("SUPABASE_URL", URL_);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY);
    vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", SECRET);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test_platform_endpoint_secret");
    // No Stripe key: the session lookup fails here, and no test reaches Stripe.
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("SHOP_ENABLED", "true");
    s = await shop();
  });
  afterEach(() => {
    clearHook();
    vi.unstubAllEnvs();
  });

  it("is applied when the order is recorded, and a resend changes nothing", async () => {
    const o = order(s);
    const refund = o.refund(7600);
    expect(await deliver(refund)).toBe(500);
    expect(held(s)).toBe(1);
    expect(await deliver(o.paid())).toBe(200);
    expect(row(o)).toBe("refunded|7600|t");
    expect(await handleOrderEvent(parsed(refund), deps({}))).toBe("refund_duplicate");
    expect(row(o)).toBe("refunded|7600|t");
  });

  it("is applied to an order refused until after the refund's retries ended", async () => {
    const o = order(s);
    const paid = o.paid();
    await withCheck("shop_orders", `tenant_id <> '${tenantOf(s)}'`, async () => {
      expect(await deliver(paid)).toBe(500);
      expect(await deliver(aged(o.refund(7600), 25))).toBe(200);
    });
    expect(await deliver(paid)).toBe(200);
    expect(row(o)).toBe("refunded|7600|t");
  });

  it("shows on an incomplete order, whose lines were refused", async () => {
    const o = order(s);
    expect(await deliver(o.refund(2000))).toBe(500);
    await withCheck("shop_order_lines", `tenant_id <> '${tenantOf(s)}'`, async () => {
      expect(await deliver(o.paid())).toBe(500);
    });
    expect(row(o)).toBe("paid|2000|f");
  });

  for (const [name, amounts, expected] of [
    ["two partial refunds", [2000, 5000], "paid|5000|f"],
    ["two partial refunds out of order", [5000, 2000], "paid|5000|f"],
    ["partial then full", [2000, 7600], "refunded|7600|t"],
    ["full then a late partial", [7600, 2000], "refunded|7600|t"],
  ] as const) {
    it(`keeps the highest amount: ${name}`, async () => {
      const o = order(s);
      for (const cents of amounts) expect(await deliver(o.refund(cents))).toBe(500);
      expect(await deliver(o.paid())).toBe(200);
      expect(row(o)).toBe(expected);
    });
  }

  it("still applies a later refund to the recorded order", async () => {
    const o = order(s);
    expect(await deliver(o.refund(2000))).toBe(500);
    expect(await deliver(o.paid())).toBe(200);
    expect(await deliver(o.refund(7600))).toBe(200);
    expect(row(o)).toBe("refunded|7600|t");
  });

  it("keeps one row for the same event sent twice", async () => {
    const o = order(s);
    const refund = o.refund(2000);
    expect(await deliver(refund)).toBe(500);
    expect(await deliver(refund)).toBe(500);
    expect(held(s)).toBe(1);
  });

  it("is kept when Stripe cannot be reached, and recording the order asks Stripe nothing", async () => {
    const o = order(s);
    const down = deps({ findSession: async () => Promise.reject(new Error("stripe down")) });
    await expect(handleOrderEvent(parsed(o.refund(7600)), down)).rejects.toThrow("refund before order");
    let asked = 0;
    intercept((url) => url.includes("api.stripe.com"), async () => {
      asked += 1;
      throw new Error("stripe down");
    });
    expect(await deliver(o.paid())).toBe(200);
    expect(asked).toBe(0);
    expect(row(o)).toBe("refunded|7600|t");
  });

  it("is applied when the order lands between the first look and the keep", async () => {
    const o = order(s);
    const store = appOrderStore()!;
    const late = deps({
      orders: {
        ...store,
        holdRefund: async (id, refund) => {
          expect(await deliver(o.paid())).toBe(200);
          return store.holdRefund(id, refund);
        },
      },
    });
    expect(await handleOrderEvent(parsed(o.refund(7600)), late)).toBe("refund_applied");
    expect(row(o)).toBe("refunded|7600|t");
  });

  it("is applied when both deliveries land together", async () => {
    for (let i = 0; i < 20; i++) {
      const o = order(s);
      await Promise.all([deliver(o.paid()), deliver(o.refund(7600))]);
      expect(row(o)).toBe("refunded|7600|t");
    }
  });

  it("never touches another account's order, even for the same payment id", async () => {
    const other = await shop();
    const o = order(s);
    const theirs = o.refund(7600, `evt_x${rand()}`);
    expect(await deliver({ ...theirs, account: other.account, data: { object: { ...(theirs.data.object as object), metadata: { cr_shop: other.slug } } } })).toBe(500);
    expect(held(other)).toBe(1);
    expect(await deliver(o.paid())).toBe(200);
    expect(row(o)).toBe("paid|0|f");
  });

  it("is not reachable by a client role", () => {
    expect(sql("select has_table_privilege('anon', 'public.shop_order_events', 'SELECT'), has_table_privilege('authenticated', 'public.shop_order_events', 'SELECT'), relrowsecurity from pg_class where oid = 'public.shop_order_events'::regclass")).toBe("f|f|t");
  });

  it("0093 runs twice, and its rollback refuses while a refund is held", async () => {
    sql(file(UP));
    sql(file(UP));
    expect(await deliver(order(s).refund(2000))).toBe(500);
    try {
      expect(() => sql(file(DOWN))).toThrow(/held refund/);
    } finally {
      sql(`${file(UP)}; ${reload}`);
    }
  });

  it("without 0093 behaves as before: retried, noted, and the order is recorded as paid", async () => {
    // Throwaway stack only: clear the held rows so the real rollback runs.
    sql(`delete from shop_order_events where payment_intent_id is not null`);
    sql(`${file(DOWN)}; ${reload}`);
    sql(file(DOWN));
    try {
      await vi.waitFor(async () => expect((await fetch(`${URL_}/rest/v1/shop_order_events?select=payment_intent_id&limit=1`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } })).ok).toBe(false), { timeout: 10_000 });
      const o = order(s);
      expect(await deliver(o.refund(7600))).toBe(500);
      expect(await deliver(aged(o.refund(7600), 25))).toBe(200);
      expect(await deliver(o.paid())).toBe(200);
      expect(row(o)).toBe("paid|0|f");
      expect(sql(`select count(*) from shop_order_events where account_id = '${s.account}' and event_id like 'evt\\_held\\_%'`)).toBe("0");
      expect(await deliver(o.refund(7600, `evt_again${rand()}`))).toBe(200);
      expect(row(o)).toBe("refunded|7600|t");
    } finally {
      sql(`${file(UP)}; ${reload}`);
    }
  });
});
