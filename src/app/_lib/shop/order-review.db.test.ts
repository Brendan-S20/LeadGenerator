import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertProductionError, defaultErrorAlertDeps, type ErrorAlertInput } from "@/app/_lib/ops/error-alert";
import { defaultShopRefundSummaryDeps, runShopRefusedOrderAlert } from "@/app/_lib/ops/shop-refund-summary";
import type { EmailMessage } from "@/lib/providers/email";
import { renderMail } from "@/lib/providers/email/smtp";
import { deliver, KEY, local, order, parsed, rand, SECRET, shop, sql, URL_, type Shop } from "./db-testing";
import { defaultOrderDeps, handleOrderEvent, type OrderDeps } from "./orders";
import { appOrderStore } from "./orders-wiring";
import { appConnectStore } from "./wiring";

/**
 * Paid orders the database will not take: which are retried, what the operator
 * is told, and what the 6-hourly summary still lists. Every refusal here comes
 * from the database. See `db-testing.ts` for the stack.
 */

const HOUR = 3_600_000;
const aged = <E extends { created: number }>(event: E, hours: number): E => ({ ...event, created: event.created - hours * 3600 });
const noted = (eventId: string) => Number(sql(`select count(*) from shop_order_events where event_id = 'evt_refused_${eventId.slice(4)}'`));
const tenantOf = (s: Shop) => sql(`select id from tenants where slug = '${s.slug}'`);
const reload = "notify pgrst, 'reload schema'";

/** A trigger that changes or refuses only this shop's new order rows. */
async function withTrigger(s: Shop, body: string, run: () => Promise<void>) {
  const name = `ledger_${s.slug.replace(/-/g, "_")}`;
  sql(`create function ${name}() returns trigger language plpgsql as $$ begin if new.tenant_id = '${tenantOf(s)}' then ${body}; end if; return new; end $$;
    create trigger ${name} before insert on shop_orders for each row execute function ${name}()`);
  try {
    await run();
  } finally {
    sql(`drop trigger ${name} on shop_orders; drop function ${name}()`);
  }
}

/** A foreign key that only this shop's new order rows break. */
async function withForeignKey(s: Shop, run: () => Promise<void>) {
  const name = `ledger_${s.slug.replace(/-/g, "_")}`;
  sql(`create table ${name} (v text primary key);
    alter table shop_orders add column ${name} text generated always as (case when tenant_id = '${tenantOf(s)}' then 'absent' end) stored;
    alter table shop_orders add constraint ${name} foreign key (${name}) references ${name} (v) not valid; ${reload}`);
  try {
    await run();
  } finally {
    sql(`alter table shop_orders drop column ${name}; drop table ${name}; ${reload}`);
  }
}

/** A CHECK on one table that holds only while `run` does. */
async function withCheck(table: string, rule: string, run: () => Promise<void>) {
  const name = `ledger_${rand()}`;
  sql(`alter table ${table} add constraint ${name} check (${rule}) not valid; ${reload}`);
  try {
    await run();
  } finally {
    sql(`alter table ${table} drop constraint ${name}; ${reload}`);
  }
}

const deps = (over: Partial<OrderDeps>): OrderDeps => ({ ...defaultOrderDeps({ orders: appOrderStore(), connect: appConnectStore() }), log: () => undefined, ...over });

