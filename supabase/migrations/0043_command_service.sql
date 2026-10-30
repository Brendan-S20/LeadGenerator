-- 0043: Command's service lines, issue #70: the named contact, quarterly call times and bookings,
-- quarterly refreshes and ad landing pages.
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   command_contacts     an operator's override of a tenant's named contact,
--                        always one of our own @customerready.app addresses.
--                        No row means the default, support@customerready.app,
--                        which lives in the application, not here.
--   call_slots           the open call times an operator sets in /ops. The
--                        North's calendar, so not tenant-keyed.
--   call_bookings        a Command owner's booking of one time. A reschedule
--                        cancels the row and books a new one, so the history
--                        stays. Cancel is written once, by the owner or ops.
--   quarterly_refreshes  one seasonal refresh: the operator's season note,
--                        then what changed and when the owner was emailed.
--   landing_pages        an ad landing page an operator made on the owner's
--                        request: one service, one area, its own /go/ path.
--
-- Until this is applied, the postgres backend's reads fail and the /account
-- and /ops sections show their read errors. Every customer-visible surface is
-- also behind COMMAND_SERVICE_ENABLED, a code flag that is false.
--
-- RULES HELD HERE, beside the application's.
--
--   - One live booking per time and one per tenant (partial unique indexes).
--   - A booking is only made on a time that is open, not withdrawn and not yet
--     started; a booked time cannot be withdrawn (the guard triggers).
--   - Only canceled_at and canceled_by change on a booking, both at once and
--     once. A booking row is never deleted but by its tenant's own deletion.
--   - reschedule_call_booking cancels and books in one transaction.
--   - One open refresh per tenant; its changes and closed_at are written once
--     together, then emailed_at once.
--   - One live landing page per path per tenant, at most 15 per tenant.
--
-- MIRROR RELATIONSHIP. The table names, the field lengths, the call length
-- range, the actors, the path rule and the landing cap are kept in step with
-- src/lib/providers/db/command-service.ts, and
-- command-service-migration.test.ts checks this file against it.
--
-- ACCESS: RLS on every table. The tenant tables carry the owns_tenant policy,
-- as 0042. call_slots carries no policy at all: no end user reads the
-- calendar directly. Application access goes through the service-role db
-- provider, every tenant method keyed by tenant slug (ADR-0017). No public,
-- anon or authenticated table access.
--
-- DOWN (by hand):
--   drop function reschedule_call_booking(uuid, uuid, uuid, text, text, timestamptz);
--   drop table landing_pages, quarterly_refreshes, call_bookings, call_slots, command_contacts;
--   drop function call_slots_guard(), call_bookings_guard(), quarterly_refreshes_guard(), landing_pages_guard();
--
-- Precondition: tenants exists; none of the five tables do.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0043: tenants not found';
  end if;
  if to_regclass('public.command_contacts') is not null or to_regclass('public.call_slots') is not null
     or to_regclass('public.call_bookings') is not null or to_regclass('public.quarterly_refreshes') is not null
     or to_regclass('public.landing_pages') is not null then
    raise exception '0043: a command service table already exists';
  end if;
end $$;

-- ------------------------------------------------------------ named contact

create table command_contacts (
  tenant_id      uuid primary key references tenants(id) on delete cascade,
  contact_email  text not null check (
                   contact_email = lower(btrim(contact_email))
                   and length(contact_email) between 6 and 254
                   and contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
                   and contact_email like '%@customerready.app'
                 ),
  set_by         text not null check (length(btrim(set_by)) between 1 and 128),
  set_at         timestamptz not null default now()
);

comment on table command_contacts is
  'Issue #70: an operator override of a tenant''s named contact. No row means support@customerready.app.';

-- ------------------------------------------------------------ call times

create table call_slots (
  id            uuid primary key default gen_random_uuid(),
  starts_at     timestamptz not null,
  minutes       integer not null check (minutes between 15 and 90),
  created_by    text not null check (length(btrim(created_by)) between 1 and 128),
  created_at    timestamptz not null default now(),
  withdrawn_at  timestamptz
);

comment on table call_slots is 'Issue #70: open quarterly call times an operator set in /ops.';

create index call_slots_open_idx on call_slots (starts_at) where withdrawn_at is null;

