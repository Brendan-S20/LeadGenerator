-- 0066: shop checkout settings and orders per tenant (issue #177, Shop 4 of 8, parent #173).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0055 and
-- 0056. SHOP_ENABLED stays unset (false) until all three are applied and a
-- test-mode order has run end to end.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. Brendan, 2026-11-10, relayed by Helm: "Let each shop choose Stripe
-- Tax" (2:37 PM), "$79 a month for the store add-on" (2:30 PM), "no sales
-- cut" (2:28 PM). Each shop records its own tax choice, explicitly, with who
-- made it and when; checkout does not open until it is recorded. Nothing here
-- holds a fee, a percentage or a share of a sale.
--
-- WHAT IT ADDS.
--
--   shop_settings      one row per tenant: tax_choice ('on', 'off', or null
--                      until the owner picks; no default), who chose and
--                      when; up to two flat-rate shipping options (label and
--                      cents, both or neither per slot); local pickup with
--                      the instructions the buyer is shown.
--   shop_orders        one row per paid Checkout Session on the tenant's
--                      connected Stripe account (direct charge, the business
--                      is merchant of record). The session id is unique, so
--                      a repeated webhook under a new event id records
--                      nothing twice. Amounts as Stripe charged them, the
--                      buyer's name and email, the shipping address only
--                      when shipping was chosen, the pickup instructions
--                      shown, the status, and the once-only stock mark.
--                      livemode is constrained false: test mode only in this
--                      phase (ADR-0051 decision 6).
--   shop_order_lines   what was bought, named as at checkout time, so the
--                      order reads the same after the product changes or
--                      goes. product_id and variant_id are set null together
--                      when the product is removed; the names stay.
--   shop_order_events  the id of every Connect webhook event applied to an
--                      order (checkout.session.completed, charge.refunded),
--                      so a replay changes nothing. The account events keep
--                      their own ledger in stripe_connect_events (0055).
--   shop_apply_order_stock(order, at)
--                      lowers every tracked variant's stock for the order's
--                      lines, floored at zero, and stamps stock_applied_at,
--                      in one statement under a row lock, so a repeated
--                      webhook finds it applied and changes nothing.
--   shop_scrub_order_buyer(order, at)
--                      the buyer-detail scrub (compliance ruling 2026-11-12,
--                      issue #177, S1): nulls the buyer's name, email,
--                      address name and lines, city and postal code, and
--                      every line's personalization, and stamps
--                      buyer_scrubbed_at. Keeps the state and country, the
--                      amounts, status, times, product names, option labels,
--                      the pickup instructions and the Stripe ids: the
--                      owner's own bookkeeping.
--
-- RETENTION (S1, S2). buyer_purge_after is the earliest of paid_at plus 365
-- days, 180 days after the order closes (the first of fulfilled_at,
-- picked_up_at or refunded_at), and 30 days after the business's plan ends.
-- The trigger sets it at insert and moves it earlier when a close time is
-- set, and refuses any move later. The daily cron (/api/cron/shop-buyer-scrub)
-- scrubs every row at or past it and pulls it earlier for ended plans.
--
-- RULES HELD HERE, beside the application's (src/lib/providers/db/shop-orders.ts).
--
--   - Every row names its tenant; order lines reference their order with a
--     composite key that carries tenant_id, and a line's variant with the
--     0056 composite key, so a line can never name another tenant's order
--     or variant.
--   - A tax choice is 'on' or 'off', never anything else, and chosen_by and
--     chosen_at are set exactly when it is.
--   - A shipping slot carries a label and a price together or not at all.
--   - Amounts are whole cents, non-negative, under 100,000,000, and the
--     total is the subtotal plus shipping plus tax.
--   - Status moves paid -> fulfilled (shipped orders), paid -> picked_up
--     (pickup orders), or to refunded from any of them; the matching time
--     column is set with it.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0056. Application access goes
-- through the service-role db provider, every method keyed by tenant slug
-- (ADR-0017); the two webhook writes are keyed by the connected account and
-- the Stripe object the signed event names. No public, anon or authenticated
-- table access. The function runs as definer with an empty search_path and
-- is executable by service_role only (the 0046 pattern).
--
-- NUMBERING. First drafted as 0061. Renumbered to 0066 on 2026-11-13 at
-- CustomerReady Product's direction: 0062 and 0064 were applied in production
-- while this PR was open, 0063 (#192) keeps its slot, and 0065 is spoken for.
-- Open PR #189 holds 0060. Renumber at merge if another lands first.
--
-- MIRROR RELATIONSHIP. Table names, column names and the limits are kept in
-- step with src/lib/providers/db/shop-orders.ts and shop-orders-postgres.ts,
-- and shop-orders-migration.test.ts checks this file against them.
--
-- Precondition: tenants, shop_products, shop_product_variants and
-- stripe_connect_accounts exist; no shop_settings or shop_order table does.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.shop_products') is null
     or to_regclass('public.shop_product_variants') is null or to_regclass('public.stripe_connect_accounts') is null then
    raise exception '0066: tenants, shop catalog (0056) or stripe_connect_accounts (0055) not found';
  end if;
  if to_regclass('public.shop_settings') is not null or to_regclass('public.shop_orders') is not null
     or to_regclass('public.shop_order_lines') is not null or to_regclass('public.shop_order_events') is not null then
    raise exception '0066: a shop settings or order table already exists';
  end if;
end $$;

create table shop_settings (
  tenant_id             uuid primary key references tenants (id) on delete cascade,
  tax_choice            text check (tax_choice is null or tax_choice in ('on', 'off')),
  tax_chosen_by         text check (tax_chosen_by is null or length(btrim(tax_chosen_by)) between 1 and 128),
  tax_chosen_at         timestamptz,
  shipping_1_label      text check (shipping_1_label is null or (length(btrim(shipping_1_label)) between 1 and 60 and shipping_1_label !~ '[\r\n]')),
  shipping_1_cents      integer check (shipping_1_cents is null or shipping_1_cents between 0 and 50000),
  shipping_2_label      text check (shipping_2_label is null or (length(btrim(shipping_2_label)) between 1 and 60 and shipping_2_label !~ '[\r\n]')),
  shipping_2_cents      integer check (shipping_2_cents is null or shipping_2_cents between 0 and 50000),
  pickup_enabled        boolean not null default false,
  pickup_instructions   text check (pickup_instructions is null or length(pickup_instructions) between 1 and 500),
  updated_by            text not null check (length(btrim(updated_by)) between 1 and 128),
  updated_at            timestamptz not null default now(),
  constraint shop_settings_tax_recorded check (
    (tax_choice is null) = (tax_chosen_by is null) and (tax_choice is null) = (tax_chosen_at is null)
  ),
  constraint shop_settings_shipping_1_pair check ((shipping_1_label is null) = (shipping_1_cents is null)),
  constraint shop_settings_shipping_2_pair check ((shipping_2_label is null) = (shipping_2_cents is null)),
  constraint shop_settings_shipping_order check (shipping_2_label is null or shipping_1_label is not null),
  constraint shop_settings_pickup_pair check (pickup_enabled = (pickup_instructions is not null))
);

comment on table shop_settings is
  'Issue #177: the shop''s Stripe Tax choice (explicit, no default), flat-rate shipping and local pickup. Service role only.';

create table shop_orders (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references tenants (id) on delete cascade,
  checkout_session_id  text not null unique check (checkout_session_id ~ '^cs_test_[A-Za-z0-9_]{1,200}$'),
  payment_intent_id    text check (payment_intent_id is null or payment_intent_id ~ '^pi_[A-Za-z0-9_]{1,200}$'),
  account_id           text not null check (account_id ~ '^acct_[A-Za-z0-9]{1,255}$'),
  livemode             boolean not null default false check (livemode = false),
  status               text not null default 'paid' check (status in ('paid', 'fulfilled', 'picked_up', 'refunded')),
  fulfillment          text not null check (fulfillment in ('ship', 'pickup')),
  shipping_label       text check (shipping_label is null or (length(btrim(shipping_label)) between 1 and 60 and shipping_label !~ '[\r\n]')),
  shipping_cents       integer not null default 0 check (shipping_cents between 0 and 100000000),
  subtotal_cents       integer not null check (subtotal_cents between 0 and 100000000),
  tax_cents            integer not null default 0 check (tax_cents between 0 and 100000000),
  total_cents          integer not null check (total_cents between 0 and 100000000),
  currency             text not null default 'usd' check (currency = 'usd'),
  tax_choice           text not null check (tax_choice in ('on', 'off')),
  buyer_name           text check (buyer_name is null or length(buyer_name) <= 200),
  buyer_email          text check (buyer_email is null or length(buyer_email) <= 254),
  address_name         text check (address_name is null or length(address_name) <= 200),
  address_line1        text check (address_line1 is null or length(address_line1) <= 200),
  address_line2        text check (address_line2 is null or length(address_line2) <= 200),
  address_city         text check (address_city is null or length(address_city) <= 200),
  address_state        text check (address_state is null or length(address_state) <= 200),
  address_postal_code  text check (address_postal_code is null or length(address_postal_code) <= 200),
  address_country      text check (address_country is null or length(address_country) <= 200),
  pickup_instructions  text check (pickup_instructions is null or length(pickup_instructions) between 1 and 500),
  paid_at              timestamptz not null,
  fulfilled_at         timestamptz,
  picked_up_at         timestamptz,
  refunded_at          timestamptz,
  refund_cents         integer not null default 0 check (refund_cents between 0 and 100000000),
  owner_notified_at    timestamptz,
  notify_attempts      integer not null default 0 check (notify_attempts >= 0),
  stock_applied_at     timestamptz,
  -- The buyer-detail retention date (S1) and the scrub stamp. Set by the
  -- trigger below; a write may only move the date earlier.
  buyer_purge_after    timestamptz not null default now() + interval '365 days',
  buyer_scrubbed_at    timestamptz,
  created_at           timestamptz not null default now(),
  constraint shop_orders_tenant_id_key unique (tenant_id, id),
  constraint shop_orders_total check (total_cents = subtotal_cents + shipping_cents + tax_cents),
  constraint shop_orders_shipping_label_only_when_shipped check (fulfillment = 'ship' or shipping_label is null),
  constraint shop_orders_address_only_when_shipped check (fulfillment = 'ship' or address_line1 is null),
  constraint shop_orders_pickup_only_when_picked_up check (fulfillment = 'pickup' or pickup_instructions is null),
  constraint shop_orders_buyer_purge_ceiling check (buyer_purge_after <= paid_at + interval '365 days'),
  constraint shop_orders_scrubbed_is_clean check (
    buyer_scrubbed_at is null
    or (buyer_name is null and buyer_email is null and address_name is null and address_line1 is null
        and address_line2 is null and address_city is null and address_postal_code is null)
  ),
  constraint shop_orders_status_times check (
    (status <> 'fulfilled' or fulfilled_at is not null)
    and (status <> 'picked_up' or picked_up_at is not null)
    and (status <> 'refunded' or refunded_at is not null)
    and (fulfilled_at is null or fulfillment = 'ship')
    and (picked_up_at is null or fulfillment = 'pickup')
  )
);

create index shop_orders_tenant_paid_idx on shop_orders (tenant_id, paid_at desc);
create index shop_orders_buyer_purge_idx on shop_orders (buyer_purge_after) where buyer_scrubbed_at is null;
create index shop_orders_payment_idx on shop_orders (account_id, payment_intent_id);

comment on table shop_orders is
  'Issue #177: one paid Checkout Session on the tenant''s connected account. Test mode only (livemode = false). Service role only.';

-- 0056 declares (tenant_id, product_id, id) nowhere as a key; the line's
-- variant reference below needs one, so a line can never name a variant of
-- another product or tenant.
alter table shop_product_variants add constraint shop_product_variants_tenant_product_id_key unique (tenant_id, product_id, id);

create table shop_order_lines (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null,
  order_id         uuid not null,
  product_id       uuid,
  product_name     text not null check (length(btrim(product_name)) between 1 and 120),
  variant_id       uuid,
  variant_label    text not null default '' check (length(variant_label) <= 100),
  personalization  text check (personalization is null or length(personalization) between 1 and 100),
  qty              integer not null check (qty between 1 and 20),
  unit_cents       integer not null check (unit_cents between 0 and 10000000),
  total_cents      integer not null check (total_cents between 0 and 100000000),
  position         integer not null default 0 check (position >= 0),
  constraint shop_order_lines_order_fk foreign key (tenant_id, order_id)
    references shop_orders (tenant_id, id) on delete cascade,
  -- One key for the product and the variant together: a removed product
  -- cascades to its variants, and that clears both ids on the line at once,
  -- so neither can dangle. A line names a product and a variant, or neither.
  constraint shop_order_lines_variant_fk foreign key (tenant_id, product_id, variant_id)
    references shop_product_variants (tenant_id, product_id, id) on delete set null (product_id, variant_id),
  constraint shop_order_lines_ids_together check ((product_id is null) = (variant_id is null)),
  constraint shop_order_lines_total check (total_cents = unit_cents * qty)
);

create index shop_order_lines_order_idx on shop_order_lines (order_id, position);

comment on table shop_order_lines is
  'Issue #177: what was bought, named as at checkout time. The names stay when the product goes.';

create table shop_order_events (
  event_id    text primary key check (event_id ~ '^evt_[A-Za-z0-9_]{1,200}$'),
  account_id  text not null check (account_id ~ '^acct_[A-Za-z0-9]{1,255}$'),
  type        text not null check (type in ('checkout.session.completed', 'charge.refunded')),
  received_at timestamptz not null default now()
);

create index shop_order_events_account_idx on shop_order_events (account_id, received_at desc);

comment on table shop_order_events is
  'Issue #177: Connect webhook event ids already applied to an order, so a replay changes nothing. Service role only.';

create function shop_apply_order_stock(p_order uuid, p_at timestamptz) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.shop_orders%rowtype;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if not found then
    return 'not_found';
  end if;
  if o.stock_applied_at is not null then
    return 'already';
  end if;
  update public.shop_product_variants v
     set stock_count = greatest(v.stock_count - l.qty, 0), updated_at = p_at
    from public.shop_order_lines l
   where l.order_id = p_order
     and l.tenant_id = o.tenant_id
     and l.variant_id = v.id
     and v.tenant_id = o.tenant_id
     and v.stock_count is not null;
  update public.shop_orders set stock_applied_at = p_at where id = p_order;
  return 'applied';
end $$;

comment on function shop_apply_order_stock(uuid, timestamptz) is
  'Issue #177: lower tracked stock for a paid order once, floored at zero. Service role only.';

-- S1 and S2: the retention date is the earliest of paid_at plus 365 days and
-- 180 days after the order closes; it never moves later, and nothing may
-- unscrub a row.
create function shop_orders_buyer_purge_guard() returns trigger
language plpgsql
set search_path = public
as $$
declare
  closed_at timestamptz;
  ceiling_at timestamptz;
begin
  closed_at := least(new.fulfilled_at, new.picked_up_at, new.refunded_at);
  ceiling_at := new.paid_at + interval '365 days';
  if closed_at is not null then
    ceiling_at := least(ceiling_at, closed_at + interval '180 days');
  end if;
  if tg_op = 'INSERT' then
    new.buyer_purge_after := least(coalesce(new.buyer_purge_after, ceiling_at), ceiling_at);
    return new;
  end if;
  if new.buyer_purge_after > old.buyer_purge_after then
    raise exception '0066: buyer_purge_after may only move earlier';
  end if;
  new.buyer_purge_after := least(new.buyer_purge_after, ceiling_at);
  if old.buyer_scrubbed_at is not null and new.buyer_scrubbed_at is distinct from old.buyer_scrubbed_at then
    raise exception '0066: a scrubbed order stays scrubbed';
  end if;
  return new;
end $$;

create trigger shop_orders_buyer_purge_guard before insert or update on shop_orders
  for each row execute function shop_orders_buyer_purge_guard();

create function shop_scrub_order_buyer(p_order uuid, p_at timestamptz) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.shop_orders%rowtype;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if not found then
    return 'not_found';
  end if;
  if o.buyer_scrubbed_at is not null then
    return 'already';
  end if;
  update public.shop_order_lines set personalization = null where order_id = p_order and tenant_id = o.tenant_id;
  update public.shop_orders
     set buyer_name = null, buyer_email = null, address_name = null, address_line1 = null, address_line2 = null,
         address_city = null, address_postal_code = null, buyer_scrubbed_at = p_at
   where id = p_order;
  return 'scrubbed';
end $$;

comment on function shop_scrub_order_buyer(uuid, timestamptz) is
  'Issue #177, ruling 2026-11-12 S1: remove the buyer''s details from one order once; the bookkeeping stays. Service role only.';

-- -------------------------------------------------------------------- access

alter table shop_settings enable row level security;
alter table shop_orders enable row level security;
alter table shop_order_lines enable row level security;
alter table shop_order_events enable row level security;

create policy shop_settings_tenant_scoped on shop_settings for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy shop_orders_tenant_scoped on shop_orders for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy shop_order_lines_tenant_scoped on shop_order_lines for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table shop_settings, shop_orders, shop_order_lines, shop_order_events
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table shop_settings, shop_orders, shop_order_lines to service_role;
grant select, insert on table shop_order_events to service_role;
revoke all on function shop_apply_order_stock(uuid, timestamptz) from public, anon, authenticated;
grant execute on function shop_apply_order_stock(uuid, timestamptz) to service_role;
revoke all on function shop_scrub_order_buyer(uuid, timestamptz) from public, anon, authenticated;
grant execute on function shop_scrub_order_buyer(uuid, timestamptz) to service_role;
revoke all on function shop_orders_buyer_purge_guard() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['shop_settings', 'shop_orders', 'shop_order_lines', 'shop_order_events'] loop
    if has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      raise exception '0066: % is readable by a client role', t;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.shop_apply_order_stock(uuid, timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.shop_apply_order_stock(uuid, timestamptz)', 'EXECUTE') then
    raise exception '0066: shop_apply_order_stock is executable by a client role';
  end if;
  if has_function_privilege('anon', 'public.shop_scrub_order_buyer(uuid, timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.shop_scrub_order_buyer(uuid, timestamptz)', 'EXECUTE') then
    raise exception '0066: shop_scrub_order_buyer is executable by a client role';
  end if;
end $$;

-- DOWN (by hand). Every table and the function are new, and the one added
-- constraint on shop_product_variants is dropped, so the schema is restored
-- exactly. Each line below starting "--   " is one line of the down script;
-- shop-orders-migration.test.ts and scripts/shop-orders-scratch-proof.sh
-- extract and run it.
--   drop function if exists public.shop_scrub_order_buyer(uuid, timestamptz);
--   drop function if exists public.shop_apply_order_stock(uuid, timestamptz);
--   drop table if exists public.shop_order_events;
--   drop table if exists public.shop_order_lines;
--   drop table if exists public.shop_orders;
--   drop table if exists public.shop_settings;
--   drop function if exists public.shop_orders_buyer_purge_guard();
--   alter table public.shop_product_variants drop constraint if exists shop_product_variants_tenant_product_id_key;
