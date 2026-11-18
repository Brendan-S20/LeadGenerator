#!/usr/bin/env bash
# Migration 0067 (issue #257) on a throwaway local Postgres 16 cluster, with
# psql only. Never a hosted database: the cluster is made here in a temp
# directory on a Unix socket with no TCP listener, and deleted at exit.
#
# What it proves:
#   1. 0001 to 0066 apply; a pre-change snapshot is taken (pg_dump
#      --schema-only and the request counts), with a whole-site request and
#      a declined one already on file; then 0067 applies inside BEGIN ...
#      ROLLBACK (the dry run) and leaves the schema exactly as it was; then
#      it applies for real.
#   2. Existing requests read as scope 'site' with no target or media id, and
#      the counts are unchanged.
#   3. The shape rules: scope is one of three, photo and text need a target,
#      the target is one line of at most 500, a media id only on a photo
#      request, the four resolutions and no other, one open hold per tenant
#      and photo (a second is refused, one after a release is fine), and a
#      release sets released_at, released_by and outcome together.
#   4. Tenant isolation on site_photo_holds: anon and authenticated are
#      refused outright, and even with a grant added inside a rolled-back
#      transaction, RLS shows an owner only their own tenant's holds.
#   5. The DOWN block, extracted from the file, restores the schema exactly
#      (pg_dump --schema-only before 0067 and after DOWN are identical), and
#      0067 re-applies after it.
#
#   bash scripts/takedown-holds-scratch-proof.sh
#
# Needs initdb, pg_ctl and psql from Postgres 15 or later (PGBIN, default
# /usr/lib/postgresql/16/bin). Run as root, it runs the server as the
# postgres user.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIG="$ROOT/supabase/migrations"
FILE="$MIG/0067_takedown_scope_and_photo_holds.sql"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
WORK="$(mktemp -d)"
DATA="$WORK/data"
SOCK="$WORK/sock"
PORT=55437
mkdir -p "$SOCK"

as_pg() {
  if [ "$(id -u)" = "0" ]; then runuser -u postgres -- "$@"; else "$@"; fi
}
if [ "$(id -u)" = "0" ]; then chown -R postgres "$WORK"; fi
# The postgres user reads the migrations from a copy it can reach.
cp -r "$MIG" "$WORK/migrations"
MIG="$WORK/migrations"
FILE="$MIG/0067_takedown_scope_and_photo_holds.sql"
if [ "$(id -u)" = "0" ]; then chown -R postgres "$WORK"; fi

cleanup() {
  as_pg "$PGBIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

as_pg "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
as_pg "$PGBIN/pg_ctl" -D "$DATA" -o "-k $SOCK -p $PORT -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null

PSQL=(as_pg "$PGBIN/psql" -X -q -At -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U postgres)
"${PSQL[@]}" -d postgres -c "create database scratch_holds" >/dev/null
DB=(-d scratch_holds)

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
  [ "$name" \< "0067_" ] || continue
  "${PSQL[@]}" "${DB[@]}" -f "$f" >/dev/null
done
echo "applied every migration before 0067"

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
insert into tenants (org_id, slug) select id, 'alpha-test-roofing' from organizations where name = 'Org A';
insert into tenants (org_id, slug) select id, 'bravo-test-plumbing' from organizations where name = 'Org B';
SQL
A="(select id from tenants where slug = 'alpha-test-roofing')"
B="(select id from tenants where slug = 'bravo-test-plumbing')"

# Requests on file before 0067: one open, one declined.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into takedown_requests (id, tenant_id, requester_name, requester_email, relationship)
  values ('aaaaaaaa-0000-4000-8000-000000000001', $A, 'Test Owner', 'owner@alpha.test', 'owner');
insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, resolved_at, resolved_by, resolution)
  values ($B, 'Test Staff', 'staff@bravo.test', 'staff', now(), 'operator:test', 'declined');
SQL

dump() { as_pg "$PGBIN/pg_dump" -h "$SOCK" -p "$PORT" -U postgres --schema-only --no-owner scratch_holds | grep -Ev '^\\(un)?restrict '; }
counts() { "${PSQL[@]}" "${DB[@]}" -c "select count(*) || '/' || count(*) filter (where resolved_at is null) || '/' || count(*) filter (where resolution = 'taken_offline') || '/' || count(*) filter (where resolution = 'declined') from takedown_requests"; }

# The pre-change snapshot.
dump > "$WORK/before.sql"
before_counts="$(counts)"
echo "pre-change snapshot: schema dumped, requests/open/taken_offline/declined = $before_counts"

# The dry run.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
begin;
\i $FILE
rollback;
SQL
dump > "$WORK/dry.sql"
if diff -q "$WORK/before.sql" "$WORK/dry.sql" >/dev/null; then pass "the BEGIN ... ROLLBACK dry run applies and leaves the schema unchanged"; else fail "the dry run changed the schema"; fi

"${PSQL[@]}" "${DB[@]}" -f "$FILE" >/dev/null
echo "applied 0067"

after_counts="$(counts)"
if [ "$after_counts" = "$before_counts" ]; then pass "the request counts match the snapshot ($after_counts)"; else fail "counts moved: $before_counts to $after_counts"; fi
scopes="$("${PSQL[@]}" "${DB[@]}" -c "select string_agg(distinct scope, ',') || ':' || count(target) || ':' || count(media_id) from takedown_requests")"
if [ "$scopes" = "site:0:0" ]; then pass "every existing request reads as scope site, with no target and no media id"; else fail "existing rows: $scopes"; fi