describe.skipIf(!local)("paid orders the database refuses", () => {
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
  afterEach(() => vi.unstubAllEnvs());

  for (const [name, refusing] of [
    ["a foreign key", (run: () => Promise<void>) => withForeignKey(s, run)],
    ["a NOT NULL", (run: () => Promise<void>) => withTrigger(s, "new.status := null", run)],
  ] as const) {
    it(`1: ${name} failure answers 500 for a day, noted and alerted, then 200`, async () => {
      const o = order(s);
      const event = o.paid();
      await refusing(async () => {
        expect(await deliver(event)).toBe(500);
        expect(noted(event.id)).toBe(1);
        expect(await deliver(aged(event, 23))).toBe(500);
        expect(await deliver(aged(event, 25))).toBe(200);
      });
      expect(await deliver(event)).toBe(200);
      expect(sql(`select count(*) from shop_orders where checkout_session_id = '${o.session}'`)).toBe("1");
    });
  }

  it("1: a value the database can never read is answered 200 at once", async () => {
    const event = order(s).paid();
    await withTrigger(s, "perform 'x'::int", async () => {
      expect(await deliver(event)).toBe(200);
    });
    expect(noted(event.id)).toBe(1);
  });

  for (const table of ["shop_order_lines", "shop_order_events"] as const) {
    it(`2: a refusal on ${table} tells the operator the order is incomplete`, async () => {
      const o = order(s);
      const event = o.paid();
      const rule = table === "shop_order_lines" ? `tenant_id <> '${tenantOf(s)}'` : `event_id <> '${event.id}'`;
      const sent: EmailMessage[] = [];
      const env = { VERCEL_ENV: "preview", OPS_ALERT_TO: "alerts@thenorth.example" };
      const alert = (input: ErrorAlertInput) => alertProductionError(input, { ...defaultErrorAlertDeps(), env, sender: () => ({ send: async (m) => void sent.push(m) }), slot: async () => ({ ok: true }) });
      await withCheck(table, rule, async () => {
        await expect(handleOrderEvent(parsed(event), deps({ alert }))).rejects.toThrow("db ");
      });
      expect(sql(`select count(*), count(owner_notified_at), count(stock_applied_at) from shop_orders where checkout_session_id = '${o.session}'`)).toBe("1|0|0");
      expect(sent).toHaveLength(1);
      const text = renderMail(sent[0]!).text;
      expect(text).toContain("THE ORDER IS INCOMPLETE");
      expect(text).not.toMatch(/Pat Buyer|pat@buyer/);
    });
  }

  it("4: one shop's refused orders send one alert an hour and leave the other shops theirs", async () => {
    const other = await shop();
    const sent: EmailMessage[] = [];
    // An hour of its own, so no other run has used its slots.
    const at = new Date(Date.now() + (1 + Math.floor(Math.random() * 1_000_000)) * HOUR);
    const env = { VERCEL_ENV: "preview", OPS_ALERT_TO: "alerts@thenorth.example" };
    const alert = (input: ErrorAlertInput) => alertProductionError(input, { ...defaultErrorAlertDeps(), env, now: () => at, sender: () => ({ send: async (m) => void sent.push(m) }) });
    const tenants = [tenantOf(s), tenantOf(other)].map((id) => `'${id}'`).join(",");
    await withCheck("shop_orders", `tenant_id not in (${tenants})`, async () => {
      for (const shopOf of [s, s, s, other]) await expect(handleOrderEvent(parsed(order(shopOf).paid(`evt_${rand()}`)), deps({ alert }))).rejects.toThrow("db ");
    });
    expect(sent.map((m) => (m.data as { slug: string }).slug)).toEqual([s.slug, other.slug]);
  });

  it("5: the summary lists a refused order until it is recorded, for up to 30 days", async () => {
    const [open, stale] = [`evt_open${rand()}`, `evt_stale${rand()}`];
    const recovered = order(s).paid();
    await withCheck("shop_orders", `tenant_id <> '${tenantOf(s)}'`, async () => {
      expect(await deliver(recovered)).toBe(500);
    });
    expect(await deliver(recovered)).toBe(200);
    for (const [eventId, days] of [[open, 3], [stale, 31]] as const) {
      sql(`insert into shop_order_events (event_id, account_id, type, received_at) values ('evt_refused_${eventId.slice(4)}', '${s.account}', 'checkout.session.completed', now() - interval '${days} days')`);
    }
    const logs: string[] = [];
    await runShopRefusedOrderAlert({ ...defaultShopRefundSummaryDeps(), store: appOrderStore, alert: async () => ({ status: "sent" }), log: (line) => logs.push(line) });
    const listed = logs.join("\n");
    expect(listed).toContain(open);
    expect(listed).not.toContain(recovered.id);
    expect(listed).not.toContain(stale);
  });
});