create table call_bookings (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  slot_id      uuid not null references call_slots(id),
  booked_by    text not null check (length(btrim(booked_by)) between 1 and 128),
  booked_at    timestamptz not null default now(),
  canceled_at  timestamptz,
  canceled_by  text check (canceled_by in ('owner', 'ops')),
  constraint call_bookings_canceled_pair check ((canceled_at is null) = (canceled_by is null))
);

comment on table call_bookings is 'Issue #70: a Command owner''s quarterly call booking. A reschedule cancels and books again.';

create unique index call_bookings_one_per_slot on call_bookings (slot_id) where canceled_at is null;
create unique index call_bookings_one_per_tenant on call_bookings (tenant_id) where canceled_at is null;
create index call_bookings_slot_idx on call_bookings (slot_id);

create function call_slots_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id <> old.id or new.starts_at <> old.starts_at or new.minutes <> old.minutes
     or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception '0043: only withdrawn_at may change on a call time';
  end if;
  if old.withdrawn_at is not null and new.withdrawn_at is distinct from old.withdrawn_at then
    raise exception '0043: a call time is withdrawn once';
  end if;
  if new.withdrawn_at is not null and exists (select 1 from call_bookings b where b.slot_id = new.id and b.canceled_at is null) then
    raise exception '0043: a booked call time cannot be withdrawn';
  end if;
  return new;
end $$;

create trigger call_slots_guard before update on call_slots
  for each row execute function call_slots_guard();

create function call_bookings_guard() returns trigger
language plpgsql
set search_path = public
as $$
declare
  s call_slots%rowtype;
begin
  if tg_op = 'DELETE' then
    -- A tenant's deletion cascades here after the tenant row is gone; let it.
    if exists (select 1 from tenants t where t.id = old.tenant_id) then
      raise exception '0043: a booking is kept';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.tenant_id <> old.tenant_id or new.slot_id <> old.slot_id
       or new.booked_by <> old.booked_by or new.booked_at <> old.booked_at then
      raise exception '0043: only the cancel may change on a booking';
    end if;
    if old.canceled_at is not null and (new.canceled_at is distinct from old.canceled_at or new.canceled_by is distinct from old.canceled_by) then
      raise exception '0043: a booking is canceled once';
    end if;
    return new;
  end if;
  if new.canceled_at is not null then
    raise exception '0043: a new booking is not canceled';
  end if;
  select * into s from call_slots where id = new.slot_id;
  if not found or s.withdrawn_at is not null or s.starts_at <= new.booked_at then
    raise exception '0043: that call time is not open';
  end if;
  return new;
end $$;

create trigger call_bookings_guard before insert or update or delete on call_bookings
  for each row execute function call_bookings_guard();

-- Cancel and book again in one transaction. P0002 when the booking is not
-- this tenant's or is already canceled; the guard's P0001, or a unique
-- violation, when the new time is not open, which rolls the cancel back too.
create function reschedule_call_booking(
  p_tenant uuid, p_booking uuid, p_slot uuid, p_by text, p_booked_by text, p_at timestamptz
) returns uuid
language plpgsql
set search_path = public
as $$
declare
  new_id uuid;
begin
  if p_by not in ('owner', 'ops') then
    raise exception '0043: unknown actor';
  end if;
  update call_bookings set canceled_at = p_at, canceled_by = p_by
   where id = p_booking and tenant_id = p_tenant and canceled_at is null;
  if not found then
    raise exception using errcode = 'P0002', message = '0043: no booking to move';
  end if;
  insert into call_bookings (tenant_id, slot_id, booked_by, booked_at)
  values (p_tenant, p_slot, p_booked_by, p_at)
  returning id into new_id;
  return new_id;
end $$;

-- ------------------------------------------------------------ quarterly refreshes

create table quarterly_refreshes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  season_note  text not null check (length(btrim(season_note)) between 1 and 600),
  started_by   text not null check (length(btrim(started_by)) between 1 and 128),
  started_at   timestamptz not null default now(),
  changes      text check (changes is null or length(btrim(changes)) between 1 and 2000),
  closed_at    timestamptz,
  emailed_at   timestamptz,
  constraint quarterly_refreshes_closed_pair check ((changes is null) = (closed_at is null)),
  constraint quarterly_refreshes_emailed_after_close check (emailed_at is null or closed_at is not null)
);

