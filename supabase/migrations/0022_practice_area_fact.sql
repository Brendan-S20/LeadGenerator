-- 0022: practiceArea becomes a confirmable fact (PB1 option B, docs/03
-- rulings kk22 PB1 and kk23 PB1b; the schema's `practiceArea` on
-- BusinessFacts, `PRACTICE_AREAS` in src/lib/schemas/site.ts).
--
-- The owner confirms or reports the practice area like any other fact, so
-- both of 0021's field lists gain exactly one key, 'practiceArea':
--   1. `fact_attestations.field` CHECK (`fact_attestations_field_check`);
--   2. `fact_corrections.fields` CHECK (`fact_corrections_fields_check`).
-- Nothing else changes: no column, no grant, no policy, no trigger.
--
-- Additive: every row either CHECK admitted before is admitted after.
--
-- PRECONDITION. Both CHECKs must be 0021's: present by name, naming 'gallery'
-- (0021's last key) and not yet naming 'practiceArea'. The first statement
-- refuses otherwise. Apply in one transaction, so a drop and its re-add
-- cannot come apart.

do $$
declare
  att text;
  cor text;
begin
  select pg_get_constraintdef(oid) into att from pg_constraint
    where conname = 'fact_attestations_field_check' and conrelid = 'public.fact_attestations'::regclass;
  select pg_get_constraintdef(oid) into cor from pg_constraint
    where conname = 'fact_corrections_fields_check' and conrelid = 'public.fact_corrections'::regclass;
  if att is null or cor is null then
    raise exception '0022: 0021''s field CHECKs not found; apply 0021 first';
  end if;
  if position('gallery' in att) = 0 or position('gallery' in cor) = 0 then
    raise exception '0022: the field CHECKs are not 0021''s lists';
  end if;
  if position('practiceArea' in att) > 0 or position('practiceArea' in cor) > 0 then
    raise exception '0022: practiceArea is already a confirmable field';
  end if;
end $$;

-- ------------------------------------------ 1. fact_attestations.field

alter table fact_attestations drop constraint fact_attestations_field_check;

alter table fact_attestations
  add constraint fact_attestations_field_check check (field in (
    'displayName','legalName','phone','email','street','city','region','postalCode',
    'serviceArea','hours','services','description','yearFounded','licenses',
    'insuranceLiability','certifications','warranty','financing','responsePromise',
    'freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges','priceDrivers','differentiators',
    'methodology','people','brands','insuranceAccepted','specialties','gallery',
    'practiceArea'
  ));

-- ------------------------------------------ 2. fact_corrections.fields

alter table fact_corrections drop constraint fact_corrections_fields_check;

alter table fact_corrections
  add constraint fact_corrections_fields_check check (fields <@ array[
    'displayName','legalName','phone','email','street','city','region','postalCode',
    'serviceArea','hours','services','description','yearFounded','licenses',
    'insuranceLiability','certifications','warranty','financing','responsePromise',
    'freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges','priceDrivers','differentiators',
    'methodology','people','brands','insuranceAccepted','specialties','gallery',
    'practiceArea'
  ]::text[]);

-- ------------------------------------------------------------------ reverse
--
-- By hand, in one transaction. It refuses while any row names practiceArea,
-- because the narrowed CHECKs would refuse those rows and they are owner
-- statements (an attestation never changes; a report is never deleted). With
-- none, it restores 0021's two lists exactly.
--
--   do $$ begin
--     if exists (select 1 from fact_attestations where field = 'practiceArea')
--        or exists (select 1 from fact_corrections where 'practiceArea' = any(fields)) then
--       raise exception '0022 reverse refused: rows name practiceArea';
--     end if;
--   end $$;
--   alter table fact_attestations drop constraint fact_attestations_field_check;
--   alter table fact_attestations add constraint fact_attestations_field_check check (field in (
--     'displayName','legalName','phone','email','street','city','region','postalCode',
--     'serviceArea','hours','services','description','yearFounded','licenses',
--     'insuranceLiability','certifications','warranty','financing','responsePromise',
--     'freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges','priceDrivers','differentiators',
--     'methodology','people','brands','insuranceAccepted','specialties','gallery'
--   ));
--   alter table fact_corrections drop constraint fact_corrections_fields_check;
--   alter table fact_corrections add constraint fact_corrections_fields_check check (fields <@ array[
--     'displayName','legalName','phone','email','street','city','region','postalCode',
--     'serviceArea','hours','services','description','yearFounded','licenses',
--     'insuranceLiability','certifications','warranty','financing','responsePromise',
--     'freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges','priceDrivers','differentiators',
--     'methodology','people','brands','insuranceAccepted','specialties','gallery'
--   ]::text[]);
