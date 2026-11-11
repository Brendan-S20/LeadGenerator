-- 0057: per-site index approval (issue #41, the indexing decision of
-- 2026-11-10, ADR-0055). NOT APPLIED. Brendan approves it on the PR (label
-- needs-brendan), and it is applied by hand after a BEGIN ... ROLLBACK dry
-- run. Nothing in this file changes what any host serves: the site route
-- reads the new columns, and a tenant with both null is noindex, which is
-- what every tenant is today.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. Brendan, 2026-11-10 at 3:04 PM ET, relayed by Helm: "I want it to be
-- approved by me first and then yes". A published site sends `index, follow`
-- only after Brendan approves that one site from the ops console. Owners
-- cannot set it; there is no bulk action and no auto-approve.
--
-- WHAT IT ADDS.
--
--   tenants.index_approved_at   when the site was approved for indexing;
--   tenants.index_approved_by   the operator who approved it (`operator:<id>`).
--                               Both set together by an approve and cleared
--                               together by a revoke. Both null means noindex.
--   index_approval_events       one row per approve and per revoke: who, when,
--                               the action, the page paths the approval covers
--                               (empty on a revoke) and, on a revoke, why
--                               (`operator`, `takedown_request`,
--                               `operator_hold`, `owner_takedown_request`,
--                               `billing_unpublish` for a pause, cancel or
--                               offboarding, and `republish` when a site
--                               goes live again with an approval still on
--                               it). Append-only, like 0032's publish ledger.
--
-- WHAT DOES NOT CHANGE. `resolve_published_tenant` and `resolve_custom_domain`
-- are untouched: approval decides robots, canonical, robots.txt and
-- sitemap.xml at serve time, never whether a host serves at all. No billing
-- table is read or written.
--
-- MIRROR RELATIONSHIP. Column names, the action list and the reason pattern
-- are kept in step with src/lib/providers/db/indexing.ts, and
-- src/lib/providers/db/indexing-migration.test.ts checks this file against it.
--
-- ACCESS. RLS on with no policy, so no role but service_role (which bypasses
-- RLS) reads a row. service_role gets select and insert only; the append-only
-- trigger refuses every update and delete.
--
-- NUMBERING. 0056 is open PR #183's; 0058 is held by another session. Renumber
-- at merge if another lands first.
--
-- Precondition: tenants exists with neither column; index_approval_events does
-- not exist; 0032's publish_rows_append_only() exists.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0057: tenants not found; apply 0001 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tenants' and column_name in ('index_approved_at', 'index_approved_by')
  ) then
    raise exception '0057: tenants already carries an index_approved column';
  end if;
  if to_regclass('public.index_approval_events') is not null then
    raise exception '0057: index_approval_events already exists';
  end if;
  if to_regprocedure('public.publish_rows_append_only()') is null then
    raise exception '0057: publish_rows_append_only() not found; apply 0032 first';
  end if;
end $$;

-- ---------------------------------------------------------------- columns

alter table tenants
  add column index_approved_at timestamptz,
  add column index_approved_by text check (index_approved_by is null or length(btrim(index_approved_by)) between 1 and 128),
  add constraint tenants_index_approval_whole check (
    (index_approved_at is null and index_approved_by is null)
    or (index_approved_at is not null and index_approved_by is not null)
  );

comment on column tenants.index_approved_at is
  'Issue #41: when Brendan approved this site for search indexing. Null means every page serves noindex.';
comment on column tenants.index_approved_by is
  'Issue #41: the operator who approved indexing (operator:<id>). Set and cleared with index_approved_at.';

-- ------------------------------------------------------------------ ledger

create table index_approval_events (
  id         bigint generated always as identity primary key,
  tenant_id  uuid not null references tenants(id) on delete cascade,
  action     text not null constraint index_approval_events_action_check check (action in ('approve','revoke')),
  actor      text not null check (length(btrim(actor)) between 1 and 128),
  paths      text[] not null default '{}' check (cardinality(paths) between 0 and 50),
  reason     text check (reason is null or reason ~ '^[a-z][a-z_]{0,39}$'),
  at         timestamptz not null default now()
);

comment on table index_approval_events is
  'Issue #41: every index approval and revocation, with the page list the approval covered. Append-only.';

create index index_approval_events_tenant_idx on index_approval_events (tenant_id, at desc);

create trigger index_approval_events_append_only before update or delete on index_approval_events
  for each row execute function publish_rows_append_only();

alter table index_approval_events enable row level security;

revoke all on table index_approval_events from public, anon, authenticated, service_role;
grant select, insert on table index_approval_events to service_role;

-- ------------------------------------------------------------ postcondition

do $$
declare
  r text;
begin
  if to_regclass('public.index_approval_events') is null then
    raise exception '0057: index_approval_events is missing';
  end if;
  if not (select relrowsecurity from pg_class where oid = to_regclass('public.index_approval_events')) then
    raise exception '0057: RLS is off on index_approval_events';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'index_approval_events') then
    raise exception '0057: index_approval_events carries a policy';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid = to_regclass('public.index_approval_events') and tgname = 'index_approval_events_append_only' and not tgisinternal
  ) then
    raise exception '0057: index_approval_events has no append-only trigger';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.index_approval_events', 'SELECT') then
      raise exception '0057: index_approval_events is readable by %', r;
    end if;
  end loop;
  if (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'tenants' and column_name in ('index_approved_at', 'index_approved_by')) <> 2 then
    raise exception '0057: tenants is missing an index_approved column';
  end if;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Additive: two nullable columns and one table. DOWN (by hand), only after
-- rolling back the code that reads them (every site then serves noindex,
-- which is what it served before this file):
--
--   drop table if exists index_approval_events;
--   alter table tenants drop constraint if exists tenants_index_approval_whole;
--   alter table tenants drop column if exists index_approved_by;
--   alter table tenants drop column if exists index_approved_at;
