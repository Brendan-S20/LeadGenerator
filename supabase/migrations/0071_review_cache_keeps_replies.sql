-- 0071: the review cache refresh keeps replies for reviews that remain, issue #359 (part of #69).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0062.
-- REVIEW_REPLIES_LIVE and GBP_ENABLED stay false in code.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. 0062's gbp_cache_reviews deleted every reviews row for the connection
-- and then inserted the new set. review_replies.review_id references
-- reviews(id) ON DELETE CASCADE (0001), so every refresh dropped the drafted,
-- approved and published replies, even for reviews Google sent back with the
-- same id. Sentry confirmed it on draft #358. It blocks REVIEW_REPLIES_LIVE.
--
-- WHAT CHANGES. Only the body of public.gbp_cache_reviews, replaced in place
-- with the same signature, the same SECURITY DEFINER and search_path '', the
-- same guard in the same order (the connection row FOR UPDATE, then revoked,
-- then the live site_reviews grant row FOR SHARE, all before any write), the
-- same answers and the same grants. When p_reviews is not null it now:
--   1. refuses (raises, so nothing is written) when a payload id is already
--      cached under another connection. 0062 raised a unique violation on
--      the insert in that case; this keeps that outcome and never moves a
--      row, or its reply, across connections or tenants;
--   2. deletes only this connection's rows whose id is not in the payload.
--      Their replies cascade with them, as the issue allows;
--   3. upserts the payload on reviews.id: a new id is inserted, a returning
--      id is updated in place (author, rating, comment, created_at_google,
--      owner_reply, and fetched_at = p_fetched_at), so its review_replies row
--      is never touched.
-- An empty array still empties the connection's cache; null still leaves it.
-- No table, column, constraint, policy or grant on a table changes.
--
-- MIRROR RELATIONSHIP. Argument names and answers are 0062's, so
-- src/app/_lib/gbp/store-postgres.ts is unchanged.
-- src/app/_lib/gbp/review-cache-migration.test.ts checks this file, and
-- scripts/review-cache-replies-scratch-proof.sh proves it on a throwaway
-- local cluster.
--
-- Preconditions: 0053 (review_replies.connection_id) and 0062
-- (gbp_cache_reviews) are present.

do $$
begin
  if to_regprocedure('public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb)') is null then
    raise exception '0071: apply 0062 first (gbp_cache_reviews is missing)';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'review_replies' and column_name = 'connection_id'
  ) then
    raise exception '0071: apply 0053 first (review_replies.connection_id is missing)';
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
  taken text;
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
  -- The grant row is locked too (compliance finding 2 on PR #199).
  perform 1 from public.consent_grants g
    where g.tenant_id = conn.tenant_id
      and g.class = 'site_reviews'
      and g.revoked_at is null
    for share;
  if not found then
    return 'no_consent';
  end if;

  if p_reviews is not null then
    -- 1. A payload id cached under another connection is refused, as 0062's
    -- insert refused it: nothing moves across connections or tenants.
    select r.id into taken
      from public.reviews r
      join jsonb_to_recordset(p_reviews) as p(id text) on p.id = r.id
     where r.connection_id <> p_connection_id
     limit 1;
    if taken is not null then
      raise exception 'gbp_cache_reviews: review % is cached under another connection', taken
        using errcode = 'unique_violation';
    end if;

    -- 2. Only the reviews that left the payload go; their replies cascade.
    delete from public.reviews r
     where r.connection_id = p_connection_id
       and not exists (
         select 1 from jsonb_to_recordset(p_reviews) as p(id text) where p.id = r.id
       );

    -- 3. A returning id is updated in place, so its reply row stays.
    insert into public.reviews (id, tenant_id, connection_id, author, rating, comment, created_at_google, owner_reply, fetched_at)
    select r.id, conn.tenant_id, p_connection_id, r.author, r.rating, r.comment, r.created_at_google, r.owner_reply, p_fetched_at
      from jsonb_to_recordset(p_reviews)
        as r(id text, author text, rating int, comment text, created_at_google timestamptz, owner_reply text)
    on conflict (id) do update
       set author = excluded.author,
           rating = excluded.rating,
           comment = excluded.comment,
           created_at_google = excluded.created_at_google,
           owner_reply = excluded.owner_reply,
           fetched_at = excluded.fetched_at
     where public.reviews.connection_id = p_connection_id;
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

-- DOWN (by hand): re-run the gbp_cache_reviews section of
-- 0062_gbp_store_transactions.sql (its CREATE OR REPLACE, REVOKE and GRANT).
-- That brings back the delete-all refresh, which drops replies on every
-- refresh: REVIEW_REPLIES_LIVE must be false before this is run.
