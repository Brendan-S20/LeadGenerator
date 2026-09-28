-- ADR-0014 conditions 1 and 2: the status-aware customer view, and the INV-10
-- purge guard held by the database. Sprint 2026-09-28-jj, platform-engineer B.
-- NOT APPLIED by the author. The queen applies migrations, after the
-- scratch-Postgres suite.
--
-- WHY THIS EXISTS. ADR-0014 put unsold prospects and paying customers in one
-- table, `tenants`, and attached three conditions to that decision. Two of
-- them are schema:
--
--   Condition 1. `status` is load-bearing: a query that means "customers"
--   goes through one accessor or view that carries the predicate.
--
--   Condition 2. Purge safety is a guard, not a convention. The INV-10 purge
--   (0001's commented cron, never scheduled) deletes from `tenants`, and that
--   delete cascades into sites, pages, media, facts and subscriptions.
--
-- A FINDING THAT SHAPES THE GUARD. No application code moves
-- `tenants.status` off `preview` today, and none writes `purge_after`: claim
-- records itself on `subscriptions` (state `claimed`, owner, account), not on
-- the tenant row. So a claimed, subscribed or paying tenant's row reads
-- `status = 'preview'` with its original `purge_after`, and 0001's commented
-- predicate protects it only through its `subscriptions` clause. The guard
-- below therefore reads every durable sign that someone asked for something,
-- not the status column alone.
--
-- WHAT IT DOES, all additive:
--
--   1. `is_customer(tenant_status, text)`, the one customer predicate, and
--      `customer_tenants`, a security-invoker view over `tenants` left join
--      `subscriptions` carrying it. A customer is a tenant whose status has
--      left `preview`, or whose subscription state is anything but `none`
--      (claimed, active, past_due, canceled). A `preview` tenant with no
--      subscription, or one in `none`, is a prospect and is never in it.
--      The TypeScript mirror is `isCustomer` in src/app/_lib/sites/status.ts;
--      the scratch suite proves the two agree on every combination.
--
--   2. `tenant_purge_blockers(uuid)`: every reason a tenant may not be
--      deleted, as text labels, empty when there is none. SECURITY DEFINER,
--      because it must see rows RLS would hide from a role that can delete a
--      tenant through 0001's `tenant_all` policy (an org member), and a
--      blocker hidden by RLS is a blocker missed. Read only.
--
--   3. `tenants_purge_guard`, a BEFORE DELETE row trigger on `tenants` that
--      raises when `tenant_purge_blockers` is not empty. Triggers fire for
--      every role, service_role and the table owner included, so the refusal
--      holds for the purge function, for a hand-written delete, and for any
--      future code path. It does NOT test `purge_after`: a prospect that
--      nobody claimed may be deleted early (an uninvited business asking to
--      be removed, ADR-0014's own reversal trigger); what it may never do is
--      remove a tenant that asked for anything.
--
--   4. Closing the side doors: a BEFORE DELETE trigger on `subscriptions`
--      that refuses to delete a row carrying a claim or billing history (so a
--      purge cannot empty the subscription first and then pass the tenant
--      guard); BEFORE UPDATE triggers refusing the two demotions that would
--      make a customer purgeable (`subscriptions.state` back to `none`,
--      `tenants.status` back to `preview`); BEFORE TRUNCATE on both tables,
--      because TRUNCATE fires no row trigger; TRUNCATE revoked from every API
--      role on both. The app's state machine (src/app/_lib/billing/state.ts)
--      already has no edge into `none`, and nothing writes `tenants.status`.
--
--   5. `tenant_purges`, the append-only audit: one row per purged tenant,
--      written in the same subtransaction as the delete, so a purge without
--      its row and a row without its purge are both impossible. It names the
--      tenant by id and by the SHA-256 of its slug, never the slug itself:
--      INV-10 deletes the preview, and a readable list of every business we
--      once built a preview for would keep what the invariant removes. An
--      operator asking "was <slug> purged" hashes the slug and looks.
--
--   6. `purge_unclaimed_previews(p_execute, p_limit)`, the INV-10 purge.
--      DRY RUN BY DEFAULT: with p_execute false (the default) it selects and
--      returns what it would purge and writes nothing, no audit row included.
--      Only an explicit p_execute => true deletes. Candidates must meet
--      ADR-0014's predicate (status `preview`, no subscription other than
--      `none`, `purge_after < now()`, no custom domain) AND the retention
--      floor (`created_at` at least 90 days ago, INV-10), then pass
--      `tenant_purge_blockers`, then pass the trigger again at delete time.
--      One tenant failing never aborts the others (a subtransaction each).
--      Never touches `outbound_suppressions` (no foreign key reaches it,
--      INV-25), `consent_grants` or `action_log` (a tenant holding either is
--      blocked, and both are `on delete restrict` besides), `public.leads`
--      (the FK runs from tenants to leads), `interest_submissions` or any
--      ops table.
--
-- NOT SCHEDULED. This migration schedules nothing. 0001's commented
-- `cron.schedule('purge-unclaimed-previews', ...)` stays a comment, and the
-- `/api/cron/purge` route is dry run only. Deletion is irreversible; turning
-- execution on is a separate, reviewed act.
--
-- PRECONDITIONS. Run first; each must return what it says:
--
--   select to_regclass('public.tenant_purges');                     -- null
--   select to_regclass('public.customer_tenants');                  -- null
--   select to_regprocedure('public.purge_unclaimed_previews(boolean,integer)'); -- null
--   select to_regprocedure('public.forbid_truncate()');             -- not null (0006)
--   select to_regprocedure('public.forbid_mutation()');             -- not null (0001)
--   select count(*) from tenants t join subscriptions s on s.tenant_id = t.id
--    where t.status = 'preview' and s.state <> 'none';               -- any number;
--      these are the claimed tenants the status column alone would miss.

-- ------------------------------------------------ 1. the customer predicate

create or replace function public.is_customer(p_status tenant_status, p_subscription_state text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_status <> 'preview' or coalesce(p_subscription_state, 'none') <> 'none';
$$;

comment on function public.is_customer(tenant_status, text) is
  'ADR-0014 condition 1: a tenant is a customer when its status has left preview or its subscription state is not none. Mirror: isCustomer in src/app/_lib/sites/status.ts.';

create view public.customer_tenants
with (security_invoker = true)
as
select
  t.id,
  t.org_id,
  t.slug,
  t.status,
  coalesce(s.state, 'none') as subscription_state,
  s.tier,
  s.claimed_at,
  s.started_at,
  s.current_period_end,
  s.canceled_at,
  t.custom_domain,
  t.created_at,
  t.published_at,
  t.closed_at
from tenants t
left join subscriptions s on s.tenant_id = t.id
where public.is_customer(t.status, s.state);

comment on view public.customer_tenants is
  'ADR-0014 condition 1: every query that means customers reads this, never tenants directly. A preview tenant with no subscription, or a subscription in none, is never in it.';

revoke all on table public.customer_tenants from public, anon, authenticated;
grant select on table public.customer_tenants to service_role;

-- ------------------------------------------------ 2. the purge blockers

create or replace function public.tenant_purge_blockers(p_tenant_id uuid)
returns text[]
language plpgsql
-- VOLATILE on purpose: called from the delete trigger after the row lock is
-- taken, each statement here reads a fresh snapshot, so a claim that
-- committed while the delete waited on the row is seen.
volatile
security definer
set search_path = public
as $$
declare
  t record;
  s record;
  b text[] := '{}';
begin
  select * into t from tenants where id = p_tenant_id;
  if not found then
    return array['not_found'];
  end if;

  if t.status <> 'preview' then b := b || ('status:' || t.status::text); end if;
  if t.custom_domain is not null then b := b || 'custom_domain'::text; end if;
  if t.stripe_customer_id is not null or t.stripe_subscription_id is not null then
    b := b || 'stripe_ids'::text;
  end if;
  if t.owner_email is not null or t.owner_name is not null then b := b || 'owner'::text; end if;
  if t.published_at is not null then b := b || 'published'::text; end if;

  for s in
    select sub.state, sub.receipts, sub.processed_event_keys, sub.active_session_id,
           sub.account_id, sub.owner_email, sub.claimed_at, sub.started_at, sub.published_at
      from subscriptions sub where sub.tenant_id = p_tenant_id
  loop
    if s.state <> 'none' then b := b || ('subscription:' || s.state); end if;
    if s.account_id is not null or s.owner_email is not null or s.claimed_at is not null then
      b := b || 'claim'::text;
    end if;
    if jsonb_array_length(coalesce(s.receipts, '[]'::jsonb)) > 0
       or cardinality(coalesce(s.processed_event_keys, '{}'::text[])) > 0
       or s.active_session_id is not null
       or s.started_at is not null
       or s.published_at is not null then
      b := b || 'billing_history'::text;
    end if;
  end loop;

  if exists (select 1 from account_sessions x where x.tenant_slug = t.slug) then
    b := b || 'account_session'::text;
  end if;
  if exists (select 1 from business_facts x where x.tenant_id = p_tenant_id) then
    b := b || 'confirmed_facts'::text;
  end if;
  if exists (select 1 from fact_attestations x where x.tenant_id = p_tenant_id) then
    b := b || 'fact_attestations'::text;
  end if;
  if exists (select 1 from consent_grants x where x.tenant_id = p_tenant_id) then
    b := b || 'consent_grants'::text;
  end if;
  if exists (select 1 from action_log x where x.tenant_id = p_tenant_id) then
    b := b || 'action_log'::text;
  end if;
  if exists (select 1 from gbp_connections x where x.tenant_id = p_tenant_id) then
    b := b || 'gbp_connection'::text;
  end if;
  if exists (select 1 from photo_requests x where x.tenant_id = p_tenant_id) then
    b := b || 'photo_requests'::text;
  end if;
  if exists (select 1 from media x where x.tenant_id = p_tenant_id and x.license = 'owner_upload') then
    b := b || 'owner_media'::text;
  end if;

  return b;
end;
$$;

comment on function public.tenant_purge_blockers(uuid) is
  'ADR-0014 condition 2, INV-10: every reason this tenant may not be deleted; empty when none. Mirror: purgeBlockers in src/app/_lib/sites/purge.ts.';

revoke all on function public.tenant_purge_blockers(uuid) from public, anon, authenticated;
grant execute on function public.tenant_purge_blockers(uuid) to service_role;

-- ------------------------------------------------ 3. the tenants guard

create or replace function public.tenants_purge_guard() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare b text[];
begin
  if tg_op = 'DELETE' then
    b := tenant_purge_blockers(old.id);
    if cardinality(b) > 0 then
      raise exception 'tenant_purge_guard: tenant % is protected and is never deleted (ADR-0014 condition 2, INV-10): %',
        old.id, array_to_string(b, ', ');
    end if;
    return old;
  end if;

  -- UPDATE: a customer is never demoted back to a prospect.
  if old.status <> 'preview' and new.status = 'preview' then
    raise exception 'tenant_purge_guard: tenant % cannot return to preview from % (ADR-0014 condition 2)', old.id, old.status;
  end if;
  return new;
end;
$$;

revoke all on function public.tenants_purge_guard() from public, anon, authenticated;

create trigger tenants_purge_guard
  before delete on tenants
  for each row execute function public.tenants_purge_guard();

create trigger tenants_no_demotion
  before update of status on tenants
  for each row execute function public.tenants_purge_guard();

create trigger tenants_no_truncate
  before truncate on tenants
  for each statement execute function public.forbid_truncate();

-- ------------------------------------------------ 4. the subscriptions side door

create or replace function public.subscriptions_purge_guard() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.state <> 'none'
       or old.account_id is not null or old.owner_email is not null or old.claimed_at is not null
       or jsonb_array_length(coalesce(old.receipts, '[]'::jsonb)) > 0
       or cardinality(coalesce(old.processed_event_keys, '{}'::text[])) > 0
       or old.active_session_id is not null or old.started_at is not null or old.published_at is not null then
      raise exception 'tenant_purge_guard: the subscription of tenant % carries a claim or billing history and is never deleted (ADR-0014 condition 2)',
        old.tenant_id;
    end if;
    return old;
  end if;

  -- UPDATE: nothing moves back into none (billing/state.ts has no such edge).
  if old.state <> 'none' and new.state = 'none' then
    raise exception 'tenant_purge_guard: the subscription of tenant % cannot return to none from % (ADR-0014 condition 2)',
      old.tenant_id, old.state;
  end if;
  return new;
end;
$$;

revoke all on function public.subscriptions_purge_guard() from public, anon, authenticated;

create trigger subscriptions_purge_guard
  before delete on subscriptions
  for each row execute function public.subscriptions_purge_guard();

create trigger subscriptions_no_demotion
  before update of state on subscriptions
  for each row execute function public.subscriptions_purge_guard();

create trigger subscriptions_no_truncate
  before truncate on subscriptions
  for each statement execute function public.forbid_truncate();

revoke truncate on table tenants from public, anon, authenticated, service_role;
revoke truncate on table subscriptions from public, anon, authenticated, service_role;

-- ------------------------------------------------ 5. the purge audit

create table tenant_purges (
  id                 uuid primary key default gen_random_uuid(),
  -- One call of purge_unclaimed_previews(p_execute => true).
  run_id             uuid not null,
  -- No foreign key: the row it names is gone.
  tenant_id          uuid not null,
  slug_sha256        text not null check (slug_sha256 ~ '^[0-9a-f]{64}$'),
  tenant_created_at  timestamptz not null,
  purge_after        timestamptz not null,
  retention_days     int not null check (retention_days = 90),
  sites_deleted      int not null check (sites_deleted >= 0),
  pages_deleted      int not null check (pages_deleted >= 0),
  media_deleted      int not null check (media_deleted >= 0),
  purged_at          timestamptz not null default now()
);

create index tenant_purges_purged_at_idx on tenant_purges (purged_at desc);
create index tenant_purges_slug_idx on tenant_purges (slug_sha256);

create trigger tenant_purges_append_only
  before update or delete on tenant_purges
  for each row execute function forbid_mutation();

create trigger tenant_purges_no_truncate
  before truncate on tenant_purges
  for each statement execute function forbid_truncate();

alter table tenant_purges enable row level security;

revoke all on table tenant_purges from public, anon, authenticated, service_role;
grant select, insert on table tenant_purges to service_role;

-- ------------------------------------------------ 6. the purge

create or replace function public.purge_unclaimed_previews(p_execute boolean default false, p_limit int default 25)
returns table (
  candidate_id          uuid,
  candidate_slug        text,
  candidate_purge_after timestamptz,
  outcome               text,
  reasons               text[]
)
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  r record;
  b text[];
  v_run uuid := gen_random_uuid();
  v_sites int;
  v_pages int;
  v_media int;
begin
  if p_execute is null then
    raise exception 'purge_unclaimed_previews: p_execute must be true or false, never null';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'purge_unclaimed_previews: p_limit must be between 1 and 500';
  end if;

  for r in
    select t.id, t.slug, t.purge_after, t.created_at
      from tenants t
     where t.status = 'preview'
       and t.purge_after < now()
       and t.created_at <= now() - interval '90 days'
       and t.custom_domain is null
       and not exists (select 1 from subscriptions s where s.tenant_id = t.id and s.state <> 'none')
     order by t.purge_after, t.id
     limit p_limit
  loop
    candidate_id := r.id;
    candidate_slug := r.slug;
    candidate_purge_after := r.purge_after;

    b := tenant_purge_blockers(r.id);
    if cardinality(b) > 0 then
      outcome := 'skipped';
      reasons := b;
      return next;
      continue;
    end if;

    if not p_execute then
      outcome := 'would_purge';
      reasons := '{}';
      return next;
      continue;
    end if;

    begin
      perform 1 from tenants where id = r.id for update;
      select count(*) into v_sites from sites where tenant_id = r.id;
      select count(*) into v_pages from site_pages p join sites s on s.id = p.site_id where s.tenant_id = r.id;
      select count(*) into v_media from media where tenant_id = r.id;

      -- The trigger re-reads every blocker here, after the lock.
      delete from tenants where id = r.id;

      insert into tenant_purges (run_id, tenant_id, slug_sha256, tenant_created_at, purge_after,
                                 retention_days, sites_deleted, pages_deleted, media_deleted)
      values (v_run, r.id, encode(sha256(convert_to(r.slug, 'UTF8')), 'hex'), r.created_at, r.purge_after,
              90, v_sites, v_pages, v_media);

      outcome := 'purged';
      reasons := '{}';
    exception when others then
      outcome := 'failed';
      reasons := array['sqlstate:' || sqlstate];
    end;
    return next;
  end loop;
end;
$$;

comment on function public.purge_unclaimed_previews(boolean, int) is
  'INV-10 purge of unclaimed previews. Dry run unless p_execute => true. Guarded by tenant_purge_blockers and the tenants_purge_guard trigger; audits to tenant_purges. Not scheduled.';

revoke all on function public.purge_unclaimed_previews(boolean, int) from public, anon, authenticated;
grant execute on function public.purge_unclaimed_previews(boolean, int) to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one function and one view for condition 1; four functions, six
-- triggers on tenants and subscriptions, and one audit table with two indexes
-- and two triggers for condition 2; privilege changes. No existing column, constraint, row or function is altered.
-- Reversal, by hand, in this order. `tenant_purges` is an audit of deletions
-- that cannot be undone; export its rows before dropping it once any exist.
--
--   drop function if exists public.purge_unclaimed_previews(boolean, int);
--   drop table if exists tenant_purges;               -- its indexes and triggers
--   grant truncate on table subscriptions to service_role;
--   grant truncate on table tenants to service_role;
--   drop trigger if exists subscriptions_no_truncate on subscriptions;
--   drop trigger if exists subscriptions_no_demotion on subscriptions;
--   drop trigger if exists subscriptions_purge_guard on subscriptions;
--   drop function if exists public.subscriptions_purge_guard();
--   drop trigger if exists tenants_no_truncate on tenants;
--   drop trigger if exists tenants_no_demotion on tenants;
--   drop trigger if exists tenants_purge_guard on tenants;
--   drop function if exists public.tenants_purge_guard();
--   drop function if exists public.tenant_purge_blockers(uuid);
--   drop view if exists public.customer_tenants;
--   drop function if exists public.is_customer(tenant_status, text);
--
-- Truncate grants to anon and authenticated are not restored: Supabase's
-- defaults granted them and nothing ever used them.
