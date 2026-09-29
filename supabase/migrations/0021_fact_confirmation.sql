-- The owner's confirm step: the fact version a confirmation names, the fields
-- it may name, and the owner's report that a fact is wrong. Sprint
-- 2026-09-29-kk, platform-engineer, compliance item L10-kk2 (docs/03, ruling
-- 2026-09-29 sprint kk3, "Found in passing, not in section 12: L10-kk2").
-- NOT APPLIED by the author. The queen applies migrations, after the
-- scratch-Postgres suite.
--
-- WHY THIS EXISTS. The approved Foundation ship line says the site is written
-- "from the facts you confirm", and no purchase path recorded a confirmation.
-- The claim flow now has a confirm step after sign-in and before a plan can be
-- chosen (behind FACT_CONFIRM_STEP_ENABLED, false). A confirmation writes one
-- `fact_attestations` row per fact the site states, all naming the same fact
-- version; a report that a fact is wrong writes one `fact_corrections` row and
-- holds checkout for that tenant until an operator resolves it.
--
-- WHAT IT DOES.
--
--   1. `fact_attestations.field` CHECK widened from 0001's nine identity keys
--      (the CONFIRM wizard's) to every fact key `BusinessFacts` carries except
--      `tenantId` and `sample`, `freeOffers` and `acceptsTexts` included (KK6-M1:
--      a free offer or "text us" is exactly the promise INV-9 exists for). A superset: every row 0001 admitted is still
--      admitted. The list is pinned to `CONFIRMABLE_FACT_KEYS` in
--      src/app/_lib/sites/attestations.ts by a test that reads this file.
--   2. `fact_attestations.facts_version` and `fact_attestations.confirmation_id`,
--      both nullable (the CONFIRM wizard's rows carry neither), both set or
--      both null. `facts_version` is the sha256 of the canonical facts the
--      owner was shown, the same digest a stored site records as
--      `inputs.factsSha256`; `confirmation_id` groups the rows of one act.
--      0001's append-only trigger is untouched: these rows never change.
--   3. `fact_corrections`: the owner's report. Which facts (a closed list, the
--      same keys) and a note for the operator, capped at 1000 characters. The
--      note is read by an operator and never by generation: nothing in the
--      pipeline reads this table, and no column of it reaches a page. The only
--      change after insert is the resolution (who, when, and one of two closed
--      outcomes, never free text), once, by trigger. No delete.
--
-- ACCESS. `fact_corrections`: RLS on with no policies, every privilege revoked
-- from public, anon, authenticated and service_role, then service_role granted
-- select, insert, and update of the three resolution columns only (the 0015
-- pattern). No browser-reachable role reads or writes it. `fact_attestations`
-- keeps 0001's ledger policies.
--
-- JOIN POINT (integrations-engineer, `src/lib/providers/db/`): `Db` gains
-- `factAttestations` and `factCorrections` with the shapes declared in
-- src/app/_lib/sites/attestations.ts (`FactAttestationsTable`,
-- `FactCorrectionsTable`). Until they land, postgres mode fails closed: the
-- confirm step shows its unavailable line and checkout refuses.
--
-- PRECONDITION. 0001's inline CHECK must be the one this replaces, and
-- `fact_corrections` must not exist yet. The first statement below refuses
-- otherwise. Apply in one transaction (KK6), so the drop and re-add of the
-- field CHECK cannot come apart.

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'fact_attestations_field_check' and conrelid = 'public.fact_attestations'::regclass
  ) then
    raise exception '0021: fact_attestations_field_check not found; this migration expects 0001''s inline CHECK';
  end if;
  if to_regclass('public.fact_corrections') is not null then
    raise exception '0021: fact_corrections already exists';
  end if;
end $$;

-- ------------------------------------------ 1. fact_attestations.field, widened

alter table fact_attestations drop constraint fact_attestations_field_check;

alter table fact_attestations
  add constraint fact_attestations_field_check check (field in (
    'displayName','legalName','phone','email','street','city','region','postalCode',
    'serviceArea','hours','services','description','yearFounded','licenses',
    'insuranceLiability','certifications','warranty','financing','responsePromise',
    'freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges','priceDrivers','differentiators',
    'methodology','people','brands','insuranceAccepted','specialties','gallery'
  ));

-- ------------------------------ 2. the fact version and the confirmation group

