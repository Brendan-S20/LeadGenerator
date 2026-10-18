-- 0031: state-neutral names for the practice-area sources (issue #40, #35 row 22).
-- APPLIED to elbcbgvlkhavoebnepes 2026-10-18 at 1:14 AM ET,
-- version 20261018051456 (name 0031_practice_area_source_names),
-- after a BEGIN ... ROLLBACK dry run, before the app code that writes the new names deployed.
-- Approved by Brendan 2026-10-17 at 9:00 PM ET (issue #40, "Approve All").
-- The order matters: with
-- DATA_BACKEND=postgres that code writes "State bar directory" and the other
-- new names, and 0023's CHECK refuses them, so every practice-area resolution
-- would fail until this is in.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY THIS EXISTS. CustomerReady serves local businesses anywhere in the
-- United States (issue #35). Three of 0023's six source names are Michigan
-- only: "State Bar of Michigan directory", "DIFS licence lookup" and "LARA".
-- The app now writes a state-neutral name for each:
--
--   State Bar of Michigan directory  ->  State bar directory
--   DIFS licence lookup              ->  State insurance regulator lookup
--   LARA                             ->  State licensing agency lookup
--
-- "own website", "FINRA BrokerCheck" and "SEC adviser search" are already
-- neutral and do not change.
--
-- EXISTING ROWS ARE NOT UPDATED. A row resolved before this keeps the old
-- name it was stored with: it is the record of what an operator checked, and
-- 0021's guard refuses any change to a resolved row anyway. The new CHECK
-- admits the six new-list names and the three old names, so those rows stay
-- valid. The app reads an old name as its new name (the read alias,
-- LEGACY_PRACTICE_AREA_SOURCES in src/app/_lib/sites/practice-area-sources.ts
-- and FACT_CORRECTION_LEGACY_SOURCES in src/lib/providers/db/types.ts) and
-- never writes an old name again.
--
-- The CHECK lists the written names first, in the app's order, then the old
-- names. fact-confirm-fake.test.ts pins this list to FACT_CORRECTION_STORED_SOURCES,
-- and practice-area-source-names-migration.test.ts checks this file's shape.
--
-- ACCESS is unchanged: fact_corrections keeps 0021's posture (RLS on, no
-- policy, service_role only) and 0023's column grant. Replacing a CHECK
-- grants nothing.
--
-- PRECONDITION. 0023 must be applied: the column and its CHECK exist. The
-- first block refuses otherwise.

do $$
begin
  if to_regclass('public.fact_corrections') is null then
    raise exception '0031: fact_corrections not found; apply 0021 first';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'fact_corrections_verified_source_check' and conrelid = 'public.fact_corrections'::regclass and contype = 'c'
  ) then
    raise exception '0031: fact_corrections_verified_source_check not found; apply 0023 first';
  end if;
end $$;

-- ---------------------------------------------------------------- the CHECK

-- One statement, so the table is never without the CHECK. Every stored row
-- passes it: the old list is a subset of the new one.
alter table fact_corrections
  drop constraint fact_corrections_verified_source_check,
  add constraint fact_corrections_verified_source_check check (verified_source is null or verified_source in (
    'own website',
    'State bar directory',
    'State insurance regulator lookup',
    'FINRA BrokerCheck',
    'SEC adviser search',
    'State licensing agency lookup',
    'State Bar of Michigan directory',
    'DIFS licence lookup',
    'LARA'
  ));

-- ------------------------------------------------------------ postcondition

-- Refuses the transaction unless the CHECK exists and its definition names a
-- new name and an old one, and fact_corrections kept RLS on with no policy.
-- It reads the definition and inserts nothing.
do $$
declare
  def text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
    where conname = 'fact_corrections_verified_source_check' and conrelid = 'public.fact_corrections'::regclass and contype = 'c';
  if def is null then
    raise exception '0031: fact_corrections_verified_source_check is missing';
  end if;
  if position('''State bar directory''' in def) = 0 then
    raise exception '0031: the CHECK does not accept State bar directory';
  end if;
  if position('''LARA''' in def) = 0 then
    raise exception '0031: the CHECK no longer accepts LARA, so older rows would not be valid';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.fact_corrections'::regclass) then
    raise exception '0031: RLS is off on public.fact_corrections';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'fact_corrections') then
    raise exception '0031: public.fact_corrections carries a policy';
  end if;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- By hand, in one transaction, only after rolling back the app code that
-- writes the new names. It refuses while any row carries a new name: those
-- rows are the record of what an operator checked, and 0023's CHECK would
-- not admit them. With none, it restores 0023's CHECK exactly.
--
--   do $$ begin
--     if exists (
--       select 1 from fact_corrections
--       where verified_source in ('State bar directory', 'State insurance regulator lookup', 'State licensing agency lookup')
--     ) then
--       raise exception '0031 reverse refused: rows record a state-neutral source name';
--     end if;
--   end $$;
--   alter table fact_corrections
--     drop constraint fact_corrections_verified_source_check,
--     add constraint fact_corrections_verified_source_check check (verified_source is null or verified_source in (
--       'own website',
--       'State Bar of Michigan directory',
--       'DIFS licence lookup',
--       'FINRA BrokerCheck',
--       'SEC adviser search',
--       'LARA'
--     ));
