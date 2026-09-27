-- Stock pack pattern: admit digits in `stock_photos.pack`. Sprint 2026-09-27-ff
-- wave 3, integrations-engineer, on the queen's instruction.
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHY THIS EXISTS. 0011 created `stock_photos.pack` with the inline CHECK
-- `pack ~ '^[a-z][a-z_]{1,39}$'`, which refuses digits. `professional_b2b` is
-- a real pack id (src/lib/industry/packs.ts PACK_IDS), so every stock insert
-- for that pack fails with 23514 on `stock_photos_pack_check`. The provider's
-- mirror (src/lib/providers/db/rules.ts STOCK_PACK_PATTERN) carried the same
-- defect and is widened in the same change to `^[a-z][a-z0-9_]{1,39}$`: a
-- letter first, then letters, digits or underscores. A test
-- (src/lib/providers/db/stock-fake.test.ts) proves every PACK_IDS entry passes
-- it and that the pattern below is byte-equal to the provider's.
--
-- WHAT IT DOES. Drops 0011's auto-named check constraint and adds it back under
-- the same name with the wider pattern. Widening only: every row that passed
-- the old pattern passes the new one, so the add validates without touching
-- data. Nothing else on the table changes.
--
-- PRECONDITION. The constraint exists under its Postgres-generated name. Run
-- first; it must return exactly one row, with the old pattern:
--
--   select conname, pg_get_constraintdef(oid)
--     from pg_constraint
--    where conrelid = 'public.stock_photos'::regclass
--      and conname = 'stock_photos_pack_check';

-- One ALTER TABLE statement, so the drop and the add are atomic without an
-- explicit transaction: there is no moment with no pack CHECK at all.
alter table stock_photos
  drop constraint stock_photos_pack_check,
  add constraint stock_photos_pack_check check (pack ~ '^[a-z][a-z0-9_]{1,39}$');

-- ------------------------------------------------------------------ reverse
--
-- By hand, only once no row carries a digit in its pack (the old pattern would
-- refuse to validate otherwise), and only together with reverting
-- STOCK_PACK_PATTERN in src/lib/providers/db/rules.ts:
--
--   select count(*) from stock_photos where pack ~ '[0-9]';   -- must be 0
--   alter table stock_photos
--     drop constraint stock_photos_pack_check,
--     add constraint stock_photos_pack_check check (pack ~ '^[a-z][a-z_]{1,39}$');