alter table fact_attestations
  add column facts_version text
    check (facts_version is null or facts_version ~ '^[0-9a-f]{64}$');

alter table fact_attestations
  add column confirmation_id uuid;

alter table fact_attestations
  add constraint fact_attestations_version_group check ((facts_version is null) = (confirmation_id is null));

create index fact_attestations_version_idx on fact_attestations(tenant_id, facts_version)
  where facts_version is not null;

comment on column fact_attestations.facts_version is
  'sha256 of the canonical facts the owner was shown when confirming (the digest a stored site records as inputs.factsSha256). Null on CONFIRM wizard rows. L10-kk2.';
comment on column fact_attestations.confirmation_id is
  'Groups the rows of one confirmation act. Set exactly when facts_version is. L10-kk2.';

-- ------------------------------------------------------- 3. fact_corrections

create table fact_corrections (
  id              uuid primary key default gen_random_uuid(),
  -- Restrict, like the ledgers: what an owner told us does not vanish with a
  -- purge. A tenant with a report already has a claim, which 0019's guard
  -- protects anyway.
  tenant_id       uuid not null references tenants(id) on delete restrict,
  facts_version   text not null check (facts_version ~ '^[0-9a-f]{64}$'),
  fields          text[] not null default '{}' check (fields <@ array[
    'displayName','legalName','phone','email','street','city','region','postalCode',
    'serviceArea','hours','services','description','yearFounded','licenses',
    'insuranceLiability','certifications','warranty','financing','responsePromise',
    'freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges','priceDrivers','differentiators',
    'methodology','people','brands','insuranceAccepted','specialties','gallery'
  ]::text[]),
  note            text not null default '' check (length(note) <= 1000),
  -- The account that reported it (the account id, never a typed name).
  reported_by     text not null check (length(trim(reported_by)) > 0),
  reported_at     timestamptz not null default now(),
  resolved_at     timestamptz,
  resolved_by     text check (resolved_by is null or length(trim(resolved_by)) > 0),
  resolution      text check (resolution is null or resolution in ('facts_updated','no_change_needed')),
  constraint fact_corrections_says_something check (cardinality(fields) > 0 or length(trim(note)) > 0),
  constraint fact_corrections_resolution_whole check (
    (resolved_at is null) = (resolved_by is null) and (resolved_at is null) = (resolution is null)
  )
);

create index fact_corrections_tenant_idx on fact_corrections(tenant_id);
create index fact_corrections_open_idx on fact_corrections(tenant_id) where resolved_at is null;

comment on table fact_corrections is
  'An owner''s report that a fact on their site is wrong (L10-kk2). Holds checkout for the tenant until resolved. The note is for the operator and never reaches a generated page.';

-- The resolution is the only change, once, from open to resolved. Every other
-- column is fixed at insert, and no row is deleted, for any role.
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
  return new;
end;
$$;

create trigger fact_corrections_guard
  before update or delete on fact_corrections
  for each row execute function fact_corrections_guard_mutation();

alter table fact_corrections enable row level security;

revoke all on table fact_corrections from public, anon, authenticated, service_role;
grant select, insert on table fact_corrections to service_role;
grant update (resolved_at, resolved_by, resolution) on table fact_corrections to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive, except the widened CHECK. By hand, in this order. The first step
-- refuses while any fact_corrections row exists: those rows are owner
-- statements, and dropping the table would lose them (KK6). Restoring the
-- narrow CHECK fails while any row names a field outside 0001's nine, which is
-- correct: those rows are confirmations, and the ledger is append-only.
--
--   do $$ begin
--     if to_regclass('public.fact_corrections') is not null and exists (select 1 from public.fact_corrections) then
--       raise exception '0021 reverse refused: fact_corrections holds owner reports';
--     end if;
--   end $$;
--   drop table if exists fact_corrections;   -- its trigger and indexes go with it
--   drop function if exists fact_corrections_guard_mutation();
--   drop index if exists fact_attestations_version_idx;
--   alter table fact_attestations drop constraint if exists fact_attestations_version_group;
--   alter table fact_attestations drop column if exists confirmation_id;
--   alter table fact_attestations drop column if exists facts_version;
--   alter table fact_attestations drop constraint fact_attestations_field_check;
--   alter table fact_attestations add constraint fact_attestations_field_check check (field in (
--     'displayName','legalName','street','city','region','postalCode','phone','email','description'));
