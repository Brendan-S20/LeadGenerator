-- 0062: Business Profile store transactions: the review cache write and the disconnect, issue #64.
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0046 and
-- 0051 (both applied on 2026-11-09 and 2026-11-10). GBP_ENABLED stays false
-- in code.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. The acceptance audit on issue #64 (2026-11-10) and the compliance
-- officer's condition on PR #161: a disconnect that lands while Google is
-- answering a review fetch must leave nothing cached, so the postgres store
-- "must make the same guard transactional (revoked_at IS NULL plus the grant
-- row)". PostgREST runs one statement per request, so the only transaction
-- the application can ask for is a function. Two functions, both SECURITY
-- DEFINER with search_path '' and service_role execute only, as 0046's
-- purge_gbp_content:
--
--   gbp_cache_reviews(p_connection_id, p_fetched_at, p_reviews, p_snapshot)
--                     locks the connection row and the tenant's live
--                     site_reviews grant row, and in that one transaction
--                     refuses if the connection is revoked ('revoked') or
--                     there is no such grant ('no_consent'),
--                     else replaces the cached reviews (p_reviews, an array;
--                     null leaves them) and writes the sync snapshot
--                     (p_snapshot, an object; null leaves it) dated
--                     p_fetched_at, and answers 'cached'. 'not_found' for an
--                     unknown id. Nothing is written on a refusal.
--   gbp_revoke_connection(p_connection_id, p_at)
--                     revokes the connection, nulls its snapshot and deletes
--                     its cached reviews in one transaction (compliance
--                     finding 10 on PR #147: disconnect drops Content at
--                     once). The first revoke time is kept on a repeat.
--                     Answers whether the row exists.
--
-- A disconnect and a cache write therefore serialize on the connection row
-- and on the grant row: whichever commits second sees the other, so a revoke
-- can never be followed by a cache write for that connection or that grant,
-- and a cache write can never survive a revoke.
--
-- COMPLIANCE. Reviewed by the compliance officer on PR #199, 2026-11-12: PASS
-- WITH CONDITIONS. Finding 2 (the grant row lock) is in this file.
--
-- THE PURGE. 0046's purge_gbp_content is unchanged and is now called nightly
-- from the application's cron route (/api/cron/gbp-purge, vercel.json), so the
-- pg_cron schedule in 0046 stays a comment.
--
-- NUMBERING. As of 2026-11-12 main holds up to 0059. Open drafts hold 0060
-- (#189) and 0061 (#192, #193), so this file takes 0062. It depends on 0046
-- and 0051 only, both applied; renumber at merge if the order changes.
--
-- MIRROR RELATIONSHIP. Argument names and answers follow
-- src/app/_lib/gbp/store-postgres.ts, and src/app/_lib/gbp/store-migration.test.ts
-- checks this file against it.
--
-- Preconditions: 0046 (gbp_connections.id, reviews.connection_id) and 0051
-- (gbp_connections.invite_id) are applied.

do $$
begin
  if to_regclass('public.gbp_connections') is null or to_regclass('public.reviews') is null or to_regclass('public.consent_grants') is null then
    raise exception '0062: gbp_connections, reviews or consent_grants not found';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'reviews' and column_name = 'connection_id'
  ) then
    raise exception '0062: apply 0046 first (reviews.connection_id is missing)';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'gbp_connections' and column_name = 'invite_id'
  ) then
    raise exception '0062: apply 0051 first (gbp_connections.invite_id is missing)';
  end if;
end $$;

-- ------------------------------------------------------- gbp_cache_reviews

create or replace function public.gbp_cache_reviews(
  p_connection_id uuid,
  p_fetched_at timestamptz,
  p_reviews jsonb,
  p_snapshot jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  conn record;
begin
  if p_connection_id is null or p_fetched_at is null then
    raise exception 'gbp_cache_reviews: p_connection_id and p_fetched_at must not be null';
  end if;
  if p_reviews is not null and jsonb_typeof(p_reviews) <> 'array' then
    raise exception 'gbp_cache_reviews: p_reviews must be a json array or null';
  end if;
  if p_snapshot is not null and jsonb_typeof(p_snapshot) <> 'object' then
    raise exception 'gbp_cache_reviews: p_snapshot must be a json object or null';
  end if;

  -- The guard, held under a row lock for the whole write: a revoke of this
  -- row waits here, and one that already committed is seen.
  select id, tenant_id, revoked_at into conn
    from public.gbp_connections
   where id = p_connection_id
     for update;
  if not found then
    return 'not_found';
  end if;
  if conn.revoked_at is not null then
    return 'revoked';
  end if;
  -- The grant row is locked too (compliance finding 2 on this PR): a revoke
  -- of the site_reviews grant that is mid-flight waits for this write to
  -- finish, and one that already committed is seen.
  perform 1 from public.consent_grants g
    where g.tenant_id = conn.tenant_id
      and g.class = 'site_reviews'
      and g.revoked_at is null
    for share;
  if not found then
    return 'no_consent';
  end if;

  if p_reviews is not null then
    delete from public.reviews where connection_id = p_connection_id;
    insert into public.reviews (id, tenant_id, connection_id, author, rating, comment, created_at_google, owner_reply, fetched_at)
    select r.id, conn.tenant_id, p_connection_id, r.author, r.rating, r.comment, r.created_at_google, r.owner_reply, p_fetched_at
      from jsonb_to_recordset(p_reviews)
        as r(id text, author text, rating int, comment text, created_at_google timestamptz, owner_reply text);
  end if;

  if p_snapshot is not null then
    update public.gbp_connections
       set last_synced_at = p_fetched_at,
           snapshot_fetched_at = p_fetched_at,
           new_review_uri = p_snapshot->>'new_review_uri',
           maps_uri = p_snapshot->>'maps_uri',
           average_rating = (p_snapshot->>'average_rating')::numeric,
           total_review_count = (p_snapshot->>'total_review_count')::int
     where id = p_connection_id;
  end if;
  return 'cached';
end $$;

revoke all on function public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb) to service_role;

-- --------------------------------------------------- gbp_revoke_connection

create or replace function public.gbp_revoke_connection(p_connection_id uuid, p_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_connection_id is null or p_at is null then
    raise exception 'gbp_revoke_connection: p_connection_id and p_at must not be null';
  end if;
  update public.gbp_connections
     set revoked_at = coalesce(revoked_at, p_at),
         snapshot_fetched_at = null, new_review_uri = null, maps_uri = null, average_rating = null, total_review_count = null
   where id = p_connection_id;
  if not found then
    return false;
  end if;
  delete from public.reviews where connection_id = p_connection_id;
  return true;
end $$;

revoke all on function public.gbp_revoke_connection(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.gbp_revoke_connection(uuid, timestamptz) to service_role;

-- DOWN (by hand). Each line below starting "--   " is one line of the down
-- script; store-migration.test.ts extracts and checks it. The application
-- then has no transactional cache write: GBP_ENABLED must be false before
-- this is run.
--   drop function if exists public.gbp_revoke_connection(uuid, timestamptz);
--   drop function if exists public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb);
