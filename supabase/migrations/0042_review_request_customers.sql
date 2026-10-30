-- 0042: review_request_customers, the owner's past customers for review request emails (issue #65).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   review_request_customers  one row per past customer the owner added in
--                             /account: the name and address the owner typed
--                             or uploaded, how it was added (one at a time or
--                             by CSV), when, by which account, and the exact
--                             statement the owner made that the person was a
--                             real customer. The row then records the one
--                             review request and the one reminder: when each
--                             was claimed for sending and how it ended, and
--                             when the owner canceled the reminder, if they
--                             did (consent is withdrawable, compliance ruling
--                             on #65, item 5).
--
-- Until this is applied, the postgres backend's reads fail, the /account
-- section shows its read error, and the review request cron sends nothing.
-- The feature is also behind REVIEW_REQUESTS_ENABLED, a code flag that is
-- false. Nothing else reads or writes the table.
--
-- RULES HELD HERE, beside the application's.
--
--   - One row per address per tenant (unique index), so an owner cannot add
--     the same person twice and send them a second request.
--   - A new row has sent nothing: the request and reminder columns are null
--     on insert (the guard trigger).
--   - Each of request_at, request_outcome, reminder_at and reminder_outcome
--     moves from null to a value once and never changes again, and no other
--     column changes at all. So one request and one reminder, no more.
--   - A reminder needs a request that was sent, at least 7 days before it.
--   - A canceled reminder is never claimed, and a claimed one cannot be
--     canceled: reminder_canceled_at and reminder_at are never both set.
--   - A row whose request was claimed cannot be deleted by the owner: it is
--     the record of an email we sent, and it is what stops a re-add from
--     sending a second request. A tenant's own deletion still cascades.
--   - At most 500 customers per tenant (the guard trigger, on insert).
--
-- Suppression is not here. Every send asks outbound_suppressions (0006)
-- inside the send call, keyed by address alone, so an unsubscribe from one
-- tenant's email stops mail to that address from every tenant.
--
-- MIRROR RELATIONSHIP. The table name, the field lengths, the sources, the
-- outcomes, the reminder gap and the cap are kept in step with
-- src/lib/providers/db/review-customers.ts, and
-- review-customers-migration.test.ts checks this file against it.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0041. Application access goes
-- through the service-role db provider, every method keyed by tenant slug
-- (ADR-0017) except the cron's due read, listForOpsDue. No public, anon or
-- authenticated table access; service_role may select, insert, update and
-- delete.
--
-- DOWN (by hand):
--   drop table review_request_customers;
--   drop function review_request_customers_guard();
--
-- Precondition: tenants exists; review_request_customers does not.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0042: tenants not found';
  end if;
  if to_regclass('public.review_request_customers') is not null then
    raise exception '0042: review_request_customers already exists';
  end if;
end $$;

create table review_request_customers (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete cascade,
  name              text not null check (length(btrim(name)) between 1 and 80 and name !~ '[\r\n]'),
  email             text not null check (
                      email = lower(btrim(email))
                      and length(email) between 6 and 254
                      and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
                    ),
  source            text not null check (source in ('owner_single', 'owner_csv')),
  owner_statement   text not null check (length(btrim(owner_statement)) between 1 and 600),
  stated_by         text not null check (length(btrim(stated_by)) between 1 and 128),
  added_at          timestamptz not null default now(),
  request_at        timestamptz,
  request_outcome   text check (request_outcome in ('sent', 'suppressed', 'failed')),
  reminder_at       timestamptz,
  reminder_outcome  text check (reminder_outcome in ('sent', 'suppressed', 'failed')),
  reminder_canceled_at timestamptz,
  constraint review_request_customers_request_outcome check (request_outcome is null or request_at is not null),
  constraint review_request_customers_reminder_after_sent check (
    -- Written so that no NULL can pass it: a CHECK that evaluates to NULL is a pass.
    reminder_at is null
    or (request_outcome is not distinct from 'sent' and request_at is not null
        and reminder_at >= request_at + interval '7 days')
  ),
  constraint review_request_customers_reminder_outcome check (reminder_outcome is null or reminder_at is not null),
  constraint review_request_customers_reminder_canceled check (
    reminder_canceled_at is null or (request_at is not null and reminder_at is null)
  )
);

comment on table review_request_customers is
  'Issue #65: past customers an owner added in /account, each sent one review request and at most one reminder 7 days later.';

create unique index review_request_customers_once on review_request_customers (tenant_id, email);
create index review_request_customers_order_idx on review_request_customers (tenant_id, added_at, id);
create index review_request_customers_due_idx on review_request_customers (request_outcome, reminder_at, request_at);

create function review_request_customers_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- A tenant's deletion cascades here after the tenant row is gone; let it.
    if old.request_at is not null and exists (select 1 from tenants t where t.id = old.tenant_id) then
      raise exception '0042: a customer whose request was claimed is kept';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.tenant_id <> old.tenant_id or new.name <> old.name or new.email <> old.email
       or new.source <> old.source or new.owner_statement <> old.owner_statement
       or new.stated_by <> old.stated_by or new.added_at <> old.added_at then
      raise exception '0042: only the request and reminder columns may change';
    end if;
    if (old.request_at is not null and new.request_at is distinct from old.request_at)
       or (old.request_outcome is not null and new.request_outcome is distinct from old.request_outcome)
       or (old.reminder_at is not null and new.reminder_at is distinct from old.reminder_at)
       or (old.reminder_outcome is not null and new.reminder_outcome is distinct from old.reminder_outcome)
       or (old.reminder_canceled_at is not null and new.reminder_canceled_at is distinct from old.reminder_canceled_at) then
      raise exception '0042: a request or reminder is recorded once';
    end if;
    return new;
  end if;
  if new.request_at is not null or new.request_outcome is not null
     or new.reminder_at is not null or new.reminder_outcome is not null or new.reminder_canceled_at is not null then
    raise exception '0042: a new customer has sent nothing';
  end if;
  if (select count(*) from review_request_customers c where c.tenant_id = new.tenant_id) >= 500 then
    raise exception '0042: at most 500 customers per tenant';
  end if;
  return new;
end $$;

create trigger review_request_customers_guard before insert or update or delete on review_request_customers
  for each row execute function review_request_customers_guard();

alter table review_request_customers enable row level security;

create policy review_request_customers_tenant_scoped on review_request_customers for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table review_request_customers from public, anon, authenticated, service_role;
grant select, insert, update, delete on table review_request_customers to service_role;
revoke all on function review_request_customers_guard() from public, anon, authenticated;

do $$
begin
  if has_table_privilege('anon', 'public.review_request_customers', 'SELECT')
     or has_table_privilege('authenticated', 'public.review_request_customers', 'SELECT') then
    raise exception '0042: review_request_customers is readable by a client role';
  end if;
end $$;
