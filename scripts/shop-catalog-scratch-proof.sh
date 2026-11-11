#!/usr/bin/env bash
# Migration 0056 (issue #175) on a throwaway local Postgres 16 cluster, with
# psql only. Never a hosted database: the cluster is made here in a temp
# directory on a Unix socket with no TCP listener, and deleted at exit.
#
# What it proves:
#   1. 0001 to 0055 apply, then 0056 applies on top.
#   2. Tenant isolation on every new table: anon and authenticated are refused
#      outright, and even with a grant added inside a rolled-back transaction,
#      RLS shows an owner only their own tenant's rows.
#   3. The cross-tenant and shape rules: another tenant's category, a size
#      option used as a color, another tenant's photo, a stock photo, a ninth
#      photo, a repeated size and color combination, a repeated SKU.
#   4. The hoodie: 4 sizes by 3 colors, one size priced higher, stock on two
#      variants.
#   5. The DOWN block, extracted from the file, restores the schema exactly
#      (pg_dump --schema-only before 0056 and after DOWN are identical).
#
#   bash scripts/shop-catalog-scratch-proof.sh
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
PORT=55432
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
"${PSQL[@]}" -d postgres -c "create database scratch_shop" >/dev/null
DB=(-d scratch_shop)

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
  [ "$name" \< "0056_" ] || continue
  "${PSQL[@]}" "${DB[@]}" -f "$f" >/dev/null
done
echo "applied 0001 to 0055"

dump() { as_pg "$PGBIN/pg_dump" -h "$SOCK" -p "$PORT" -U postgres --schema-only --no-owner scratch_shop | grep -Ev '^\\(un)?restrict '; }
dump > "$WORK/before.sql"

"${PSQL[@]}" "${DB[@]}" -f "$MIG/0056_shop_catalog.sql" >/dev/null
echo "applied 0056"

fails=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }

