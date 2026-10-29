-- 0041: owner_gallery_pairs, the owner's before and after gallery (issue #66).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   owner_gallery_pairs  one row per before and after pair the owner made in
--                        /account: one approved owner photo sent for a before
--                        slot, one sent for an after slot, a one-line caption
--                        in the owner's own words, a display position, the
--                        account that last changed it and when. The gallery
--                        is drawn on each page of a Growth or Command site as
--                        it is served, never stored, so taking a pair off
--                        takes it off the site on the next request. Removing
--                        a pair deletes the row and nothing else: the photos
--                        stay approved and kept, their grants untouched.
--
-- Until this is applied, the postgres backend's reads fail and the serve path
-- draws no owner gallery (a failed read never fails a page: the stored page,
-- with today's one pair block, serves as it is); the /account section shows
-- its read error. Nothing else reads or writes the table.
--
-- RULES HELD HERE, beside the application's.
--
--   - Both media rows are this tenant's owner uploads (the guard trigger). A
--     pair can never name another tenant's photo or a stock photo.
--   - A photo sits in one pair at most per tenant (two unique indexes), and a
--     pair is two different photos.
--   - At most 12 pairs per tenant (the guard trigger, on insert).
--   - An update may change only caption, position, set_by and updated_at.
--   - A media row that is deleted takes its pairs with it (cascade). A
--     withdrawn photo's row stays, so the serve path drops the pair by its
--     review status, the same read that drops it on a revoked grant.
--
-- MIRROR RELATIONSHIP. The table name, the caption length and the pair cap
-- are kept in step with src/lib/providers/db/owner-gallery.ts, and
-- owner-gallery-migration.test.ts checks this file against it. The caption's
-- claims check (src/lib/pipeline/gallery-caption.ts) runs before any write.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0026. Application access goes
-- through the service-role db provider, every method keyed by tenant slug
-- (ADR-0017). No public, anon or authenticated table access; service_role may
-- select, insert, update and delete.
--
-- DOWN (by hand):
--   drop table owner_gallery_pairs;
--   drop function owner_gallery_pairs_guard();
--
-- Precondition: tenants and media exist; owner_gallery_pairs does not.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.media') is null then
    raise exception '0041: tenants or media not found';
  end if;
  if to_regclass('public.owner_gallery_pairs') is not null then
    raise exception '0041: owner_gallery_pairs already exists';
  end if;
end $$;

create table owner_gallery_pairs (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  before_media_id  uuid not null references media(id) on delete cascade,
  after_media_id   uuid not null references media(id) on delete cascade,
  caption          text not null check (length(btrim(caption)) between 1 and 120 and caption !~ '[\r\n]'),
  position         integer not null default 0 check (position >= 0),
  set_by           text not null check (length(btrim(set_by)) between 1 and 128),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint owner_gallery_pairs_two_photos check (before_media_id <> after_media_id)
);

comment on table owner_gallery_pairs is
  'Issue #66: the owner''s before and after pairs, captioned and ordered in /account, drawn on a Growth or Command site as it is served.';

create unique index owner_gallery_pairs_before_once on owner_gallery_pairs (tenant_id, before_media_id);
create unique index owner_gallery_pairs_after_once on owner_gallery_pairs (tenant_id, after_media_id);
create index owner_gallery_pairs_order_idx on owner_gallery_pairs (tenant_id, position, created_at, id);

create function owner_gallery_pairs_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.tenant_id <> old.tenant_id or new.before_media_id <> old.before_media_id
       or new.after_media_id <> old.after_media_id or new.created_at <> old.created_at then
      raise exception '0041: only caption, position, set_by and updated_at may change';
    end if;
    return new;
  end if;
  if (select count(*) from media m
       where m.id in (new.before_media_id, new.after_media_id)
         and m.tenant_id = new.tenant_id
         and m.license = 'owner_upload') <> 2 then
    raise exception '0041: both photos must be this tenant''s owner uploads';
  end if;
  -- A photo used as a before in one pair cannot be the after in another.
  if exists (select 1 from owner_gallery_pairs p
              where p.tenant_id = new.tenant_id
                and (p.before_media_id = new.after_media_id or p.after_media_id = new.before_media_id)) then
    raise exception '0041: a photo sits in one pair at most';
  end if;
  if (select count(*) from owner_gallery_pairs p where p.tenant_id = new.tenant_id) >= 12 then
    raise exception '0041: at most 12 pairs per tenant';
  end if;
  return new;
end $$;

create trigger owner_gallery_pairs_guard before insert or update on owner_gallery_pairs
  for each row execute function owner_gallery_pairs_guard();

alter table owner_gallery_pairs enable row level security;

create policy owner_gallery_pairs_tenant_scoped on owner_gallery_pairs for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table owner_gallery_pairs from public, anon, authenticated, service_role;
grant select, insert, update, delete on table owner_gallery_pairs to service_role;
revoke all on function owner_gallery_pairs_guard() from public, anon, authenticated;

do $$
begin
  if has_table_privilege('anon', 'public.owner_gallery_pairs', 'SELECT')
     or has_table_privilege('authenticated', 'public.owner_gallery_pairs', 'SELECT') then
    raise exception '0041: owner_gallery_pairs is readable by a client role';
  end if;
end $$;
