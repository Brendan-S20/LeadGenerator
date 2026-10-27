-- 0036: the buyer's Terms acceptance at checkout (issue #55).
-- NOT APPLIED. Brendan approves it on the PR, and it is applied by hand after
-- a BEGIN ... ROLLBACK dry run. Numbered after 0035 (issue #52, its own PR);
-- the two are independent and apply in either order.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- ORDER. Apply this before setting STRIPE_TERMS_URL_SET=true. While that is
-- off, checkout asks for no Terms box, no event carries an acceptance and
-- nothing writes here. Once it is on, the webhook writes a row before it
-- saves the subscription, so a missing table fails the event and Stripe
-- retries it rather than activating a plan with no record.
--
-- WHAT IT ADDS.
--
--   terms_acceptances  one row per checkout session whose buyer ticked
--                      Stripe's required Terms box: the session, "accepted",
--                      when the checkout completed (Stripe keeps no separate
--                      consent time), the Terms version (the effective date
--                      printed on /terms, YYYY-MM-DD) and the session's mode.
--                      Append-only. No name, email or card.
--
-- A separate table, not columns on subscriptions: every subscription read
-- names its columns, so a new column would fail every read until applied.
-- Here, nothing reads or writes until the flag above is on.
--
-- MIRROR RELATIONSHIP. The table name and the CHECK patterns are kept in step
-- with src/lib/providers/db/terms-acceptances.ts, and
-- terms-acceptance-migration.test.ts checks this file against it.
--
-- ACCESS: RLS on with no policy, so no role but service_role (which bypasses
-- RLS) reads a row. No public, anon or authenticated access. service_role
-- gets select and insert only; nothing updates or deletes a row. A tenant
-- with an acceptance cannot be deleted out from under it (on delete
-- restrict): Privacy keeps permission records for good.
--
-- DOWN (by hand): drop table terms_acceptances; drop function terms_acceptances_append_only();
--
-- Precondition: tenants exists; terms_acceptances does not.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0036: tenants not found';
  end if;
  if to_regclass('public.terms_acceptances') is not null then
    raise exception '0036: terms_acceptances already exists';
  end if;
end $$;

-- ------------------------------------------------------------------- table

create table terms_acceptances (
  id                bigint generated always as identity primary key,
  tenant_id         uuid not null references tenants(id) on delete restrict,
  session_id        text not null unique check (session_id ~ '^cs_[A-Za-z0-9_]{1,200}$'),
  terms_of_service  text not null check (terms_of_service = 'accepted'),
  accepted_at       timestamptz not null,
  terms_version     text not null check (terms_version ~ '^\d{4}-\d{2}-\d{2}$'),
  live              boolean not null
);

create index terms_acceptances_tenant_idx on terms_acceptances (tenant_id, accepted_at desc, id desc);

comment on table terms_acceptances is
  'The buyer ticked Stripe''s required Terms box at checkout, with the Terms version shown (issue #55). Append-only.';

create function terms_acceptances_append_only() returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '0036: % is append-only', tg_table_name using errcode = 'check_violation';
end $$;

create trigger terms_acceptances_append_only before update or delete on terms_acceptances
  for each row execute function terms_acceptances_append_only();

alter table terms_acceptances enable row level security;

revoke all on table terms_acceptances from public, anon, authenticated, service_role;
grant select, insert on table terms_acceptances to service_role;

-- ------------------------------------------------------------ postcondition

do $$
declare
  rel regclass := to_regclass('public.terms_acceptances');
  r text;
begin
  if rel is null then
    raise exception '0036: public.terms_acceptances is missing';
  end if;
  if not (select relrowsecurity from pg_class where oid = rel) then
    raise exception '0036: RLS is off on public.terms_acceptances';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'terms_acceptances') then
    raise exception '0036: public.terms_acceptances carries a policy';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, rel, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') then
      raise exception '0036: % holds a privilege on public.terms_acceptances', r;
    end if;
  end loop;
  if has_table_privilege('service_role', rel, 'UPDATE') or has_table_privilege('service_role', rel, 'DELETE') then
    raise exception '0036: service_role can update or delete public.terms_acceptances';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = rel and tgname = 'terms_acceptances_append_only') then
    raise exception '0036: the append-only trigger is missing';
  end if;
end $$;