# Expect SQL to be refused with a message matching a pattern.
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
-- Seed photos only. A real owner upload needs a live photo link, its consent
-- grant and an operator account (0012's guard and foreign keys); that pipeline
-- is proven in its own suites and is not what this script tests. So the seed
-- rows go in with triggers off (which also skips their foreign keys), naming
-- placeholder link and grant ids, in this throwaway cluster only. Every CHECK
-- on media still holds, and every insert below this block runs with triggers on.
set session_replication_role = replica;
create temporary table seed_media (id uuid, slug text, n int);
insert into seed_media
  select ('aaaaaaaa-0000-4000-8000-00000000000' || i)::uuid, 'alpha-apparel', i from generate_series(1, 9) as i
  union all select 'bbbbbbbb-0000-4000-8000-000000000001', 'bravo-apparel', 1;
insert into media (id, tenant_id, storage_path, alt_text, license, exif_stripped, slot, width, height, bytes, content_sha256,
                   photo_request_id, consent_grant_id, review_status, reviewed_at, reviewed_by)
  select m.id, t.id, 'owner-photos/' || t.id || '/' || m.id || '/master.jpg', 'Product photo', 'owner_upload', true, 'product',
         1200, 1200, 1000, encode(sha256(m.id::text::bytea), 'hex'),
         gen_random_uuid(), gen_random_uuid(), 'approved', now(), 'scratch'
  from seed_media m join tenants t on t.slug = m.slug;
insert into media (id, tenant_id, storage_path, alt_text, license)
  select 'aaaaaaaa-0000-4000-8000-0000000000e1', id, 'generated/x.png', 'A pattern', 'generated' from tenants where slug = 'alpha-apparel';
reset session_replication_role;
SQL

# The hoodie, written as the service role (the application's only path).
"${PSQL[@]}" "${DB[@]}" >/dev/null <<'SQL'
set role service_role;
insert into shop_categories (id, tenant_id, name)
  select 'a0000000-0000-4000-8000-0000000000c1', id, 'Hoodies' from tenants where slug = 'alpha-apparel';
insert into shop_categories (id, tenant_id, name)
  select 'b0000000-0000-4000-8000-0000000000c1', id, 'Hats' from tenants where slug = 'bravo-apparel';
insert into shop_products (id, tenant_id, category_id, name, base_price_cents, personalization_label, personalization_max_length, updated_by)
  select 'a0000000-0000-4000-8000-0000000000d1', id, 'a0000000-0000-4000-8000-0000000000c1', 'Club hoodie', 3800, 'Name to embroider', 12, 'owner'
  from tenants where slug = 'alpha-apparel';
insert into shop_products (id, tenant_id, category_id, name, base_price_cents, updated_by)
  select 'b0000000-0000-4000-8000-0000000000d1', id, 'b0000000-0000-4000-8000-0000000000c1', 'Trucker hat', 2200, 'owner'
  from tenants where slug = 'bravo-apparel';
insert into shop_product_options (tenant_id, product_id, kind, value, position)
  select t.id, 'a0000000-0000-4000-8000-0000000000d1', v.kind, v.value, v.pos
  from tenants t, (values ('size','S',0),('size','M',1),('size','L',2),('size','XL',3),('color','Black',0),('color','Heather Gray',1),('color','Navy',2)) as v(kind, value, pos)
  where t.slug = 'alpha-apparel';
insert into shop_product_options (tenant_id, product_id, kind, value)
  select id, 'b0000000-0000-4000-8000-0000000000d1', 'color', 'Tan' from tenants where slug = 'bravo-apparel';
insert into shop_product_variants (tenant_id, product_id, size_option_id, color_option_id, price_cents, stock_count)
  select s.tenant_id, s.product_id, s.id, c.id,
         case when s.value = 'XL' then 4200 end,
         case when s.value = 'S' and c.value = 'Black' then 5 when s.value = 'M' and c.value = 'Navy' then 0 end
  from shop_product_options s join shop_product_options c on c.product_id = s.product_id and c.kind = 'color'
  where s.kind = 'size' and s.product_id = 'a0000000-0000-4000-8000-0000000000d1';
insert into shop_product_variants (tenant_id, product_id, color_option_id, sku)
  select tenant_id, product_id, id, 'HAT-TAN' from shop_product_options where product_id = 'b0000000-0000-4000-8000-0000000000d1';
insert into shop_product_photos (tenant_id, product_id, media_id)
  select id, 'a0000000-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-000000000001' from tenants where slug = 'alpha-apparel';
insert into shop_product_photos (tenant_id, product_id, media_id)
  select id, 'b0000000-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-4000-8000-000000000001' from tenants where slug = 'bravo-apparel';
SQL

hoodie="$("${PSQL[@]}" "${DB[@]}" -c "
  select count(*) || ' variants, ' ||
         count(*) filter (where v.price_cents = 4200) || ' at 4200, ' ||
         count(*) filter (where v.price_cents is null) || ' at base, ' ||
         count(*) filter (where v.stock_count is not null) || ' with stock'
  from shop_product_variants v where v.product_id = 'a0000000-0000-4000-8000-0000000000d1'")"
if [ "$hoodie" = "12 variants, 3 at 4200, 9 at base, 2 with stock" ]; then pass "hoodie: $hoodie"; else fail "hoodie: $hoodie"; fi

TABLES=(shop_categories shop_products shop_product_options shop_product_variants shop_product_photos)
for role in anon authenticated; do
  for t in "${TABLES[@]}"; do
    refused "$role cannot select $t" "permission denied" "set role $role; set request.jwt.claim.sub = '$USER_A'; select * from $t;"
  done
  refused "$role cannot insert a product" "permission denied" \
    "set role $role; set request.jwt.claim.sub = '$USER_A'; insert into shop_products (tenant_id, name, base_price_cents, updated_by) select id, 'x', 1, 'x' from tenants limit 1;"
done

# With a grant added inside a rolled-back transaction, RLS alone keeps tenant A
# to its own rows on every table, and refuses a write into tenant B.
for t in "${TABLES[@]}"; do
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
    shop_product_variants) want="13/12" ;;
    shop_product_options) want="8/7" ;;
    *) want="1/1" ;;
  esac
  # A sees only its rows: count equals its own count, and neither number includes B.
  a_only="$(cut -d/ -f2 <<<"$total")"
  seen="$(cut -d/ -f1 <<<"$total")"
  if [ "$seen" = "$a_only" ] && [ "$seen" = "$(cut -d/ -f2 <<<"$want")" ]; then pass "RLS: owner A sees only A's rows in $t ($seen)"; else fail "RLS on $t: got $out"; fi
done

out="$("${PSQL[@]}" "${DB[@]}" 2>&1 <<SQL || true
begin;
grant insert on shop_categories to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '$USER_A';
insert into shop_categories (tenant_id, name) values ((select id from tenants where slug = 'bravo-apparel'), 'Planted');
rollback;
SQL
)"
if grep -Eq "row-level security|null value" <<<"$out"; then pass "RLS: owner A cannot write a category into tenant B"; else fail "RLS write: $out"; fi

A="(select id from tenants where slug = 'alpha-apparel')"
refused "a product cannot name another tenant's category" "violates foreign key" \
  "insert into shop_products (tenant_id, category_id, name, base_price_cents, updated_by) values ($A, 'b0000000-0000-4000-8000-0000000000c1', 'x', 1, 'x');"