comment on table quarterly_refreshes is 'Issue #70: a Command tenant''s seasonal refresh, its note, what changed and the owner email.';

create unique index quarterly_refreshes_one_open on quarterly_refreshes (tenant_id) where closed_at is null;
create index quarterly_refreshes_order_idx on quarterly_refreshes (tenant_id, started_at desc);

create function quarterly_refreshes_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id <> old.id or new.tenant_id <> old.tenant_id or new.season_note <> old.season_note
     or new.started_by <> old.started_by or new.started_at <> old.started_at then
    raise exception '0043: only the close and the email may change on a refresh';
  end if;
  if (old.closed_at is not null and (new.closed_at is distinct from old.closed_at or new.changes is distinct from old.changes))
     or (old.emailed_at is not null and new.emailed_at is distinct from old.emailed_at) then
    raise exception '0043: a refresh is closed once and emailed once';
  end if;
  return new;
end $$;

create trigger quarterly_refreshes_guard before update on quarterly_refreshes
  for each row execute function quarterly_refreshes_guard();

-- ------------------------------------------------------------ landing pages

create table landing_pages (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  path          text not null check (length(path) <= 84 and path ~ '^/go/[a-z0-9]+(-[a-z0-9]+)*$'),
  service_name  text not null check (length(btrim(service_name)) between 1 and 80 and service_name !~ '[\r\n]'),
  area_name     text not null check (length(btrim(area_name)) between 1 and 80 and area_name !~ '[\r\n]'),
  request_note  text not null check (length(btrim(request_note)) between 1 and 300 and request_note !~ '[\r\n]'),
  created_by    text not null check (length(btrim(created_by)) between 1 and 128),
  created_at    timestamptz not null default now(),
  removed_at    timestamptz
);

comment on table landing_pages is 'Issue #70: an ad landing page, one service and one area, served at its /go/ path and in no menu.';

create unique index landing_pages_one_per_path on landing_pages (tenant_id, path) where removed_at is null;

create function landing_pages_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.tenant_id <> old.tenant_id or new.path <> old.path or new.service_name <> old.service_name
       or new.area_name <> old.area_name or new.request_note <> old.request_note
       or new.created_by <> old.created_by or new.created_at <> old.created_at then
      raise exception '0043: only removed_at may change on a landing page';
    end if;
    if old.removed_at is not null and new.removed_at is distinct from old.removed_at then
      raise exception '0043: a landing page is removed once';
    end if;
    return new;
  end if;
  if new.removed_at is not null then
    raise exception '0043: a new landing page is not removed';
  end if;
  if (select count(*) from landing_pages l where l.tenant_id = new.tenant_id and l.removed_at is null) >= 15 then
    raise exception '0043: at most 15 landing pages per tenant';
  end if;
  return new;
end $$;

create trigger landing_pages_guard before insert or update on landing_pages
  for each row execute function landing_pages_guard();

-- ------------------------------------------------------------ access

alter table command_contacts enable row level security;
alter table call_slots enable row level security;
alter table call_bookings enable row level security;
alter table quarterly_refreshes enable row level security;
alter table landing_pages enable row level security;

create policy command_contacts_tenant_scoped on command_contacts for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy call_bookings_tenant_scoped on call_bookings for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy quarterly_refreshes_tenant_scoped on quarterly_refreshes for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy landing_pages_tenant_scoped on landing_pages for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table command_contacts, call_slots, call_bookings, quarterly_refreshes, landing_pages
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table command_contacts to service_role;
grant select, insert, update on table call_slots, call_bookings, quarterly_refreshes, landing_pages to service_role;
revoke all on function call_slots_guard(), call_bookings_guard(), quarterly_refreshes_guard(), landing_pages_guard()
  from public, anon, authenticated;
revoke all on function reschedule_call_booking(uuid, uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function reschedule_call_booking(uuid, uuid, uuid, text, text, timestamptz) to service_role;

do $$
declare
  t text;
begin
  foreach t in array array['command_contacts', 'call_slots', 'call_bookings', 'quarterly_refreshes', 'landing_pages'] loop
    if has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      raise exception '0043: % is readable by a client role', t;
    end if;
  end loop;
end $$;
