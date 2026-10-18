-- 0032: publishing a customer site (ADR-0034, issues #41 and #1).
-- APPLIED to elbcbgvlkhavoebnepes 2026-10-18 at 2:10 AM ET,
-- version 20261018061042 (name 0032_publish_reviews),
-- after a BEGIN ... ROLLBACK dry run. PUBLISH_LIVE stays false, so nothing
-- publishes. Before it was applied, the app ran without it: with DATA_BACKEND=postgres and no 0032, the publish step refuses
-- (`unavailable`) and `resolve_published_tenant` answers 404 to the edge
-- lookup, so every tenant host keeps the share-token gate.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   publish_reviews   the owner's confirmation of the exact pages that will
--                     publish: who (account id and owner email), when, which
--                     served version (site_ref) and a digest of the bytes
--                     (pages_sha256). Append-only.
--   publish_events    every publish, every refused publish (with the reason
--                     code and the QA blocker rule ids, for ops) and every
--                     unpublish. Append-only.
--   resolve_published_tenant(p_slug)
--                     the one rule that decides whether <slug>.customerready.app
--                     serves without a share token. Returns 'live' or 'test'
--                     (the subscription's own mode) only when tenants.status
--                     is 'live', tenants.published_at is set and the
--                     subscription is 'active' with a known mode. Anything
--                     else is null. The middleware serves 'live' and serves
--                     'test' only while PUBLISH_TEST_MODE_ALLOWED is true in
--                     code (false). Same posture as 0027's
--                     resolve_custom_domain, which is unchanged.
--
-- Rows hold no page bytes, no token and no free text from the owner. The
-- result and rule values are fixed codes from src/app/_lib/publish/.
--
-- MIRROR RELATIONSHIP. Column names, the action list and the code patterns
-- are kept in step with src/lib/providers/db/publishing.ts, and
-- publish-migration.test.ts checks this file against it.
--
-- ACCESS: RLS on with no policy, so no role but service_role (which bypasses
-- RLS) reads a row. No public, anon or authenticated access. service_role
-- gets select and insert only; nothing updates or deletes a row.
--
-- Precondition: tenants, subscriptions and accounts exist; neither table yet
--   select to_regclass('public.publish_reviews'), to_regclass('public.publish_events');  -- both null

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.subscriptions') is null
     or to_regclass('public.accounts') is null then
    raise exception '0032: tenants, subscriptions or accounts not found';
  end if;
  if to_regclass('public.publish_reviews') is not null or to_regclass('public.publish_events') is not null then
    raise exception '0032: publish_reviews or publish_events already exists';
  end if;
end $$;

-- ------------------------------------------------------------------ tables

create table publish_reviews (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete cascade,
  account_id     text not null references accounts(id) on delete cascade,
  owner_email    text not null check (length(btrim(owner_email)) between 3 and 320 and position('@' in owner_email) > 1),
  site_ref       text not null check (length(btrim(site_ref)) between 1 and 128),
  pages_sha256   text not null check (pages_sha256 ~ '^[0-9a-f]{64}$'),
  paths          text[] not null check (cardinality(paths) between 1 and 50),
  confirmed_at   timestamptz not null default now()
);

create index publish_reviews_tenant_idx on publish_reviews (tenant_id, confirmed_at desc);

comment on table publish_reviews is
  'The owner confirmed these exact pages before publish (ADR-0034). Append-only.';

create table publish_events (
  id         bigint generated always as identity primary key,
  tenant_id  uuid not null references tenants(id) on delete cascade,
  action     text not null constraint publish_events_action_check check (action in ('publish','refused','unpublish')),
  result     text not null check (result ~ '^[a-z][a-z_]{0,39}$'),
  actor      text not null check (length(btrim(actor)) between 1 and 128),
  site_ref   text check (site_ref is null or length(btrim(site_ref)) between 1 and 128),
  rules      text[] not null default '{}' check (cardinality(rules) <= 50),
  at         timestamptz not null default now(),
  -- A publish names the version it put live; the public host serves only that one.
  constraint publish_events_publish_has_ref check (action <> 'publish' or site_ref is not null)
);

create index publish_events_tenant_idx on publish_events (tenant_id, at desc, id desc);

comment on table publish_events is
  'Every publish, refused publish and unpublish, with the reason code and QA blocker rule ids (ADR-0034). Append-only.';

create function publish_rows_append_only() returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '0032: % is append-only', tg_table_name using errcode = 'check_violation';
end $$;

create trigger publish_reviews_append_only before update or delete on publish_reviews
  for each row execute function publish_rows_append_only();
create trigger publish_events_append_only before update or delete on publish_events
  for each row execute function publish_rows_append_only();

alter table publish_reviews enable row level security;
alter table publish_events enable row level security;

revoke all on table publish_reviews from public, anon, authenticated, service_role;
revoke all on table publish_events from public, anon, authenticated, service_role;
grant select, insert on table publish_reviews to service_role;
grant select, insert on table publish_events to service_role;

-- ---------------------------------------------------------------- the rule

create function resolve_published_tenant(p_slug text) returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when s.live then 'live' else 'test' end
  from tenants t
  join subscriptions s on s.tenant_id = t.id
  where t.slug = lower(p_slug)
    and t.status = 'live'
    and t.published_at is not null
    and s.state = 'active'
    and s.live is not null
  limit 1
$$;

revoke all on function resolve_published_tenant(text) from public, anon, authenticated;
grant execute on function resolve_published_tenant(text) to service_role;

-- ------------------------------------------------------------ postcondition

-- Refuses the transaction unless both tables exist with RLS on and no
-- policy, both append-only triggers exist, and the function exists.
do $$
declare
  t text;
begin
  foreach t in array array['publish_reviews', 'publish_events'] loop
    if to_regclass('public.' || t) is null then
      raise exception '0032: public.% is missing', t;
    end if;
    if not (select relrowsecurity from pg_class where oid = to_regclass('public.' || t)) then
      raise exception '0032: RLS is off on public.%', t;
    end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then
      raise exception '0032: public.% carries a policy', t;
    end if;
    if not exists (
      select 1 from pg_trigger
      where tgrelid = to_regclass('public.' || t) and tgname = t || '_append_only' and not tgisinternal
    ) then
      raise exception '0032: public.% has no append-only trigger', t;
    end if;
  end loop;
  if to_regprocedure('public.resolve_published_tenant(text)') is null then
    raise exception '0032: resolve_published_tenant(text) is missing';
  end if;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Additive: two new tables and two new functions, nothing existing is
-- altered. Reversal, by hand, only after rolling back the code that reads
-- and writes them (the rows are lost, and every published tenant host falls
-- back to the share-token gate on its next request):
--
--   drop function if exists resolve_published_tenant(text);
--   drop table if exists publish_events;
--   drop table if exists publish_reviews;
--   drop function if exists publish_rows_append_only();