refused "an option cannot hang off another tenant's product" "violates foreign key" \
  "insert into shop_product_options (tenant_id, product_id, kind, value) values ($A, 'b0000000-0000-4000-8000-0000000000d1', 'size', 'S');"
refused "a color option cannot be used as a size" "violates foreign key" \
  "insert into shop_product_variants (tenant_id, product_id, size_option_id) select tenant_id, product_id, id from shop_product_options where product_id = 'a0000000-0000-4000-8000-0000000000d1' and kind = 'color' limit 1;"
refused "a variant cannot use another product's option" "violates foreign key" \
  "insert into shop_product_variants (tenant_id, product_id, color_option_id) select $A, 'a0000000-0000-4000-8000-0000000000d1', id from shop_product_options where product_id = 'b0000000-0000-4000-8000-0000000000d1';"
refused "one variant per size and color" "duplicate key" \
  "insert into shop_product_variants (tenant_id, product_id, size_option_id, color_option_id) select tenant_id, product_id, size_option_id, color_option_id from shop_product_variants where product_id = 'a0000000-0000-4000-8000-0000000000d1' limit 1;"
refused "SKU is unique per tenant" "duplicate key" \
  "update shop_product_variants set sku = 'HAT-TAN' where product_id = 'b0000000-0000-4000-8000-0000000000d1'; insert into shop_product_variants (tenant_id, product_id, sku) select tenant_id, id, 'HAT-TAN' from shop_products where id = 'b0000000-0000-4000-8000-0000000000d1';"
refused "a photo cannot be another tenant's media" "owner upload" \
  "insert into shop_product_photos (tenant_id, product_id, media_id) values ($A, 'a0000000-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-4000-8000-000000000001');"
refused "a photo cannot be a generated or stock image" "owner upload" \
  "insert into shop_product_photos (tenant_id, product_id, media_id) values ($A, 'a0000000-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-0000000000e1');"
refused "at most 8 photos per product" "at most 8" \
  "do \$\$ declare i int; begin for i in 2..9 loop insert into shop_product_photos (tenant_id, product_id, media_id, position) values ($A, 'a0000000-0000-4000-8000-0000000000d1', ('aaaaaaaa-0000-4000-8000-00000000000' || i)::uuid, i); end loop; end \$\$;"
refused "personalization label needs a max length" "personalization_pair" \
  "update shop_products set personalization_max_length = null where id = 'a0000000-0000-4000-8000-0000000000d1';"
refused "stock cannot go negative" "stock_count_check" \
  "update shop_product_variants set stock_count = -1 where product_id = 'a0000000-0000-4000-8000-0000000000d1';"

# Deleting a category keeps its products, uncategorized; deleting a product takes its children.
"${PSQL[@]}" "${DB[@]}" -c "delete from shop_categories where id = 'a0000000-0000-4000-8000-0000000000c1';" >/dev/null
left="$("${PSQL[@]}" "${DB[@]}" -c "select count(*) || ':' || count(category_id) from shop_products where id = 'a0000000-0000-4000-8000-0000000000d1'")"
if [ "$left" = "1:0" ]; then pass "a deleted category leaves its product, uncategorized"; else fail "category delete: $left"; fi
"${PSQL[@]}" "${DB[@]}" -c "delete from shop_products where id = 'a0000000-0000-4000-8000-0000000000d1';" >/dev/null
left="$("${PSQL[@]}" "${DB[@]}" -c "select (select count(*) from shop_product_options where product_id = 'a0000000-0000-4000-8000-0000000000d1') + (select count(*) from shop_product_variants where product_id = 'a0000000-0000-4000-8000-0000000000d1') + (select count(*) from shop_product_photos where product_id = 'a0000000-0000-4000-8000-0000000000d1')")"
if [ "$left" = "0" ]; then pass "a deleted product takes its options, variants and photo links"; else fail "product delete left $left rows"; fi
media_left="$("${PSQL[@]}" "${DB[@]}" -c "select count(*) from media where id = 'aaaaaaaa-0000-4000-8000-000000000001'")"
if [ "$media_left" = "1" ]; then pass "the photo itself stays"; else fail "media row gone"; fi

# DOWN, from the file itself.
sed -n '/^-- DOWN (by hand)/,$ s/^--   //p' "$MIG/0056_shop_catalog.sql" > "$WORK/down.sql"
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
# And 0056 applies again cleanly after its DOWN.
"${PSQL[@]}" "${DB[@]}" -f "$MIG/0056_shop_catalog.sql" >/dev/null && pass "0056 re-applies after DOWN"

echo
if [ "$fails" -eq 0 ]; then echo "ALL PASS"; else echo "$fails FAILED"; exit 1; fi
