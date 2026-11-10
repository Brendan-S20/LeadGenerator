-- 0055: Stripe Connect accounts per tenant, and the Connect webhook's dedupe ledger (issue #174, ADR-0051).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run. SHOP_ENABLED stays
-- unset (false) until it is applied and a test-mode business has connected.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. Brendan, 2026-11-10 at 2:28 PM ET, relayed by Helm: "Standard Stripe
-- accounts for CR stores". Each business is paid into its own Stripe account
-- (Standard-equivalent controller settings, direct charges, the business is
-- merchant of record). We keep the connected account id so we can act on the
-- business's behalf with the Stripe-Account header in later phases.
--
-- WHAT IT ADDS.
--
--   stripe_connect_accounts  one row per tenant: the connected account id
--                            (acct_..., globally unique, so two tenants can
--                            never share one), the capability flags Stripe
--                            reports (charges, payouts, details submitted,
--                            disabled reason), test or live, when connected,
--                            when the flags were last set, and when the
--                            business disconnected. No name, email, bank,
--                            address or identity field: none is ever stored.
--   stripe_connect_events    the id of every Connect webhook event applied,
--                            so a replay changes nothing (the platform
--                            webhook's dedupe, ADR-0031, in its own table).
--
-- ACCESS. Service role only, the 0046 pattern for GBP tokens: RLS on with no
-- policy, and every grant to public, anon and authenticated revoked. An
-- owner's session (authenticated) can neither read nor write either table, its
-- own tenant's row included; /account shows a status word the server derives.
--
-- NUMBERING. On origin/main 2026-11-10 the last migration is 0054. 0052 is not
-- used by a migration in any open PR (#157 claims ADR-0052, not a migration).
-- Renumber at merge if another lands first.
--
-- MIRROR RELATIONSHIP. Column names follow
-- src/lib/providers/db/stripe-connect-postgres.ts, and
-- src/lib/providers/db/stripe-connect-migration.test.ts checks this file
-- against it.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0055: tenants not found';
  end if;
  if to_regclass('public.stripe_connect_accounts') is not null or to_regclass('public.stripe_connect_events') is not null then
    raise exception '0055: a stripe_connect table already exists';
  end if;
end $$;

create table stripe_connect_accounts (
  tenant_id         uuid primary key references tenants (id) on delete cascade,
  account_id        text not null unique check (account_id ~ '^acct_[A-Za-z0-9]{1,255}$'),
  charges_enabled   boolean not null default false,
  payouts_enabled   boolean not null default false,
  details_submitted boolean not null default false,
  disabled_reason   text check (disabled_reason is null or disabled_reason ~ '^[a-z_.]{1,100}$'),
  livemode          boolean not null default false,
  connected_at      timestamptz not null default now(),
  status_at         timestamptz not null default now(),
  disconnected_at   timestamptz,
  constraint stripe_connect_accounts_disconnected_flags check (
    disconnected_at is null or (charges_enabled = false and payouts_enabled = false)
  )
);

comment on table stripe_connect_accounts is
  'Issue #174, ADR-0051: the tenant''s connected Stripe account (Standard-equivalent controller settings). Service role only.';

create table stripe_connect_events (
  event_id    text primary key check (event_id ~ '^evt_[A-Za-z0-9_]{1,200}$'),
  account_id  text not null check (account_id ~ '^acct_[A-Za-z0-9]{1,255}$'),
  type        text not null check (type in ('account.updated', 'account.application.deauthorized')),
  received_at timestamptz not null default now()
);

create index stripe_connect_events_account_idx on stripe_connect_events (account_id, received_at desc);

comment on table stripe_connect_events is
  'Issue #174: Connect webhook event ids already applied, so a replay changes nothing. Service role only.';

-- -------------------------------------------------------------------- access

alter table stripe_connect_accounts enable row level security;
alter table stripe_connect_events enable row level security;
revoke all on table stripe_connect_accounts, stripe_connect_events from public, anon, authenticated, service_role;
grant select, insert, update on table stripe_connect_accounts to service_role;
grant select, insert on table stripe_connect_events to service_role;

-- DOWN (by hand). Both tables are new, so dropping them restores the schema
-- exactly. Each line below starting "--   " is one line of the down script;
-- stripe-connect-migration.test.ts extracts and checks it.
--   drop table if exists public.stripe_connect_events;
--   drop table if exists public.stripe_connect_accounts;
