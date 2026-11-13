#!/usr/bin/env bash
# Migration 0066 (issue #177) on a throwaway local Postgres 16 cluster, with
# psql only. Never a hosted database: the cluster is made here in a temp
# directory on a Unix socket with no TCP listener, and deleted at exit.
#
# What it proves:
#   1. 0001 to 0064 apply, then 0066 applies on top.
#   2. Tenant isolation on every new table: anon and authenticated are refused
#      outright, and even with a grant added inside a rolled-back transaction,
#      RLS shows an owner only their own tenant's rows; the stock function is
#      not executable by a client role.
#   3. The shape rules: the tax choice is on or off with who and when together,
#      a shipping slot carries label and price together, pickup carries its
#      instructions, an order's total adds up, livemode is false, one order per
#      session, a line cannot name another tenant's order or variant, a pickup
#      order carries no address, and the status times match the status.
#   4. The hoodie order: two lines, stock lowered once by shop_apply_order_stock
#      (5 to 3, the untracked variant untouched), a second call answers
#      'already', a refund can set refunded.
#   5. Retention (ruling 2026-11-12 S1, S2): buyer_purge_after starts at paid
#      plus 365 days, drops to 180 days after a close, only moves earlier, and
#      shop_scrub_order_buyer removes exactly the buyer fields once.
#   6. The DOWN block, extracted from the file, restores the schema exactly
#      (pg_dump --schema-only before 0066 and after DOWN are identical).
#
#   bash scripts/shop-orders-scratch-proof.sh
#
# Needs initdb, pg_ctl and psql from Postgres 15 or later (PGBIN, default
# /usr/lib/postgresql/16/bin). Run as root, it runs the server as the
# postgres user.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIG="$ROOT/supabase/migrations"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
WORK="$(mktemp -d)"
DATA="$WORK/data"
SOCK="$WORK/sock"
PORT=55433
mkdir -p "$SOCK"

as_pg() {
  if [ "$(id -u)" = "0" ]; then runuser -u postgres -- "$@"; else "$@"; fi
}
if [ "$(id -u)" = "0" ]; then chown -R postgres "$WORK"; fi

cleanup() {
  as_pg "$PGBIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

as_pg "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
as_pg "$PGBIN/pg_ctl" -D "$DATA" -o "-k $SOCK -p $PORT -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null

PSQL=(as_pg "$PGBIN/psql" -X -q -At -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U postgres)
"${PSQL[@]}" -d postgres -c "create database scratch_orders" >/dev/null
DB=(-d scratch_orders)

# The Supabase pieces a plain Postgres lacks, as in
# src/app/_lib/testing/scratch-postgres.ts.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<'SQL'
create extension if not exists pgcrypto;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
create table public.leads (id uuid primary key);
SQL

for f in "$MIG"/[0-9][0-9][0-9][0-9]_*.sql; do
  name="$(basename "$f")"
  [ "$name" \< "0066_" ] || continue
  "${PSQL[@]}" "${DB[@]}" -f "$f" >/dev/null
done
echo "applied every migration before 0066 (0001 to 0064)"

dump() { as_pg "$PGBIN/pg_dump" -h "$SOCK" -p "$PORT" -U postgres --schema-only --no-owner scratch_orders | grep -Ev '^\\(un)?restrict '; }
dump > "$WORK/before.sql"

"${PSQL[@]}" "${DB[@]}" -f "$MIG/0066_shop_orders.sql" >/dev/null
echo "applied 0066"

fails=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }

refused() {
  local label="$1" pattern="$2" sql="$3" out
  if out="$("${PSQL[@]}" "${DB[@]}" -c "$sql" 2>&1)"; then
    fail "$label (accepted)"
  elif grep -Eq "$pattern" <<<"$out"; then
    pass "$label"
  else
    fail "$label (wrong error: $out)"
  fi
}

USER_A=11111111-1111-4111-8111-111111111111
USER_B=22222222-2222-4222-8222-222222222222

"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
insert into organizations (name) values ('Org A'), ('Org B');
insert into auth.users (id) values ('$USER_A'), ('$USER_B');
insert into org_members (org_id, user_id, role) select id, '$USER_A', 'owner' from organizations where name = 'Org A';
insert into org_members (org_id, user_id, role) select id, '$USER_B', 'owner' from organizations where name = 'Org B';
insert into tenants (org_id, slug) select id, 'alpha-apparel' from organizations where name = 'Org A';
insert into tenants (org_id, slug) select id, 'bravo-apparel' from organizations where name = 'Org B';
SQL

A="(select id from tenants where slug = 'alpha-apparel')"
B="(select id from tenants where slug = 'bravo-apparel')"

