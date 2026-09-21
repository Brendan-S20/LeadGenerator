-- The money loop: accounts, sessions, subscriptions. Sprint 2026-09-21-f.
--
-- Shapes here are taken from the Phase 1 file stores, which the sprint brief names
-- as the implemented truth: src/app/_lib/accounts/store.ts (Account),
-- src/app/_lib/accounts/session.ts (AccountSession), and
-- src/app/_lib/billing/store.ts (SubscriptionRecord). Column names are the
-- snake_case of the TypeScript field names so the eventual store swap is a
-- rename, not a redesign.
--
-- Accounts do not use Supabase Auth. STATE.md's sprint 2026-09-21-e contract was
-- explicit: "No passwords, no external auth service", email-keyed accounts with
-- magic-link sign-in. This is a real divergence from 0001_init.sql's RLS tree,
-- which is built on auth.uid() and org_members referencing auth.users. Flagged
-- below rather than papered over.

-- --------------------------------------------------------------------- accounts

-- id is deterministic from the normalized email (sha256, truncated, prefixed
-- "acct_"), not a uuid: src/app/_lib/accounts/store.ts's accountIdForEmail. The
-- primary key alone guarantees one row per normalized email; no separate unique
-- index is needed for that, but one is added on email for lookup, matching how
-- the store's findAccountByEmail works today (by recomputing the id, not by
-- scanning), documented as a convenience index rather than a load-bearing one.
create table accounts (
  id          text primary key,
  email       text not null,
  created_at  timestamptz not null default now()
);

create unique index accounts_email_idx on accounts (lower(email));

-- Sign-in sessions. AccountSession pins one tenant per session in v1 (a future
-- multi-tenant account picks a tenant per request instead); tenant_slug
-- references tenants(slug) rather than tenants(id) for exact parity with the
-- store's own field name and because the cookie and the magic-link both carry a
-- slug, not an id.
create table account_sessions (
  id            uuid primary key default gen_random_uuid(),
  account_id    text not null references accounts(id) on delete cascade,
  email         text not null,
  tenant_slug   text not null references tenants(slug) on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null
);

create index account_sessions_account_idx on account_sessions(account_id);
create index account_sessions_expiry_idx on account_sessions(expires_at);

-- ---------------------------------------------------------------- subscriptions

-- One row per tenant. State machine guarded in src/app/_lib/billing/state.ts:
-- none -> claimed -> active -> past_due -> canceled, with active <-> past_due and
-- canceled -> active both legal (month to month, cancel anytime). The CHECK below
-- only constrains membership in the five states; transition legality stays an
-- application-layer concern, same as today, because a CHECK constraint cannot see
-- the row's previous state.
create table subscriptions (
  tenant_id             uuid primary key references tenants(id) on delete cascade,
  state                 text not null default 'none'
                        check (state in ('none','claimed','active','past_due','canceled')),
  owner_email           text,
  account_id            text references accounts(id) on delete set null,
  claimed_at            timestamptz,
  -- TierId, kept as a free-standing CHECK rather than an FK to a tiers table:
  -- src/lib/providers/billing/tiers.ts's TIERS is the single source of the three
  -- ids, prices and the highlighted flag, and stays in code because pricing is a
  -- deploy, not a migration.
  tier                  text check (tier in ('foundation','growth','command')),
  started_at            timestamptz,
  -- Clamped 1-28 in src/app/_lib/billing/store.ts's anchorDayFrom, so month-length
  -- arithmetic never has to decide what "the 31st" means in February.
  billing_anchor_day    int check (billing_anchor_day between 1 and 28),
  current_period_end    timestamptz,
  canceled_at           timestamptz,
  -- Set once, first time this tenant ever reaches "active". Never cleared on
  -- cancel: a historical fact, not a live flag. Current live status is
  -- state = 'active'.
  published_at          timestamptz,
  -- The billing provider's checkout session id behind the current or most recent
  -- subscription. Not an FK: the fake provider's session ids (cs_test_...) and a
  -- real Stripe provider's session ids live entirely inside the provider, never
  -- as rows in this database.
  active_session_id     text,
  -- Idempotency ledger for webhook-shaped events: "${type}:${sessionId}:
  -- ${occurredAt}", since BillingEvent carries no id of its own. A text[] mirrors
  -- the file store exactly; if this array grows large in practice (long-lived
  -- subscriptions with many billing events) a follow-up migration should move it
  -- to its own indexed table, same shape change fact_candidates already went
  -- through once. Not done here because the store carries it as an array today.
  processed_event_keys  text[] not null default '{}',
  receipts              jsonb not null default '[]'::jsonb,
  updated_at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------- RLS

alter table accounts         enable row level security;
alter table account_sessions enable row level security;
alter table subscriptions    enable row level security;

-- No policies on accounts or account_sessions: RLS is enabled with zero grants,
-- so every role subject to RLS (anon, authenticated) is denied every operation
-- by default. Only service_role, which bypasses RLS by Supabase's own design,
-- can read or write these tables. This matches how the money loop is actually
-- reached today: every claim/checkout/webhook route is a Next.js server action
-- or route handler running on the server, never a direct browser-to-Supabase
-- call, so the service-role key stays server-side per CLAUDE.md's non-negotiable
-- and RLS never needs to arbitrate access for these two tables. If a future
-- feature ever queries them from a browser-reachable anon/authenticated context,
-- it needs real policies added here first, not a workaround around this comment.

create policy tenant_scoped on subscriptions for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
