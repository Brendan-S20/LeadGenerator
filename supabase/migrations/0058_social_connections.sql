-- 0058: Facebook Page and Instagram connections per tenant, and the Page chooser's offered list (issue #179, ADR-0056).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run. SOCIAL_POSTING_LIVE
-- stays unset (false) until it is applied and a test-mode Page has connected.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. Brendan, Nov 10 2026 at 2:31 PM ET, relayed by Helm: "Yes, start Meta
-- verification now". A business connects the Facebook Page it administers,
-- and the Instagram professional account linked to that Page comes with it.
-- We keep the Page's long-lived token so a later phase can publish posts the
-- owner asks for. Nothing in this phase posts.
--
-- WHAT IT ADDS.
--
--   social_connections       one row per connect: the Page id and name, the
--                            linked Instagram account id and username (null
--                            when none is linked), the permissions Meta
--                            reported granted, the Page token as AES-256-GCM
--                            ciphertext under SOCIAL_TOKEN_ENCRYPTION_KEY
--                            (the 0046 token form; the key lives in Vercel),
--                            when it was last checked, when and why it needs
--                            the owner to connect again, and when it was
--                            disconnected. Disconnect nulls the ciphertext.
--                            At most one live row per tenant, and one live
--                            row per Page across every tenant, so two
--                            businesses can never post as the same Page.
--   social_connect_choices   the Pages offered to an owner who manages more
--                            than one, each with its own sealed token, for
--                            ten minutes, so the chooser never puts a token
--                            in a cookie or a URL. Choosing one deletes the
--                            tenant's whole list.
--
-- No user token is stored: it is used in memory for the connect's reads and
-- dropped. No name, email or profile field of the signing person is stored.
--
-- ACCESS. Service role only, the 0046 and 0055 pattern: RLS on with no
-- policy, and every grant to public, anon and authenticated revoked. An
-- owner's session (authenticated) can neither read nor write either table,
-- its own tenant's row included; /account/social shows the Page name, the
-- Instagram username and a status word the server derives.
--
-- NUMBERING. On origin/main 2026-11-11 the last migration is 0055. 0056 is
-- open PR #183's and 0057 is reserved for another session, so this is 0058.
-- Renumber at merge if the order changes.
--
-- MIRROR RELATIONSHIP. Column names follow
-- src/lib/providers/db/social-connections.ts, and
-- src/lib/providers/db/social-connections-migration.test.ts checks this file
-- against it. The postgres adapter lands once this file is applied (the 0046
-- precedent); until then the app's store is null in postgres mode.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0058: tenants not found';
  end if;
  if to_regclass('public.social_connections') is not null or to_regclass('public.social_connect_choices') is not null then
    raise exception '0058: a social_connections table already exists';
  end if;
end $$;

create table social_connections (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references tenants (id) on delete cascade,
  page_id              text not null check (page_id ~ '^[0-9]{1,32}$'),
  page_name            text not null check (length(page_name) <= 200),
  ig_account_id        text check (ig_account_id is null or ig_account_id ~ '^[0-9]{1,32}$'),
  ig_username          text check (ig_username is null or (length(ig_username) between 1 and 60)),
  scopes               text[] not null default '{}',
  page_token_enc       bytea check (page_token_enc is null or (length(page_token_enc) > 29 and length(page_token_enc) <= 4096)),
  connected_at         timestamptz not null default now(),
  last_checked_at      timestamptz,
  reconnect_needed_at  timestamptz,
  reconnect_reason     text check (reconnect_reason is null or reconnect_reason in ('token_invalid', 'permission_lost', 'page_gone')),
  disconnected_at      timestamptz,
  constraint social_connections_token_while_live check (
    (disconnected_at is null and page_token_enc is not null) or (disconnected_at is not null and page_token_enc is null)
  ),
  constraint social_connections_reconnect_reason_dated check (
    (reconnect_needed_at is null) = (reconnect_reason is null)
  ),
  constraint social_connections_ig_pair check (
    (ig_account_id is null) = (ig_username is null)
  )
);

-- One live connection per tenant, and one live connection per Page across every tenant.
create unique index social_connections_live_tenant on social_connections (tenant_id) where disconnected_at is null;
create unique index social_connections_live_page on social_connections (page_id) where disconnected_at is null;
create index social_connections_tenant_idx on social_connections (tenant_id, connected_at desc);

comment on table social_connections is
  'Issue #179, ADR-0056: the tenant''s connected Facebook Page and linked Instagram account. page_token_enc is AES-256-GCM under SOCIAL_TOKEN_ENCRYPTION_KEY. Service role only.';

create table social_connect_choices (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants (id) on delete cascade,
  page_id         text not null check (page_id ~ '^[0-9]{1,32}$'),
  page_name       text not null check (length(page_name) <= 200),
  ig_account_id   text check (ig_account_id is null or ig_account_id ~ '^[0-9]{1,32}$'),
  ig_username     text check (ig_username is null or (length(ig_username) between 1 and 60)),
  scopes          text[] not null default '{}',
  page_token_enc  bytea not null check (length(page_token_enc) > 29 and length(page_token_enc) <= 4096),
  expires_at      timestamptz not null,
  created_at      timestamptz not null default now(),
  constraint social_connect_choices_ig_pair check ((ig_account_id is null) = (ig_username is null)),
  constraint social_connect_choices_one_per_page unique (tenant_id, page_id)
);

create index social_connect_choices_tenant_idx on social_connect_choices (tenant_id, expires_at);

comment on table social_connect_choices is
  'Issue #179: Pages offered to an owner who manages several, each with its sealed token, for ten minutes. Service role only.';

-- -------------------------------------------------------------------- access

alter table social_connections enable row level security;
alter table social_connect_choices enable row level security;
revoke all on table social_connections, social_connect_choices from public, anon, authenticated, service_role;
grant select, insert, update on table social_connections to service_role;
grant select, insert, update, delete on table social_connect_choices to service_role;

-- DOWN (by hand). Both tables are new, so dropping them restores the schema
-- exactly. Each line below starting "--   " is one line of the down script;
-- social-connections-migration.test.ts extracts and checks it.
--   drop table if exists public.social_connect_choices;
--   drop table if exists public.social_connections;
