-- Media stock path bound: a Pexels media row's bytes live under its own
-- library photo's directory. Sprint 2026-09-27-gg, platform-engineer,
-- compliance condition GG-H1 (docs/03-compliance.md, INV-28, "Status
-- 2026-09-27, the sprint gg copy and wave A reviewed before push").
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHY THIS EXISTS. Stock reject now deletes a rejected library photo's stored
-- bytes (`StockBytesHygiene.removeRejected`, wired from `rejectStockPhotos`).
-- The claim that this can never delete served bytes rests on every tenant
-- `media` row pointing inside its own library photo's directory:
-- `stockMedia.insertFromLibrary` is handed the approved row's own
-- `storagePath`, and 0011's `stock_photos` CHECK puts that path under
-- `stock-photos/<stock_photos.id>/`. Nothing in the schema bound the tenant
-- row's `storage_path` to its `stock_photo_id`, so a caller handing the insert
-- another photo's path would have been accepted, and a later reject of that
-- other photo would delete bytes a site serves. This CHECK closes it in the
-- database, for every role and every writer.
--
-- WHAT IT DOES. One additive CHECK on `media`, named `media_stock_path_bound`:
--
--   license <> 'pexels'
--   or coalesce(storage_path like 'stock-photos/' || stock_photo_id::text || '/%', false)
--
-- That is compliance's expression with one tightening: a null `stock_photo_id`
-- makes the LIKE null, and a CHECK passes on null, so the coalesce makes a
-- Pexels row with no library id fail here too rather than rely on 0011's
-- `media_pexels_provenance` alone. `license` is NOT NULL (0001), so the first
-- disjunct is never null. A uuid's text form holds no `%` or `_`, so the LIKE
-- is a literal prefix match. Nothing else on the table changes: no column, no
-- policy, no grant, no trigger.
--
-- Constraint order, for the record: Postgres checks a row's CHECKs sorted by
-- name, so a row that also breaks 0011's provenance CHECK (whose own clause
-- is `storage_path ~ '^stock-photos/[0-9a-f-]{36}/'`) still reports
-- `media_pexels_provenance` first. The scratch suite depends on that.
--
-- PRECONDITION, run first; it must return 0. A non-zero count is a tenant row
-- pointing at another photo's bytes, or at none: stop and ask, never rewrite
-- the path to fit (that would invent provenance, INV-14).
--
--   select count(*) from media
--    where license = 'pexels'
--      and (storage_path like 'stock-photos/' || stock_photo_id::text || '/%') is not true;
--
-- The ADD below validates every existing row in the same statement and
-- refuses, applying nothing, if any row fails, so the precondition is a clear
-- message ahead of that refusal, not the only guard. The guard block repeats
-- it inside the migration for the same reason 0011's does.

-- ------------------------------------------------------------------- guard

do $guard$
declare n bigint;
begin
  select count(*) into n from media
   where license = 'pexels'
     and (storage_path like 'stock-photos/' || stock_photo_id::text || '/%') is not true;
  if n > 0 then
    raise exception 'migration 0017 refused: % pexels media row(s) have a storage_path outside stock-photos/<stock_photo_id>/ (GG-H1). Do not rewrite paths to fit; stop and ask.', n;
  end if;
end
$guard$;

-- ------------------------------------------------------------------- media

alter table media
  add constraint media_stock_path_bound check (
    license <> 'pexels'
    or coalesce(storage_path like 'stock-photos/' || stock_photo_id::text || '/%', false)
  );

-- ------------------------------------------------------------------ reverse
--
-- Additive: one CHECK. Dropping it removes nothing but the bound; do it only
-- together with removing the stock reject byte delete, whose safety rests on
-- it (src/app/_lib/media/stock-store.ts `rejectStockPhotos`). By hand:
--
--   alter table media drop constraint if exists media_stock_path_bound;