# The hoodie (0056) and the connected account (0055), written as the service role.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into stripe_connect_accounts (tenant_id, account_id, charges_enabled, payouts_enabled, details_submitted)
  values ($A, 'acct_1TESTalpha', true, true, true);
insert into shop_products (id, tenant_id, name, base_price_cents, personalization_label, personalization_max_length, updated_by)
  values ('a0000000-0000-4000-8000-0000000000d1', $A, 'Club hoodie', 3800, 'Name to embroider', 12, 'owner');
insert into shop_products (id, tenant_id, name, base_price_cents, updated_by)
  values ('b0000000-0000-4000-8000-0000000000d1', $B, 'Trucker hat', 2200, 'owner');
insert into shop_product_options (id, tenant_id, product_id, kind, value, position) values
  ('a0000000-0000-4000-8000-00000000aa51', $A, 'a0000000-0000-4000-8000-0000000000d1', 'size', 'S', 0),
  ('a0000000-0000-4000-8000-00000000aa52', $A, 'a0000000-0000-4000-8000-0000000000d1', 'size', 'XL', 1),
  ('a0000000-0000-4000-8000-00000000aac1', $A, 'a0000000-0000-4000-8000-0000000000d1', 'color', 'Black', 0),
  ('b0000000-0000-4000-8000-00000000bbc1', $B, 'b0000000-0000-4000-8000-0000000000d1', 'color', 'Tan', 0);
insert into shop_product_variants (id, tenant_id, product_id, size_option_id, color_option_id, price_cents, stock_count) values
  ('a0000000-0000-4000-8000-00000000aa01', $A, 'a0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-00000000aa51', 'a0000000-0000-4000-8000-00000000aac1', null, 5),
  ('a0000000-0000-4000-8000-00000000aa02', $A, 'a0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-00000000aa52', 'a0000000-0000-4000-8000-00000000aac1', 4200, null),
  ('b0000000-0000-4000-8000-00000000bb01', $B, 'b0000000-0000-4000-8000-0000000000d1', null, 'b0000000-0000-4000-8000-00000000bbc1', null, 2);
SQL

# Settings: the tax choice, explicit, with who and when; shipping and pickup.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into shop_settings (tenant_id, updated_by) values ($A, 'owner:a');
update shop_settings set tax_choice = 'on', tax_chosen_by = 'owner:a', tax_chosen_at = now(),
  shipping_1_label = 'Standard', shipping_1_cents = 600, pickup_enabled = true, pickup_instructions = 'Side door, 9 to 5.', updated_by = 'owner:a'
  where tenant_id = $A;
insert into shop_settings (tenant_id, updated_by) values ($B, 'owner:b');
SQL
choice="$("${PSQL[@]}" "${DB[@]}" -c "select coalesce(tax_choice, 'none') from shop_settings where tenant_id = $B")"
if [ "$choice" = "none" ]; then pass "a fresh shop has no tax choice (no default)"; else fail "default tax choice: $choice"; fi

refused "tax choice must be on or off" "tax_choice_check" "update shop_settings set tax_choice = 'yes', tax_chosen_by = 'x', tax_chosen_at = now() where tenant_id = $A;"
refused "a tax choice needs who and when" "tax_recorded" "update shop_settings set tax_choice = 'off', tax_chosen_by = null, tax_chosen_at = null where tenant_id = $A;"
refused "a shipping slot carries label and price together" "shipping_1_pair" "update shop_settings set shipping_1_cents = null where tenant_id = $A;"
refused "slot 2 needs slot 1" "shipping_order" "update shop_settings set shipping_2_label = 'Rush', shipping_2_cents = 1500 where tenant_id = $B;"
refused "pickup carries its instructions" "pickup_pair" "update shop_settings set pickup_enabled = true where tenant_id = $B;"
refused "shipping price is capped" "shipping_1_cents_check" "update shop_settings set shipping_1_cents = 50001 where tenant_id = $A;"

# The order: two lines, shipped, tax on.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into shop_orders (id, tenant_id, checkout_session_id, payment_intent_id, account_id, fulfillment, shipping_label, shipping_cents, subtotal_cents, tax_cents, total_cents, tax_choice,
  buyer_name, buyer_email, address_name, address_line1, address_city, address_state, address_postal_code, address_country, paid_at)
  values ('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', $A, 'cs_test_a1', 'pi_a1', 'acct_1TESTalpha', 'ship', 'Standard', 600, 11800, 708, 13108, 'on',
  'Pat Buyer', 'pat@buyer.test', 'Pat Buyer', '1 Main St', 'Lansing', 'MI', '48901', 'US', now());
