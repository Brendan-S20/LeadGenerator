-- Single-use magic links: the record of a used sign-in link. Sprint
-- 2026-09-27-ff wave 2, INV-28 ruling 2026-09-27 ("The magic link made single
-- use in wave 2: approved").
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHY THIS EXISTS. A magic link is a stateless HMAC token
-- (src/app/_lib/accounts/magic-link.ts): until this table, the same link
-- signed its holder in again and again until it expired, so every copy of a
-- sign-in email was a live credential for its whole lifetime. The verify
-- route (src/app/control/account/verify/route.ts) now records a token's first
-- use here before it creates a session, and a token already recorded signs
-- nobody in. The insert is the check: on conflict do nothing, and "did this
-- call insert" is the answer, so two clicks racing on one link cannot both
-- win.
--
-- WHAT A ROW HOLDS. The SHA-256 of the token, never the token: a record of
-- use must not itself be a credential. The token carries the email and slug
-- in the clear, but its hash does not, so this table names no customer, no
-- tenant and no address, and has no foreign key. `expires_at` is the token's
-- own expiry, kept so a later sweep can drop rows that can no longer matter
-- (an expired token is refused before this table is read).
--
-- WHO TOUCHES IT. Only src/lib/providers/db, as `magicLinkUses.consume`
-- (insert, on conflict do nothing, report whether it inserted), on behalf of
-- src/app/_lib/accounts/magic-link-use.ts. That provider method is owed by
-- the integrations-engineer; until it exists the postgres-mode verify route
-- refuses every sign-in (`single_use_unavailable`), which is fail closed.
--
-- ACCESS, the 0009 pattern: RLS enabled with NO policies, every privilege
-- revoked from public, anon, authenticated and service_role, then
-- service_role granted exactly what consume needs: insert, and select so the
-- insert can return the row it made. No update and no delete are granted, so
-- a used link cannot be un-used by any role the app holds. A sweep of
-- expired rows, if the table ever grows enough to matter, is a new migration
-- granting delete to service_role and a new db method, the same shape as the
-- two existing sweeps (ADR-0017 decision 3 as amended); it is not needed at
-- one row per sign-in.
--
-- PRECONDITION. The table must not exist yet. Run this first; it must return
-- null:
--
--   select to_regclass('public.magic_link_uses');

-- ------------------------------------------------------------------- table

create table magic_link_uses (
  token_hash  text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  used_at     timestamptz not null default now(),
  expires_at  timestamptz not null
);

-- For a future sweep of rows past expiry.
create index magic_link_uses_expires_at_idx on magic_link_uses (expires_at);

-- ---------------------------------------------------------------------- RLS

alter table magic_link_uses enable row level security;

revoke all on table magic_link_uses from public, anon, authenticated, service_role;
grant select, insert on table magic_link_uses to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one table and one index, nothing existing is altered. Reversal,
-- by hand, only after the verify route no longer records uses (with the
-- table gone every postgres-mode sign-in fails closed, which is safe but
-- locks every customer out):
--
--   drop table if exists magic_link_uses;   -- drops its index
