-- Landing-page interest submissions. Sprint 2026-09-23-l, ADR-0017.
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHY THIS EXISTS. /api/interest writes one JSON file per submission under
-- data/interest/. On Vercel the filesystem is read only outside /tmp and per
-- instance, so that route cannot record anything there; ADR-0017 names this
-- table as what unblocks the Vercel import.
--
-- MIRROR RELATIONSHIP. This table mirrors the Phase 1 file store in
-- src/app/api/interest/store.ts one submission for one row:
--
--   InterestRecord.businessName  -> business_name
--   InterestRecord.email         -> email          (as the visitor typed it, trimmed)
--   InterestRecord.city          -> city           (null when omitted)
--   InterestRecord.submittedAt   -> submitted_at
--   (the file name)              -> id             (a uuid; the file store's only
--                                                   identity was its file name)
--
-- The CHECKs below mirror the route's zod schema (businessName and email
-- required and trimmed non-empty) and nothing stricter, so a submission the
-- route accepts is never refused here. Shape checks beyond that stay in the
-- route, the same split 0006 makes for suppression addresses.
--
-- Not tenant data: a submission arrives before any tenant exists and names a
-- business that may never become one, so there is no tenant_id and no
-- foreign key. The interest to prospect step stays a human act (data/interest
-- README, INV-8: mail to an unsigned prospect is cold mail).
--
-- ACCESS, the accounts/account_sessions posture from 0003: every row holds a
-- real name and a real email address, so RLS is enabled with NO policies.
-- anon and authenticated are denied every operation by default; only
-- service_role (which bypasses RLS by Supabase design) reads or writes, from
-- server code. The explicit revoke below is belt and braces over the default
-- privileges Supabase grants on new public tables. A future feature that
-- reads this from a browser-reachable role needs real policies here first.
--
-- ROLLBACK NOTE, ADR-0017. This is the first table the file stores never
-- held: once a submission lands here, DATA_BACKEND=files is no longer a
-- lossless rollback for interest (the files backend cannot see these rows).
-- Whoever reverses the swap exports these rows to data/interest/ first.

-- ------------------------------------------------------------------- table

create table interest_submissions (
  id              uuid primary key default gen_random_uuid(),
  business_name   text not null check (length(trim(business_name)) > 0),
  email           text not null check (length(trim(email)) > 0),
  city            text,
  submitted_at    timestamptz not null default now()
);

-- The operator console lists newest first, id as the tiebreak.
create index interest_submissions_newest_idx on interest_submissions (submitted_at desc, id desc);

-- ---------------------------------------------------------------------- RLS

alter table interest_submissions enable row level security;

revoke all on table interest_submissions from public, anon, authenticated;
grant select, insert on table interest_submissions to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one table and one index, nothing existing is altered.
-- Reversal, by hand, only after exporting any rows to data/interest/:
--
--   drop table if exists interest_submissions;   -- drops its index
