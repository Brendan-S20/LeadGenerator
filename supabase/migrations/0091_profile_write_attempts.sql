-- 0091: a durable record of each try to change a Business Profile, issue #64.
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run.
-- GBP_ENABLED stays false in code until it is applied; without this table the
-- code refuses to write to a profile.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY.
--
-- WHY. A call to Google whose answer is lost may still have changed the
-- profile. The app writes a row here just before the call, and removes it once
-- the change is logged, or is known not to have happened.
--
-- WHAT IT CHANGES. One new table, empty. No existing table, row, column,
-- grant or policy changes. One row per location, so a second write waits for
-- the first to be settled. A tenant with a row cannot be deleted (ON DELETE
-- RESTRICT): the app settles it, or removes it after 30 days with an ops alert.
--
-- WHAT IT NEVER HOLDS. Anything Google showed (INV-6). `changes` is our own
-- field, label and value.
--
-- ACCESS. RLS on with no policy and no client grant: service_role only, which
-- gets what the store uses (insert with on conflict do nothing, read, delete,
-- and update of the one progress column).

create table if not exists public.profile_write_attempts (
  tenant_id uuid not null references public.tenants (id) on delete restrict,
  location_id text not null,
  attempt_id uuid not null,
  connection_id uuid not null,
  -- The profile_info consent in force when we sent: a recovered write is logged against it.
  consent_grant_id uuid not null references public.consent_grants (id) on delete restrict,
  changes jsonb not null,
  attempted_at timestamptz not null,
  -- Google accepted the write; only our own records are still owed.
  confirmed_at timestamptz,
  primary key (tenant_id, location_id)
);

alter table public.profile_write_attempts enable row level security;
revoke all on public.profile_write_attempts from public, anon, authenticated, service_role;
grant select, insert, delete on public.profile_write_attempts to service_role;
grant update (confirmed_at) on public.profile_write_attempts to service_role;

-- DOWN (by hand). Loses any open record, so only with GBP_ENABLED false.
--   drop table if exists public.profile_write_attempts;
