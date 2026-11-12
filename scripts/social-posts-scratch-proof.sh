#!/usr/bin/env bash
# Migration 0060 (issue #180) on a throwaway local Postgres 16 cluster, with
# psql only. Never a hosted database: the cluster is made here in a temp
# directory on a Unix socket with no TCP listener, and deleted at exit.
#
# What it proves:
#   1. Every migration before 0060 applies, then 0060 applies on top.
#   2. Tenant isolation on all four new tables: anon and authenticated are
#      refused outright, and even with a grant added inside a rolled-back
#      transaction, RLS (no policy) shows an owner session no row at all.
#      The service role (the application's only path) reads and writes.
#   3. The approval rules the app relies on, in the schema itself: auto-post
#      only behind a recorded switch, only an owner's switch may turn it on,
#      no approved/posting/posted row without a whole approval, no posted row
#      without its action_log row, a failed row names its reason, one draft
#      per channel and source version, a setting cannot point at another
#      tenant's switch.
#   4. The DOWN block, extracted from the file, restores the schema exactly
#      (pg_dump --schema-only before 0060 and after DOWN are identical), and
#      0060 applies again after it.
#
#   bash scripts/social-posts-scratch-proof.sh
#
# Needs initdb, pg_ctl, psql and pg_dump from Postgres 15 or later (PGBIN,
# default /usr/lib/postgresql/16/bin). Run as root, it runs the server as the
# postgres user.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIG="$ROOT/supabase/migrations"
FILE="$MIG/0060_social_posts_and_blog.sql"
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
"${PSQL[@]}" -d postgres -c "create database scratch_social" >/dev/null
DB=(-d scratch_social)

# The Supabase pieces a plain Postgres lacks, as in
# src/app/_lib/testing/scratch-postgres.ts and scripts/shop-catalog-scratch-proof.sh.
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
  [ "$name" \< "0060_" ] || continue
  "${PSQL[@]}" "${DB[@]}" -f "$f" >/dev/null
done
echo "applied every migration before 0060"

dump() { as_pg "$PGBIN/pg_dump" -h "$SOCK" -p "$PORT" -U postgres --schema-only --no-owner scratch_social | grep -Ev '^\\(un)?restrict '; }
dump > "$WORK/before.sql"

"${PSQL[@]}" "${DB[@]}" -f "$FILE" >/dev/null
echo "applied 0060"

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
HASH=$(printf 'a%.0s' $(seq 1 64))

# Two tenants, each with an owner, a posts grant and one action_log row.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
insert into organizations (name) values ('Org A'), ('Org B');
insert into auth.users (id) values ('$USER_A'), ('$USER_B');
insert into org_members (org_id, user_id, role) select id, '$USER_A', 'owner' from organizations where name = 'Org A';
insert into org_members (org_id, user_id, role) select id, '$USER_B', 'owner' from organizations where name = 'Org B';
insert into tenants (org_id, slug) select id, 'alpha-plumbing' from organizations where name = 'Org A';
insert into tenants (org_id, slug) select id, 'bravo-plumbing' from organizations where name = 'Org B';
SQL

# Rows written as the service role, the application's only path.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<SQL
set role service_role;
insert into social_posting_mode_changes (id, tenant_id, from_mode, to_mode, changed_by, changed_by_kind)
  select 'c0000000-0000-4000-8000-0000000000a1', id, 'approve', 'auto', 'acct_owner_a', 'owner' from tenants where slug = 'alpha-plumbing';
insert into social_posting_mode_changes (id, tenant_id, from_mode, to_mode, changed_by, changed_by_kind)
  select 'c0000000-0000-4000-8000-0000000000b1', id, 'approve', 'auto', 'acct_owner_b', 'owner' from tenants where slug = 'bravo-plumbing';
insert into social_posting_settings (tenant_id, mode, mode_change_id)
  select id, 'auto', 'c0000000-0000-4000-8000-0000000000a1' from tenants where slug = 'alpha-plumbing';
