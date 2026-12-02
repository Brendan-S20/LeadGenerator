#!/usr/bin/env bash
# Migration 0071 (issue #359, part of #69) on a throwaway local Postgres
# cluster, with psql only. Never a hosted database: the cluster is made here
# in a temp directory on a Unix socket with no TCP listener, and deleted at
# exit. No Google call, no network, no secret.
#
# What it proves:
#   0. The bug, before 0071: with 0062's gbp_cache_reviews, a refresh that
#      sends back the same review ids drops their replies (approved too).
#   1. After 0071: a refresh keeps the reply rows (drafted, approved and
#      published) of review ids still in the payload, untouched, and updates
#      those reviews in place (comment, owner_reply, fetched_at).
#   2. A review id absent from the payload is deleted and its reply with it;
#      a new id is inserted.
#   3. 0062's behaviour holds: an empty array empties the cache, null leaves
#      it, 'revoked', 'no_consent' and 'not_found' write nothing, and anon and
#      authenticated cannot execute the function.
#   4. A payload id cached under another tenant's connection is refused and
#      nothing is written, for either tenant.
#   5. The DOWN (re-running 0062) restores 0062's function definition exactly,
#      and 0071 re-applies after it.
#
#   bash scripts/review-cache-replies-scratch-proof.sh
#
# Needs initdb, pg_ctl and psql from Postgres 15 or later (PGBIN, default
# /usr/lib/postgresql/16/bin). Run as root, it runs the server as postgres.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIG="$ROOT/supabase/migrations"
FILE="$MIG/0071_review_cache_keeps_replies.sql"
BASE="$MIG/0062_gbp_store_transactions.sql"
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

cleanup() {
  as_pg "$PGBIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

as_pg "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
as_pg "$PGBIN/pg_ctl" -D "$DATA" -o "-k $SOCK -p $PORT -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null

PSQL=(as_pg "$PGBIN/psql" -X -q -At -v ON_ERROR_STOP=1 -h "$SOCK" -p "$PORT" -U postgres)
"${PSQL[@]}" -d postgres -c "create database scratch_review_cache" >/dev/null
DB=(-d scratch_review_cache)
q() { "${PSQL[@]}" "${DB[@]}" -c "$1"; }

# The Supabase pieces a plain Postgres lacks, as in src/app/_lib/testing/scratch-postgres.ts.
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
  [ "$name" \< "0071_" ] || continue
  "${PSQL[@]}" "${DB[@]}" -f "$f" >/dev/null
done
echo "applied every migration before 0071"

fails=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }
check() { # label, expected, sql
  local got
  got="$(q "$3")"
  if [ "$got" = "$2" ]; then pass "$1"; else fail "$1 (expected '$2', got '$got')"; fi
}
is() { # label, expected, actual
  if [ "$3" = "$2" ]; then pass "$1"; else fail "$1 (expected '$2', got '$3')"; fi
}
refused() { # label, pattern, sql
  local out
  if out="$(q "$3" 2>&1)"; then fail "$1 (accepted)"
  elif grep -Eq "$2" <<<"$out"; then pass "$1"
  else fail "$1 (wrong error: $out)"; fi
}

HASH=$(printf 'a%.0s' $(seq 1 64))

# Two tenants, each with an invite, a live site_reviews grant and a connection.
"${PSQL[@]}" "${DB[@]}" >/dev/null <<'SQL'
insert into organizations (name) values ('Org A'), ('Org B');
insert into tenants (org_id, slug) select id, 'alpha-plumbing' from organizations where name = 'Org A';
insert into tenants (org_id, slug) select id, 'bravo-roofing' from organizations where name = 'Org B';
insert into gbp_manager_invites (tenant_id, state, invited_by)
  select id, 'invited', 'owner:acct_owner' from tenants where slug in ('alpha-plumbing', 'bravo-roofing');
insert into consent_grants (tenant_id, class, granted_by, method, evidence)
  select id, 'site_reviews', 'owner:acct_owner', 'portal_toggle', 'the words shown' from tenants where slug in ('alpha-plumbing', 'bravo-roofing');
