-- Owner photo links: a hashed single-use credential, the site_photos consent
-- class, and the owner media record. Sprint 2026-09-25-r, ADR-0019 slice A
-- (decisions 1, 3, 4 and 5), INV-1 (amendment 2026-09-25, the site_photos
-- class), INV-14 (ruling 2026-09-25, consent wording version 1).
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHAT IT DOES. Five things, all additive, none editing an applied file.
--
--   1. photo_requests (0002) stops holding its credential. `token_sha256` is
--      the SHA-256 of the 16 random bytes the mint CLI prints once; the
--      plaintext `token` column is retired to null by CHECK (its NOT NULL
--      dropped, its partial index dropped; the column stays so 0002 stands).
--      A link dies at the first of: `expires_at` (14 days, capped by CHECK),
--      `completed_at` (the owner tapped I'm done; 0002's column, kept as the
--      done mark rather than adding a second one), `max_photos` accepted
--      (24), `superseded_at` (a newer link for the tenant), `revoked_at` (an
--      operator revoke). `account_id` names the claimed account the link was
--      minted for; `consent_grant_id` points at the grant the owner's Agree
--      tap wrote. At most one open link per tenant, by partial unique index.
--
--   2. photo_request_by_token (0002, execute-revoked by 0010) is dropped.
--      Server code looks a link up by digest as the service role.
--
--   3. consent_grants gains class `site_photos` and method `photo_link`
--      (ADR-0019 decision 4). A photo_link grant is always site_photos, by
--      CHECK. Not class `media`: that is INV-1's Google class, and a site
--      grant must never satisfy a profile-photo lookup. The ledger's
--      append-only trigger (0001) is untouched.
--
--   4. media gains the owner upload record: width, height, bytes (of the
--      stored master), content_sha256 (of the bytes as received, so a repeat
--      upload finds the existing row; a digest, never the bytes), and
--      client_upload_id (the slice B JavaScript retry key; null from the
--      plain form). One CHECK makes an owner_upload row complete: a request,
--      a slot, a pending-or-later review status, sizes inside the re-encode's
--      bounds, and a storage path that is exactly
--      `owner-photos/<tenant_id>/<media id>/master.jpg`, so no third-party
--      URL and no slug is ever an owner media pointer.
--
--   5. Two guard triggers, because they fire for every role, service_role
--      included:
--        photo_requests_guard       the credential, tenant, account, pack,
--                                   expiry and cap never change; the three
--                                   death marks are set once; the grant
--                                   pointer moves only to a live site_photos
--                                   photo_link grant of the same tenant that
--                                   names this link.
--        media_owner_upload_guard   an owner_upload insert names a live link
--                                   of its own tenant, carries that link's
--                                   current grant (consent before bytes, at
--                                   the row), is born pending with no review
--                                   fields, and fits the caps: 24 per link, 3
--                                   per slot, 60 pending or approved per
--                                   tenant. It locks the link row first, so
--                                   concurrent uploads are counted in turn.
--                                   After insert, an owner row's provenance
--                                   never changes (its consent_grant_id is
--                                   the grant in force at upload, forever:
--                                   the INV-14 ruling's re-consent rule 3),
--                                   and withdrawn is terminal (the operator
--                                   withdraw removes the bytes first, U2).
--
-- ACCESS, the 0007 pattern tightened the 0009 way, per ADR-0019 decision 5
-- ("both tables service role only"). photo_requests: every privilege revoked
-- from public, anon, authenticated and service_role, then service_role gets
-- select, insert, and update of exactly the five lifecycle columns. No
-- delete: a dead link is a record, and a tenant delete still cascades (a
-- foreign key action runs as the table owner). media: every privilege revoked
-- from public, anon and authenticated. service_role keeps its grants on media,
-- which the stock store (0011) relies on. The tenant_scoped policies stay and
-- now apply to no role; nothing in the app reaches either table as anon or
-- authenticated (accounts do not use Supabase Auth, 0003).
--
-- PRECONDITION, run first; all must hold. photo_requests has been empty since
-- 0002 (the queen verified it on 2026-09-24 for 0010), and 0011's guard left
-- no owner_upload row. The guard below re-checks both and applies nothing if
-- either fails.
--
--   select count(*) from photo_requests;                          -- must be 0
--   select count(*) from media where license = 'owner_upload';    -- must be 0
--   select conname from pg_constraint
--    where conrelid = 'consent_grants'::regclass and conname = 'consent_grants_method_check';  -- must return one row
--
-- VERIFY AFTER:
--
--   select to_regprocedure('public.photo_request_by_token(text)');            -- null
--   select has_table_privilege('anon', 'photo_requests', 'select');            -- false
--   select has_table_privilege('authenticated', 'media', 'select');            -- false
--   select has_table_privilege('service_role', 'photo_requests', 'delete');    -- false
--   select 'site_photos' = any(enum_range(null::action_class)::text[]);      -- true

-- ------------------------------------------------------------------- guard

do $guard$
declare n_requests bigint; n_owner bigint;
begin
  select count(*) into n_requests from photo_requests;
  select count(*) into n_owner from media where license = 'owner_upload';
  if n_requests > 0 or n_owner > 0 then
    raise exception 'migration 0012 refused: % photo_requests row(s) and % owner_upload media row(s) exist (ADR-0019 decision 5 requires zero). Do not edit 0012; stop and ask.', n_requests, n_owner;
  end if;
end
$guard$;

-- ---------------------------------------------------- 3. the consent class

alter type action_class add value if not exists 'site_photos';

alter table consent_grants drop constraint consent_grants_method_check;
alter table consent_grants
  add constraint consent_grants_method_check
    check (method in ('publish_flow', 'portal_toggle', 'signed_agreement', 'photo_link')),
  -- Compared as text: an enum value added in this migration cannot be used as
  -- a literal until it commits.
  add constraint consent_grants_photo_link_is_site_photos
    check (method <> 'photo_link' or class::text = 'site_photos');

-- ------------------------------------------------ 1. photo_requests rework

drop index if exists photo_requests_token;

alter table photo_requests
  alter column token drop not null,
  add constraint photo_requests_token_retired check (token is null),
  add column token_sha256 text not null
    constraint photo_requests_token_sha256_key unique
    constraint photo_requests_token_sha256_shape check (token_sha256 ~ '^[0-9a-f]{64}$'),
  add column account_id text not null references accounts(id) on delete restrict,
  add column max_photos int not null default 24
    constraint photo_requests_max_photos_range check (max_photos between 1 and 24),
  add column revoked_at timestamptz,
  add column superseded_at timestamptz,
  add column consent_grant_id uuid references consent_grants(id) on delete restrict,
  alter column expires_at set default now() + interval '14 days',
  add constraint photo_requests_ttl_cap
    check (expires_at > created_at and expires_at <= created_at + interval '14 days');

-- The newer-link rule as a fact of the schema: the mint supersedes, then
-- inserts, and a concurrent second mint fails here rather than leaving two.
create unique index photo_requests_one_open_per_tenant on photo_requests (tenant_id)
  where completed_at is null and revoked_at is null and superseded_at is null;

create or replace function photo_requests_guard() returns trigger
language plpgsql
set search_path = public
as $$
declare g record;
begin
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.pack is distinct from old.pack
     or new.token is distinct from old.token
     or new.token_sha256 is distinct from old.token_sha256
     or new.account_id is distinct from old.account_id
     or new.created_at is distinct from old.created_at
     or new.expires_at is distinct from old.expires_at
     or new.max_photos is distinct from old.max_photos then
    raise exception 'photo_requests: a link''s credential, tenant, account, pack, expiry and cap never change (ADR-0019)';
  end if;

  if (old.completed_at is not null and new.completed_at is distinct from old.completed_at)
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or (old.superseded_at is not null and new.superseded_at is distinct from old.superseded_at) then
    raise exception 'photo_requests: done, revoked and superseded are set once (ADR-0019)';
  end if;

  if new.consent_grant_id is distinct from old.consent_grant_id then
    if new.consent_grant_id is null then
      raise exception 'photo_requests: a recorded grant is never unset (INV-1)';
    end if;
    select c.tenant_id, c.class::text as class, c.method, c.granted_by, c.revoked_at
      into g from consent_grants c where c.id = new.consent_grant_id;
    if not found
       or g.tenant_id <> new.tenant_id
       or g.class <> 'site_photos'
       or g.method <> 'photo_link'
       or g.revoked_at is not null
       or g.granted_by not like ('photo_link:' || new.id::text || ' %') then
      raise exception 'photo_requests: the grant must be a live site_photos photo_link grant of this tenant naming this link (ADR-0019 decision 4)';
    end if;
  end if;

  return new;
end;
$$;

create trigger photo_requests_guard
  before update on photo_requests
  for each row execute function photo_requests_guard();

revoke all on table photo_requests from public, anon, authenticated, service_role;
grant select, insert on table photo_requests to service_role;
grant update (last_opened_at, completed_at, revoked_at, superseded_at, consent_grant_id)
  on table photo_requests to service_role;

-- --------------------------------------------------------------- 2. lookup

drop function if exists public.photo_request_by_token(text);

-- ------------------------------------------------------ 4. owner media rows

alter table media
  add column width            int,
  add column height           int,
  add column bytes            int,
  add column content_sha256   text,
  add column client_upload_id text;

alter table media
  add constraint media_owner_upload_record check (
    license <> 'owner_upload' or (
          photo_request_id is not null
      and consent_grant_id is not null
      and review_status is not null
      and exif_stripped
      and coalesce(slot ~ '^[a-z][a-z0-9_]{0,39}$', false)
      and width > 0 and height > 0
      and least(width, height) >= 720
      and greatest(width, height) <= 2560
      and bytes > 0
      and coalesce(content_sha256 ~ '^[0-9a-f]{64}$', false)
      and (client_upload_id is null or client_upload_id ~ '^[A-Za-z0-9_-]{8,64}$')
      and storage_path = ('owner-photos/' || tenant_id::text || '/' || id::text || '/master.jpg')
      and stock_photo_id is null
      and provider_photo_id is null
      and source_url is null
    )
  );

-- One tenant never holds the same upload twice; a retry keyed by the client
-- lands once per link.
create unique index media_owner_content_per_tenant on media (tenant_id, content_sha256)
  where content_sha256 is not null;
create unique index media_client_upload_per_request on media (photo_request_id, client_upload_id)
  where client_upload_id is not null;
create index media_owner_pending_idx on media (tenant_id, created_at)
  where license = 'owner_upload' and review_status = 'pending';

create or replace function media_owner_upload_guard() returns trigger
language plpgsql
set search_path = public
as $$
declare r record; n bigint;
begin
  if tg_op = 'UPDATE' then
    if old.license = 'owner_upload' and (
         new.license is distinct from old.license
      or new.tenant_id is distinct from old.tenant_id
      or new.storage_path is distinct from old.storage_path
      or new.slot is distinct from old.slot
      or new.photo_request_id is distinct from old.photo_request_id
      or new.consent_grant_id is distinct from old.consent_grant_id
      or new.width is distinct from old.width
      or new.height is distinct from old.height
      or new.bytes is distinct from old.bytes
      or new.content_sha256 is distinct from old.content_sha256
      or new.client_upload_id is distinct from old.client_upload_id
      or new.created_at is distinct from old.created_at) then
      raise exception 'media: an owner upload''s provenance never changes after insert (ADR-0019 decision 5)';
    end if;
    if old.license = 'owner_upload' and old.review_status = 'withdrawn' and new.review_status is distinct from 'withdrawn' then
      raise exception 'media: a withdrawn owner photo stays withdrawn; its bytes are gone (INV-14 ruling 2026-09-25, U2)';
    end if;
    return new;
  end if;

  if new.license <> 'owner_upload' then
    return new;
  end if;

  if new.review_status is distinct from 'pending' or new.reviewed_at is not null or new.reviewed_by is not null then
    raise exception 'media: an owner upload is born pending with no review fields (ADR-0019 decision 6)';
  end if;

  select p.* into r from photo_requests p where p.id = new.photo_request_id for update;
  if not found or r.tenant_id <> new.tenant_id then
    raise exception 'media: an owner upload names a photo link of its own tenant (ADR-0019 decision 3)';
  end if;
  if r.completed_at is not null or r.revoked_at is not null or r.superseded_at is not null or r.expires_at <= now() then
    raise exception 'media: the photo link is not live (ADR-0019 decision 1)';
  end if;
  if r.consent_grant_id is null or new.consent_grant_id is distinct from r.consent_grant_id then
    raise exception 'media: an owner upload carries its link''s current consent grant (INV-1, ADR-0019 decision 4)';
  end if;

  select count(*) into n from media m where m.photo_request_id = r.id;
  if n >= r.max_photos then
    raise exception 'media: the photo link has accepted its % photos (ADR-0019 decision 1)', r.max_photos;
  end if;
  select count(*) into n from media m where m.photo_request_id = r.id and m.slot = new.slot;
  if n >= 3 then
    raise exception 'media: a slot takes at most 3 photos per link (ADR-0019 decision 3)';
  end if;
  select count(*) into n from media m
   where m.tenant_id = new.tenant_id and m.license = 'owner_upload' and m.review_status in ('pending', 'approved');
  if n >= 60 then
    raise exception 'media: a tenant holds at most 60 pending or approved owner photos (ADR-0019 decision 3)';
  end if;

  return new;
end;
$$;

create trigger media_owner_upload_guard
  before insert or update on media
  for each row execute function media_owner_upload_guard();

revoke all on table media from public, anon, authenticated;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one enum value, two CHECKs on consent_grants (one replaced with a
-- superset), six columns and three CHECKs on photo_requests, five columns and
-- one CHECK on media, four indexes, two functions, two triggers, privileges,
-- and one function dropped. Reversal, by hand, only while photo_requests is
-- empty, no media row carries owner_upload, and no consent_grants row carries
-- site_photos or photo_link. consent_grants is append-only (ADR-0004): once a
-- real owner has agreed, that grant is permanent and the class and method
-- stay with it; stop at the consent_grants steps and leave them. In this
-- order:
--
--   drop trigger if exists media_owner_upload_guard on media;
--   drop function if exists media_owner_upload_guard();
--   drop index if exists media_owner_pending_idx;
--   drop index if exists media_client_upload_per_request;
--   drop index if exists media_owner_content_per_tenant;
--   alter table media
--     drop constraint if exists media_owner_upload_record,
--     drop column if exists client_upload_id,
--     drop column if exists content_sha256,
--     drop column if exists bytes,
--     drop column if exists height,
--     drop column if exists width;
--   grant all on table media to anon, authenticated;
--   drop trigger if exists photo_requests_guard on photo_requests;
--   drop function if exists photo_requests_guard();
--   drop index if exists photo_requests_one_open_per_tenant;
--   alter table photo_requests
--     drop constraint if exists photo_requests_ttl_cap,
--     alter column expires_at set default now() + interval '30 days',
--     drop column if exists consent_grant_id,
--     drop column if exists superseded_at,
--     drop column if exists revoked_at,
--     drop column if exists max_photos,
--     drop column if exists account_id,
--     drop column if exists token_sha256,
--     drop constraint if exists photo_requests_token_retired,
--     alter column token set not null;
--   create index photo_requests_token on photo_requests(token) where completed_at is null;
--   grant all on table photo_requests to anon, authenticated, service_role;
--   create or replace function photo_request_by_token(t text)
--   returns table (id uuid, tenant_id uuid, pack text, expires_at timestamptz, completed_at timestamptz)
--   language sql stable security definer set search_path = public as $fn$
--     select r.id, r.tenant_id, r.pack, r.expires_at, r.completed_at
--     from photo_requests r
--     where r.token = t and r.expires_at > now();
--   $fn$;
--   revoke execute on function public.photo_request_by_token(text) from public, anon, authenticated;
--   alter table consent_grants
--     drop constraint if exists consent_grants_photo_link_is_site_photos,
--     drop constraint if exists consent_grants_method_check;
--   alter table consent_grants
--     add constraint consent_grants_method_check
--       check (method in ('publish_flow', 'portal_toggle', 'signed_agreement'));
--   alter type action_class rename to action_class_0012;
--   create type action_class as enum ('posts', 'reviews', 'profile_info', 'listings', 'media');
--   alter table consent_grants alter column class type action_class using class::text::action_class;
--   alter table action_log alter column class type action_class using class::text::action_class;
--   drop type action_class_0012;
