-- The outbound suppression list, INV-25 items 3 and 5. Sprint 2026-09-23-j.
-- NOT APPLIED by the author. The queen applies migrations.
--
-- MIRROR RELATIONSHIP. This table mirrors the Phase 1 file store in
-- src/app/_lib/suppression/store.ts one event for one row:
--
--   SuppressionEvent.id          -> id
--   SuppressionEvent.email       -> normalized_email
--   SuppressionEvent.reason      -> reason        (same closed enum, CHECK below)
--   SuppressionEvent.source      -> source        (same label pattern, CHECK below)
--   SuppressionEvent.occurredAt  -> occurred_at
--
-- Until the runtime store swap, the files under data/suppression/ are the
-- truth and this table is empty. At the swap, every event file is copied in
-- once, preserving id and occurred_at, BEFORE the app starts reading from
-- here; a swap that reads an un-backfilled table un-suppresses every address
-- on the list. Normalization is the one function in
-- src/lib/providers/outbound/normalize.ts (trim, then lowercase) applied by
-- the application before insert. There is deliberately no lower() CHECK here:
-- Postgres and JavaScript lowercase some non-ASCII characters differently, and
-- a CHECK that rejects a suppression row is an address that gets mailed.
--
-- Keyed on the address alone. No tenant_id, no prospect id, no campaign id, and
-- no foreign key of any kind, so no delete anywhere else in the schema can
-- cascade into this table (INV-25: suppression survives prospect record
-- deletion and re-creation, and accepts an address that matches nothing).
-- One row per event, so an address may appear more than once; the gate asks
-- whether any row exists.
--
-- APPEND ONLY IN THE SCHEMA, the consent_grants posture from INV-1 and 0001:
--   1. RLS enabled with a select policy and an insert policy and nothing else.
--      Both are scoped to service_role, not to anon or authenticated: this list
--      is platform data, not tenant data, and 15 U.S.C. 7704(a)(4)(A)(iv)
--      forbids releasing a suppressed address, so no browser-reachable role
--      reads it. (service_role bypasses RLS by Supabase design; the policies
--      document the allowed verbs and the grants below enforce them.)
--   2. Table privileges: update, delete and truncate revoked from every role.
--   3. A row trigger that raises on UPDATE or DELETE and a statement trigger
--      that raises on TRUNCATE. Triggers fire for every role, including
--      service_role and the table owner, which is why they carry the real
--      weight. The only ways around them are DDL (disabling the trigger or
--      dropping the table) or session_replication_role = replica, all of which
--      are deliberate operator acts outside application code.

-- ------------------------------------------------------------------- table

create table outbound_suppressions (
  id                uuid primary key default gen_random_uuid(),
  normalized_email  text not null
                    check (
                      char_length(normalized_email) between 3 and 320
                      and position('@' in normalized_email) > 1
                      and right(normalized_email, 1) <> '@'
                      and normalized_email !~ '[[:space:][:cntrl:]]'
                    ),
  reason            text not null
                    check (reason in ('unsubscribe','hard_bounce','complaint','operator')),
  occurred_at       timestamptz not null default now(),
  -- A short machine label ("unsubscribe_page", "one_click", "reply",
  -- "operator_console"), never free text, so this column never becomes a
  -- second place an address or a note about a person lands.
  source            text not null check (source ~ '^[a-z0-9][a-z0-9_.:-]{0,63}$')
);

create index outbound_suppressions_email_idx on outbound_suppressions (normalized_email);

-- ---------------------------------------------------------------------- RLS

alter table outbound_suppressions enable row level security;

create policy suppression_read on outbound_suppressions
  for select to service_role using (true);
create policy suppression_insert on outbound_suppressions
  for insert to service_role with check (true);

revoke all on table outbound_suppressions from public, anon, authenticated;
revoke update, delete, truncate on table outbound_suppressions from service_role;
grant select, insert on table outbound_suppressions to service_role;

-- ------------------------------------------------------ append-only triggers

-- Row level: reuses 0001's forbid_mutation() (search_path pinned in 0005),
-- the same function that guards fact_attestations.
create trigger outbound_suppressions_append_only
  before update or delete on outbound_suppressions
  for each row execute function forbid_mutation();

-- Statement level: TRUNCATE fires no row trigger, so it needs its own guard.
-- A separate function because forbid_mutation() reads OLD, which a statement
-- trigger does not have.
create or replace function forbid_truncate() returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'append-only table %: TRUNCATE is not permitted', tg_table_name;
end;
$$;

create trigger outbound_suppressions_no_truncate
  before truncate on outbound_suppressions
  for each statement execute function forbid_truncate();

-- ------------------------------------------------------------------ reverse
--
-- Additive: this migration creates one table, one index, two policies, one
-- function and two triggers, and alters nothing that already exists.
-- Reversal, by hand, ONLY while the table holds no real rows (before the
-- store swap). After the first real opt-out lands here, reversing this is
-- deleting the suppression list, which INV-25 forbids; move the data first.
--
--   drop table if exists outbound_suppressions;   -- drops its triggers, policies, index
--   drop function if exists forbid_truncate();
