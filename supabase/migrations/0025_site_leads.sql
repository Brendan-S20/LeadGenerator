-- 0025: site_leads, the quote requests a published site takes (ADR-0028
-- decision 4; compliance ruling 2026-10-01, sprint ll1, Part 2, LF1 to LF10
-- and retention). Sprint ll2. NOT APPLIED by the author. The queen applies
-- migrations.
--
-- One row per request a visitor sent through a tenant's live quote form.
-- What it keeps: the tenant (required, cascades with the tenant), when it
-- arrived, the visitor's name and phone, an optional email and message, the
-- pack's one optional extra field (a small jsonb object), the pack, and
-- form_version (the sha256 of the labels and consent line the visitor saw).
-- Then the state the platform moves: notified_at and notify_attempts (the
-- owner's lead_received email), owner_seen_at, not_request_at (the owner
-- marked it not a request; it leaves the count), and purge_after.
--
-- What it does NOT keep: no IP address, no user agent, no referrer, no
-- cookie. The visitor throttle keys on an HMAC of the IP in the existing
-- magic_link_uses slots and never stores it.
--
-- Retention: purge_after defaults to 180 days after receipt, a CHECK holds it
-- there at most, and the guard trigger lets an update only move it earlier.
-- The daily purge (src/app/_lib/leads/purge.ts) pulls it to 30 days after a
-- subscription ends and deletes every row past it.
--
-- medical_dental is refused by the pack CHECK (LF4: leadForm null until an
-- INV-12 ruling on PHI and the BAA chain).
--
-- Access, the 0014 pattern: RLS on with no policies; every privilege revoked
-- from public, anon, authenticated and service_role; then service_role gets
-- select, insert and delete, and update on the five state columns only. The
-- request itself (name, phone, email, message, extra, pack, form_version,
-- received_at, tenant_id) can never be updated, by the grant and by the
-- trigger both. All application access goes through Db.siteLeads, keyed by
-- tenant; the one cross-tenant read returns counts only (LF7 fences every
-- other module out of this table).
--
-- PRECONDITION. 0001's tenants and pack names must exist, and site_leads must
-- not. The first statement refuses otherwise. Apply in one transaction.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0025: tenants not found; apply 0001 first';
  end if;
  if to_regclass('public.site_leads') is not null then
    raise exception '0025: site_leads already exists';
  end if;
end $$;

-- ---------------------------------------------------------------- 1. the table

create table site_leads (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants (id) on delete cascade,
  received_at      timestamptz not null default now(),
  name             text not null check (length(btrim(name)) between 1 and 100),
  phone            text not null check (length(btrim(phone)) between 7 and 32),
  email            text check (email is null or length(email) between 3 and 254),
  message          text check (message is null or length(message) <= 1000),
  extra            jsonb not null default '{}'::jsonb
                     constraint site_leads_extra_check check (jsonb_typeof(extra) = 'object' and pg_column_size(extra) <= 1024),
  pack             text not null
                     constraint site_leads_pack_check check (pack in (
                       'trades_emergency',
                       'trades_replacement',
                       'showroom_retail',
                       'auto_marine',
                       'professional_b2b'
                     )),
  form_version     text not null check (form_version ~ '^[0-9a-f]{64}$'),
  notified_at      timestamptz,
  notify_attempts  integer not null default 0 check (notify_attempts between 0 and 10),
  owner_seen_at    timestamptz,
  not_request_at   timestamptz,
  purge_after      timestamptz not null default (now() + interval '180 days'),
  constraint site_leads_purge_within_180_days check (purge_after <= received_at + interval '180 days')
);

comment on table site_leads is
  'Quote requests from a tenant''s live site form (ADR-0028). No IP or user agent. Deleted at purge_after: 180 days after receipt, or 30 days after the subscription ends, whichever is first.';

-- The owner's view and count read by tenant and time; the purge reads by
-- purge_after; the delivery retry reads the unnotified rows.
create index site_leads_tenant_received_idx on site_leads (tenant_id, received_at desc);
create index site_leads_purge_after_idx on site_leads (purge_after);
create index site_leads_unnotified_idx on site_leads (received_at) where notified_at is null;

-- -------------------------------------------------------------- 2. the guard

-- Only the state columns move, and purge_after only earlier. The grant below
-- already withholds update on every other column from service_role; this
-- holds the same rule for any role that ever gets a wider grant.
create function site_leads_guard_update() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.received_at is distinct from old.received_at
     or new.name is distinct from old.name
     or new.phone is distinct from old.phone
     or new.email is distinct from old.email
     or new.message is distinct from old.message
     or new.extra is distinct from old.extra
     or new.pack is distinct from old.pack
     or new.form_version is distinct from old.form_version then
    raise exception '0025: a stored request cannot be changed, only its state' using errcode = 'check_violation';
  end if;
  if new.purge_after > old.purge_after then
    raise exception '0025: purge_after may only move earlier' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger site_leads_guard_update
  before update on site_leads
  for each row execute function site_leads_guard_update();

-- ----------------------------------------------------------------------- RLS

alter table site_leads enable row level security;

revoke all on table site_leads from public, anon, authenticated, service_role;

grant select, insert, delete on table site_leads to service_role;
grant update (notified_at, notify_attempts, owner_seen_at, not_request_at, purge_after) on table site_leads to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one table, its indexes, one function and its trigger; nothing
-- existing is altered. Reversal discards every stored request, so it runs
-- only after the lead form code is reverted and LEAD_FORM_ENABLED is unset
-- everywhere, and only once the requests are deleted or exported under the
-- retention duty. By hand:
--
--   drop table if exists site_leads;
--   drop function if exists site_leads_guard_update();
