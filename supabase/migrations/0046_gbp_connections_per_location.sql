-- 0046: Google Business Profile connections per location, and the review cache, issue #64.
-- APPLIED to production on Nov 9, 2026: supabase_migrations.schema_migrations
-- version 20261109174140 (0046_gbp_connections_per_location), read back
-- read-only on Dec 2, 2026. Do not apply it again. GBP_ENABLED stays false in
-- code until the rest of issue #64's list is met. The DOWN steps further down
-- stay documentation only.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT CHANGES.
--
--   gbp_connections   one row per connected location, not per tenant (issue
--                     #71 asked for this key so multi-location needs no second
--                     migration). Gains an id primary key, at most one live
--                     row per (tenant, location), and the sync snapshot: the
--                     profile's review link, its Maps link and Google's
--                     aggregate. The snapshot is Business Profile Content and
--                     is nulled by the purge below at 30 days (INV-6).
--   reviews           gains connection_id, so a cached review belongs to one
--                     location, and owner_reply.
--   action_class      gains 'site_reviews': the owner's consent to show the
--                     profile's reviews on their own site. Not a Google class
--                     (the site_photos precedent); it never satisfies a
--                     'reviews' lookup, so it can never authorize a reply.
--   purge_gbp_content(p_cutoff)
--                     deletes cached reviews fetched before the cutoff and
--                     nulls every snapshot fetched before it (keyed on
--                     snapshot_fetched_at, which only a snapshot write sets).
--                     Refuses a cutoff more than 30 days ago (too late to be
--                     compliant) or less than 1 day ago. Scheduled with 29
--                     days. Returns the count of reviews removed. The nightly
--                     schedule stays a comment below until Brendan turns it on.
--
-- COMPLIANCE. Reviewed by the compliance officer on PR #147, 2026-11-09: PASS
-- WITH CONDITIONS. M1 (the purge window), M2 (snapshot_fetched_at) and M3
-- (site_reviews; the average stored as returned) are in this file.
--
-- ACCESS. 0001 gave both tables the `tenant_scoped` policy, which lets an
-- owner's session read and write rows, including refresh_token_enc. This drops
-- that policy on both. RLS stays on with no policy, so only service_role (which
-- bypasses RLS) reads or writes. The app reads them server side only.
--
-- NUMBERING. As of 2026-11-09 open drafts hold 0044 (#146, business_locations)
-- and 0048 (#149, directory_listings); this PR's ADR is ADR-0045. This file
-- depends on neither migration and applies with or without them; renumber at
-- merge if the order changes.
--
-- NEEDS BRENDAN'S EXPLICIT PROD OK FOR EACH OF (Product review, 94ca5ae):
--   1. swapping gbp_connections' primary key from tenant_id to id;
--   2. reviews.connection_id NOT NULL (the guard refuses unless both tables
--      are empty);
--   3. ALTER TYPE action_class ADD VALUE 'site_reviews', which Postgres
--      cannot undo;
--   4. dropping the tenant_scoped RLS policies on gbp_connections and reviews;
--   5. the revoke and grant changes (service_role only);
--   6. the SECURITY DEFINER purge_gbp_content, which deletes reviews.
--
-- KEEPER REVIEW, 2026-11-09 (PASS WITH CONDITIONS), applied in this file:
--   1. at most one live connection per Google location across ALL tenants,
--      so two tenants can never cache the same location's reviews (reviews.id
--      is Google's review id and is a global key);
--   2. a review's tenant always matches its connection's tenant (composite
--      foreign key on (connection_id, tenant_id));
--   3. purge_gbp_content runs with search_path '' and names public.* objects;
--   4. the DOWN block restores the grants and policies this file removes.
--
-- MIRROR RELATIONSHIP. Column names follow src/app/_lib/gbp/store.ts, and
-- src/app/_lib/gbp/migration.test.ts checks this file against it.
--
-- Preconditions: both tables exist and are empty (0 rows in production on
-- Oct 24, 2026, read-only count in issue #64). The guard refuses otherwise,
-- because the new not-null connection_id has nothing to point old rows at.
--   select count(*) from gbp_connections;  -- 0
--   select count(*) from reviews;          -- 0

do $$
begin
  if to_regclass('public.gbp_connections') is null or to_regclass('public.reviews') is null then
    raise exception '0046: gbp_connections or reviews not found';
  end if;
  if exists (select 1 from gbp_connections) or exists (select 1 from reviews) then
    raise exception '0046: gbp_connections or reviews is not empty';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'gbp_connections' and column_name = 'id'
  ) then
    raise exception '0046: gbp_connections.id already exists';
  end if;
end $$;

-- ---------------------------------------------------------- gbp_connections

alter table gbp_connections drop constraint gbp_connections_pkey;
alter table gbp_connections add column id uuid not null default gen_random_uuid();
alter table gbp_connections add constraint gbp_connections_pkey primary key (id);

alter table gbp_connections
  add constraint gbp_connections_account_id_check check (account_id ~ '^[0-9]{1,32}$'),
  add constraint gbp_connections_location_id_check check (location_id ~ '^[0-9]{1,32}$'),
  add column new_review_uri text check (new_review_uri is null or new_review_uri ~ '^https://g\.page/r/[A-Za-z0-9_-]{6,128}/review$'),
  add column maps_uri text check (maps_uri is null or (maps_uri ~ '^https://' and length(maps_uri) <= 512)),
  add column snapshot_fetched_at timestamptz,
  add column average_rating numeric(3,2) check (average_rating is null or average_rating between 0 and 5),
  add column total_review_count int check (total_review_count is null or total_review_count >= 0);

alter table gbp_connections add constraint gbp_connections_snapshot_dated check (
  snapshot_fetched_at is not null
  or (new_review_uri is null and maps_uri is null and average_rating is null and total_review_count is null)
);

-- One live connection per Google location, whichever tenant holds it.
create unique index gbp_connections_live_location on gbp_connections (location_id) where revoked_at is null;
-- The target of reviews' composite foreign key.
alter table gbp_connections add constraint gbp_connections_id_tenant_key unique (id, tenant_id);
create index gbp_connections_tenant_idx on gbp_connections (tenant_id);

comment on table gbp_connections is
  'One row per connected Business Profile location (issues #64, #71). The snapshot columns are Business Profile Content, nulled at 30 days by purge_gbp_content.';

-- ------------------------------------------------------------- action_class

alter type action_class add value if not exists 'site_reviews';

-- ------------------------------------------------------------------ reviews

alter table reviews
  add column connection_id uuid not null,
  add column owner_reply text check (owner_reply is null or length(owner_reply) <= 4096);

-- A review belongs to one connection, and its tenant is that connection's tenant.
alter table reviews add constraint reviews_connection_tenant_fkey
  foreign key (connection_id, tenant_id) references gbp_connections (id, tenant_id) on delete cascade;

create index reviews_connection_idx on reviews (connection_id, created_at_google desc);
create index reviews_fetched_idx on reviews (fetched_at);

-- -------------------------------------------------------------------- access

drop policy if exists tenant_scoped on gbp_connections;
drop policy if exists tenant_scoped on reviews;
revoke all on gbp_connections, reviews from public, anon, authenticated;
grant select, insert, update, delete on gbp_connections, reviews to service_role;

-- --------------------------------------------------------------------- purge

create or replace function public.purge_gbp_content(p_cutoff timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  if p_cutoff is null then
    raise exception 'purge_gbp_content: p_cutoff must not be null';
  end if;
  if p_cutoff < now() - interval '30 days' then
    raise exception 'purge_gbp_content: p_cutoff is more than 30 days ago, which keeps Content past the cap';
  end if;
  if p_cutoff > now() - interval '1 day' then
    raise exception 'purge_gbp_content: p_cutoff must be at least 1 day ago';
  end if;
  delete from public.reviews where fetched_at < p_cutoff;
  get diagnostics removed = row_count;
  update public.gbp_connections
     set snapshot_fetched_at = null, new_review_uri = null, maps_uri = null, average_rating = null, total_review_count = null
   where snapshot_fetched_at < p_cutoff;
  return removed;
end $$;

revoke all on function public.purge_gbp_content(timestamptz) from public, anon, authenticated;
grant execute on function public.purge_gbp_content(timestamptz) to service_role;

-- Nightly, once Brendan turns it on (INV-6 wants an alert if it fails, which
-- the ops_alert cron carries; not wired here):
--   select cron.schedule('purge-gbp-content', '17 7 * * *',
--     $c$ select public.purge_gbp_content(now() - interval '29 days') $c$);

-- DOWN (by hand), only while both tables are still empty. Postgres cannot drop
-- an enum value: 'site_reviews' stays in action_class, unused, unless the type
-- is rebuilt, which no down here attempts. Every other change above is
-- reversed, grants and policies included: before this file, anon,
-- authenticated and service_role held all privileges on both tables
-- (Supabase's default privileges; measured on scratch Postgres 16) and both
-- carried 0001's tenant_scoped policy. Each line below starting "--   " is
-- one line of the down script; migration.test.ts extracts and checks it.
--   drop function if exists public.purge_gbp_content(timestamptz);
--   drop index if exists public.reviews_fetched_idx, public.reviews_connection_idx;
--   alter table public.reviews drop constraint reviews_connection_tenant_fkey;
--   alter table public.reviews drop column owner_reply, drop column connection_id;
--   drop index if exists public.gbp_connections_tenant_idx, public.gbp_connections_live_location;
--   alter table public.gbp_connections drop constraint gbp_connections_id_tenant_key;
--   alter table public.gbp_connections drop constraint gbp_connections_snapshot_dated;
--   alter table public.gbp_connections drop column total_review_count, drop column average_rating, drop column snapshot_fetched_at,
--     drop column maps_uri, drop column new_review_uri,
--     drop constraint gbp_connections_location_id_check, drop constraint gbp_connections_account_id_check;
--   alter table public.gbp_connections drop constraint gbp_connections_pkey;
--   alter table public.gbp_connections drop column id;
--   alter table public.gbp_connections add constraint gbp_connections_pkey primary key (tenant_id);
--   comment on table public.gbp_connections is null;
--   grant all on public.gbp_connections, public.reviews to anon, authenticated, service_role;
--   create policy tenant_scoped on public.gbp_connections for all using (public.owns_tenant(tenant_id)) with check (public.owns_tenant(tenant_id));
--   create policy tenant_scoped on public.reviews for all using (public.owns_tenant(tenant_id)) with check (public.owns_tenant(tenant_id));