M1=c0000000-0000-4000-8000-000000000001
M2=c0000000-0000-4000-8000-000000000002

refused "scope is one of site, photo, text" "takedown_requests_scope_check" \
  "insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, scope, target) values ($A, 'X', 'x@x.test', 'owner', 'page', 'x');"
refused "a photo request needs a target" "takedown_requests_target_scope" \
  "insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, scope) values ($A, 'X', 'x@x.test', 'owner', 'photo');"
refused "a text request needs a target" "takedown_requests_target_scope" \
  "insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, scope) values ($A, 'X', 'x@x.test', 'owner', 'text');"
refused "the target is one line" "takedown_requests_target_check" \
  "insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, scope, target) values ($A, 'X', 'x@x.test', 'owner', 'text', E'a\nb');"
refused "the target is at most 500 characters" "takedown_requests_target_check" \
  "insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, scope, target) values ($A, 'X', 'x@x.test', 'owner', 'text', repeat('a', 501));"
refused "a media id only on a photo request" "takedown_requests_media_only_photo" \
  "insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, scope, target, media_id) values ($A, 'X', 'x@x.test', 'owner', 'text', 'x', '$M1');"
refused "no fifth resolution" "takedown_requests_resolution_check" \
  "update takedown_requests set resolved_at = now(), resolved_by = 'operator:x', resolution = 'restored' where id = 'aaaaaaaa-0000-4000-8000-000000000001';"

"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into takedown_requests (id, tenant_id, requester_name, requester_email, relationship, scope, target, media_id)
  values ('aaaaaaaa-0000-4000-8000-000000000002', $A, 'Test Owner', 'owner@alpha.test', 'owner', 'photo', 'https://alpha-test-roofing.example/_media/$M1/1280.webp', '$M1');
insert into takedown_requests (tenant_id, requester_name, requester_email, relationship, scope, target)
  values ($A, 'Test Owner', 'owner@alpha.test', 'owner', 'text', 'The line about the license on the home page');
insert into site_photo_holds (tenant_id, media_id, request_id, held_by) values ($A, '$M1', 'aaaaaaaa-0000-4000-8000-000000000002', 'takedown:aaaaaaaa-0000-4000-8000-000000000002');
insert into site_photo_holds (tenant_id, media_id, held_by) values ($B, '$M2', 'operator:test');
update takedown_requests set resolved_at = now(), resolved_by = 'operator:test', resolution = 'photo_removed' where id = 'aaaaaaaa-0000-4000-8000-000000000002';
SQL
pass "a photo request, a text request, an automatic hold and a manual hold are accepted; photo_removed is a resolution"

refused "one open hold per tenant and photo" "site_photo_holds_one_open" \
  "insert into site_photo_holds (tenant_id, media_id, held_by) values ($A, '$M1', 'operator:test');"
refused "a release sets all three together" "site_photo_holds_released_whole" \
  "update site_photo_holds set released_at = now() where media_id = '$M1';"
refused "an outcome is removed or restored" "site_photo_holds_outcome_check" \
  "update site_photo_holds set released_at = now(), released_by = 'operator:test', outcome = 'declined' where media_id = '$M1';"
refused "held_by is not blank" "site_photo_holds_held_by_check" \
  "insert into site_photo_holds (tenant_id, media_id, held_by) values ($A, '$M2', ' ');"
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
update site_photo_holds set released_at = now(), released_by = 'operator:test', outcome = 'restored' where media_id = '$M1' and released_at is null;
insert into site_photo_holds (tenant_id, media_id, held_by) values ($A, '$M1', 'operator:test');
SQL
pass "after a release, the same photo can be held again"

for role in anon authenticated; do
  refused "$role cannot select site_photo_holds" "permission denied" "set role $role; set request.jwt.claim.sub = '$USER_A'; select * from site_photo_holds;"
  refused "$role cannot insert site_photo_holds" "permission denied" "set role $role; insert into site_photo_holds (tenant_id, media_id, held_by) values ($A, '$M2', 'x');"
done
refused "service_role cannot delete a hold" "permission denied" "set role service_role; delete from site_photo_holds;"

out="$("${PSQL[@]}" "${DB[@]}" 2>&1 <<SQL || true
begin;
grant select on site_photo_holds to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '$USER_A';
select count(*) || '/' || count(*) filter (where tenant_id = (select id from tenants where slug = 'alpha-test-roofing')) from site_photo_holds;
rollback;
SQL
)"
seen="$(head -1 <<<"$out")"
if [ "$seen" = "2/2" ]; then pass "RLS: owner A sees only A's holds (2 of 3)"; else fail "RLS on site_photo_holds: got $out"; fi

# Rows closed with the new resolutions must be re-labeled by DOWN; that is its first line.
sed -n '/^-- DOWN (by hand)/,/^-- Precondition/ s/^--   //p' "$FILE" > "$WORK/down.sql"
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
"${PSQL[@]}" "${DB[@]}" -f "$FILE" >/dev/null && pass "0067 re-applies after DOWN"

echo
if [ "$fails" -eq 0 ]; then echo "ALL PASS"; else echo "$fails FAILED"; exit 1; fi
