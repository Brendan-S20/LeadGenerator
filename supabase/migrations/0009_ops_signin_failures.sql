-- The operator sign-in gate's failure counter. Sprint 2026-09-24-n, INV-28
-- clauses 4 and 5 as amended 2026-09-24b, condition C3, ADR-0018.
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHY THIS EXISTS. INV-28 clause 4 caps failed sign-ins to the back house at
-- 100 in any rolling 24 hours, counted once for the whole deployment, not per
-- client, region or instance. A counter in process memory is per instance and
-- a Vercel firewall rule is per region and forgets within ten minutes, so the
-- count has to live in the one place every instance shares. Clause 5 admits
-- exactly one table for that, and this is it.
--
-- EXACTLY TWO COLUMNS, and clause 5 says which. There is no IP address, user
-- agent, presented value or digest of one, no org_id, tenant, account,
-- prospect or email column, and no foreign key. A row says only "a sign-in
-- failed at this instant". A third column is a clause 5 amendment reviewed by
-- the compliance officer, not a follow-up migration.
--
-- WHO TOUCHES IT. Only src/lib/providers/db (opsSigninFailures: countSince,
-- insert with no values, deleteExpired past the 24 hour horizon), and only on
-- behalf of the sign-in path at src/app/control/ops/enter/. The C4 scan test
-- (src/app/_lib/ops/inv28.test.ts) fails if any other caller appears. Nothing
-- reads it for display and nothing updates it.
--
-- ACCESS, the 0007 pattern: RLS enabled with NO policies, every privilege
-- revoked from public, anon and authenticated. One step tighter than 0007:
-- service_role is also revoked to nothing and then granted exactly what the
-- three methods need (select for the count, insert, delete for the sweep), so
-- "nothing updates it" (clause 5) is a fact of the schema, not a convention;
-- Supabase's default privileges would otherwise hand service_role update and
-- truncate too. The identity sequence gets the same revoke; an identity
-- column's default needs no sequence privilege from the inserting role.
--
-- THE WAY BACK IN. At the cap every sign-in is refused, the correct passphrase
-- included, until rows age past 24 hours. INV-28 clause 4 names the manual
-- reset: Brendan deletes this table's rows by hand and records it in the
-- journal.
--
--   delete from ops_signin_failures;
--
-- PRECONDITION. The table must not exist yet. Run this first; it must return
-- null:
--
--   select to_regclass('public.ops_signin_failures');

-- ------------------------------------------------------------------- table

create table ops_signin_failures (
  id         bigint generated always as identity primary key,
  failed_at  timestamptz not null default now()
);

-- countSince reads failed_at >= since; deleteExpired removes failed_at < horizon.
create index ops_signin_failures_failed_at_idx on ops_signin_failures (failed_at);

-- ---------------------------------------------------------------------- RLS

alter table ops_signin_failures enable row level security;

revoke all on table ops_signin_failures from public, anon, authenticated, service_role;
revoke all on sequence ops_signin_failures_id_seq from public, anon, authenticated, service_role;
grant select, insert, delete on table ops_signin_failures to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one table, its identity sequence and one index, nothing existing
-- is altered. Reversal, by hand, only after the sign-in path no longer calls
-- opsSigninFailures (with the table gone every sign-in fails closed, which is
-- safe but locks the operator out):
--
--   drop table if exists ops_signin_failures;   -- drops its index and sequence
