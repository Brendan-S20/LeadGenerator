-- 0056: the shop's product catalog per tenant (issue #175, Shop 2 of 8, parent #173).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0055
-- (issue #174). SHOP_ENABLED stays unset (false) until both are applied.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   shop_categories       the owner's own groupings ("Hoodies", "Hats"), in
--                         the order the owner set.
--   shop_products         one row per product: name, description, base price
--                         in cents (USD), hidden, sold out, display position,
--                         an optional personalization field (the label the
--                         buyer sees and a max length, both or neither), and
--                         who wrote the copy (owner or model). Model-written
--                         copy passes the claims and banned-phrase check
--                         before any write (src/lib/pipeline/product-copy.ts);
--                         owner-typed copy is the owner's.
--   shop_product_options  the option values a product offers, by kind: size
--                         or color, each in the owner's order.
--   shop_product_variants one row per size and color combination: an optional
--                         price override in cents, an optional stock count, an
--                         optional SKU (unique per tenant), and a sold out
--                         flag. A null stock count means stock is not tracked.
--                         Nothing in this phase lowers a stock count: that is
--                         the paid-order webhook in #177, with no hold at
--                         checkout.
--   shop_product_photos   the tenant's own approved owner photos (ADR-0019)
--                         attached to a product, in order. The photo pipeline
--                         is unchanged: a product photo is a media row the
--                         owner sent through the photo link and the operator
--                         approved. Removing one deletes the link row only.
--
-- RULES HELD HERE, beside the application's (src/lib/providers/db/shop-catalog.ts).
--
--   - Every child row names its tenant, and every reference between these
--     tables is a composite foreign key that includes tenant_id, so a row can
--     never point at another tenant's category, product, option or variant.
--   - A variant's size must be a size option and its color a color option of
--     the same product: the foreign key carries a constant kind column.
--   - One variant per size and color combination (nulls not distinct).
--   - A photo is this tenant's owner upload (the guard trigger), sits on a
--     product once, and a product holds at most 8.
--   - Prices are whole cents from 0 to 10,000,000 ($100,000); a stock count is
--     0 to 100,000 or null.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0041. Application access goes
-- through the service-role db provider, every method keyed by tenant slug
-- (ADR-0017), and owner writes go through server actions. No public, anon or
-- authenticated table access; service_role may select, insert, update and
-- delete.
--
-- NUMBERING. On origin/main 2026-11-10 the last migration is 0054. 0055 is
-- Stripe Connect (#174, PR #182, also unapplied). 0052 is left alone: open PR
-- #157 holds that number. Renumber at merge if another lands first.
--
-- MIRROR RELATIONSHIP. Table names, column names and the limits are kept in
-- step with src/lib/providers/db/shop-catalog.ts and shop-catalog-postgres.ts,
-- and shop-catalog-migration.test.ts checks this file against them.
--
-- Precondition: tenants and media exist; no shop_ catalog table does.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.media') is null then
    raise exception '0056: tenants or media not found';
  end if;
  if to_regclass('public.shop_categories') is not null or to_regclass('public.shop_products') is not null
     or to_regclass('public.shop_product_options') is not null or to_regclass('public.shop_product_variants') is not null
     or to_regclass('public.shop_product_photos') is not null then
    raise exception '0056: a shop catalog table already exists';
  end if;
end $$;

create table shop_categories (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 60 and name !~ '[\r\n]'),
  position    integer not null default 0 check (position >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint shop_categories_tenant_id_key unique (tenant_id, id)
);

create unique index shop_categories_name_once on shop_categories (tenant_id, lower(btrim(name)));

comment on table shop_categories is
  'Issue #175: the owner''s product groupings, in the owner''s order.';

create table shop_products (
  id                         uuid primary key default gen_random_uuid(),
  tenant_id                  uuid not null references tenants (id) on delete cascade,
  category_id                uuid,
  name                       text not null check (length(btrim(name)) between 1 and 120 and name !~ '[\r\n]'),
  description                text not null default '' check (length(description) <= 2000),
  copy_source                text not null default 'owner' check (copy_source in ('owner', 'model')),
  base_price_cents           integer not null check (base_price_cents between 0 and 10000000),
  hidden                     boolean not null default false,
  sold_out                   boolean not null default false,
  position                   integer not null default 0 check (position >= 0),
  personalization_label      text check (personalization_label is null or (length(btrim(personalization_label)) between 1 and 60 and personalization_label !~ '[\r\n]')),
  personalization_max_length integer check (personalization_max_length is null or personalization_max_length between 1 and 100),
  updated_by                 text not null check (length(btrim(updated_by)) between 1 and 128),
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  constraint shop_products_tenant_id_key unique (tenant_id, id),
  constraint shop_products_category_fk foreign key (tenant_id, category_id)
    references shop_categories (tenant_id, id) on delete set null (category_id),
  constraint shop_products_personalization_pair check (
    (personalization_label is null) = (personalization_max_length is null)
  )
);

create index shop_products_order_idx on shop_products (tenant_id, position, created_at, id);

comment on table shop_products is
  'Issue #175: one product in a tenant''s shop. Owner-typed copy is the owner''s; model copy is checked before write.';

create table shop_product_options (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  product_id  uuid not null,
  kind        text not null check (kind in ('size', 'color')),
  value       text not null check (length(btrim(value)) between 1 and 40 and value !~ '[\r\n|]'),
  position    integer not null default 0 check (position >= 0),
  constraint shop_product_options_product_fk foreign key (tenant_id, product_id)
    references shop_products (tenant_id, id) on delete cascade,
  constraint shop_product_options_kind_key unique (tenant_id, product_id, kind, id)
);

create unique index shop_product_options_value_once on shop_product_options (product_id, kind, lower(btrim(value)));

comment on table shop_product_options is
  'Issue #175: the size and color values a product offers, in the owner''s order.';

create table shop_product_variants (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null,
  product_id       uuid not null,
  size_option_id   uuid,
  color_option_id  uuid,
  -- Constant columns, so the option foreign keys below can only match an
  -- option of the right kind.
  size_kind        text not null generated always as ('size') stored,
  color_kind       text not null generated always as ('color') stored,
  price_cents      integer check (price_cents is null or price_cents between 0 and 10000000),
  stock_count      integer check (stock_count is null or stock_count between 0 and 100000),
  sku              text check (sku is null or sku ~ '^[A-Za-z0-9._-]{1,64}$'),
  sold_out         boolean not null default false,
  updated_at       timestamptz not null default now(),
  constraint shop_product_variants_product_fk foreign key (tenant_id, product_id)
    references shop_products (tenant_id, id) on delete cascade,
  constraint shop_product_variants_size_fk foreign key (tenant_id, product_id, size_kind, size_option_id)
    references shop_product_options (tenant_id, product_id, kind, id) on delete cascade,
  constraint shop_product_variants_color_fk foreign key (tenant_id, product_id, color_kind, color_option_id)
    references shop_product_options (tenant_id, product_id, kind, id) on delete cascade,
  constraint shop_product_variants_combination_once unique nulls not distinct (product_id, size_option_id, color_option_id)
);

create unique index shop_product_variants_sku_once on shop_product_variants (tenant_id, sku) where sku is not null;

comment on table shop_product_variants is
  'Issue #175: one size and color combination of a product. Stock is recorded here and lowered only by the paid-order webhook (#177).';

create table shop_product_photos (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  product_id  uuid not null,
  media_id    uuid not null references media (id) on delete cascade,
  position    integer not null default 0 check (position >= 0),
  constraint shop_product_photos_product_fk foreign key (tenant_id, product_id)
    references shop_products (tenant_id, id) on delete cascade,
  constraint shop_product_photos_once unique (product_id, media_id)
);

create index shop_product_photos_order_idx on shop_product_photos (product_id, position);

comment on table shop_product_photos is
  'Issue #175: the tenant''s own approved owner photos (ADR-0019) shown on a product, in order.';

create function shop_product_photos_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.tenant_id <> old.tenant_id or new.product_id <> old.product_id or new.media_id <> old.media_id then
      raise exception '0056: only position may change on a product photo';
    end if;
    return new;
  end if;
  if not exists (select 1 from media m where m.id = new.media_id and m.tenant_id = new.tenant_id and m.license = 'owner_upload') then
    raise exception '0056: a product photo must be this tenant''s owner upload';
  end if;
  if (select count(*) from shop_product_photos p where p.product_id = new.product_id) >= 8 then
    raise exception '0056: at most 8 photos per product';
  end if;
  return new;
end $$;

create trigger shop_product_photos_guard before insert or update on shop_product_photos
  for each row execute function shop_product_photos_guard();

-- -------------------------------------------------------------------- access

alter table shop_categories enable row level security;
alter table shop_products enable row level security;
alter table shop_product_options enable row level security;
alter table shop_product_variants enable row level security;
alter table shop_product_photos enable row level security;

create policy shop_categories_tenant_scoped on shop_categories for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy shop_products_tenant_scoped on shop_products for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy shop_product_options_tenant_scoped on shop_product_options for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy shop_product_variants_tenant_scoped on shop_product_variants for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy shop_product_photos_tenant_scoped on shop_product_photos for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table shop_categories, shop_products, shop_product_options, shop_product_variants, shop_product_photos
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table shop_categories, shop_products, shop_product_options, shop_product_variants, shop_product_photos
  to service_role;
revoke all on function shop_product_photos_guard() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['shop_categories', 'shop_products', 'shop_product_options', 'shop_product_variants', 'shop_product_photos'] loop
    if has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      raise exception '0056: % is readable by a client role', t;
    end if;
  end loop;
end $$;

-- DOWN (by hand). Every table and the function are new, so dropping them
-- restores the schema exactly. Each line below starting "--   " is one line of
-- the down script; shop-catalog-migration.test.ts and
-- scripts/shop-catalog-scratch-proof.sh extract and run it.
--   drop table if exists public.shop_product_photos;
--   drop table if exists public.shop_product_variants;
--   drop table if exists public.shop_product_options;
--   drop table if exists public.shop_products;
--   drop table if exists public.shop_categories;
--   drop function if exists public.shop_product_photos_guard();
