-- 0044: business locations, issue #71 (Command multi-location).
-- APPLIED to production on Nov 9, 2026: supabase_migrations.schema_migrations
-- version 20261109193602 (0044_business_locations), read back read-only on
-- Dec 2, 2026. Do not apply it again; the precondition below refuses anyway.
-- The DOWN steps further down stay documentation only.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   business_locations    one row per place a tenant does business from: its
--                         own name, address or service-area-only flag, phone,
--                         hours, towns, services, licenses if they differ, the
--                         owner's own Google Business Profile location id once
--                         connected, and its status (draft, confirmed, removed).
--   location_events       append-only audit trail: who confirmed a location's
--                         NAP and when, who confirmed a removal and when. The
--                         same shape of record fact_attestations keeps for the
--                         single set of facts today.
--
-- DRY RUN. Before applying, count the business_facts rows the backfill skips.
-- Each skipped tenant keeps rendering from business_facts as today:
--
--   select count(*) from business_facts f where not (
--     f.city is not null and length(btrim(f.city)) between 1 and 80
--     and f.region is not null and length(btrim(f.region)) between 2 and 40
--     and f.phone is not null and length(btrim(f.phone)) between 7 and 32
--     and length(btrim(f.display_name)) between 1 and 120
--     and (f.street is null or length(btrim(f.street)) <= 200));
--
-- BACKFILL. Every tenant with a business_facts row gets exactly one location,
-- position 1, status confirmed, copied from that row (its NAP was already
-- confirmed through the existing step), with one 'backfill' event. A tenant
-- with no business_facts row (a preview prospect) gets none; the application
-- treats "no rows" as the single implicit location read from business_facts,
-- so every existing site renders exactly as it does today
-- (src/lib/locations/index.ts, locationsForTenant).
--
-- RULES HELD HERE, beside the application's (src/lib/locations/index.ts):
--
--   - At most 5 locations that are not removed, per tenant (the launch cap,
--     Brendan, Oct 24). The tier rule (Foundation and Growth stay at 1,
--     Command includes 3) lives in the application, because the tier lives in
--     the subscription and a downgrade path has to see it first.
--   - One location per slug per tenant among those not removed.
--   - Position 1 is the main location, one per tenant, and it cannot be removed.
--   - A service-area-only location stores no street (Google, "Chains & brands"
--     and "Address" rules, support.google.com/business/answer/3038177).
--   - A confirmed location carries who confirmed it and when; a removed one
--     carries who confirmed the removal and when. Removal is final.
--   - location_events is append-only.
--
-- NOT TOUCHED. gbp_connections keeps tenant_id as its primary key. Keying it
-- per location is #64's migration, reviewed by the compliance officer.
-- business_facts is read, never altered.
--
-- ACCESS, as 0042 and 0043: every privilege on both tables and both functions
-- is revoked from public, anon and authenticated; service_role gets select,
-- insert and update on business_locations (a removal is a status, never a
-- delete), select and insert on location_events, and execute on the two
-- trigger functions. RLS is on both tables with the owns_tenant policy as a
-- second lock. Application access goes through the service-role db provider
-- (ADR-0017). No public, anon or authenticated table access.
--
-- DOWN (by hand):
--   drop table location_events, business_locations;
--   drop function business_locations_guard(), location_events_append_only();
--
-- Precondition: tenants and business_facts exist; neither new table does.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.business_facts') is null then
    raise exception '0044: tenants or business_facts not found';
  end if;
  if to_regclass('public.business_locations') is not null or to_regclass('public.location_events') is not null then
    raise exception '0044: a location table already exists';
  end if;
end $$;

-- ------------------------------------------------------------ locations

create table business_locations (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  position            int not null check (position between 1 and 5),
  slug                text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60),
  display_name        text not null check (length(btrim(display_name)) between 1 and 120),
  service_area_only   boolean not null default false,
  street              text check (street is null or length(street) <= 200),
  city                text not null check (length(btrim(city)) between 1 and 80),
  region              text not null check (length(btrim(region)) between 2 and 40),
  postal_code         text check (postal_code is null or postal_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
  phone               text not null check (length(btrim(phone)) between 7 and 32),
  hours               jsonb,
  service_area        text[] not null default '{}',
  services            text[] not null default '{}',
  licenses            jsonb not null default '[]'::jsonb,
  gbp_location_id     text check (gbp_location_id is null or length(gbp_location_id) <= 200),
  status              text not null default 'draft' check (status in ('draft','confirmed','removed')),
  confirmed_by        text,
  confirmed_at        timestamptz,
  removed_by          text,
  removed_at          timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint business_locations_sab_no_street check (not service_area_only or street is null),
  constraint business_locations_storefront_street check (service_area_only or street is not null),
  constraint business_locations_confirmed check (
    status <> 'confirmed' or (confirmed_by is not null and confirmed_at is not null)
  ),
  constraint business_locations_removed check (
    (status = 'removed') = (removed_by is not null and removed_at is not null)
  ),
  constraint business_locations_main_stays check (not (position = 1 and status = 'removed'))
);

