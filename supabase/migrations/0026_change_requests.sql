-- 0026: change_requests, the signed-in owner's after-purchase site change
-- channel. Builds the Foundation promise: one change a quarter, done by us
-- within 5 business days. NOT APPLIED by the author. The queen applies
-- migrations after the scratch-Postgres suite.
--
-- One row per request an owner submits from /account. The row is tenant
-- scoped, records the signed-in account id, the short request, the page, an
-- optional detail note, and a small operator status: received, in_progress,
-- done. No email is sent by this migration or feature.
--
-- Access: RLS is on and the tenant policy follows 0001's owns_tenant pattern.
-- Application access still goes through the service-role db provider, with
-- every method keyed by tenant slug per ADR-0017. Grants mirror the sensitive
-- owner tables: no public, anon or authenticated table access; service_role
-- can select, insert, and update only the status columns. The trigger holds
-- the same rule for any wider future grant.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0026: tenants not found; apply 0001 first';
  end if;
  if to_regclass('public.change_requests') is not null then
    raise exception '0026: change_requests already exists';
  end if;
end $$;

create table change_requests (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references tenants(id) on delete cascade,
  requested_by       text not null check (length(btrim(requested_by)) between 1 and 128),
  summary            text not null check (length(btrim(summary)) between 1 and 200),
  page_path          text not null check (length(btrim(page_path)) between 1 and 120),
  detail             text check (detail is null or length(btrim(detail)) between 1 and 1000),
  status             text not null default 'received'
                       constraint change_requests_status_check check (status in ('received','in_progress','done')),
  requested_at       timestamptz not null default now(),
  status_changed_at  timestamptz,
  created_at         timestamptz not null default now()
);

comment on table change_requests is
  'Owner-submitted after-purchase site change requests. Status only moves through the ops queue; no email is sent by this feature.';

create index change_requests_tenant_requested_idx on change_requests (tenant_id, requested_at desc);
create index change_requests_open_idx on change_requests (requested_at, id) where status in ('received','in_progress');

create function change_requests_guard_update() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception '0026: change_requests rows are not deleted' using errcode = 'check_violation';
  end if;
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.requested_by is distinct from old.requested_by
     or new.summary is distinct from old.summary
     or new.page_path is distinct from old.page_path
     or new.detail is distinct from old.detail
     or new.requested_at is distinct from old.requested_at
     or new.created_at is distinct from old.created_at then
    raise exception '0026: a change request cannot be changed, only its status' using errcode = 'check_violation';
  end if;
  if new.status is distinct from old.status and new.status_changed_at is null then
    raise exception '0026: status_changed_at is required when status changes' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger change_requests_guard_update
  before update or delete on change_requests
  for each row execute function change_requests_guard_update();

alter table change_requests enable row level security;

create policy change_requests_tenant_scoped on change_requests for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table change_requests from public, anon, authenticated, service_role;
grant select, insert on table change_requests to service_role;
grant update (status, status_changed_at) on table change_requests to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one table, its indexes, one function and its trigger; nothing
-- existing is altered. Reversal discards owner requests, so it runs only after
-- the account and ops feature is reverted and any live rows are handled by an
-- operator. By hand:
--
--   drop table if exists change_requests;
--   drop function if exists change_requests_guard_update();
