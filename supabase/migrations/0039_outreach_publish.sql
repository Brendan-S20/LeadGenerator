-- 0039: outreach publishing and take-down requests (issue #98, the ADR-0034
-- amendment). NOT APPLIED. Brendan approves it on the PR (label approval:
-- migration), and it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY THIS EXISTS. Brendan decided on 2026-10-28 that we publish a prospect's
-- site before the business buys, the way a directory lists a business; the
-- owner buys to take it over, or asks us to take it down. The operator's
-- outreach publish (`publishOutreach`, src/app/_lib/publish/outreach.ts)
-- moves an unclaimed tenant to live and writes a `publish_events` row with
-- result 'outreach'. 0035's `resolve_published_tenant` answers only for a
-- subscription that is active or past due, so an outreach site would never
-- serve. And a business needs somewhere to ask for removal.
--
-- WHAT CHANGES.
--
--   1. `resolve_published_tenant` gains a second branch. The paid branch is
--      0035's exactly: live, published, plan active or past due with a known
--      mode, answering the plan's mode. The outreach branch answers 'live' for
--      a tenant that is live and published, whose newest publish row has
--      result 'outreach', and that nobody has bought: no subscription row, or
--      one in 'none' or 'claimed' (an owner part way through checkout keeps
--      the site up). A paid plan takes the paid branch first. A canceled plan
--      answers nothing on either branch. `resolve_custom_domain` is not
--      changed: an outreach site has no custom domain.
--
--   2. `takedown_requests`, one row per request from the public form at
--      /takedown/<slug>: who is asking (name, email, a closed relationship
--      list), an optional message, when it came in, and how ops closed it.
--      Ops reads it at /ops/takedowns and closes a tenant's open requests by
--      taking the site offline with the 'owner_takedown_request' cause.
--
-- WHAT DOES NOT CHANGE. No new enum or CHECK for the new causes and actors:
-- `publish_events.result` is held to a pattern (`^[a-z][a-z_]{0,39}$`) and
-- `actor` to a length, so 'outreach', 'operator_hold',
-- 'owner_takedown_request' and 'operator:<id>' fit 0032 as written.
-- `tenants.status` already has 'paused', which Take offline writes. Billing
-- tables are not touched.
--
-- MIRROR RELATIONSHIP. The outreach branch is read by `servesAsOutreach` in
-- src/app/_lib/publish/outreach.ts for the take-down notice; the table's
-- name, lists and lengths are kept in step with
-- src/lib/providers/db/takedown-requests.ts. outreach-publish-migration.test.ts
-- checks this file against both.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0037. Application access goes
-- through the service-role db provider, every method keyed by tenant slug
-- except the ops queue (ADR-0017's fence). service_role may select, insert
-- and update; no delete grant, so a request stays on record.
--
-- RETENTION. A request holds a name and an email. It is kept while the
-- tenant exists (on delete cascade). A retention window like 0034's for
-- /start requests is a follow-up, named in the ADR-0034 amendment.
--
-- DOWN (by hand, restores 0035's resolve_published_tenant exactly):
--   drop table takedown_requests;
--   create or replace function resolve_published_tenant(p_slug text) returns text
--   language sql stable security definer set search_path = public as $$
--     select case when s.live then 'live' else 'test' end
--     from tenants t join subscriptions s on s.tenant_id = t.id
--     where t.slug = lower(p_slug) and t.status = 'live' and t.published_at is not null
--       and s.state in ('active', 'past_due') and s.live is not null
--     limit 1
--   $$;
--
-- Precondition: tenants, subscriptions and publish_events exist;
-- takedown_requests does not.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.subscriptions') is null then
    raise exception '0039: tenants or subscriptions not found; apply 0001 first';
  end if;
  if to_regclass('public.publish_events') is null then
    raise exception '0039: publish_events not found; apply 0032 first';
  end if;
  if to_regclass('public.takedown_requests') is not null then
    raise exception '0039: takedown_requests already exists';
  end if;
end $$;

-- ---------------------------------------------------------------- the rule

create or replace function resolve_published_tenant(p_slug text) returns text
language sql
stable
security definer
set search_path = public
as $$
  select r.mode
  from (
    select case
      when s.state in ('active', 'past_due') and s.live is not null
        then case when s.live then 'live' else 'test' end
      when coalesce(s.state, 'none') in ('none', 'claimed')
        and (
          select e.result
          from publish_events e
          where e.tenant_id = t.id and e.action = 'publish'
          order by e.at desc, e.id desc
          limit 1
        ) = 'outreach'
        then 'live'
    end as mode
    from tenants t
    left join subscriptions s on s.tenant_id = t.id
    where t.slug = lower(p_slug)
      and t.status = 'live'
      and t.published_at is not null
  ) r
  where r.mode is not null
  limit 1
$$;

-- ---------------------------------------------------------------- the table

create table takedown_requests (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  requester_name   text not null check (length(btrim(requester_name)) between 1 and 120 and requester_name !~ '[\r\n]'),
  requester_email  text not null check (length(btrim(requester_email)) between 3 and 320 and position('@' in requester_email) > 1),
  relationship     text not null constraint takedown_requests_relationship_check check (relationship in ('owner','staff','other')),
  message          text check (message is null or length(btrim(message)) between 1 and 1000),
  received_at      timestamptz not null default now(),
  resolved_at      timestamptz,
  resolved_by      text check (resolved_by is null or length(btrim(resolved_by)) between 1 and 128),
  resolution       text constraint takedown_requests_resolution_check check (resolution is null or resolution in ('taken_offline','declined')),
  -- Closed means all three are set; open means none is.
  constraint takedown_requests_resolved_whole check (
    (resolved_at is null and resolved_by is null and resolution is null)
    or (resolved_at is not null and resolved_by is not null and resolution is not null)
  )
);

comment on table takedown_requests is
  'Issue #98: a business asking us to take its outreach site down. Ops closes a tenant''s open requests when it takes the site offline at the business''s request.';

create index takedown_requests_tenant_idx on takedown_requests (tenant_id, received_at);
create index takedown_requests_open_idx on takedown_requests (received_at) where resolved_at is null;

alter table takedown_requests enable row level security;

create policy takedown_requests_tenant_scoped on takedown_requests for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table takedown_requests from public, anon, authenticated, service_role;
grant select, insert, update on table takedown_requests to service_role;

-- ------------------------------------------------------------ postcondition

do $$
declare
  r text;
begin
  if not has_function_privilege('service_role', 'public.resolve_published_tenant(text)', 'EXECUTE') then
    raise exception '0039: service_role cannot execute resolve_published_tenant';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.resolve_published_tenant(text)', 'EXECUTE') then
      raise exception '0039: % can execute resolve_published_tenant', r;
    end if;
    if has_table_privilege(r, 'public.takedown_requests', 'SELECT') then
      raise exception '0039: takedown_requests is readable by %', r;
    end if;
  end loop;
end $$;
