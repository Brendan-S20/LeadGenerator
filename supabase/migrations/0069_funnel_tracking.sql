-- 0069: funnel tracking columns (issue: funnel tracking, approved by Brendan 2026-11-23).
-- NOT APPLIED. Brendan applies migrations by hand; nothing in this change runs it.
--
-- WHAT IT ADDS. Additive only, nullable or defaulted, no data rewritten:
--   trade_intake_requests.is_test            boolean not null default false
--       True for a request sent from a browser carrying the /start internal-
--       traffic mark (INTERNAL_FIELD "_cr_internal", src/app/_lib/analytics/funnel.ts).
--       Lets ops label test requests and keeps them out of any demand count.
--   tenants.intake_request_id                uuid null references trade_intake_requests (id) on delete set null
--       The /start request a tenant was made from ("Create prospect" on
--       /ops/requests), so intake -> tenant -> subscription can be joined.
--       Existing tenants stay null. `on delete set null` so the intake
--       retention purge (0034, issue #39) is never blocked by a tenant.
--   tenants_intake_request_id_idx            partial index on the new FK column
--
-- Not touched: subscriptions, subscriptions.live and the purge guards
-- (ADR-0014). tenants.preview_sent_at already exists (0004) and needs no change.
-- No new grants: both tables keep their existing ones (0007/0028 posture).
--
-- DEPLOY ORDER. Apply this BEFORE merging/deploying the code. The code writes
-- is_test only for a test request and intake_request_id only when a prospect is
-- created from a request, and the ops request list reads is_test, so until this
-- is applied the ops Requests page and "Create prospect" fail. A normal /start
-- submission and every tenant read work with or without it.
--
-- One plain file with no BEGIN, COMMIT or CONCURRENTLY, so it runs inside the
-- caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- PRE-CHECK. The first query must return 0 rows (the columns must not already
-- exist); the other two must return the table names shown:
--
--   select table_name, column_name from information_schema.columns
--    where table_schema = 'public'
--      and ((table_name = 'trade_intake_requests' and column_name = 'is_test')
--        or (table_name = 'tenants' and column_name = 'intake_request_id'));
--   -- expect 0 rows
--   select to_regclass('public.trade_intake_requests');   -- expect public.trade_intake_requests
--   select to_regclass('public.tenants');                 -- expect public.tenants
--
-- POST-CHECK. Must return 2 rows, then false/0 for the defaults:
--
--   select table_name, column_name, data_type, is_nullable, column_default
--     from information_schema.columns
--    where table_schema = 'public'
--      and ((table_name = 'trade_intake_requests' and column_name = 'is_test')
--        or (table_name = 'tenants' and column_name = 'intake_request_id'))
--    order by table_name;
--   -- expect: tenants.intake_request_id uuid YES null
--   --         trade_intake_requests.is_test boolean NO false
--   select count(*) from trade_intake_requests where is_test;       -- expect 0
--   select count(*) from tenants where intake_request_id is not null; -- expect 0
--
-- ROLLBACK (safe: drops only what this file adds; the index goes with its column):
--
--   alter table tenants drop column if exists intake_request_id;
--   alter table trade_intake_requests drop column if exists is_test;
--
-- Roll back only after reverting the code, or the ops Requests page fails.

alter table trade_intake_requests
  add column is_test boolean not null default false;

alter table tenants
  add column intake_request_id uuid references trade_intake_requests (id) on delete set null;

create index tenants_intake_request_id_idx on tenants (intake_request_id) where intake_request_id is not null;