insert into gbp_connections (id, tenant_id, account_id, location_id, invite_id)
  select '0000000a-0000-4000-8000-00000000000a', t.id, '1234567890', '1111111111', i.id
    from tenants t join gbp_manager_invites i on i.tenant_id = t.id where t.slug = 'alpha-plumbing';
insert into gbp_connections (id, tenant_id, account_id, location_id, invite_id)
  select '0000000b-0000-4000-8000-00000000000b', t.id, '1234567890', '2222222222', i.id
    from tenants t join gbp_manager_invites i on i.tenant_id = t.id where t.slug = 'bravo-roofing';
SQL
A="'0000000a-0000-4000-8000-00000000000a'::uuid"
B="'0000000b-0000-4000-8000-00000000000b'::uuid"
SR="set role service_role;"

rev() { # id, comment, owner_reply-or-null
  local reply="null"; [ -n "${3:-}" ] && reply="\"$3\""
  printf '{"id":"%s","author":"Dana K.","rating":5,"comment":"%s","created_at_google":"2026-10-01T12:00:00Z","owner_reply":%s}' "$1" "$2" "$reply"
}
cache() { # connection, minutes-ago, json-array-or-null
  local arr="null"; [ "$3" != "null" ] && arr="'$3'::jsonb"
  q "$SR select public.gbp_cache_reviews($1, now() - interval '$2 minutes', $arr, '{}'::jsonb);"
}
replies() { # connection
  q "insert into review_replies (review_id, tenant_id, connection_id, draft, status, approved_by, approved_at, approved_text_hash, published_at)
     select r.id, r.tenant_id, r.connection_id, 'Thank you, ' || r.id || '.',
            case r.id when 'r1' then 'approved' when 'r2' then 'published' else 'drafted' end,
            case when r.id in ('r1', 'r2') then 'owner:acct_owner' end,
            case when r.id in ('r1', 'r2') then now() - interval '1 hour' end,
            case when r.id in ('r1', 'r2') then '$HASH' end,
            case when r.id = 'r2' then now() - interval '30 minutes' end
       from reviews r where r.connection_id = $1;" >/dev/null
}
STATE="select string_agg(r.id || ':' || coalesce(rr.status, '-'), ',' order by r.id) from reviews r left join review_replies rr on rr.review_id = r.id where r.connection_id = $A"

# 0. The bug, on 0062 alone.
is "0062 caches r1 r2 r3" "cached" "$(cache "$A" 60 "[$(rev r1 Great.),$(rev r2 Good.),$(rev r3 Fine.)]")"
replies "$A"
check "fixture: r1 approved, r2 published, r3 drafted" "r1:approved,r2:published,r3:drafted" "$STATE"
cache "$A" 50 "[$(rev r1 Great.),$(rev r2 Good.),$(rev r3 Fine.)]" >/dev/null
check "BUG REPRODUCED on 0062: the same ids come back and every reply is gone" "r1:-,r2:-,r3:-" "$STATE"
DEF_0062="$(q "select md5(pg_get_functiondef('public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb)'::regprocedure));")"
q "delete from reviews;" >/dev/null

"${PSQL[@]}" "${DB[@]}" -f "$FILE" >/dev/null
echo "applied 0071"

