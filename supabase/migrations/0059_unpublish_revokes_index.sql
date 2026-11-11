-- 0059: one transaction for an unpublish and its index revoke (issue #41,
-- ADR-0055, Brendan's decision of 2026-11-11 12:30 AM ET: "yes, revoke
-- indexing approval on billing pause or cancel", in the same transaction).
-- NOT APPLIED. Brendan approves it on the PR (label needs-brendan), and it is
-- applied by hand after a BEGIN ... ROLLBACK dry run, after 0057.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. `unpublishTenant` (src/app/_lib/publish/publish.ts) used to make the
-- status write, the publish ledger row and the index revoke as separate
-- PostgREST calls. A revoke that failed between them left Brendan's approval
-- on a site that was off, and a later resubscribe could put it back live
-- indexable. Product's review of PR #185 (5855214823) asked for one SQL
-- function that does all of it in one transaction.
--
-- WHAT IT ADDS.
--
--   unpublish_tenant_revoke_index(p_slug, p_status, p_cause, p_actor, p_reason, p_at)
--     In one transaction, for a tenant that is live or publishing: sets
--     tenants.status to p_status ('paused' or 'offboarding'), clears
--     index_approved_at and index_approved_by, inserts the publish_events
--     'unpublish' row (result p_cause), and, when an approval was set,
--     inserts the index_approval_events 'revoke' row with p_reason. Returns
--     jsonb {"outcome": "unpublished" | "not_live", "revoked": bool}. A
--     tenant that is not live, or no tenant, is 'not_live' and nothing is
--     written. Any failure rolls the whole thing back, so the status and the
--     approval can never disagree.
--
-- WHAT DOES NOT CHANGE. No table, no column, no serving rule. 0019's guard
-- (never back to 'preview') is untouched; this function never writes it.
--
-- BEFORE IT IS APPLIED. The adapter (src/lib/providers/db/indexing-postgres.ts)
-- treats PostgREST's 404 for the missing function as "not here yet" and
-- `unpublishTenant` falls back to its separate writes, with the resume
-- backstop (`clearIndexApprovalOnPublish`) closing the gap until this lands.
--
-- MIRROR RELATIONSHIP. The function name, argument order and result keys are
-- kept in step with src/lib/providers/db/indexing.ts, and
-- src/lib/providers/db/indexing-migration.test.ts checks this file against it.
--
-- NUMBERING. 0056 is the highest on main at 7eb09ce; 0057 is this PR's
-- columns and ledger; 0058 is held by another session.
--
-- Precondition: tenants carries index_approved_at (0057), publish_events
-- (0032) and index_approval_events (0057) exist, and the function does not.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tenants' and column_name = 'index_approved_at'
  ) then
    raise exception '0059: tenants.index_approved_at not found; apply 0057 first';
  end if;
  if to_regclass('public.publish_events') is null or to_regclass('public.index_approval_events') is null then
    raise exception '0059: publish_events or index_approval_events not found; apply 0032 and 0057 first';
  end if;
  if to_regprocedure('public.unpublish_tenant_revoke_index(text,text,text,text,text,timestamptz)') is not null then
    raise exception '0059: unpublish_tenant_revoke_index already exists';
  end if;
end $$;

-- ------------------------------------------------------------- the function

create function unpublish_tenant_revoke_index(
  p_slug text,
  p_status text,
  p_cause text,
  p_actor text,
  p_reason text,
  p_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_approved boolean;
begin
  if p_status not in ('paused', 'offboarding') then
    raise exception '0059: p_status must be paused or offboarding' using errcode = '22023';
  end if;
  if p_cause !~ '^[a-z][a-z_]{0,39}$' or p_reason !~ '^[a-z][a-z_]{0,39}$' then
    raise exception '0059: p_cause and p_reason are codes' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_actor, ''))) not between 1 and 128 then
    raise exception '0059: p_actor is blank or too long' using errcode = '22023';
  end if;

  select t.id, t.index_approved_at is not null
    into v_id, v_approved
    from tenants t
   where t.slug = lower(p_slug) and t.status in ('live', 'publishing')
     for update;
  if v_id is null then
    return jsonb_build_object('outcome', 'not_live', 'revoked', false);
  end if;

  update tenants
     set status = p_status::tenant_status,
         index_approved_at = null,
         index_approved_by = null
   where id = v_id;

  insert into publish_events (tenant_id, action, result, actor, site_ref, rules, at)
  values (v_id, 'unpublish', p_cause, btrim(p_actor), null, '{}', p_at);

  if v_approved then
    insert into index_approval_events (tenant_id, action, actor, paths, reason, at)
    values (v_id, 'revoke', btrim(p_actor), '{}', p_reason, p_at);
  end if;

  return jsonb_build_object('outcome', 'unpublished', 'revoked', v_approved);
end $$;

revoke all on function unpublish_tenant_revoke_index(text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function unpublish_tenant_revoke_index(text, text, text, text, text, timestamptz) to service_role;

-- ------------------------------------------------------------ postcondition

do $$
declare
  r text;
begin
  if to_regprocedure('public.unpublish_tenant_revoke_index(text,text,text,text,text,timestamptz)') is null then
    raise exception '0059: unpublish_tenant_revoke_index is missing';
  end if;
  if not has_function_privilege('service_role', 'public.unpublish_tenant_revoke_index(text,text,text,text,text,timestamptz)', 'EXECUTE') then
    raise exception '0059: service_role cannot execute unpublish_tenant_revoke_index';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.unpublish_tenant_revoke_index(text,text,text,text,text,timestamptz)', 'EXECUTE') then
      raise exception '0059: % can execute unpublish_tenant_revoke_index', r;
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one function. DOWN (by hand): the adapter falls back to its
-- separate writes on the function's 404, so the code needs no change first.
--
--   drop function if exists unpublish_tenant_revoke_index(text, text, text, text, text, timestamptz);
