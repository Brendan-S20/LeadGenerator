-- 0028: trade intake requests, the /start form (ADR-0032, issue #25).
-- APPLIED to north-leads on 2026-10-17 at 12:16 PM ET with Brendan's approval,
-- recorded as version 20261017161613, name 0028_trade_intake (after a dry run
-- inside BEGIN ... ROLLBACK the same day). 0028 was reserved for this table and is applied
-- after 0029 (0029_lock_legacy_lead_tables.sql, already applied); nothing in
-- 0029 touches this table, so the order does not matter to either.
--
-- FRESH CLONE. 0028 sorts before 0029 by file name but was applied after it.
-- The live versions are timestamps, so live is fine. Running `supabase db push`
-- from a fresh clone needs `--include-all`, because 0028 sorts before 0029.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY THIS EXISTS. /start collects what a trade site is built from (business
-- name, trade, phone, towns, services, hours, license). In files mode each
-- submission is one JSON file under data/intake/. On Vercel the filesystem is
-- read only and per instance, so the postgres backend needs this table.
--
-- MIRROR RELATIONSHIP. One row per submission, read and written through
-- Db.tradeIntake. The column list is TRADE_INTAKE_COLUMNS in
-- src/lib/providers/db/postgres.ts, and trade-intake-migration.test.ts checks
-- it against this file:
--
--   businessName  -> business_name     ownerName     -> owner_name
--   trade         -> trade             email         -> email
--   website       -> website           phone         -> phone (10 digits)
--   acceptsTexts  -> accepts_texts     city          -> city
--   towns         -> towns (text[])    services      -> services (text[])
--   hours         -> hours             emergency     -> emergency ('yes', 'no')
--   license       -> license           notes         -> notes
--   consentEmail  -> consent_email     submittedAt   -> submitted_at
--   (the file name) -> id (a uuid)
--
-- None of these is a confirmed fact. Ops confirms each one before it reaches
-- business_facts (ADR-0003, INV-9). This table is a build request, not a
-- source the renderer reads.
--
-- The CHECKs mirror the zod schema's minimums (src/app/_lib/intake/schema.ts)
-- and nothing stricter: required text is non-empty after trim, at least one
-- service, consent given, emergency is yes, no or null. Length caps, the trade
-- list and the per-trade rules (hours for emergency trades, a license for
-- replacement trades) stay in the schema, so a submission the form accepts is
-- never refused here and a new trade does not need a migration.
--
-- Not tenant data: a request arrives before any tenant exists, so there is no
-- tenant_id and no foreign key.
--
-- ACCESS, the 0007 posture: every row holds a real name, email and phone
-- number, so RLS is enabled with NO policies. anon and authenticated are
-- denied every operation; only service_role (which bypasses RLS) reads or
-- writes, from server code. The explicit revoke is belt and braces over the
-- default privileges Supabase grants on new public tables.

-- ------------------------------------------------------------------- table

create table trade_intake_requests (
  id              uuid primary key default gen_random_uuid(),
  business_name   text not null check (length(trim(business_name)) > 0),
  trade           text not null check (length(trim(trade)) > 0),
  website         text,
  owner_name      text not null check (length(trim(owner_name)) > 0),
  email           text not null check (length(trim(email)) > 0),
  phone           text not null check (length(trim(phone)) > 0),
  accepts_texts   boolean not null default false,
  city            text not null check (length(trim(city)) > 0),
  towns           text[] not null default '{}',
  services        text[] not null check (cardinality(services) >= 1),
  hours           text,
  emergency       text check (emergency in ('yes', 'no')),
  license         text,
  notes           text,
  consent_email   boolean not null check (consent_email),
  submitted_at    timestamptz not null default now()
);

-- The operator console lists newest first, id as the tiebreak.
create index trade_intake_requests_newest_idx on trade_intake_requests (submitted_at desc, id desc);

-- ---------------------------------------------------------------------- RLS

alter table trade_intake_requests enable row level security;

revoke all on table trade_intake_requests from public, anon, authenticated;
grant select, insert on table trade_intake_requests to service_role;

-- ------------------------------------------------------------ postcondition

-- Refuses the transaction if the table is reachable by anon or authenticated,
-- has RLS off, carries a policy, or service_role cannot read and insert.
do $$
declare
  rel regclass := to_regclass('public.trade_intake_requests');
  r text;
begin
  if not (select relrowsecurity from pg_class where oid = rel) then
    raise exception '0028: RLS is off on public.trade_intake_requests';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trade_intake_requests') then
    raise exception '0028: public.trade_intake_requests carries a policy';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, rel, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       or has_any_column_privilege(r, rel, 'SELECT, INSERT, UPDATE, REFERENCES') then
      raise exception '0028: % holds a privilege on public.trade_intake_requests', r;
    end if;
  end loop;
  foreach r in array array['SELECT', 'INSERT'] loop
    if not has_table_privilege('service_role', rel, r) then
      raise exception '0028: service_role lacks % on public.trade_intake_requests', r;
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one table and one index, nothing existing is altered.
-- Reversal, by hand, only after exporting any rows to data/intake/ (once a
-- request lands here, DATA_BACKEND=files cannot see it):
--
--   drop table if exists trade_intake_requests;   -- drops its index
