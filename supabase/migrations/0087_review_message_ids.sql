-- 0087: review_request_messages, the Message-ID of each review email we sent and
-- the address it went to (issue #65; the bounce and complaint parser from #859).
-- NOT APPLIED anywhere. Brendan approves it on the PR (label approval: migration)
-- and it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- WHY. A bounce or a spam complaint mailed back to us names the Message-ID of the
-- email it is about, not the address. src/app/_lib/suppression/delivery-report.ts
-- needs the address for that id so the suppression list can stop further mail.
-- This table is that lookup and nothing else.
--
-- WHAT IT HOLDS. One row per review email the SMTP sender accepted: the tenant,
-- the review_request_customers row it was for, which step, the Message-ID stored
-- without angle brackets, trimmed and lowercased, and the recipient address
-- (same shape as review_request_customers.email). No name, no body, no review.
--
-- RULES HELD HERE.
--   - A Message-ID is unique, so a bounce resolves to exactly one address.
--   - The row's tenant must be the tenant of its customer (guard trigger).
--   - A row goes with its customer (on delete cascade) and with its tenant.
--   - Rows are never updated. The application deletes only through the retention
--     cron (REVIEW_MESSAGE_ID_RETENTION_DAYS, 90), which removes rows by age.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0042. Application access goes
-- through the service-role db provider. No public, anon or authenticated access.
-- Nothing writes here until REVIEW_REQUESTS_ENABLED is true and a live sender is
-- configured; both are off.
--
-- DOWN (by hand):
--   drop table review_request_messages;
--   drop function review_request_messages_guard();
--
-- Precondition: tenants and review_request_customers (0042) exist; this table does not.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0087: tenants not found';
  end if;
  if to_regclass('public.review_request_customers') is null then
    raise exception '0087: review_request_customers (0042) not found';
  end if;
  if to_regclass('public.review_request_messages') is not null then
    raise exception '0087: review_request_messages already exists';
  end if;
end $$;

create table review_request_messages (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  customer_id  uuid not null references review_request_customers(id) on delete cascade,
  step         text not null check (step in ('request', 'reminder')),
  message_id   text not null check (
                 message_id = lower(btrim(message_id))
                 and length(message_id) between 3 and 255
                 and message_id !~ '[[:space:]<>]'
               ),
  recipient    text not null check (
                 recipient = lower(btrim(recipient))
                 and length(recipient) between 6 and 254
                 and recipient ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
               ),
  sent_at      timestamptz not null default now()
);

create unique index review_request_messages_message_id on review_request_messages (message_id);
create index review_request_messages_customer on review_request_messages (customer_id);
create index review_request_messages_sent_at on review_request_messages (sent_at);

create function review_request_messages_guard() returns trigger
language plpgsql
set search_path = public, pg_temp as $$
begin
  if not exists (
    select 1 from review_request_customers c
    where c.id = new.customer_id and c.tenant_id = new.tenant_id
  ) then
    raise exception 'review_request_messages: customer is not in this tenant';
  end if;
  return new;
end $$;

create trigger review_request_messages_guard before insert on review_request_messages
  for each row execute function review_request_messages_guard();

alter table review_request_messages enable row level security;

create policy review_request_messages_tenant_scoped on review_request_messages for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table review_request_messages from public, anon, authenticated, service_role;
grant select, insert, delete on table review_request_messages to service_role;
revoke all on function review_request_messages_guard() from public, anon, authenticated;

do $$
begin
  if has_table_privilege('anon', 'public.review_request_messages', 'SELECT')
     or has_table_privilege('authenticated', 'public.review_request_messages', 'SELECT') then
    raise exception '0087: a client role can read review_request_messages';
  end if;
end $$;