# 1 and 2. Returning ids keep their replies; a leaving id takes its reply; a new id is added.
is "0071 caches r1 r2 r3" "cached" "$(cache "$A" 60 "[$(rev r1 Great.),$(rev r2 Good.),$(rev r3 Fine.)]")"
replies "$A"
BEFORE="$(q "select string_agg(review_id || '|' || draft || '|' || status || '|' || coalesce(approved_by, '') || '|' || coalesce(approved_at::text, '') || '|' || coalesce(approved_text_hash, '') || '|' || coalesce(published_at::text, '') || '|' || updated_at::text, ',' order by review_id) from review_replies where review_id in ('r1', 'r2');")"
is "refresh (r1 edited, r2 same, r3 gone, r4 new) answers cached" "cached" "$(cache "$A" 10 "[$(rev r1 'Great, edited.' 'Thanks!'),$(rev r2 Good.),$(rev r4 New.)]")"
check "replies of r1 (approved) and r2 (published) survive; r3 and its draft are gone; r4 is new" "r1:approved,r2:published,r4:-" "$STATE"
AFTER="$(q "select string_agg(review_id || '|' || draft || '|' || status || '|' || coalesce(approved_by, '') || '|' || coalesce(approved_at::text, '') || '|' || coalesce(approved_text_hash, '') || '|' || coalesce(published_at::text, '') || '|' || updated_at::text, ',' order by review_id) from review_replies where review_id in ('r1', 'r2');")"
[ "$BEFORE" = "$AFTER" ] && pass "the surviving reply rows are byte-for-byte unchanged (draft, status, approval, published_at, updated_at)" || fail "a surviving reply row changed"
check "r3's reply row is deleted with r3" "0" "select count(*) from review_replies where review_id = 'r3';"
check "r1 is updated in place (comment, owner_reply, fetched_at of this refresh)" "Great, edited.|Thanks!|true" \
  "select comment || '|' || owner_reply || '|' || (fetched_at > now() - interval '11 minutes')::text from reviews where id = 'r1';"
check "every cached row carries this refresh's fetched_at" "1" "select count(distinct fetched_at) from reviews where connection_id = $A;"

# 3. 0062's behaviour holds.
check "null leaves the cache" "cached|r1:approved,r2:published,r4:-" "select '$(cache "$A" 5 null)' || '|' || ($STATE)"
q "update consent_grants set revoked_at = now() where class = 'site_reviews' and tenant_id = (select tenant_id from gbp_connections where id = $A);" >/dev/null
check "no_consent writes nothing" "no_consent|r1:approved,r2:published,r4:-" "select '$(cache "$A" 4 "[]")' || '|' || ($STATE)"
q "insert into consent_grants (tenant_id, class, granted_by, method, evidence) select tenant_id, 'site_reviews', 'owner:acct_owner', 'portal_toggle', 'the words shown' from gbp_connections where id = $A;" >/dev/null
is "not_found for an unknown connection" "not_found" "$(cache "'00000000-0000-4000-8000-000000000000'::uuid" 3 "[]")"

# 4. An id cached under another tenant's connection is refused; nothing moves.
is "tenant B caches b1" "cached" "$(cache "$B" 3 "[$(rev b1 Nice.)]")"
refused "tenant B cannot take tenant A's r1" "r1 is cached under another connection" "$SR select public.gbp_cache_reviews($B, now(), '[$(rev r1 Hijack.),$(rev b2 New.)]'::jsonb, null);"
check "after the refusal: A unchanged, B still only b1, no b2" "r1:approved,r2:published,r4:-|b1" \
  "select ($STATE) || '|' || (select string_agg(id, ',') from reviews where connection_id = $B);"

for role in anon authenticated; do
  refused "$role cannot execute gbp_cache_reviews" "permission denied" "set role $role; select public.gbp_cache_reviews($A, now(), null, null);"
done

check "an empty array empties the cache, and the replies go with it" "cached|0|0" \
  "select '$(cache "$A" 2 "[]")' || '|' || (select count(*) from reviews where connection_id = $A) || '|' || (select count(*) from review_replies where connection_id = $A);"

q "update gbp_connections set revoked_at = now() where id = $A;" >/dev/null
check "revoked writes nothing" "revoked|0" "select '$(cache "$A" 1 "[$(rev r9 Late.)]")' || '|' || (select count(*) from reviews where connection_id = $A);"

# 5. DOWN: re-running 0062 restores its definition; 0071 re-applies.
"${PSQL[@]}" "${DB[@]}" -f "$BASE" >/dev/null
DEF_DOWN="$(q "select md5(pg_get_functiondef('public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb)'::regprocedure));")"
[ "$DEF_0062" = "$DEF_DOWN" ] && pass "DOWN (re-run 0062) restores 0062's function exactly" || fail "DOWN left a different function"
"${PSQL[@]}" "${DB[@]}" -f "$FILE" >/dev/null && pass "0071 re-applies after DOWN"

echo
if [ "$fails" -eq 0 ]; then echo "ALL PASS"; else echo "$fails FAILED"; exit 1; fi