insert into social_posts (id, tenant_id, channel, source, source_id, source_version, text)
  select 'b0000000-0000-4000-8000-0000000000a1', id, 'facebook', 'product', 'p1', '1', 'New in our shop.' from tenants where slug = 'alpha-plumbing';
insert into social_posts (id, tenant_id, channel, source, source_id, source_version, text)
  select 'b0000000-0000-4000-8000-0000000000b1', id, 'facebook', 'product', 'p1', '1', 'New in our shop.' from tenants where slug = 'bravo-plumbing';
insert into blog_posts (tenant_id, slug, title, body, publish_on, created_by)
  select id, 'winter-pipes', 'Winter pipes', 'Open the cabinet doors.', '2026-11-10', 'acct_owner_a' from tenants where slug = 'alpha-plumbing';
SQL
pass "the service role writes all four tables"

TABLES=(social_posting_mode_changes social_posting_settings social_posts blog_posts)

# 2. Isolation: no client role touches any of the four tables.
for role in anon authenticated; do
  for t in "${TABLES[@]}"; do
    refused "$role cannot select $t" "permission denied" "set role $role; set request.jwt.claim.sub = '$USER_A'; select * from $t;"
  done
  refused "$role cannot insert a post" "permission denied" \
    "set role $role; insert into social_posts (tenant_id, channel, source, source_id, source_version, text) select id, 'facebook', 'blog', 'x', '1', 'x' from tenants limit 1;"
  refused "$role cannot approve a post" "permission denied" \
    "set role $role; update social_posts set status = 'approved' where id = 'b0000000-0000-4000-8000-0000000000a1';"
  refused "$role cannot switch a mode" "permission denied" \
    "set role $role; update social_posting_settings set mode = 'approve';"
done

# Even if a grant were added by mistake, RLS with no policy shows an owner session nothing.
for t in "${TABLES[@]}"; do
  seen="$("${PSQL[@]}" "${DB[@]}" <<SQL
begin;
grant select on $t to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '$USER_A';
select count(*) from $t;
rollback;
SQL
)"
  if [ "$seen" = "0" ]; then pass "a stray grant on $t still shows an owner 0 rows (RLS, no policy)"; else fail "a stray grant on $t showed $seen rows"; fi
done

total="$("${PSQL[@]}" "${DB[@]}" -c "set role service_role; select count(*) from social_posts;")"
[ "$total" = "2" ] && pass "the service role sees both tenants' posts (2)" || fail "the service role saw $total posts"

# 3. The approval rules, in the schema.
SR="set role service_role;"
refused "auto-post cannot be on without a recorded switch" "social_posting_settings_auto_recorded" \
  "$SR insert into social_posting_settings (tenant_id, mode) select id, 'auto' from tenants where slug = 'bravo-plumbing';"
refused "an operator's switch cannot turn auto-post on" "social_posting_mode_changes_auto_by_owner" \
  "$SR insert into social_posting_mode_changes (tenant_id, from_mode, to_mode, changed_by, changed_by_kind) select id, 'approve', 'auto', 'op_7', 'operator' from tenants where slug = 'bravo-plumbing';"
"${PSQL[@]}" "${DB[@]}" -c "$SR insert into social_posting_mode_changes (tenant_id, from_mode, to_mode, changed_by, changed_by_kind) select id, 'auto', 'approve', 'op_7', 'operator' from tenants where slug = 'bravo-plumbing';" >/dev/null \
  && pass "an operator's switch may turn auto-post off" || fail "an operator's switch could not turn auto-post off"
refused "a switch must change the mode" "social_posting_mode_changes_moves" \
  "$SR insert into social_posting_mode_changes (tenant_id, from_mode, to_mode, changed_by, changed_by_kind) select id, 'approve', 'approve', 'acct', 'owner' from tenants where slug = 'alpha-plumbing';"
refused "a setting cannot point at another tenant's switch" "violates foreign key" \
  "$SR insert into social_posting_settings (tenant_id, mode, mode_change_id) select id, 'auto', 'c0000000-0000-4000-8000-0000000000a1' from tenants where slug = 'bravo-plumbing';"
