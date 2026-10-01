-- 0023: the source an operator checked before setting a practice area,
-- recorded on the report's resolution (docs/03 rulings kk27 item 2 and kk28,
-- part 3, which approves this migration).
--
-- `fact_corrections.verified_source`:
--   - a closed CHECK of the six sources, by name, never page content;
--   - null for every report that does not name practiceArea;
--   - set only by the update that resolves the row: never at insert, never on
--     an open row, never after the resolution (the guard trigger below, with
--     0021's rule that a resolution is recorded once);
--   - service_role may update it, beside 0021's three resolution columns.
--
-- Additive: no existing row changes, and every row 0021 and 0022 admit is
-- still admitted (they all have a null source).
--
-- PRECONDITION. 0021 and 0022 must be applied (fact_corrections exists and its
-- fields CHECK names practiceArea), and the column must not exist yet. The
-- first statement refuses otherwise. Apply in one transaction.

do $$
declare
  cor text;
begin
  if to_regclass('public.fact_corrections') is null then
    raise exception '0023: fact_corrections not found; apply 0021 first';
  end if;
  select pg_get_constraintdef(oid) into cor from pg_constraint
    where conname = 'fact_corrections_fields_check' and conrelid = 'public.fact_corrections'::regclass;
  if cor is null or position('practiceArea' in cor) = 0 then
    raise exception '0023: practiceArea is not a report field yet; apply 0022 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'fact_corrections' and column_name = 'verified_source'
  ) then
    raise exception '0023: fact_corrections.verified_source already exists';
  end if;
end $$;

-- ------------------------------------------------------------- 1. the column

alter table fact_corrections
  add column verified_source text
    constraint fact_corrections_verified_source_check check (verified_source is null or verified_source in (
      'own website',
      'State Bar of Michigan directory',
      'DIFS licence lookup',
      'FINRA BrokerCheck',
      'SEC adviser search',
      'LARA'
    ));

alter table fact_corrections
  add constraint fact_corrections_source_for_area check (verified_source is null or 'practiceArea' = any(fields));

alter table fact_corrections
  add constraint fact_corrections_source_with_resolution check (verified_source is null or resolved_at is not null);

comment on column fact_corrections.verified_source is
  'The source the operator checked before resolving a report that names practiceArea, by name from a closed list (docs/03 rulings kk27 and kk28). Set only by the update that resolves the row; null otherwise.';

-- ------------------------------------------- 2. set only with the resolution

-- 0021's guard, plus one rule: the source changes only in the update that
-- resolves the row. (0021's own rule already refuses any change after the
-- resolution.)
create or replace function fact_corrections_guard_mutation() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'fact_corrections is append-only: delete is not permitted (L10-kk2)';
  end if;
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.facts_version is distinct from old.facts_version
     or new.fields is distinct from old.fields
     or new.note is distinct from old.note
     or new.reported_by is distinct from old.reported_by
     or new.reported_at is distinct from old.reported_at then
    raise exception 'fact_corrections rows are immutable except their resolution (L10-kk2)';
  end if;
  if old.resolved_at is not null then
    raise exception 'fact_corrections resolution cannot be changed once recorded (L10-kk2)';
  end if;
  if new.verified_source is not null and new.resolved_at is null then
    raise exception 'fact_corrections verified_source is set only by the update that resolves the report (kk28)';
  end if;
  return new;
end;
$$;

-- A report is never inserted with a source: the source belongs to its resolution.
create or replace function fact_corrections_source_on_insert() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.verified_source is not null then
    raise exception 'fact_corrections verified_source is set only by the update that resolves the report (kk28)';
  end if;
  return new;
end;
$$;

create trigger fact_corrections_source_insert
  before insert on fact_corrections
  for each row execute function fact_corrections_source_on_insert();

grant update (verified_source) on table fact_corrections to service_role;

-- ------------------------------------------------------------------ reverse
--
-- By hand, in one transaction. It refuses while any row has a source: those
-- are the record of what an operator checked, and dropping the column would
-- lose them. With none, it restores 0021's guard exactly.
--
--   do $$ begin
--     if exists (select 1 from fact_corrections where verified_source is not null) then
--       raise exception '0023 reverse refused: rows record a verified source';
--     end if;
--   end $$;
--   revoke update (verified_source) on table fact_corrections from service_role;
--   drop trigger if exists fact_corrections_source_insert on fact_corrections;
--   drop function if exists fact_corrections_source_on_insert();
--   alter table fact_corrections drop constraint if exists fact_corrections_source_with_resolution;
--   alter table fact_corrections drop constraint if exists fact_corrections_source_for_area;
--   alter table fact_corrections drop column if exists verified_source;
--   create or replace function fact_corrections_guard_mutation() returns trigger
--   language plpgsql
--   set search_path = public
--   as $fn$
--   begin
--     if tg_op = 'DELETE' then
--       raise exception 'fact_corrections is append-only: delete is not permitted (L10-kk2)';
--     end if;
--     if new.id is distinct from old.id
--        or new.tenant_id is distinct from old.tenant_id
--        or new.facts_version is distinct from old.facts_version
--        or new.fields is distinct from old.fields
--        or new.note is distinct from old.note
--        or new.reported_by is distinct from old.reported_by
--        or new.reported_at is distinct from old.reported_at then
--       raise exception 'fact_corrections rows are immutable except their resolution (L10-kk2)';
--     end if;
--     if old.resolved_at is not null then
--       raise exception 'fact_corrections resolution cannot be changed once recorded (L10-kk2)';
--     end if;
--     return new;
--   end;
--   $fn$;
