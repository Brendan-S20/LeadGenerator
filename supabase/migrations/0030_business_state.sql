-- 0030: the business's state on both sign up forms (ADR-0033, issue #35).
-- APPLIED to elbcbgvlkhavoebnepes on 2026-10-17 at 8:05 PM ET with Brendan's
-- approval, recorded as version 20261018000516 (name 0030_business_state),
-- after a BEGIN ... ROLLBACK dry run the same day. It went in BEFORE the code
-- that reads and writes `state` was deployed: with DATA_BACKEND=postgres the
-- adapter selects and inserts the column, so serving that code against a
-- database without it refuses every waitlist and /start submission.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY THIS EXISTS. CustomerReady serves local trade businesses anywhere in
-- the United States (Brendan, 2026-10-17). The home waitlist form and /start
-- now ask for the state, a required select of the fifty states plus DC. The
-- state picks the owner's time zone and decides whether a state license
-- display rule applies (today only Michigan, R 338.1532(1)).
--
-- MIRROR RELATIONSHIP.
--
--   interest_submissions.state   <- InterestRecord.state (src/app/api/interest/store.ts)
--   trade_intake_requests.state  <- TradeIntakeRecord.state (src/app/_lib/intake/store.ts)
--
-- The column is in TRADE_INTAKE_COLUMNS and INTEREST_COLS in
-- src/lib/providers/db/postgres.ts, and business-state-migration.test.ts
-- checks this file against them and against src/lib/geo/us-states.ts.
--
-- NULLABLE ON PURPOSE. Both tables already hold rows from before the forms
-- asked, and no state can be guessed for them. The app requires the state on
-- every new submission (zod, `Pick your state.`); the CHECK only refuses a
-- value that is not one of the fifty states plus DC. The CHECK names match
-- the ones the fake raises (src/lib/providers/db/fake.ts).
--
-- ACCESS is unchanged: both tables keep the 0007 posture (RLS on, no policy,
-- service_role only). Adding a column grants nothing new.

-- ------------------------------------------------------------------ columns

alter table interest_submissions
  add column state text
  constraint interest_submissions_state_check check (state is null or state in (
    'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID',
    'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO',
    'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA',
    'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
  ));

alter table trade_intake_requests
  add column state text
  constraint trade_intake_requests_state_check check (state is null or state in (
    'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID',
    'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO',
    'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA',
    'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
  ));

-- ------------------------------------------------------------ postcondition

-- Refuses the transaction unless both columns exist as nullable text with
-- their CHECK, and both tables kept RLS on with no policy.
do $$
declare
  t text;
begin
  foreach t in array array['interest_submissions', 'trade_intake_requests'] loop
    if not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'state'
        and data_type = 'text' and is_nullable = 'YES'
    ) then
      raise exception '0030: public.%.state is missing, not text, or not nullable', t;
    end if;
    if not exists (
      select 1 from pg_constraint
      where conrelid = to_regclass('public.' || t) and conname = t || '_state_check' and contype = 'c'
    ) then
      raise exception '0030: public.% has no % CHECK', t, t || '_state_check';
    end if;
    if not (select relrowsecurity from pg_class where oid = to_regclass('public.' || t)) then
      raise exception '0030: RLS is off on public.%', t;
    end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then
      raise exception '0030: public.% carries a policy', t;
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Additive: two nullable columns, nothing existing is altered. Reversal, by
-- hand, only after rolling back the code that reads and writes `state`
-- (dropping a column also drops its CHECK; any states collected are lost):
--
--   alter table trade_intake_requests drop column if exists state;
--   alter table interest_submissions drop column if exists state;
