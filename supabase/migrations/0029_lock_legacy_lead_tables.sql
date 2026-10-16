-- 0029: lock the legacy lead tables, public.leads, public.outreach_drafts and
-- public.runs (issue #22). NOT APPLIED by the author. The queen applies
-- migrations after the scratch-Postgres suite. 0028 is reserved for the start
-- form; the gap is deliberate.
--
-- These three tables belong to the old lead project and were created outside
-- this repository's migrations. On the live project each one has RLS on and
-- exactly one policy, "authenticated full access" (FOR ALL, TO authenticated,
-- USING true, WITH CHECK true), and anon and authenticated both hold every
-- table privilege. Supabase Auth has open email sign-up, so anyone who signs
-- up gets a session that can read, rewrite and delete every scraped lead,
-- draft and run. The policy is the flaw; the grants are how it is reached.
--
-- What this does, per table that exists:
--   1. drops "authenticated full access" (drop policy if exists);
--   2. keeps RLS enabled (enables it again, a no-op on the live tables);
--   3. revokes every privilege from public, anon and authenticated, on the
--      table and on any sequence the table owns;
--   4. grants select, insert, update and delete to service_role. Nothing is
--      revoked from service_role, so whatever else it holds stays.
-- The result is the 0014 pattern: RLS on, no policies, no access for any
-- role subject to RLS. service_role bypasses RLS and keeps working.
--
-- Who reads these tables today: nothing in this repository. Every server path
-- uses the service-role client in src/lib/providers/db, and none of it selects
-- from leads, outreach_drafts or runs. The one link is 0004's nullable
-- tenants.lead_id foreign key to leads(id). Postgres runs foreign key checks
-- and the "on delete set null" action as the table owner, so neither depends
-- on the grants revoked here. No table is dropped; docs/legacy-lead-tables-
-- cleanup.md lists what a separate cleanup would remove.
--
-- A fresh dev or scratch database may lack some or all of these tables (the
-- scratch stack stubs leads with an id column only). Every statement is
-- guarded by to_regclass, so a missing table is skipped, not an error.
--
-- PRECONDITION. Any of the three tables that exists carries no policy other
-- than "authenticated full access". The first block refuses otherwise, so a
-- policy nobody has reviewed is reconciled by hand rather than left in place
-- or dropped blind. Check before applying:
--   select schemaname, tablename, policyname, roles, cmd, qual, with_check
--     from pg_policies
--    where schemaname = 'public' and tablename in ('leads', 'outreach_drafts', 'runs');
--   -- expect at most one row per table, policyname 'authenticated full access'
-- Apply in one transaction. Safe to run twice.

do $$
declare
  t text;
  extra text;
begin
  foreach t in array array['leads', 'outreach_drafts', 'runs'] loop
    if to_regclass(format('public.%I', t)) is null then
      continue;
    end if;
    select string_agg(policyname, ', ') into extra
      from pg_policies
     where schemaname = 'public' and tablename = t
       and policyname <> 'authenticated full access';
    if extra is not null then
      raise exception '0029: public.% carries unexpected policies (%); reconcile by hand first', t, extra;
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------ 1. the lockdown

do $$
declare
  t text;
  seq regclass;
begin
  foreach t in array array['leads', 'outreach_drafts', 'runs'] loop
    if to_regclass(format('public.%I', t)) is null then
      raise notice '0029: public.% not found, skipped', t;
      continue;
    end if;

    execute format('drop policy if exists "authenticated full access" on public.%I', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);

    -- Sequences the table owns (serial or identity columns), if any.
    for seq in
      select d.objid::regclass
        from pg_depend d
        join pg_class s on s.oid = d.objid and s.relkind = 'S'
       where d.classid = 'pg_class'::regclass
         and d.refclassid = 'pg_class'::regclass
         and d.refobjid = to_regclass(format('public.%I', t))
         and d.deptype in ('a', 'i')
    loop
      execute format('revoke all on sequence %s from public, anon, authenticated', seq);
      execute format('grant usage, select on sequence %s to service_role', seq);
    end loop;
  end loop;
end $$;

-- ------------------------------------------------------- 2. the postcondition

-- Refuses the transaction if any table that exists is still reachable by
-- anon or authenticated, has RLS off, still has a policy, or lost service_role.
-- REVOKE removes only grants the applying role made, so a grant from another
-- grantor would survive step 1; this is where that shows up.
do $$
declare
  t text;
  rel regclass;
  r text;
begin
  foreach t in array array['leads', 'outreach_drafts', 'runs'] loop
    rel := to_regclass(format('public.%I', t));
    if rel is null then
      continue;
    end if;
    if not (select relrowsecurity from pg_class where oid = rel) then
      raise exception '0029: RLS is off on public.%', t;
    end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then
      raise exception '0029: public.% still carries a policy', t;
    end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, rel, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
         or has_any_column_privilege(r, rel, 'SELECT, INSERT, UPDATE, REFERENCES') then
        raise exception '0029: % still holds a privilege on public.%', r, t;
      end if;
    end loop;
    -- One privilege at a time: with a list, has_table_privilege is true if any one is held.
    foreach r in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      if not has_table_privilege('service_role', rel, r) then
        raise exception '0029: service_role lacks % on public.%', r, t;
      end if;
    end loop;
  end loop;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Reversal reopens every scraped lead, draft and run to any signed-up user,
-- which is the defect this migration closes. Do not run it without Brendan's
-- written instruction in the journal. By hand, per table that exists:
--
--   grant all on table public.leads to anon, authenticated;
--   grant all on table public.outreach_drafts to anon, authenticated;
--   grant all on table public.runs to anon, authenticated;
--   create policy "authenticated full access" on public.leads
--     for all to authenticated using (true) with check (true);
--   create policy "authenticated full access" on public.outreach_drafts
--     for all to authenticated using (true) with check (true);
--   create policy "authenticated full access" on public.runs
--     for all to authenticated using (true) with check (true);
--
-- The service_role grants are left in place; they match what Supabase grants
-- service_role by default.