create unique index business_locations_live_slug on business_locations (tenant_id, slug) where status <> 'removed';
create unique index business_locations_live_position on business_locations (tenant_id, position) where status <> 'removed';
create index business_locations_tenant_idx on business_locations (tenant_id);

-- The launch cap and the one-way removal, held against any writer.
create function business_locations_guard() returns trigger
language plpgsql set search_path = public as $$
declare live int;
begin
  if tg_op = 'UPDATE' and old.status = 'removed' then
    raise exception 'business_locations: a removed location is final';
  end if;
  if tg_op = 'UPDATE' and new.tenant_id <> old.tenant_id then
    raise exception 'business_locations: tenant_id cannot change';
  end if;
  if new.status <> 'removed' and (tg_op = 'INSERT' or old.status = 'removed') then
    select count(*) into live from business_locations
      where tenant_id = new.tenant_id and status <> 'removed' and id <> new.id;
    if live >= 5 then
      raise exception 'business_locations: at most 5 locations per tenant';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger business_locations_guard before insert or update on business_locations
  for each row execute function business_locations_guard();

-- ------------------------------------------------------------ audit trail

create table location_events (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  location_id   uuid not null references business_locations(id) on delete cascade,
  kind          text not null check (kind in ('backfill','confirmed','removed')),
  actor         text,
  nap_sha256    text check (nap_sha256 is null or nap_sha256 ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz not null default now()
);

create index location_events_location_idx on location_events (location_id, created_at desc);

create function location_events_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from business_locations where id = old.location_id) then
    return old; -- the cascade from a tenant's own deletion
  end if;
  raise exception 'location_events is append-only';
end $$;

create trigger location_events_append_only before update or delete on location_events
  for each row execute function location_events_append_only();

-- ------------------------------------------------------------ access

alter table business_locations enable row level security;
alter table location_events enable row level security;

create policy tenant_scoped on business_locations for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy tenant_scoped_read on location_events for select using (owns_tenant(tenant_id));
create policy tenant_scoped_insert on location_events for insert with check (owns_tenant(tenant_id));

revoke all on table business_locations, location_events from public, anon, authenticated, service_role;
grant select, insert, update on table business_locations to service_role;
grant select, insert on table location_events to service_role;
revoke all on function business_locations_guard(), location_events_append_only() from public, anon, authenticated;
grant execute on function business_locations_guard(), location_events_append_only() to service_role;

-- ------------------------------------------------------------ backfill

-- One location per tenant that has confirmed facts. A row missing a city,
-- region or phone, or holding a value longer than its CHECK allows, is skipped
-- and keeps rendering from business_facts as today; the DRY RUN count in the
-- header shows how many that is before anything is committed. The filter below
-- and that count are the same predicate. A ZIP that does not match the
-- postal_code CHECK is stored as null rather than skipping the tenant, and the
-- slug is cut to 60 characters, so neither can fail the insert.
insert into business_locations (
  tenant_id, position, slug, display_name, service_area_only, street, city, region, postal_code,
  phone, hours, service_area, services, status, confirmed_by, confirmed_at
)
select
  f.tenant_id,
  1,
  coalesce(nullif(btrim(left(btrim(regexp_replace(lower(f.city), '[^a-z0-9]+', '-', 'g'), '-'), 60), '-'), ''), 'main'),
  btrim(f.display_name),
  f.street is null or btrim(f.street) = '',
  nullif(btrim(f.street), ''),
  btrim(f.city),
  btrim(f.region),
  case when f.postal_code ~ '^[0-9]{5}(-[0-9]{4})?$' then f.postal_code end,
  btrim(f.phone),
  f.hours,
  f.service_area,
  coalesce(array(select s->>'name' from jsonb_array_elements(f.services) s where s->>'name' is not null), '{}'),
  'confirmed',
  coalesce(f.confirmed_by, 'backfill:0044'),
  f.confirmed_at
from business_facts f
where f.city is not null and length(btrim(f.city)) between 1 and 80
  and f.region is not null and length(btrim(f.region)) between 2 and 40
  and f.phone is not null and length(btrim(f.phone)) between 7 and 32
  and length(btrim(f.display_name)) between 1 and 120
  and (f.street is null or length(btrim(f.street)) <= 200);

insert into location_events (tenant_id, location_id, kind, actor)
select l.tenant_id, l.id, 'backfill', 'backfill:0044' from business_locations l;
