-- 0067: take-down requests name what should come down, and a disputed photo
-- is held behind a plain placeholder while ops decides (issue #257).
-- APPLIED to elbcbgvlkhavoebnepes (north-leads) 2026-11-18 at 5:15 PM ET, version
-- 20261118221501, after the snapshot (0 requests) and the dry run. Brendan approved it on issue #257 (Nov 17 2026, 12:05 PM ET:
-- "CR #257: yes, approve migration 0067"). It is applied by hand, after the
-- pre-change snapshot and a BEGIN ... ROLLBACK dry run below, after 0039.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. Brendan, Nov 17 2026, 10:50 AM ET: "CR #257: yes, placeholder for now
-- and keep the site up". Until now every request was a request about the
-- whole site, and the only way to honor one was Take offline. A request can
-- now name a photo, which is swapped for a plain placeholder (never stock,
-- INV-29 bound 8) the moment it is stored, while the site stays up.
--
-- WHAT IT ADDS.
--
--   takedown_requests.scope     'site', 'photo' or 'text'. Not null, default
--                               'site', so every existing row reads as a
--                               whole-site request and today's behavior is
--                               kept: only 'site' rows hold a publish or a
--                               billing resume.
--   takedown_requests.target    the page or photo address, or a description,
--                               1 to 500 characters, no newlines. Required for
--                               'photo' and 'text', null allowed for 'site'.
--   takedown_requests.media_id  the tenant's own media id the target resolved
--                               to, for 'photo' only, or null.
--   the resolution check        widened to taken_offline, declined,
--                               photo_removed, text_fixed.
--   site_photo_holds            one row per hold on one tenant media id:
--                               request_id (null for a manual hold by ops),
--                               held_at and held_by, and once released,
--                               released_at, released_by and outcome
--                               ('removed' or 'restored'), all three together.
--                               At most one open hold per (tenant, media).
--                               RLS and grants as takedown_requests (0039).
--
-- WHAT DOES NOT CHANGE. No billing table, no serving rule, no existing row's
-- values. The served placeholder is decided in the app, per request.
--
-- MIRROR RELATIONSHIP. The lists and lengths are kept in step with
-- src/lib/providers/db/takedown-requests.ts and site-photo-holds.ts, and
-- src/lib/providers/db/takedown-scope-migration.test.ts checks this file
-- against them. scripts/takedown-holds-scratch-proof.sh applies it to a
-- throwaway local Postgres and proves the DOWN block restores the schema.
--
-- PRE-CHANGE SNAPSHOT (by hand, before the dry run; read only):
--   select count(*) as requests, count(*) filter (where resolved_at is null) as open_requests,
--          count(*) filter (where resolution = 'taken_offline') as taken_offline,
--          count(*) filter (where resolution = 'declined') as declined
--     from public.takedown_requests;
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--    where conrelid = 'public.takedown_requests'::regclass order by conname;
-- Keep both outputs with the apply note. After the apply, the same counts
-- must match and every row must read scope = 'site'.
--
-- DRY RUN (by hand): BEGIN; \i 0067_takedown_scope_and_photo_holds.sql;
-- select scope, count(*) from takedown_requests group by scope; ROLLBACK;
--
-- DOWN (by hand). The new table goes, the three columns go, and 0039's
-- resolution check comes back. A row closed as photo_removed or text_fixed
-- must be re-labeled declined first, or the restored check refuses it. Each
-- line below starting "--   " is one line of the down script;
-- takedown-scope-migration.test.ts and the scratch proof extract and run it.
--   update public.takedown_requests set resolution = 'declined' where resolution in ('photo_removed', 'text_fixed');
--   drop table if exists public.site_photo_holds;
--   alter table public.takedown_requests drop constraint if exists takedown_requests_resolution_check;
--   alter table public.takedown_requests add constraint takedown_requests_resolution_check check (resolution is null or resolution in ('taken_offline','declined'));
--   alter table public.takedown_requests drop column if exists media_id;
--   alter table public.takedown_requests drop column if exists target;
--   alter table public.takedown_requests drop column if exists scope;
--
-- Precondition: takedown_requests exists (0039) without a scope column, and
-- site_photo_holds does not exist.

do $$
begin
  if to_regclass('public.takedown_requests') is null then
    raise exception '0067: takedown_requests not found; apply 0039 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'takedown_requests' and column_name = 'scope'
  ) then
    raise exception '0067: takedown_requests.scope already exists';
  end if;
  if to_regclass('public.site_photo_holds') is not null then
    raise exception '0067: site_photo_holds already exists';
  end if;
end $$;

-- ------------------------------------------------- takedown_requests

alter table takedown_requests
  add column scope text not null default 'site' constraint takedown_requests_scope_check check (scope in ('site','photo','text')),
  add column target text constraint takedown_requests_target_check check (target is null or (length(btrim(target)) between 1 and 500 and target !~ '[\r\n]')),
  add column media_id uuid;

alter table takedown_requests
  add constraint takedown_requests_target_scope check (scope = 'site' or target is not null),
  add constraint takedown_requests_media_only_photo check (media_id is null or scope = 'photo');

alter table takedown_requests drop constraint takedown_requests_resolution_check;
alter table takedown_requests
  add constraint takedown_requests_resolution_check check (resolution is null or resolution in ('taken_offline','declined','photo_removed','text_fixed'));

comment on column takedown_requests.scope is
  'Issue #257: what the request asks to come down. site (the default, and every row before 0067), photo or text. Only site requests hold a publish or a billing resume.';
comment on column takedown_requests.target is
  'Issue #257: the page or photo address, or a description, as the requester gave it. Required for photo and text.';
comment on column takedown_requests.media_id is
  'Issue #257: the tenant media id a photo request resolved to, or null.';

-- ------------------------------------------------- site_photo_holds

create table site_photo_holds (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  media_id     uuid not null,
  request_id   uuid references takedown_requests(id) on delete set null,
  held_at      timestamptz not null default now(),
  held_by      text not null check (length(btrim(held_by)) between 1 and 128),
  released_at  timestamptz,
  released_by  text check (released_by is null or length(btrim(released_by)) between 1 and 128),
  outcome      text constraint site_photo_holds_outcome_check check (outcome is null or outcome in ('removed','restored')),
  -- Released means all three are set; open means none is.
  constraint site_photo_holds_released_whole check (
    (released_at is null and released_by is null and outcome is null)
    or (released_at is not null and released_by is not null and outcome is not null)
  ),
  constraint site_photo_holds_release_after_hold check (released_at is null or released_at >= held_at)
);

comment on table site_photo_holds is
  'Issue #257: a tenant photo shown as a plain placeholder while a take-down request about it is reviewed. request_id is null for a manual hold by ops.';

create unique index site_photo_holds_one_open on site_photo_holds (tenant_id, media_id) where released_at is null;
create index site_photo_holds_tenant_idx on site_photo_holds (tenant_id, held_at);

alter table site_photo_holds enable row level security;

create policy site_photo_holds_tenant_scoped on site_photo_holds for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table site_photo_holds from public, anon, authenticated, service_role;
grant select, insert, update on table site_photo_holds to service_role;

-- ------------------------------------------------------------ postcondition

do $$
declare
  r text;
begin
  if exists (select 1 from takedown_requests where scope <> 'site') then
    raise exception '0067: an existing request did not read as site';
  end if;
  if not has_table_privilege('service_role', 'public.site_photo_holds', 'UPDATE') then
    raise exception '0067: service_role cannot update site_photo_holds';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.site_photo_holds', 'SELECT') then
      raise exception '0067: site_photo_holds is readable by %', r;
    end if;
  end loop;
end $$;
