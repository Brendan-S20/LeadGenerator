import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ORDER_LIMITS, SHOP_APPLY_ORDER_STOCK_RPC, SHOP_ORDERS_TABLE, SHOP_ORDER_EVENTS_TABLE, SHOP_ORDER_LINES_TABLE, SHOP_SCRUB_ORDER_BUYER_RPC, SHOP_SETTINGS_TABLE } from "./shop-orders";

/**
 * Migration 0066 (issue #177) checked as a file, without a database: the
 * tables and columns the Postgres adapter reads, the limits the store
 * enforces, the tenant-scoped access, the stock function, and the DOWN
 * block. The database proof is scripts/shop-orders-scratch-proof.sh (psql on
 * a throwaway cluster).
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0066_shop_orders.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const ADAPTER = readFileSync(join(process.cwd(), "src/lib/providers/db/shop-orders-postgres.ts"), "utf8");
const TABLES = [SHOP_SETTINGS_TABLE, SHOP_ORDERS_TABLE, SHOP_ORDER_LINES_TABLE, SHOP_ORDER_EVENTS_TABLE];

function table(name: string): string {
  const start = CODE.indexOf(`create table ${name} (`);
  expect(start, name).toBeGreaterThan(-1);
  return CODE.slice(start, CODE.indexOf("\n);", start));
}

describe("0066_shop_orders.sql", () => {
  it("is the only 0066 (renumbered from 0061 on 2026-11-13: 0062 and 0064 are applied in production, 0063 keeps its slot), says it is not applied, and names the issue", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0066_"))).toEqual(["0066_shop_orders.sql"]);
    expect(readdirSync(DIR).filter((f) => f.startsWith("0061_"))).toEqual([]);
    expect(SQL).toMatch(/Renumbered to 0066 on 2026-11-13/);
    expect(SQL).toMatch(/^-- 0066: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #177/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("carries a DOWN block that drops every table and the function and the one added constraint", () => {
    const down = SQL.slice(SQL.indexOf("-- DOWN (by hand)"))
      .split("\n")
      .filter((l) => l.startsWith("--   "))
      .map((l) => l.slice(5));
    expect(down).toEqual([
      "drop function if exists public.shop_scrub_order_buyer(uuid, timestamptz);",
      "drop function if exists public.shop_apply_order_stock(uuid, timestamptz);",
      "drop table if exists public.shop_order_events;",
      "drop table if exists public.shop_order_lines;",
      "drop table if exists public.shop_orders;",
      "drop table if exists public.shop_settings;",
      "drop function if exists public.shop_orders_buyer_purge_guard();",
      "alter table public.shop_product_variants drop constraint if exists shop_product_variants_tenant_product_id_key;",
    ]);
    const created = [...CODE.matchAll(/create (?:table|function) (\w+)/g)].map((m) => m[1]);
    for (const name of created) expect(down.some((l) => l.includes(`public.${name}`)), name).toBe(true);
  });

  it("every tenant table names its tenant, and order lines reference their order and variant with composite keys", () => {
    for (const t of [SHOP_SETTINGS_TABLE, SHOP_ORDERS_TABLE, SHOP_ORDER_LINES_TABLE]) expect(table(t)).toMatch(/tenant_id\s+uuid (not null|primary key)/);
    expect(table(SHOP_ORDER_LINES_TABLE)).toMatch(/foreign key \(tenant_id, order_id\)\s+references shop_orders \(tenant_id, id\) on delete cascade/);
    expect(table(SHOP_ORDER_LINES_TABLE)).toMatch(/foreign key \(tenant_id, product_id, variant_id\)\s+references shop_product_variants \(tenant_id, product_id, id\) on delete set null \(product_id, variant_id\)/);
    expect(table(SHOP_ORDER_LINES_TABLE)).toMatch(/\(product_id is null\) = \(variant_id is null\)/);
    expect(CODE).toMatch(/alter table shop_product_variants add constraint shop_product_variants_tenant_product_id_key unique \(tenant_id, product_id, id\)/);
  });

  it("the tax choice is on or off with no default, recorded with who and when together", () => {
    const t = table(SHOP_SETTINGS_TABLE);
    expect(t).toMatch(/tax_choice\s+text check \(tax_choice is null or tax_choice in \('on', 'off'\)\)/);
    expect(t).not.toMatch(/tax_choice\s+text[^,]*default/);
    expect(t).toMatch(/\(tax_choice is null\) = \(tax_chosen_by is null\) and \(tax_choice is null\) = \(tax_chosen_at is null\)/);
  });

  it("orders are test mode only, one per session, with a total that adds up and status times that match", () => {
    const t = table(SHOP_ORDERS_TABLE);
    expect(t).toMatch(/livemode\s+boolean not null default false check \(livemode = false\)/);
    expect(t).toMatch(/checkout_session_id\s+text not null unique check \(checkout_session_id ~ '\^cs_test_/);
    expect(t).toMatch(/total_cents = subtotal_cents \+ shipping_cents \+ tax_cents/);
    expect(t).toMatch(/status in \('paid', 'fulfilled', 'picked_up', 'refunded'\)/);
    expect(t).toMatch(/\(status <> 'fulfilled' or fulfilled_at is not null\)/);
    expect(t).toMatch(/\(fulfilled_at is null or fulfillment = 'ship'\)/);
    expect(t).toMatch(/\(picked_up_at is null or fulfillment = 'pickup'\)/);
  });

  it("the stock function runs as definer on an empty search_path, locks the order, floors at zero and stamps once", () => {
    const fn = CODE.slice(CODE.indexOf(`create function ${SHOP_APPLY_ORDER_STOCK_RPC}`), CODE.indexOf("end $$;", CODE.indexOf(`create function ${SHOP_APPLY_ORDER_STOCK_RPC}`)));
    expect(fn).toMatch(/security definer/);
    expect(fn).toMatch(/set search_path = ''/);
    expect(fn).toMatch(/for update/);
    expect(fn).toMatch(/if o\.stock_applied_at is not null then\s+return 'already'/);
    expect(fn).toMatch(/greatest\(v\.stock_count - l\.qty, 0\)/);
    expect(fn).toMatch(/v\.stock_count is not null/);
    expect(fn).toMatch(/set stock_applied_at = p_at/);
    expect(CODE).toMatch(/revoke all on function shop_apply_order_stock\(uuid, timestamptz\) from public, anon, authenticated;/);
    expect(CODE).toMatch(/grant execute on function shop_apply_order_stock\(uuid, timestamptz\) to service_role;/);
  });

  it("retention (ruling 2026-11-12 S1, S2): the date is capped at paid plus 365 days, only moves earlier, the scrub nulls exactly the buyer fields, and a scrubbed row stays scrubbed", () => {
    const o = table(SHOP_ORDERS_TABLE);
    expect(o).toMatch(/buyer_purge_after\s+timestamptz not null default now\(\) \+ interval '365 days'/);
    expect(o).toMatch(/buyer_scrubbed_at\s+timestamptz/);
    expect(o).toMatch(/buyer_purge_after <= paid_at \+ interval '365 days'/);
    expect(o).toMatch(/buyer_scrubbed_at is null\s+or \(buyer_name is null and buyer_email is null and address_name is null and address_line1 is null\s+and address_line2 is null and address_city is null and address_postal_code is null\)/);
    const guard = CODE.slice(CODE.indexOf("create function shop_orders_buyer_purge_guard"), CODE.indexOf("create trigger shop_orders_buyer_purge_guard"));
    expect(guard).toMatch(/least\(new\.fulfilled_at, new\.picked_up_at, new\.refunded_at\)/);
    expect(guard).toMatch(/closed_at \+ interval '180 days'/);
    expect(guard).toMatch(/if new\.buyer_purge_after > old\.buyer_purge_after then\s+raise exception/);
    expect(guard).toMatch(/a scrubbed order stays scrubbed/);
    const scrub = CODE.slice(CODE.indexOf(`create function ${SHOP_SCRUB_ORDER_BUYER_RPC}`), CODE.indexOf("end $$;", CODE.indexOf(`create function ${SHOP_SCRUB_ORDER_BUYER_RPC}`)));
    expect(scrub).toMatch(/security definer/);
    expect(scrub).toMatch(/set search_path = ''/);
    expect(scrub).toMatch(/for update/);
    expect(scrub).toMatch(/set personalization = null/);
    expect(scrub).toMatch(/set buyer_name = null, buyer_email = null, address_name = null, address_line1 = null, address_line2 = null,\s+address_city = null, address_postal_code = null, buyer_scrubbed_at = p_at/);
    // State and country stay: the scrub names neither.
    expect(scrub).not.toMatch(/address_state|address_country|shipping_label|pickup_instructions|total_cents/);
    expect(CODE).toMatch(/revoke all on function shop_scrub_order_buyer\(uuid, timestamptz\) from public, anon, authenticated;/);
    expect(CODE).toMatch(/grant execute on function shop_scrub_order_buyer\(uuid, timestamptz\) to service_role;/);
    expect(ADAPTER).toContain("client.rpc(SHOP_SCRUB_ORDER_BUYER_RPC");
  });

  it("tenant scoped: RLS on, owns_tenant on the tenant tables, no client grant, service role only", () => {
    for (const t of TABLES) expect(CODE).toMatch(new RegExp(`alter table ${t} enable row level security;`));
    for (const t of [SHOP_SETTINGS_TABLE, SHOP_ORDERS_TABLE, SHOP_ORDER_LINES_TABLE]) {
      expect(CODE).toMatch(new RegExp(`create policy ${t}_tenant_scoped on ${t} for all\\s+using \\(owns_tenant\\(tenant_id\\)\\) with check \\(owns_tenant\\(tenant_id\\)\\)`));
    }
    expect(CODE).toMatch(/revoke all on table shop_settings, shop_orders, shop_order_lines, shop_order_events\s+from public, anon, authenticated, service_role;/);
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/i);
  });

  it("the limits match the store's", () => {
    const s = table(SHOP_SETTINGS_TABLE);
    expect(s).toContain(`between 1 and ${ORDER_LIMITS.shippingLabel}`);
    expect(s).toContain(`between 0 and ${ORDER_LIMITS.maxShippingCents}`);
    expect(s).toContain(`between 1 and ${ORDER_LIMITS.pickupInstructions}`);
    const l = table(SHOP_ORDER_LINES_TABLE);
    expect(l).toContain(`between 1 and ${ORDER_LIMITS.productName}`);
    expect(l).toContain(`length(variant_label) <= ${ORDER_LIMITS.variantLabel}`);
    expect(l).toContain(`between 1 and ${ORDER_LIMITS.personalization}`);
    expect(l).toContain(`qty between 1 and ${ORDER_LIMITS.qtyPerLine}`);
    const o = table(SHOP_ORDERS_TABLE);
    expect(o).toContain(`between 0 and ${ORDER_LIMITS.maxAmountCents}`);
    expect(o).toContain(`length(buyer_name) <= ${ORDER_LIMITS.buyerName}`);
    expect(o).toContain(`length(buyer_email) <= ${ORDER_LIMITS.buyerEmail}`);
  });

  it("every column the adapter reads or writes exists in the file", () => {
    const columns = [
      "tax_choice", "tax_chosen_by", "tax_chosen_at", "shipping_1_label", "shipping_1_cents", "shipping_2_label", "shipping_2_cents",
      "pickup_enabled", "pickup_instructions", "updated_by", "updated_at", "checkout_session_id", "payment_intent_id", "account_id",
      "status", "fulfillment", "shipping_label", "shipping_cents", "subtotal_cents", "tax_cents", "total_cents", "buyer_name", "buyer_email",
      "address_name", "address_line1", "address_line2", "address_city", "address_state", "address_postal_code", "address_country", "paid_at",
      "fulfilled_at", "picked_up_at", "refunded_at", "refund_cents", "owner_notified_at", "notify_attempts", "stock_applied_at",
      "buyer_purge_after", "buyer_scrubbed_at",
      "order_id", "product_id", "product_name", "variant_id", "variant_label", "personalization", "qty", "unit_cents", "position", "event_id",
    ];
    for (const column of columns) {
      expect(ADAPTER, column).toContain(column);
      expect(CODE, column).toMatch(new RegExp(`\\n\\s+${column}\\s+(text|boolean|timestamptz|uuid|integer)`));
    }
    expect(ADAPTER).toContain(`client.rpc(SHOP_APPLY_ORDER_STOCK_RPC`);
  });
});