"${PSQL[@]}" "${DB[@]}" -c "$SR insert into social_posting_mode_changes (id, tenant_id, from_mode, to_mode, changed_by, changed_by_kind) select 'c0000000-0000-4000-8000-0000000000b2', id, 'auto', 'approve', 'op_8', 'operator' from tenants where slug = 'bravo-plumbing';" >/dev/null
refused "auto cannot point at a switch that turned auto off (N3)" "violates foreign key" \
  "$SR insert into social_posting_settings (tenant_id, mode, mode_change_id) select id, 'auto', 'c0000000-0000-4000-8000-0000000000b2' from tenants where slug = 'bravo-plumbing';"
refused "no approved post without a whole approval" "social_posts_approved_carries_approval" \
  "$SR update social_posts set status = 'approved' where id = 'b0000000-0000-4000-8000-0000000000a1';"
refused "no half approval" "social_posts_approval_whole" \
  "$SR update social_posts set approval_kind = 'owner', approved_by = 'acct' where id = 'b0000000-0000-4000-8000-0000000000a1';"
refused "no posted row without its action_log row" "social_posts_published_whole" \
  "$SR update social_posts set status = 'published', published_at = now(), approval_kind = 'owner', approved_by = 'acct', approved_at = now(), approved_hash = '$HASH', external_id = '1_2' where id = 'b0000000-0000-4000-8000-0000000000a1';"
refused "a failed row names its reason" "social_posts_failed_reason" \
  "$SR update social_posts set status = 'failed', approval_kind = 'owner', approved_by = 'acct', approved_at = now(), approved_hash = '$HASH' where id = 'b0000000-0000-4000-8000-0000000000a1';"
refused "an unknown failure reason is refused" "social_posts_failure_check" \
  "$SR update social_posts set failure = 'meta said no' where id = 'b0000000-0000-4000-8000-0000000000a1';"
refused "one draft per channel and source version" "duplicate key" \
  "$SR insert into social_posts (tenant_id, channel, source, source_id, source_version, text) select id, 'facebook', 'product', 'p1', '1', 'Again.' from tenants where slug = 'alpha-plumbing';"
refused "a link must be https" "social_posts_link_url_check" \
  "$SR update social_posts set link_url = 'http://example.com' where id = 'b0000000-0000-4000-8000-0000000000a1';"
"${PSQL[@]}" "${DB[@]}" -c "$SR update social_posts set status = 'approved', approval_kind = 'auto', approved_by = 'c0000000-0000-4000-8000-0000000000a1', approved_at = now(), approved_hash = '$HASH', publish_key = 'k', send_started_at = now() where id = 'b0000000-0000-4000-8000-0000000000a1';" >/dev/null \
  && pass "a whole auto approval, with its idempotency key, is accepted" || fail "a whole auto approval was refused"
refused "a blog slug is unique per tenant" "duplicate key" \
  "$SR insert into blog_posts (tenant_id, slug, title, body, publish_on, created_by) select id, 'winter-pipes', 'Again', 'x', '2026-11-11', 'a' from tenants where slug = 'alpha-plumbing';"

# 4. DOWN, from the file itself.
sed -n '/^-- DOWN (by hand)/,$ s/^--   //p' "$FILE" > "$WORK/down.sql"
"${PSQL[@]}" "${DB[@]}" -f "$WORK/down.sql" >/dev/null
dump > "$WORK/after.sql"
if diff -q "$WORK/before.sql" "$WORK/after.sql" >/dev/null; then
  pass "DOWN restores the schema exactly (pg_dump --schema-only identical)"
else
  diff "$WORK/before.sql" "$WORK/after.sql" | head -20
  fail "DOWN left a schema difference"
fi
"${PSQL[@]}" "${DB[@]}" -f "$FILE" >/dev/null && pass "0060 re-applies after DOWN"

echo
if [ "$fails" -eq 0 ]; then echo "ALL PASS"; else echo "$fails FAILED"; exit 1; fi
