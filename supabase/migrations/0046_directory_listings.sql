-- 0046: directory_listings, an owner's opt-in to the CustomerReady pro directory (issue #125, ADR-0046).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, only on Brendan's
-- explicit OK. It assumes drafts #146 (0044_business_locations) and #147
-- (0045_gbp_connections_per_location) take the two numbers before it; it
-- reads nothing either adds.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   directory_listings  one row per tenant whose owner opted in to the
--                       directory from /account: the trade the owner chose,
--                       the exact statement the owner agreed to, who agreed
--                       and when, and when the owner withdrew, if they did.
--                       published_at is the first time the owner opted in
--                       while the site was public; it is set once and never
--                       cleared.
--
-- A row is not a listing by itself. The application lists a tenant only when
-- the row is opted in and not withdrawn AND the tenant's site is public
-- (`isPublicTenant`, the one rule in resolve_published_tenant, 0032). The
-- profile reads business_facts and tenants.vertical; nothing here copies a
-- fact, so a corrected fact shows on the next request. No third-party data is
-- stored or read (INV-6, ADR-0011).
--
-- Until this is applied, the postgres backend's reads fail closed: the
-- directory shows no businesses and the /account section shows its read
-- error. The whole feature is also behind DIRECTORY_LIVE, a code flag that is
-- false. Nothing else reads or writes the table.
--
-- RULES HELD HERE, beside the application's.
--
--   - One row per tenant (the primary key). Re-opting in after a withdrawal
--     updates the same row: a new statement, a new opted_in_at later than the
--     withdrawal, and withdrawn_at cleared.
--   - A new row is opted in: withdrawn_at is null on insert.
--   - Withdrawing sets withdrawn_at and changes nothing else.
--   - While opted in, only the trade may change.
--   - published_at moves from null to a value once and never changes again.
--   - trade is a lowercase id; the list of trades lives in code
--     (src/app/_lib/directory/trades.ts), so a new trade needs no migration,
--     as 0028's trade column.
--
-- MIRROR RELATIONSHIP. The table name, the field lengths and the trade shape
-- are kept in step with src/lib/providers/db/directory.ts, and
-- directory-migration.test.ts checks this file against it.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0042. Application access goes
-- through the service-role db provider, every write keyed by tenant slug
-- (ADR-0017). No public, anon or authenticated table access; service_role may
-- select, insert and update. Rows are not deleted by the application (a
-- withdrawal is a withdrawal); a tenant's own deletion cascades.
--
-- DOWN (by hand):
--   drop table directory_listings;
--   drop function directory_listings_guard();
--
-- Precondition: tenants exists; directory_listings does not.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0046: tenants not found';
  end if;
  if to_regclass('public.directory_listings') is not null then
    raise exception '0046: directory_listings already exists';
  end if;
end $$;

create table directory_listings (
  tenant_id     uuid primary key references tenants(id) on delete cascade,
  trade         text not null check (trade ~ '^[a-z][a-z_]{1,39}$'),
  statement     text not null check (length(btrim(statement)) between 1 and 600),
  opted_in_by   text not null check (length(btrim(opted_in_by)) between 1 and 128),
  opted_in_at   timestamptz not null default now(),
  withdrawn_at  timestamptz,
  published_at  timestamptz,
  constraint directory_listings_withdrawn_after check (withdrawn_at is null or withdrawn_at >= opted_in_at)
);

comment on table directory_listings is
  'Issue #125: an owner''s opt-in to the pro directory. Listed only while opted in, not withdrawn, and the site is public.';

create index directory_listings_trade_idx on directory_listings (trade) where withdrawn_at is null;

create function directory_listings_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.withdrawn_at is not null then
      raise exception '0046: a new listing is opted in';
    end if;
    return new;
  end if;
  if new.tenant_id <> old.tenant_id then
    raise exception '0046: tenant_id never changes';
  end if;
  if old.published_at is not null and new.published_at is distinct from old.published_at then
    raise exception '0046: published_at is set once';
  end if;
  if old.withdrawn_at is null and new.withdrawn_at is not null then
    -- Withdrawing: nothing else changes.
    if new.trade <> old.trade or new.statement <> old.statement or new.opted_in_by <> old.opted_in_by
       or new.opted_in_at <> old.opted_in_at then
      raise exception '0046: a withdrawal changes nothing else';
    end if;
    return new;
  end if;
  if old.withdrawn_at is not null and new.withdrawn_at is null then
    -- Opting in again: a new agreement, after the withdrawal.
    if new.opted_in_at <= old.withdrawn_at then
      raise exception '0046: opting in again needs a new opted_in_at';
    end if;
    return new;
  end if;
  if old.withdrawn_at is not null then
    raise exception '0046: a withdrawn listing changes only by opting in again';
  end if;
  -- Opted in and staying opted in: only the trade and published_at may change.
  if new.statement <> old.statement or new.opted_in_by <> old.opted_in_by or new.opted_in_at <> old.opted_in_at then
    raise exception '0046: while opted in only the trade may change';
  end if;
  return new;
end $$;

create trigger directory_listings_guard before insert or update on directory_listings
  for each row execute function directory_listings_guard();

alter table directory_listings enable row level security;

create policy directory_listings_tenant_scoped on directory_listings for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table directory_listings from public, anon, authenticated, service_role;
grant select, insert, update on table directory_listings to service_role;
revoke all on function directory_listings_guard() from public, anon, authenticated;

do $$
begin
  if has_table_privilege('anon', 'public.directory_listings', 'SELECT')
     or has_table_privilege('authenticated', 'public.directory_listings', 'SELECT') then
    raise exception '0046: directory_listings is readable by a client role';
  end if;
end $$;
