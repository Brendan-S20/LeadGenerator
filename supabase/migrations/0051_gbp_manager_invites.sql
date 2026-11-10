-- 0051: Google Business Profile manager invitations, and connections with no owner token (finding 4 on PR #147).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0046.
-- GBP_ENABLED stays false in code.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. Brendan decided on 2026-11-10 at 1:46 AM ET, relayed by Helm: "Build
-- the Google Business Profile manager model". INV-5: the client owns or
-- co-owns the profile at all times and CustomerReady requests Manager access,
-- never Owner. The owner invites CustomerReady's own Google account as
-- Manager; we accept as that account through the Account Management API; on
-- disconnect we take that account off the profile. We never hold the signing
-- owner's own OAuth refresh token, which carries owner powers over every
-- location that owner manages. CustomerReady's own credential lives in the
-- environment, not in the database.
--
-- WHAT IT CHANGES.
--
--   gbp_manager_invites  one row per invitation an owner says they sent: its
--                        state (invited, pending, accepted, declined,
--                        removed), Google's invitation id once matched, the
--                        location once accepted, why it was declined, when
--                        the owner asked us off the profile and when Google
--                        confirmed it, and the last failed step for /ops.
--                        Ids and dates only: no location title, address, or
--                        admin email is stored (INV-6).
--   gbp_connections      refresh_token_enc and scope become nullable, and a
--                        check holds refresh_token_enc null on every row, so
--                        no owner token can be stored. Gains invite_id, the
--                        accepted invitation the connection rests on.
--
-- RULES HELD HERE, beside the application's (src/app/_lib/gbp/manager.ts).
--   - At most one open invitation (invited, pending, accepted) per tenant.
--   - At most one accepted invitation per Google location, across tenants.
--   - accepted needs its location and acceptance time; declined needs a
--     reason and time; removed needs its removal time.
--   - google_invitation, when set, names an invitation to an account
--     (accounts/{id}/invitations/{id}); ids are numeric.
--
-- ACCESS: RLS on with the owns_tenant policy (tenant isolation, as 0048).
-- Application access goes through the service-role db provider, server side
-- only. No public, anon or authenticated table access; service_role may
-- select, insert and update. Rows are not deleted by the application; a
-- tenant's own deletion cascades.
--
-- NUMBERING. As of 2026-11-10, main holds 0044, 0046 and 0048. Open drafts
-- hold 0049 (#154; #157 and #158 carry #154's file, they do not add one) and
-- 0050 (#157, #158, #159). 0045 and 0047 are historical collisions and stay
-- unused. This file depends on 0046 only.
--
-- MIRROR RELATIONSHIP. Column names follow src/app/_lib/gbp/store.ts
-- (ManagerInvite, GbpConnection), and src/app/_lib/gbp/manager-migration.test.ts
-- checks this file against it.
--
-- Preconditions: 0046 is applied (gbp_connections.id exists), and
-- gbp_connections is empty (0 rows: nothing has ever connected).
--   select count(*) from gbp_connections;  -- 0

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.gbp_connections') is null then
    raise exception '0051: tenants or gbp_connections not found';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'gbp_connections' and column_name = 'id'
  ) then
    raise exception '0051: apply 0046 first (gbp_connections.id is missing)';
  end if;
  if exists (select 1 from gbp_connections) then
    raise exception '0051: gbp_connections is not empty';
  end if;
  if to_regclass('public.gbp_manager_invites') is not null then
    raise exception '0051: gbp_manager_invites already exists';
  end if;
end $$;

-- ------------------------------------------------------ gbp_manager_invites

create table gbp_manager_invites (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  state               text not null check (state in ('invited', 'pending', 'accepted', 'declined', 'removed')),
  invited_by          text not null check (length(btrim(invited_by)) between 1 and 128),
  invited_at          timestamptz not null default now(),
  google_invitation   text check (google_invitation is null or google_invitation ~ '^accounts/[0-9]{1,32}/invitations/[A-Za-z0-9_-]{1,128}$'),
  account_id          text check (account_id is null or account_id ~ '^[0-9]{1,32}$'),
  location_id         text check (location_id is null or location_id ~ '^[0-9]{1,32}$'),
  accepted_at         timestamptz,
  declined_at         timestamptz,
  decline_reason      text check (decline_reason is null or decline_reason in (
                        'not_manager_role', 'no_owner', 'location_not_accessible',
                        'account_not_accessible', 'account_mismatch', 'location_taken')),
  remove_requested_at timestamptz,
  removed_at          timestamptz,
  last_failure        text check (last_failure is null or last_failure in ('accept_failed', 'location_unresolved', 'decline_failed', 'remove_failed')),
  last_failure_at     timestamptz,
  last_failure_kind   text check (last_failure_kind is null or last_failure_kind ~ '^[a-z_]{1,32}$'),
  updated_at          timestamptz not null default now(),
  constraint gbp_manager_invites_id_tenant_key unique (id, tenant_id),
  constraint gbp_manager_invites_ref_whole check ((account_id is null) = (location_id is null)),
  constraint gbp_manager_invites_accepted_has_location check (state <> 'accepted' or (location_id is not null and accepted_at is not null)),
  constraint gbp_manager_invites_declined_has_reason check (state <> 'declined' or (decline_reason is not null and declined_at is not null)),
  constraint gbp_manager_invites_removed_dated check (state <> 'removed' or removed_at is not null),
  constraint gbp_manager_invites_failure_dated check ((last_failure is null) = (last_failure_at is null)),
  constraint gbp_manager_invites_removed_after_request check (removed_at is null or remove_requested_at is null or removed_at >= remove_requested_at)
);

comment on table gbp_manager_invites is
  'Finding 4 on PR #147: an owner''s invitation to CustomerReady''s manager account, and its acceptance and removal (INV-5). Ids and dates only.';

-- One open invitation per tenant.
create unique index gbp_manager_invites_open_tenant on gbp_manager_invites (tenant_id)
  where state in ('invited', 'pending', 'accepted');
-- One accepted invitation per Google location, whichever tenant holds it.
create unique index gbp_manager_invites_accepted_location on gbp_manager_invites (location_id)
  where state = 'accepted';
-- The poller and /ops: open rows and removals Google has not confirmed.
create index gbp_manager_invites_open_idx on gbp_manager_invites (state) where state in ('invited', 'pending');
create index gbp_manager_invites_removal_idx on gbp_manager_invites (remove_requested_at) where removed_at is null and remove_requested_at is not null;

-- ---------------------------------------------------------- gbp_connections

alter table gbp_connections alter column refresh_token_enc drop not null;
alter table gbp_connections alter column scope drop not null;
alter table gbp_connections add constraint gbp_connections_no_owner_token check (refresh_token_enc is null);
alter table gbp_connections add column invite_id uuid not null;
-- The connection's invitation belongs to the same tenant.
alter table gbp_connections add constraint gbp_connections_invite_tenant_fkey
  foreign key (invite_id, tenant_id) references gbp_manager_invites (id, tenant_id) on delete cascade;
create index gbp_connections_invite_idx on gbp_connections (invite_id);

comment on column gbp_connections.refresh_token_enc is
  'Always null (0051): calls to Google are made as CustomerReady''s manager account, whose credential is in the environment. No owner token is stored.';

-- -------------------------------------------------------------------- access

alter table gbp_manager_invites enable row level security;

create policy gbp_manager_invites_tenant_scoped on gbp_manager_invites for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table gbp_manager_invites from public, anon, authenticated, service_role;
grant select, insert, update on table gbp_manager_invites to service_role;

do $$
begin
  if has_table_privilege('anon', 'public.gbp_manager_invites', 'SELECT')
     or has_table_privilege('authenticated', 'public.gbp_manager_invites', 'SELECT') then
    raise exception '0051: gbp_manager_invites is readable by a client role';
  end if;
end $$;

-- DOWN (by hand), only while gbp_connections is still empty. Each line below
-- starting "--   " is one line of the down script; the test extracts it.
--   comment on column public.gbp_connections.refresh_token_enc is null;
--   drop index if exists public.gbp_connections_invite_idx;
--   alter table public.gbp_connections drop constraint gbp_connections_invite_tenant_fkey;
--   alter table public.gbp_connections drop column invite_id;
--   alter table public.gbp_connections drop constraint gbp_connections_no_owner_token;
--   alter table public.gbp_connections alter column scope set not null;
--   alter table public.gbp_connections alter column refresh_token_enc set not null;
--   drop table public.gbp_manager_invites;
