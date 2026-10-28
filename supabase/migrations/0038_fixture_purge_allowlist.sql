-- #96: the production purge guard, and the allowlisted purge of nine fake
-- fixture tenants. Builds on 0019 (ADR-0014 condition 2, INV-10).
-- NOT APPLIED by the author. Practice-apply on a scratch or branch database
-- first; the queen applies migrations.
--
-- WHY THIS EXISTS. Brendan approved, in writing on #96, deleting nine fixture
-- tenants from north-leads: pb-held-insurance, pb-held-none, pb-accounting,
-- pb-bookkeeping, pb-consulting, pb-claim-open, pb-held-law, alpha-roofing,
-- settle-roofing. Two tenants are kept forever: vandenberg-roofing and
-- brendan-test-roofing. All nine are younger than INV-10's 90 days, so 0019's
-- `purge_unclaimed_previews` correctly never selects them, and it must not be
-- widened to. Eight went on 2026-10-28 by hand, with `tenant_purges` rows.
-- settle-roofing holds 26 fixture rows in `fact_attestations`, an append-only
-- ledger (0001's `forbid_mutation`), so 0019's guard refuses the tenant and
-- the attestations cannot be deleted by any role. This migration gives that
-- one cleanup a reviewed path and closes the door it was nearly walked through.
--
-- WHAT IT DOES, all additive:
--
--   1. `tenants_bulk_delete_guard`, an AFTER DELETE statement trigger on
--      `tenants` that refuses any single statement removing more than one
--      tenant row: `delete from tenants where status = 'preview'`, a missing
--      WHERE clause, or an organization delete cascading into its tenants.
--      0019's row guard already refuses every tenant that asked for anything;
--      this one refuses deleting many unclaimed prospects by accident. Both
--      purge functions delete one tenant per statement and are unaffected.
--
--   2. Three columns on `tenant_purges`, nullable or defaulted, so the 0019
--      rows and the eight hand-purged #96 rows are untouched: `purge_path`
--      (null on every row written before this migration, `inv10` by default
--      after, `fixture_allowlist` from the function below),
--      `attestations_deleted` (default 0) and `note`. A row that records
--      deleted attestations must carry a note; the CHECK holds it.
--
--   3. `purge_allowlisted_fixtures(p_execute, p_slugs)`, the operator's path.
--      DRY RUN BY DEFAULT, like 0019. The allowlist and the keep list are
--      constants in the function body, not a table, so widening either is a
--      reviewed migration. Per slug:
--        - a keep slug is `refused` with `keep`, an unlisted slug `refused`
--          with `not_allowlisted`; with p_execute true, any refusal aborts the
--          whole call before anything is deleted;
--        - an allowlisted slug with no tenant row is `absent`, with
--          `already_purged` when `tenant_purges` holds its slug hash, else
--          `not_found`; nothing is written for it, so the eight tenants
--          already gone are a clean no-op;
--        - a tenant with any blocker is `skipped` with the labels, except:
--        - THE SETTLE EXCEPTION. settle-roofing, when its only blocker is
--          `fact_attestations` and it holds exactly 26 of them (the count on
--          the #96 dry run), is `would_purge` with reason
--          `exception:fact_attestations:26`. On execute its attestations are
--          deleted with the append-only trigger disabled for that one
--          statement, inside the same subtransaction as the tenant delete
--          and the audit row. ALTER TABLE takes ACCESS EXCLUSIVE on
--          `fact_attestations`, so no other session writes or reads it while
--          the trigger is off, and any failure rolls the trigger back on. The
--          `tenant_purges` row carries `attestations_deleted = 26` and the
--          note `fixture cleanup for #96 settle-roofing exception`. Any other
--          blocker, any other count, any other tenant: no exception.
--      SECURITY DEFINER, because disabling a trigger needs the table owner;
--      the precondition below proves the function owner owns
--      `fact_attestations`. Executable by service_role only.
--
-- NOT SCHEDULED, and nothing here deletes on apply. Production execution is
-- one operator call, after a dry run, per docs/11-running-locally.md.
--
-- PRECONDITIONS. Run first; each must return what it says:
--
--   select to_regclass('public.tenant_purges');                                     -- not null (0019)
--   select to_regprocedure('public.tenant_purge_blockers(uuid)');                   -- not null (0019)
--   select to_regprocedure('public.purge_allowlisted_fixtures(boolean,text[])');    -- null
--   select tgname from pg_trigger where tgrelid = 'public.fact_attestations'::regclass
--      and tgname = 'fact_attestations_append_only';                                -- one row (0001)
--   select pg_get_userbyid(relowner) = current_user from pg_class
--    where oid = 'public.fact_attestations'::regclass;                              -- true
--   select count(*) from tenants where slug in ('vandenberg-roofing','brendan-test-roofing'); -- 2 on north-leads

do $pre$
begin
  if to_regclass('public.tenant_purges') is null then
    raise exception '0038: tenant_purges not found; apply 0019 first';
  end if;
  if to_regprocedure('public.purge_allowlisted_fixtures(boolean,text[])') is not null then
    raise exception '0038: purge_allowlisted_fixtures already exists';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.fact_attestations'::regclass
                  and tgname = 'fact_attestations_append_only') then
    raise exception '0038: fact_attestations_append_only not found; this migration expects 0001''s trigger';
  end if;
  if (select pg_get_userbyid(relowner) from pg_class where oid = 'public.fact_attestations'::regclass) <> current_user then
    raise exception '0038: apply as the owner of fact_attestations; the settle exception disables its trigger as that owner';
  end if;
end
$pre$;

-- ------------------------------------------------ 1. the bulk delete guard

create or replace function public.tenants_bulk_delete_guard() returns trigger
language plpgsql
set search_path = public
as $$
declare n int;
begin
  select count(*) into n from gone;
  if n > 1 then
    raise exception 'tenants_bulk_delete_guard: one statement may delete at most one tenant, this one deleted % (#96). Purge through purge_unclaimed_previews or purge_allowlisted_fixtures.', n;
  end if;
  return null;
end;
$$;

revoke all on function public.tenants_bulk_delete_guard() from public, anon, authenticated;

create trigger tenants_bulk_delete_guard
  after delete on tenants
  referencing old table as gone
  for each statement execute function public.tenants_bulk_delete_guard();

-- ------------------------------------------------ 2. tenant_purges, which path

alter table tenant_purges add column purge_path text
  check (purge_path is null or purge_path in ('inv10', 'fixture_allowlist'));
-- Added without a default, so every row already written reads null (path not
-- recorded); the default applies to rows inserted from here on, which is what
-- 0019's function writes.
alter table tenant_purges alter column purge_path set default 'inv10';

alter table tenant_purges add column attestations_deleted int not null default 0
  check (attestations_deleted >= 0);

alter table tenant_purges add column note text
  check (note is null or length(trim(note)) between 1 and 200);

alter table tenant_purges add constraint tenant_purges_attestations_noted
  check (attestations_deleted = 0 or note is not null);

-- ------------------------------------------------ 3. the allowlisted purge

create or replace function public.purge_allowlisted_fixtures(p_execute boolean default false, p_slugs text[] default null)
returns table (
  slug       text,
  tenant_id  uuid,
  outcome    text,
  reasons    text[]
)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  -- #96, Brendan's written Go. Widening either list is a new migration.
  c_allow constant text[] := array[
    'pb-held-insurance', 'pb-held-none', 'pb-accounting', 'pb-bookkeeping', 'pb-consulting',
    'pb-claim-open', 'pb-held-law', 'alpha-roofing', 'settle-roofing'
  ];
  c_keep constant text[] := array['vandenberg-roofing', 'brendan-test-roofing'];
  c_settle constant text := 'settle-roofing';
  c_settle_attestations constant int := 26;
  c_settle_note constant text := 'fixture cleanup for #96 settle-roofing exception';
  c_note constant text := 'fixture allowlist purge for #96';

  v_slugs text[];
  v_refused int := 0;
  v_run uuid := gen_random_uuid();
  v_slug text;
  t record;
  b text[];
  v_exception boolean;
  v_attest int;
  v_sites int;
  v_pages int;
  v_media int;
begin
  if p_execute is null then
    raise exception 'purge_allowlisted_fixtures: p_execute must be true or false, never null';
  end if;

  -- Null means the whole allowlist. Duplicates collapse; order is the caller's.
  select coalesce(array_agg(s order by first_at), '{}') into v_slugs
    from (select s, min(o) as first_at
            from unnest(coalesce(p_slugs, c_allow)) with ordinality as u(s, o)
           group by s) d;
  if cardinality(v_slugs) = 0 then
    raise exception 'purge_allowlisted_fixtures: no slugs given';
  end if;

  select count(*) into v_refused from unnest(v_slugs) s where s is null or not (s = any (c_allow)) or s = any (c_keep);
  if p_execute and v_refused > 0 then
    raise exception 'purge_allowlisted_fixtures: % slug(s) are kept or not on the #96 allowlist; nothing was deleted. Dry run to see which.', v_refused;
  end if;

  foreach v_slug in array v_slugs loop
    slug := v_slug;
    tenant_id := null;
    reasons := '{}';

    -- The keep list is checked first, whatever the allowlist says.
    if v_slug = any (c_keep) then
      outcome := 'refused';
      reasons := array['keep'];
      return next;
      continue;
    end if;
    if v_slug is null or not (v_slug = any (c_allow)) then
      outcome := 'refused';
      reasons := array['not_allowlisted'];
      return next;
      continue;
    end if;

    select x.id, x.slug, x.created_at, x.purge_after into t from tenants x where x.slug = v_slug;
    if not found then
      outcome := 'absent';
      reasons := case
        when exists (select 1 from tenant_purges p
                      where p.slug_sha256 = encode(sha256(convert_to(v_slug, 'UTF8')), 'hex'))
          then array['already_purged']
        else array['not_found']
      end;
      return next;
      continue;
    end if;
    tenant_id := t.id;

    b := tenant_purge_blockers(t.id);
    v_exception := false;
    if v_slug = c_settle and b = array['fact_attestations'] then
      select count(*) into v_attest from fact_attestations a where a.tenant_id = t.id;
      if v_attest = c_settle_attestations then
        v_exception := true;
      else
        b := b || ('exception_count_mismatch:' || v_attest);
      end if;
    end if;

    if cardinality(b) > 0 and not v_exception then
      outcome := 'skipped';
      reasons := b;
      return next;
      continue;
    end if;

    if not p_execute then
      outcome := 'would_purge';
      reasons := case when v_exception then array['exception:fact_attestations:' || c_settle_attestations] else '{}' end;
      return next;
      continue;
    end if;

    begin
      perform 1 from tenants x where x.id = t.id for update;
      v_attest := 0;
      if v_exception then
        -- Re-read after the lock: the exception holds only for exactly this.
        if tenant_purge_blockers(t.id) <> array['fact_attestations']
           or (select count(*) from fact_attestations a where a.tenant_id = t.id) <> c_settle_attestations then
          raise exception 'purge_allowlisted_fixtures: % changed since the check; not deleted', v_slug;
        end if;
        alter table fact_attestations disable trigger fact_attestations_append_only;
        delete from fact_attestations a where a.tenant_id = t.id;
        get diagnostics v_attest = row_count;
        alter table fact_attestations enable trigger fact_attestations_append_only;
      end if;

      select count(*) into v_sites from sites s where s.tenant_id = t.id;
      select count(*) into v_pages from site_pages p join sites s on s.id = p.site_id where s.tenant_id = t.id;
      select count(*) into v_media from media m where m.tenant_id = t.id;

      -- 0019's trigger re-reads every blocker here, after the lock.
      delete from tenants x where x.id = t.id;

      insert into tenant_purges (run_id, tenant_id, slug_sha256, tenant_created_at, purge_after, retention_days,
                                 sites_deleted, pages_deleted, media_deleted, purge_path, attestations_deleted, note)
      values (v_run, t.id, encode(sha256(convert_to(v_slug, 'UTF8')), 'hex'), t.created_at, t.purge_after, 90,
              v_sites, v_pages, v_media, 'fixture_allowlist', v_attest,
              case when v_exception then c_settle_note else c_note end);

      outcome := 'purged';
      reasons := case when v_exception then array['exception:fact_attestations:' || v_attest] else '{}' end;
    exception when others then
      outcome := 'failed';
      reasons := array['sqlstate:' || sqlstate];
    end;
    return next;
  end loop;
end;
$$;

comment on function public.purge_allowlisted_fixtures(boolean, text[]) is
  '#96: purges only the nine allowlisted fixture tenants, never vandenberg-roofing or brendan-test-roofing. Dry run unless p_execute => true. settle-roofing''s 26 fixture attestations are the one blocker exception. Audits to tenant_purges.';

revoke all on function public.purge_allowlisted_fixtures(boolean, text[]) from public, anon, authenticated;
grant execute on function public.purge_allowlisted_fixtures(boolean, text[]) to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: two functions, one trigger, three columns and one constraint.
-- Reversal, by hand, in this order. `tenant_purges` is an audit of deletions
-- that cannot be undone; export its rows before dropping the columns once a
-- fixture purge has run.
--
--   drop function if exists public.purge_allowlisted_fixtures(boolean, text[]);
--   alter table tenant_purges drop constraint if exists tenant_purges_attestations_noted;
--   alter table tenant_purges drop column if exists note;
--   alter table tenant_purges drop column if exists attestations_deleted;
--   alter table tenant_purges drop column if exists purge_path;
--   drop trigger if exists tenants_bulk_delete_guard on tenants;
--   drop function if exists public.tenants_bulk_delete_guard();