insert into shop_order_lines (tenant_id, order_id, product_id, product_name, variant_id, variant_label, personalization, qty, unit_cents, total_cents, position) values
  ($A, '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', 'a0000000-0000-4000-8000-0000000000d1', 'Club hoodie', 'a0000000-0000-4000-8000-00000000aa01', 'Size S, Color Black', 'Sam', 2, 3800, 7600, 0),
  ($A, '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', 'a0000000-0000-4000-8000-0000000000d1', 'Club hoodie', 'a0000000-0000-4000-8000-00000000aa02', 'Size XL, Color Black', null, 1, 4200, 4200, 1);
insert into shop_order_events (event_id, account_id, type) values ('evt_order1', 'acct_1TESTalpha', 'checkout.session.completed');
SQL
pass "the hoodie order: two lines, shipped, tax on"

refused "one order per session" "duplicate key" \
  "insert into shop_orders (tenant_id, checkout_session_id, account_id, fulfillment, subtotal_cents, total_cents, tax_choice, paid_at) values ($A, 'cs_test_a1', 'acct_1TESTalpha', 'pickup', 1, 1, 'off', now());"
refused "a live-mode order is refused" "livemode_check" \
  "insert into shop_orders (tenant_id, checkout_session_id, account_id, livemode, fulfillment, subtotal_cents, total_cents, tax_choice, paid_at) values ($A, 'cs_test_live1', 'acct_1TESTalpha', true, 'pickup', 1, 1, 'off', now());"
refused "a live session id is refused" "checkout_session_id_check" \
  "insert into shop_orders (tenant_id, checkout_session_id, account_id, fulfillment, subtotal_cents, total_cents, tax_choice, paid_at) values ($A, 'cs_live_x', 'acct_1TESTalpha', 'pickup', 1, 1, 'off', now());"
refused "the total adds up" "shop_orders_total" \
  "insert into shop_orders (tenant_id, checkout_session_id, account_id, fulfillment, shipping_cents, subtotal_cents, tax_cents, total_cents, tax_choice, paid_at) values ($A, 'cs_test_bad', 'acct_1TESTalpha', 'ship', 1, 1, 1, 4, 'off', now());"
refused "a pickup order carries no address" "address_only_when_shipped" \
  "insert into shop_orders (tenant_id, checkout_session_id, account_id, fulfillment, subtotal_cents, total_cents, tax_choice, address_line1, paid_at) values ($A, 'cs_test_p', 'acct_1TESTalpha', 'pickup', 1, 1, 'off', '1 Main', now());"
refused "a shipped order carries no pickup instructions" "pickup_only_when_picked_up" \
  "insert into shop_orders (tenant_id, checkout_session_id, account_id, fulfillment, subtotal_cents, total_cents, tax_choice, pickup_instructions, paid_at) values ($A, 'cs_test_s', 'acct_1TESTalpha', 'ship', 1, 1, 'off', 'x', now());"
refused "fulfilled needs fulfilled_at, and only on a shipped order" "status_times" \
  "update shop_orders set status = 'fulfilled' where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d';"
refused "a shipped order cannot be picked up" "status_times" \
  "update shop_orders set status = 'picked_up', picked_up_at = now() where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d';"
refused "a line cannot name another tenant's order" "violates foreign key" \
  "insert into shop_order_lines (tenant_id, order_id, product_name, qty, unit_cents, total_cents) values ($B, '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', 'x', 1, 1, 1);"
refused "a line names a product and a variant together or neither" "ids_together" \
  "insert into shop_order_lines (tenant_id, order_id, product_id, product_name, qty, unit_cents, total_cents) values ($A, '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', 'a0000000-0000-4000-8000-0000000000d1', 'x', 1, 1, 1);"
refused "a line cannot name another tenant's variant" "violates foreign key" \
  "insert into shop_order_lines (tenant_id, order_id, product_id, product_name, variant_id, qty, unit_cents, total_cents) values ($A, '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', 'b0000000-0000-4000-8000-0000000000d1', 'x', 'b0000000-0000-4000-8000-00000000bb01', 1, 1, 1);"
refused "a line's total is unit times quantity" "shop_order_lines_total" \
  "insert into shop_order_lines (tenant_id, order_id, product_name, qty, unit_cents, total_cents) values ($A, '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', 'x', 2, 100, 100);"
refused "an event id is applied once" "duplicate key" \
  "insert into shop_order_events (event_id, account_id, type) values ('evt_order1', 'acct_1TESTalpha', 'checkout.session.completed');"

