-- 0072: townEvidence becomes a confirmable fact (issue #487, town pages).
--
-- `BusinessFacts.townEvidence` is the owner's own job, local detail and
-- customer review for a town. It is saved from /account, with one typed audit
-- row, and confirmed or reported like any other fact, so both of 0022's field
-- lists gain exactly one key, 'townEvidence':
--   1. `fact_attestations.field` CHECK (`fact_attestations_field_check`);
--   2. `fact_corrections.fields` CHECK (`fact_corrections_fields_check`).
-- Nothing else changes: no column (facts are `tenants.preview_facts` jsonb),
-- no grant, no policy, no trigger.
--
-- Additive: every row either CHECK admitted before is admitted after.
--
-- Until this is applied, the /account town page form's audit row is refused,
-- so the form saves nothing and says so. Nothing else is affected.
--
-- PRECONDITION. Both CHECKs must be 0022's. Apply in one transaction.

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
    raise exception '0072: the field CHECKs were not found; apply 0022 first';
  end if;
  if position('practiceArea' in att) = 0 or position('practiceArea' in cor) = 0 then
    raise exception '0072: the field CHECKs are not 0022''s lists';
  end if;
  if position('townEvidence' in att) > 0 or position('townEvidence' in cor) > 0 then
    raise exception '0072: townEvidence is already a confirmable field';
  end if;
end $$;

-- ------------------------------------------ 1. fact_attestations.field

alter table fact_attestations drop constraint fact_attestations_field_check;

alter table fact_attestations
  add constraint fact_attestations_field_check check (field in (
    'displayName','legalName','phone','email','street','city','region','postalCode',
    'serviceArea','hours','services','description','yearFounded','licenses','insuranceLiability','certifications',
    'warranty','financing','responsePromise','freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges',
    'priceDrivers','differentiators','methodology','people','brands','insuranceAccepted','specialties','gallery',
    'practiceArea','townEvidence'
  ));

-- ------------------------------------------ 2. fact_corrections.fields

alter table fact_corrections drop constraint fact_corrections_fields_check;

alter table fact_corrections
  add constraint fact_corrections_fields_check check (fields <@ array[
    'displayName','legalName','phone','email','street','city','region','postalCode',
    'serviceArea','hours','services','description','yearFounded','licenses','insuranceLiability','certifications',
    'warranty','financing','responsePromise','freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges',
    'priceDrivers','differentiators','methodology','people','brands','insuranceAccepted','specialties','gallery',
    'practiceArea','townEvidence'
  ]::text[]);

-- ------------------------------------------------------------------ reverse
--
-- By hand, in one transaction. It refuses while any row names townEvidence,
-- because the narrowed CHECKs would refuse those rows and they are owner
-- statements. With none, it restores 0022's two lists exactly.
--
--   do $$ begin
--     if exists (select 1 from fact_attestations where field = 'townEvidence')
--        or exists (select 1 from fact_corrections where 'townEvidence' = any(fields)) then
--       raise exception '0072 reverse refused: rows name townEvidence';
--     end if;
--   end $$;
--   alter table fact_attestations drop constraint fact_attestations_field_check;
--   alter table fact_attestations add constraint fact_attestations_field_check check (field in (
--     'displayName','legalName','phone','email','street','city','region','postalCode',
--     'serviceArea','hours','services','description','yearFounded','licenses','insuranceLiability','certifications',
--     'warranty','financing','responsePromise','freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges',
--     'priceDrivers','differentiators','methodology','people','brands','insuranceAccepted','specialties','gallery',
--     'practiceArea'
--   ));
--   alter table fact_corrections drop constraint fact_corrections_fields_check;
--   alter table fact_corrections add constraint fact_corrections_fields_check check (fields <@ array[
--     'displayName','legalName','phone','email','street','city','region','postalCode',
--     'serviceArea','hours','services','description','yearFounded','licenses','insuranceLiability','certifications',
--     'warranty','financing','responsePromise','freeOffers','acceptsTexts','diagnosticFee','jobsCompleted','priceRanges',
--     'priceDrivers','differentiators','methodology','people','brands','insuranceAccepted','specialties','gallery',
--     'practiceArea'
--   ]::text[]);
