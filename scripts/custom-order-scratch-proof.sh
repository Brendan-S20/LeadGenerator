#!/usr/bin/env bash
# Migration 0063 (issue #178) on a throwaway local Postgres 16 cluster, with
# psql only. Never a hosted database: the cluster is made here in a temp
# directory on a Unix socket with no TCP listener, and deleted at exit.
#
# What it proves:
#   1. Every migration before 0063 applies, then 0063 applies on top.
#   2. An apparel_print request is accepted, and its artwork files with it.
#   3. A file cannot name another tenant's request, a size or hash that does
#      not match its bytes, a type outside PNG, JPEG and PDF, a fifth position,
#      or a path in its name; and a stored file cannot be updated.
#   4. anon and authenticated are refused outright; service_role cannot update.
#   5. Deleting a request (the owner's delete, the purge) deletes its files.
#   6. The DOWN block, extracted from the file, restores the schema exactly
#      (pg_dump --schema-only before 0063 and after DOWN are identical).
#
#   bash scripts/custom-order-scratch-proof.sh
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
"${PSQL[@]}" -d postgres -c "create database scratch_custom" >/dev/null
DB=(-d scratch_custom)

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
  [ "$name" \< "0063_" ] || continue
  "${PSQL[@]}" "${DB[@]}" -f "$f" >/dev/null
done
echo "applied every migration before 0063"

dump() { as_pg "$PGBIN/pg_dump" -h "$SOCK" -p "$PORT" -U postgres --schema-only --no-owner scratch_custom | grep -Ev '^\\(un)?restrict '; }
dump > "$WORK/before.sql"

"${PSQL[@]}" "${DB[@]}" -f "$MIG/0063_custom_order_files.sql" >/dev/null
echo "applied 0063"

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

LEAD_A=a0000000-0000-4000-8000-0000000000a1
LEAD_B=b0000000-0000-4000-8000-0000000000b1

"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
insert into organizations (name) values ('Org A'), ('Org B');
insert into tenants (org_id, slug) select id, 'alpha-apparel' from organizations where name = 'Org A';
insert into tenants (org_id, slug) select id, 'bravo-apparel' from organizations where name = 'Org B';
set role service_role;
insert into site_leads (id, tenant_id, name, phone, extra, pack, form_version)
  select '$LEAD_A', id, 'Dana', '6165550177', '{"garment":"Hoodies","quantity":"24","artwork_files":"2"}', 'apparel_print', repeat('a', 64)
  from tenants where slug = 'alpha-apparel';
insert into site_leads (id, tenant_id, name, phone, extra, pack, form_version)
  select '$LEAD_B', id, 'Lee', '6165550188', '{}', 'trades_replacement', repeat('b', 64)
  from tenants where slug = 'bravo-apparel';
insert into site_lead_files (tenant_id, lead_id, position, filename, content_type, byte_size, sha256, data)
  select id, '$LEAD_A', 0, 'logo.png', 'image/png', 8, encode(sha256('\x89504e470d0a1a0a'::bytea), 'hex'), '\x89504e470d0a1a0a'::bytea
  from tenants where slug = 'alpha-apparel';
insert into site_lead_files (tenant_id, lead_id, position, filename, content_type, byte_size, sha256, data)
  select id, '$LEAD_A', 1, 'back.pdf', 'application/pdf', 5, encode(sha256('%PDF-'::bytea), 'hex'), '%PDF-'::bytea
  from tenants where slug = 'alpha-apparel';
SQL
n="$("${PSQL[@]}" "${DB[@]}" -c "select count(*) from site_lead_files")"
if [ "$n" = "2" ]; then pass "an apparel_print request and its two files are stored"; else fail "stored $n files"; fi

ins() { # tenant slug, lead, position, filename, type, size, data literal
  echo "set role service_role; insert into site_lead_files (tenant_id, lead_id, position, filename, content_type, byte_size, sha256, data) select id, '$2', $3, '$4', '$5', $6, encode(sha256($7::bytea), 'hex'), $7::bytea from tenants where slug = '$1';"
}
refused "a file cannot name another tenant's request" "site_lead_files_lead_fk" "$(ins bravo-apparel "$LEAD_A" 2 x.png image/png 2 "'ab'")"
refused "a file cannot name a request that does not exist" "site_lead_files_lead_fk" "$(ins alpha-apparel c0000000-0000-4000-8000-0000000000c1 0 x.png image/png 2 "'ab'")"
refused "the recorded size must match the bytes" "bytes_match" "$(ins alpha-apparel "$LEAD_A" 2 x.png image/png 3 "'ab'")"
refused "the recorded hash must match the bytes" "bytes_match" "set role service_role; insert into site_lead_files (tenant_id, lead_id, position, filename, content_type, byte_size, sha256, data) select id, '$LEAD_A', 2, 'x.png', 'image/png', 2, repeat('0', 64), 'ab'::bytea from tenants where slug = 'alpha-apparel';"
refused "only PNG, JPEG and PDF" "content_type_check" "$(ins alpha-apparel "$LEAD_A" 2 x.svg image/svg+xml 2 "'ab'")"
refused "at most four files" "position_check" "$(ins alpha-apparel "$LEAD_A" 4 x.png image/png 2 "'ab'")"
refused "one file per position" "position_once" "$(ins alpha-apparel "$LEAD_A" 1 x.png image/png 2 "'ab'")"
refused "no path in a file name" "filename_check" "$(ins alpha-apparel "$LEAD_A" 2 ../x.png image/png 2 "'ab'")"
refused "over 3 MB is refused" "byte_size_check" "$(ins alpha-apparel "$LEAD_A" 2 x.png image/png 3145729 "decode(repeat('00', 3145729), 'hex')")"
refused "service_role cannot update a stored file" "permission denied" "set role service_role; update site_lead_files set filename = 'y.png';"
refused "nobody can update a stored file (the guard)" "cannot be changed" "update site_lead_files set filename = 'y.png';"
refused "anon cannot read files" "permission denied" "set role anon; select * from site_lead_files;"
refused "authenticated cannot read files" "permission denied" "set role authenticated; select * from site_lead_files;"
refused "medical_dental still has no requests" "site_leads_pack_check" "insert into site_leads (tenant_id, name, phone, pack, form_version) select id, 'X', '6165550100', 'medical_dental', repeat('c', 64) from tenants limit 1;"

"${PSQL[@]}" "${DB[@]}" -c "set role service_role; delete from site_leads where id = '$LEAD_A';" >/dev/null
n="$("${PSQL[@]}" "${DB[@]}" -c "select count(*) from site_lead_files")"
if [ "$n" = "0" ]; then pass "deleting the request deletes its files"; else fail "$n files outlived their request"; fi

sed -n '/^-- DOWN (by hand)/,$ s/^--   //p' "$MIG/0063_custom_order_files.sql" > "$WORK/down.sql"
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
"${PSQL[@]}" "${DB[@]}" -f "$MIG/0063_custom_order_files.sql" >/dev/null && pass "0063 re-applies after DOWN"

echo
if [ "$fails" -eq 0 ]; then echo "ALL PASS"; else echo "$fails FAILED"; exit 1; fi
