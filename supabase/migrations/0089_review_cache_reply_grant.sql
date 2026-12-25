-- 0089: the reply consent may refresh the review cache for drafting, issue #69.
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0071.
-- REVIEW_REPLIES_LIVE and GBP_ENABLED stay false in code.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY.
--
-- WHY. An owner who turns on drafted replies (`reviews`) and not reviews on the
-- site (`site_reviews`) got no drafts: the cache write required `site_reviews`.
--
-- WHAT CHANGES. Only public.gbp_cache_reviews: its consent check, and one block
-- after it. The rest of the body is 0071's. A live `reviews` grant is now enough
-- when p_snapshot is null, so the reviews are stored and nothing the site is
-- built from is written. With no live `site_reviews` grant, a review dated at or
-- before the reply grant, or undated, is left out of the payload (so a cached
-- copy goes too) unless it already has a reply row, which would cascade with it.
-- The application also requires `site_reviews` before it shows a review.
--
-- Until this is applied a reply-only run answers 'no_consent' and stores nothing.

do $$
begin
  if to_regprocedure('public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb)') is null then
    raise exception '0089: apply 0062 and 0071 first (gbp_cache_reviews is missing)';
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
  -- The grant row is locked too (compliance finding 2 on PR #199). The reply
  -- grant (`reviews`) may cache reviews to draft from, never a snapshot.
  perform 1 from public.consent_grants g
    where g.tenant_id = conn.tenant_id
      and (g.class = 'site_reviews' or (g.class = 'reviews' and p_snapshot is null))
      and g.revoked_at is null
    for share;
  if not found then
    return 'no_consent';
  end if;

  -- Only the reply grant: nothing posted before it, unless we hold a reply.
  if not exists (
    select 1 from public.consent_grants g
     where g.tenant_id = conn.tenant_id and g.class = 'site_reviews' and g.revoked_at is null
  ) and p_reviews is not null then
    select coalesce(jsonb_agg(e.item), '[]'::jsonb) into p_reviews
      from jsonb_array_elements(p_reviews) as e(item)
     where (e.item->>'created_at_google')::timestamptz > (
             select max(g.granted_at) from public.consent_grants g
              where g.tenant_id = conn.tenant_id and g.class = 'reviews' and g.revoked_at is null
           )
        or exists (
             select 1 from public.review_replies rr
              where rr.tenant_id = conn.tenant_id and rr.review_id = e.item->>'id'
           );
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
-- 0071_review_cache_keeps_replies.sql (its CREATE OR REPLACE, REVOKE and GRANT).