# Stock: lowered once, floored, untracked left alone.
first="$("${PSQL[@]}" "${DB[@]}" -c "set role service_role; select shop_apply_order_stock('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', now());")"
second="$("${PSQL[@]}" "${DB[@]}" -c "set role service_role; select shop_apply_order_stock('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', now());")"
missing="$("${PSQL[@]}" "${DB[@]}" -c "set role service_role; select shop_apply_order_stock('00000000-0000-4000-8000-000000000000', now());")"
stock="$("${PSQL[@]}" "${DB[@]}" -c "select coalesce(stock_count::text, 'null') from shop_product_variants where id in ('a0000000-0000-4000-8000-00000000aa01', 'a0000000-0000-4000-8000-00000000aa02') order by id" | paste -sd,)"
stamped="$("${PSQL[@]}" "${DB[@]}" -c "select stock_applied_at is not null from shop_orders where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d'")"
if [ "$first" = "applied" ] && [ "$second" = "already" ] && [ "$missing" = "not_found" ] && [ "$stock" = "3,null" ] && [ "$stamped" = "t" ]; then
  pass "shop_apply_order_stock: applied once (5 to 3, untracked untouched), then already, not_found for a missing order"
else
  fail "stock function: $first/$second/$missing stock=$stock stamped=$stamped"
fi
# Floor at zero: a second order of six on the same variant.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into shop_orders (id, tenant_id, checkout_session_id, account_id, fulfillment, subtotal_cents, total_cents, tax_choice, pickup_instructions, paid_at)
  values ('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e', $A, 'cs_test_a2', 'acct_1TESTalpha', 'pickup', 22800, 22800, 'off', 'Side door.', now());
insert into shop_order_lines (tenant_id, order_id, product_id, product_name, variant_id, qty, unit_cents, total_cents)
  values ($A, '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e', 'a0000000-0000-4000-8000-0000000000d1', 'Club hoodie', 'a0000000-0000-4000-8000-00000000aa01', 6, 3800, 22800);
select shop_apply_order_stock('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e', now());
SQL
floor="$("${PSQL[@]}" "${DB[@]}" -c "select stock_count from shop_product_variants where id = 'a0000000-0000-4000-8000-00000000aa01'")"
if [ "$floor" = "0" ]; then pass "stock floors at zero"; else fail "stock went to $floor"; fi

# Marks and refund.
"${PSQL[@]}" "${DB[@]}" -c "set role service_role; update shop_orders set status = 'fulfilled', fulfilled_at = now() where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d';" >/dev/null && pass "a shipped order can be marked fulfilled"
"${PSQL[@]}" "${DB[@]}" -c "set role service_role; update shop_orders set status = 'picked_up', picked_up_at = now() where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e';" >/dev/null && pass "a pickup order can be marked picked up"
"${PSQL[@]}" "${DB[@]}" -c "set role service_role; update shop_orders set status = 'refunded', refunded_at = now(), refund_cents = total_cents where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d';" >/dev/null && pass "a refund can set refunded"
refused "refunded needs refunded_at" "status_times" "update shop_orders set status = 'refunded', refunded_at = null where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e';"

# A removed product leaves the line with its name and no ids.
"${PSQL[@]}" "${DB[@]}" -c "set role service_role; delete from shop_products where id = 'a0000000-0000-4000-8000-0000000000d1';" >/dev/null
left="$("${PSQL[@]}" "${DB[@]}" -c "select count(*) || ':' || count(product_id) || ':' || count(variant_id) || ':' || min(product_name) from shop_order_lines where order_id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d'")"
if [ "$left" = "2:0:0:Club hoodie" ]; then pass "a removed product leaves its order lines, named, with no ids"; else fail "product delete: $left"; fi


# Retention (ruling 2026-11-12, S1 and S2): the date, the earlier-only trigger, the scrub.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into shop_orders (id, tenant_id, checkout_session_id, account_id, fulfillment, subtotal_cents, total_cents, tax_choice, pickup_instructions, paid_at, buyer_purge_after)
  values ('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4f', $A, 'cs_test_a3', 'acct_1TESTalpha', 'pickup', 100, 100, 'off', 'Side door.', now() - interval '10 days', now() + interval '900 days');
SQL
purge="$("${PSQL[@]}" "${DB[@]}" -c "select (buyer_purge_after = paid_at + interval '365 days') from shop_orders where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4f'")"
if [ "$purge" = "t" ]; then pass "a new order's buyer_purge_after is paid_at plus 365 days, whatever the insert asked for"; else fail "buyer_purge_after at insert: $purge"; fi
closed="$("${PSQL[@]}" "${DB[@]}" -c "select (buyer_purge_after = picked_up_at + interval '180 days') from shop_orders where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e'")"
if [ "$closed" = "t" ]; then pass "marking picked up pulls buyer_purge_after to 180 days after the close"; else fail "buyer_purge_after after close: $closed"; fi
refused "buyer_purge_after cannot move later" "only move earlier" \
  "update shop_orders set buyer_purge_after = buyer_purge_after + interval '1 day' where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e';"
