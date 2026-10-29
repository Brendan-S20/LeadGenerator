-- 0040: fact_edits, the operator's recorded fact edits, and the change
-- request that an edit closed (issue #99, ADR-0039).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   fact_edits    one row per fact edit an operator saves from
--                 /ops/prospects/<slug>: which facts changed (the closed key
--                 list below), the stage (before or after the tenant was
--                 claimed), the source the operator named from a closed list,
--                 the digest of the facts before and after, the owner report
--                 or change request it answers, the operator's id and name,
--                 and when. NEVER a fact value: the value lives on the tenant
--                 record, and the two digests are tamper evidence for it.
--                 Append-only.
--
--   change_requests.closed_by_edit_id
--                 the fact edit that closed a request, set once, only when the
--                 request is marked done, and only to an edit of the same
--                 tenant that names this request.
--
-- Until this is applied, the postgres backend's fact edit fails closed: the
-- ledger insert fails before the facts are written, so no edit lands without
-- its row, and the change request queue's read of closed_by_edit_id fails, so
-- /ops/change-requests shows its read error. Nothing on a tenant host reads
-- either table.
--
-- RULES HELD HERE (ADR-0003, INV-9, ADR-0039).
--
--   pre_claim    source is business_website, public_registry or
--                business_request (the business itself asked, before any
--                claim), and no report or change request is named: an
--                unclaimed prospect has neither.
--   post_claim   source is owner_correction (names the owner's report),
--                owner_change_request (names the change request) or
--                owner_contact (the owner asked outside the app). The owner
--                confirms the new facts on /account before any plan or
--                publish: an edit never confirms on the owner's behalf, and
--                nothing in this table is read as a confirmation.
--
-- MIRROR RELATIONSHIP. The table name, the field list, the stages and the
-- sources are kept in step with src/lib/providers/db/fact-edits.ts, and
-- fact-edits-migration.test.ts checks this file against it.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0026. Application access goes
-- through the service-role db provider, every method keyed by tenant slug
-- (ADR-0017). No public, anon or authenticated table access; service_role may
-- select and insert fact_edits, and update only status, status_changed_at and
-- closed_by_edit_id on change_requests.
--
-- DOWN (by hand), after the console's edit form is reverted:
--   alter table change_requests drop column closed_by_edit_id;
--   create or replace function change_requests_guard_update() ... (0026's body);
--   revoke update (closed_by_edit_id) on table change_requests from service_role;
--   drop table fact_edits;
--   drop function fact_edits_guard();
--
-- Precondition: tenants, fact_corrections and change_requests exist; fact_edits does not.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.fact_corrections') is null
     or to_regclass('public.change_requests') is null then
    raise exception '0040: tenants, fact_corrections or change_requests not found';
  end if;
  if to_regclass('public.fact_edits') is not null then
    raise exception '0040: fact_edits already exists';
  end if;
end $$;

create table fact_edits (
  id                 uuid primary key default gen_random_uuid(),
  -- Cascade: an unclaimed prospect purged under INV-10 takes its edits with
  -- it. The rows hold no values, and a claimed tenant is not purged (0019).
  tenant_id          uuid not null references tenants(id) on delete cascade,
  operator_id        text not null check (length(btrim(operator_id)) between 1 and 128),
  operator_name      text not null check (length(btrim(operator_name)) between 1 and 128),
  stage              text not null check (stage in ('pre_claim','post_claim')),
  source             text not null check (source in (
    'business_website','public_registry','business_request',
    'owner_correction','owner_change_request','owner_contact'
  )),
  fields             text[] not null check (cardinality(fields) between 1 and 21 and fields <@ array[
    'phone','email','street','city','region','postalCode','serviceArea','hours','services',
    'description','yearFounded','licenses',
    'insuranceLiability','certifications','warranty','financing','responsePromise','diagnosticFee',
    'specialties','brands','differentiators'
  ]::text[]),
  facts_before       text not null check (facts_before ~ '^[0-9a-f]{64}$'),
  facts_after        text not null check (facts_after ~ '^[0-9a-f]{64}$'),
  -- No foreign key: the trigger below checks the report exists and is this
  -- tenant's, reports are never deleted (0021), and 0021 stays reversible.
  correction_id      uuid,
  change_request_id  uuid references change_requests(id) on delete cascade,
  created_at         timestamptz not null default now(),
  constraint fact_edits_changed_check check (facts_before <> facts_after),
  constraint fact_edits_stage_source_check check (
    (stage = 'pre_claim' and source in ('business_website','public_registry','business_request')
       and correction_id is null and change_request_id is null)
    or (stage = 'post_claim' and source in ('owner_correction','owner_change_request','owner_contact'))
  ),
  constraint fact_edits_correction_check check (source <> 'owner_correction' or correction_id is not null),
  constraint fact_edits_change_request_check check (source <> 'owner_change_request' or change_request_id is not null)
);

comment on table fact_edits is
  'Issue #99: operator fact edits from /ops. Field names, stage, source and digests only, never a value. Append-only.';

create index fact_edits_tenant_idx on fact_edits (tenant_id, created_at desc);
create index fact_edits_change_request_idx on fact_edits (change_request_id) where change_request_id is not null;

-- Append-only, and a named report or change request belongs to the same
-- tenant as the edit. A delete is allowed only as the cascade of its tenant's
-- delete (the INV-10 purge of an unclaimed prospect): by then the tenant row
-- is gone, so any other delete, while the tenant exists, is refused.
create function fact_edits_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception '0040: fact_edits rows are not changed or deleted' using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then
    if exists (select 1 from tenants t where t.id = old.tenant_id) then
      raise exception '0040: fact_edits rows are not changed or deleted' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if new.correction_id is not null
     and not exists (select 1 from fact_corrections c where c.id = new.correction_id and c.tenant_id = new.tenant_id) then
    raise exception '0040: the report is not this tenant''s' using errcode = 'check_violation';
  end if;
  if new.change_request_id is not null
     and not exists (select 1 from change_requests r where r.id = new.change_request_id and r.tenant_id = new.tenant_id) then
    raise exception '0040: the change request is not this tenant''s' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger fact_edits_guard
  before insert or update or delete on fact_edits
  for each row execute function fact_edits_guard();

alter table fact_edits enable row level security;

create policy fact_edits_tenant_scoped on fact_edits for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table fact_edits from public, anon, authenticated, service_role;
grant select, insert on table fact_edits to service_role;

-- ------------------------------------------------- change_requests link

alter table change_requests
  add column closed_by_edit_id uuid references fact_edits(id) on delete restrict;

comment on column change_requests.closed_by_edit_id is
  'Issue #99: the fact edit that closed this request. Set once, with status done, to an edit of this tenant naming this request.';

-- 0026's guard, with the link's rules added. Every 0026 rule is unchanged.
create or replace function change_requests_guard_update() returns trigger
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
  if old.closed_by_edit_id is not null and new.closed_by_edit_id is distinct from old.closed_by_edit_id then
    raise exception '0040: the closing edit is set once' using errcode = 'check_violation';
  end if;
  if new.closed_by_edit_id is not null and old.closed_by_edit_id is null then
    if new.status <> 'done' then
      raise exception '0040: a closing edit is recorded only when the request is done' using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from fact_edits e
      where e.id = new.closed_by_edit_id and e.tenant_id = new.tenant_id and e.change_request_id = new.id
    ) then
      raise exception '0040: the closing edit is not an edit of this tenant naming this request' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

grant update (closed_by_edit_id) on table change_requests to service_role;
