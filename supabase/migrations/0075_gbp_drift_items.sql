-- 0075: owner-approval items for the Command drift check (issue #64, slice 64-B).
--
-- NOT APPLIED. Brendan applies migrations by hand after approval.
-- Do not apply it until the drift item purge in `gbp-purge` is deployed.
--
-- One row per proposed profile change and the owner's decision on it. The
-- values shown are our confirmed ones, never Google's. `changes[].seen` is a
-- keyed HMAC (server secret) derived from what Google showed, and `plan_id` is
-- the sha256 of the plan's patch with those, the id the owner approves by. A
-- value derived from Google's is Content (INV-6, docs/03 ruling 2026-09-20), so
-- the app deletes rows older than 29 days (nightly `gbp-purge`), a location's
-- rows on disconnect, and a tenant's rows when `profile_info` is turned off.
-- Nothing here writes to Google.

do $$
begin
  if not exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'gbp_manager_invites') then
    raise exception '0075 needs 0051 (gbp_manager_invites)';
  end if;
end $$;

create table public.gbp_drift_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  location_id text not null,
  plan_id text not null check (plan_id ~ '^[0-9a-f]{64}$'),
  changes jsonb not null,
  state text not null default 'open' check (state in ('open', 'approved', 'dismissed', 'superseded')),
  opened_at timestamptz not null default now(),
  decided_at timestamptz
);

-- At most one open item per tenant and location.
create unique index gbp_drift_items_open_location on public.gbp_drift_items (tenant_id, location_id) where state = 'open';

alter table public.gbp_drift_items enable row level security;

-- DOWN (by hand).
--   drop table public.gbp_drift_items;