"${PSQL[@]}" "${DB[@]}" -c "set role service_role; update shop_orders set buyer_purge_after = now() - interval '1 day' where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4e';" >/dev/null && pass "buyer_purge_after can move earlier (an ended plan)"
refused "a scrubbed stamp needs the buyer fields null" "scrubbed_is_clean" \
  "set role service_role; update shop_orders set buyer_scrubbed_at = now() where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d';"
s1="$("${PSQL[@]}" "${DB[@]}" -c "set role service_role; select shop_scrub_order_buyer('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', now());")"
s2="$("${PSQL[@]}" "${DB[@]}" -c "set role service_role; select shop_scrub_order_buyer('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', now());")"
kept="$("${PSQL[@]}" "${DB[@]}" -c "select coalesce(buyer_name, '-') || '|' || coalesce(buyer_email, '-') || '|' || coalesce(address_line1, '-') || '|' || coalesce(address_city, '-') || '|' || coalesce(address_postal_code, '-') || '|' || coalesce(address_state, '-') || '|' || coalesce(address_country, '-') || '|' || total_cents || '|' || status || '|' || (buyer_scrubbed_at is not null) || '|' || (select count(*) filter (where personalization is not null) from shop_order_lines where order_id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d') from shop_orders where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d'")"
if [ "$s1" = "scrubbed" ] && [ "$s2" = "already" ] && [ "$kept" = "-|-|-|-|-|MI|US|13108|refunded|true|0" ]; then
  pass "shop_scrub_order_buyer: scrubbed once then already; name, email, address lines, city, postal code and personalization gone; state, country, total and status kept"
else
  fail "scrub: $s1/$s2 kept=$kept"
fi
refused "a scrub cannot be undone" "stays scrubbed" \
  "set role service_role; update shop_orders set buyer_scrubbed_at = null where id = '0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d';"

TABLES=(shop_settings shop_orders shop_order_lines shop_order_events)
for role in anon authenticated; do
  for t in "${TABLES[@]}"; do
    refused "$role cannot select $t" "permission denied" "set role $role; set request.jwt.claim.sub = '$USER_A'; select * from $t;"
  done
  refused "$role cannot run shop_apply_order_stock" "permission denied" "set role $role; select shop_apply_order_stock('0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d', now());"
done

for t in shop_settings shop_orders shop_order_lines; do
  out="$("${PSQL[@]}" "${DB[@]}" 2>&1 <<SQL || true
begin;
grant select, insert, update, delete on $t to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '$USER_A';
select count(*) || '/' || count(*) filter (where tenant_id = (select id from tenants where slug = 'alpha-apparel')) from $t;
rollback;
SQL
)"
  total="$(head -1 <<<"$out")"
  case "$t" in
    shop_settings) want="1/1" ;;
    shop_orders) want="3/3" ;;
    shop_order_lines) want="3/3" ;;
  esac
  a_only="$(cut -d/ -f2 <<<"$total")"
  seen="$(cut -d/ -f1 <<<"$total")"
  if [ "$seen" = "$a_only" ] && [ "$seen" = "$(cut -d/ -f2 <<<"$want")" ]; then pass "RLS: owner A sees only A's rows in $t ($seen)"; else fail "RLS on $t: got $out"; fi
done

# DOWN, from the file itself.
sed -n '/^-- DOWN (by hand)/,$ s/^--   //p' "$MIG/0066_shop_orders.sql" > "$WORK/down.sql"
echo "down script:"
sed 's/^/  /' "$WORK/down.sql"
"${PSQL[@]}" "${DB[@]}" -f "$WORK/down.sql" >/dev/null
dump > "$WORK/after.sql"
if diff -q "$WORK/before.sql" "$WORK/after.sql" >/dev/null; then
  pass "DOWN restores the schema exactly (pg_dump --schema-only identical)"
else
  fail "DOWN left a schema difference"
  diff "$WORK/before.sql" "$WORK/after.sql" | head -40
fi
"${PSQL[@]}" "${DB[@]}" -f "$MIG/0066_shop_orders.sql" >/dev/null && pass "0066 re-applies after DOWN"

echo
if [ "$fails" -eq 0 ]; then echo "ALL PASS"; else echo "$fails FAILED"; exit 1; fi
