-- Named operator accounts, server-side operator sessions, and the operator
-- accountability ledger. Sprint 2026-09-26-x, Phase 2 slice 2 foundation,
-- ADR-0022 decision 3 as amended 2026-09-26 (non-email mechanism: per-operator
-- scrypt secret, two session capabilities, ops_sessions and ops_audit).
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHY THIS EXISTS. The back house at /ops is shared-passphrase only today
-- (OPS_TOKEN, ADR-0018), which mints a read-only session and can never name
-- who acted. Every operational write is a CLI on Brendan's machine. ADR-0022
-- decision 3 makes named operator accounts the prerequisite for the write
-- controls slices 3 to 6. This slice lands the foundation only: the account
-- tables, server-side sessions and the audit ledger. NO write control writes
-- ops_audit yet; the table and its writer land now so slices 3 to 6 build to a
-- ledger that already exists.
--
-- THREE TABLES.
--   ops_operators   One row per named operator. `secret_scrypt` is the scrypt
--                   hash of the operator's own passphrase (salt+params+hash,
--                   never plaintext; see src/app/_lib/ops/gate.ts). Operators
--                   are disabled (`disabled_at`), never deleted, so the audit
--                   ledger's foreign keys never dangle.
--   ops_sessions    One row per WRITE-capable session (a named-operator
--                   sign-in). The shared passphrase keeps today's stateless
--                   read-only session and writes no row here. `revoked_at`
--                   gives per-session revocation, which the stateless scheme
--                   could not (INV-28 clause 2's who-acted and revoke asks).
--   ops_audit       APPEND-ONLY operator-accountability ledger: who did what.
--                   DISTINCT from action_log, which stays the consent-bound,
--                   customer-notified ledger (INV-1, INV-2). A single console
--                   write in a later slice writes both.
--
-- ACCESS, the 0007 and 0009 pattern, one step tighter than the Supabase
-- default. RLS enabled with NO policies; every privilege revoked from public,
-- anon, authenticated AND service_role; then service_role granted exactly what
-- the app needs and nothing more, so the append-only shape of ops_audit is a
-- fact of the schema, not only of a trigger:
--   ops_operators: select, insert, update   (verify, create, rotate, disable)
--   ops_sessions:  select, insert, update, delete  (resolve, mint, revoke, sweep)
--   ops_audit:     select, insert            (read for later slices, append)
-- No delete or update on ops_audit; the forbid_mutation trigger (0001, search
-- path pinned by 0005) refuses update and delete besides, so both the grant and
-- the trigger say the same thing.
--
-- PRECONDITION. None of the three tables exists yet. Run first; all three must
-- return null:
--   select to_regclass('public.ops_operators');
--   select to_regclass('public.ops_sessions');
--   select to_regclass('public.ops_audit');

-- --------------------------------------------------------------- ops_operators

create table ops_operators (
  id            uuid primary key default gen_random_uuid(),
  display_name  text not null check (length(trim(display_name)) > 0),
  -- scrypt of the operator's own passphrase: "scrypt$N$r$p$<salt b64url>$<hash b64url>".
  -- Never plaintext, never a reversible form. See gate.ts hashOperatorSecret.
  secret_scrypt text not null check (secret_scrypt like 'scrypt$%'),
  created_at    timestamptz not null default now(),
  disabled_at   timestamptz
);

-- Sign-in is display name plus passphrase, so the display name is an identity:
-- unique, case-folded, so "Bren" and "bren" cannot both exist and confuse an
-- audit reader about who acted.
create unique index ops_operators_display_name_key on ops_operators (lower(display_name));

-- --------------------------------------------------------------- ops_sessions

create table ops_sessions (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references ops_operators (id),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz
);

-- resolve reads by id (the credential in the signed cookie is this id); the
-- sweep removes rows past expiry.
create index ops_sessions_expires_at_idx on ops_sessions (expires_at);
create index ops_sessions_operator_idx on ops_sessions (operator_id);

-- ----------------------------------------------------------------- ops_audit

create table ops_audit (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references ops_operators (id),
  action      text not null check (length(trim(action)) > 0),
  target      text,
  detail      jsonb,
  at          timestamptz not null default now()
);

create index ops_audit_at_idx on ops_audit (at desc, id desc);
create index ops_audit_operator_idx on ops_audit (operator_id);

-- APPEND-ONLY, like fact_attestations (0001): fully immutable once written. The
-- forbid_mutation() function and its search_path pin (0005) already exist.
create trigger ops_audit_append_only
  before update or delete on ops_audit
  for each row execute function forbid_mutation();

-- ---------------------------------------------------------------------- RLS

alter table ops_operators enable row level security;
alter table ops_sessions  enable row level security;
alter table ops_audit     enable row level security;

revoke all on table ops_operators from public, anon, authenticated, service_role;
revoke all on table ops_sessions  from public, anon, authenticated, service_role;
revoke all on table ops_audit     from public, anon, authenticated, service_role;

grant select, insert, update         on table ops_operators to service_role;
grant select, insert, update, delete on table ops_sessions  to service_role;
grant select, insert                 on table ops_audit     to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: three tables, their indexes and one trigger; nothing existing is
-- altered (forbid_mutation and its search_path pin predate this file).
-- Reversal, by hand, only after the ops sign-in path and the ops-account CLI no
-- longer reach these tables (with them gone, named sign-in fails closed and the
-- shared read-only passphrase still works):
--
--   drop table if exists ops_audit;       -- drops its indexes and the trigger
--   drop table if exists ops_sessions;    -- drops its indexes
--   drop table if exists ops_operators;   -- drops its indexes
