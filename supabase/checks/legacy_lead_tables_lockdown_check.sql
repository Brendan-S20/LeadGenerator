-- QUEEN-RUN ONLY. Not a migration, never numbered into supabase/migrations/, never
-- applied by a migration runner. Run this by hand, once, after
-- 0029_lock_legacy_lead_tables.sql has applied.
--
-- Purpose: prove, on the database itself, that a plain signed-in user and an
-- anonymous caller can no longer select, insert, update or delete in the old
-- lead project's tables (public.leads, public.outreach_drafts, public.runs),
-- and that service_role still reads them. Not assumed from the migration text,
-- exercised. Sibling of tenant_isolation_check.sql and built the same way.
--
-- Everything below runs inside one transaction and ends in ROLLBACK. Nothing
-- persists, win or lose. It writes no row anywhere: every write it attempts
-- is expected to be refused for lack of privilege before it touches a row,
-- and the update and delete carry "where false" besides. The simulated
-- session uses SET LOCAL ROLE plus request.jwt.claims, the mechanism
-- Supabase's auth.uid() reads, with a random sub, so it stands for any user
-- who signed up through open email sign-up and owns nothing.
--
-- A table that does not exist (a fresh dev database) is skipped with a
-- NOTICE. If none of the three exists the check says so and passes vacuously.
--
-- STRUCTURED SO FAILURES ARE LOUD: every assertion RAISEs EXCEPTION with a
-- message beginning "LOCKDOWN FAILURE", which aborts the transaction. A
-- statement counts as refused only when it fails with SQLSTATE 42501
-- (insufficient_privilege); success or any other error is a failure, so a
-- missing column or a syntax slip cannot pass for a lockdown. A clean run
-- ends with a single NOTICE: "LEGACY LEAD TABLES LOCKDOWN CHECK: ALL
-- ASSERTIONS PASSED" and then rolls back.

begin;

do $$
declare
  tables     text[] := array['leads', 'outreach_drafts', 'runs'];
  present    text[] := '{}';
  stmts      text[] := '{}';
  t          text;
  col        text;
  stmt       text;
  r          text;
  n          bigint;
  refused    boolean;
  other      text;
begin
  -------------------------------------------------------------------------
  -- SETUP and SECTION 1. Catalog state, as the connecting role: RLS on, no
  -- policy at all, and no table or column privilege for anon or
  -- authenticated. Also builds the four statements per table that the
  -- simulated sessions will try.
  -------------------------------------------------------------------------

  foreach t in array tables loop
    if to_regclass(format('public.%I', t)) is null then
      raise notice 'public.% not found, skipped', t;
      continue;
    end if;
    present := present || t;

    if not (select c.relrowsecurity from pg_class c where c.oid = to_regclass(format('public.%I', t))) then
      raise exception 'LOCKDOWN FAILURE: public.%: row level security is off', t;
    end if;

    select string_agg(policyname, ', ') into other
      from pg_policies where schemaname = 'public' and tablename = t;
    if other is not null then
      raise exception 'LOCKDOWN FAILURE: public.%: still carries policies (%)', t, other;
    end if;

    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, format('public.%I', t), 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
         or has_any_column_privilege(r, format('public.%I', t), 'SELECT, INSERT, UPDATE, REFERENCES') then
        raise exception 'LOCKDOWN FAILURE: public.%: % still holds a privilege', t, r;
      end if;
    end loop;

    -- The first live column, for an update that names a real column.
    select a.attname into col
      from pg_attribute a
     where a.attrelid = to_regclass(format('public.%I', t))
       and a.attnum > 0 and not a.attisdropped
     order by a.attnum
     limit 1;

    stmts := stmts
      || format('select count(*) from public.%I', t)
      || format('insert into public.%I default values', t)
      || format('update public.%I set %I = %I where false', t, col, col)
      || format('delete from public.%I where false', t);
  end loop;

  if cardinality(present) = 0 then
    raise notice 'LEGACY LEAD TABLES LOCKDOWN CHECK: no legacy table exists here, nothing to check';
    return;
  end if;

  -------------------------------------------------------------------------
  -- SECTION 2. service_role still reads every table that exists. The
  -- server's only client is the service role; this is the access 0029 keeps.
  -------------------------------------------------------------------------

  set local role service_role;
  foreach t in array present loop
    begin
      execute format('select count(*) from public.%I', t) into n;
    exception when others then
      raise exception 'LOCKDOWN FAILURE: public.%: service_role cannot read (%: %)', t, sqlstate, sqlerrm;
    end;
  end loop;
  reset role;

  -------------------------------------------------------------------------
  -- SECTION 3. A plain authenticated user, signed up and owning nothing,
  -- is refused select, insert, update and delete on every table.
  -------------------------------------------------------------------------

  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;

  foreach stmt in array stmts loop
    refused := false;
    begin
      execute stmt;
    exception
      when insufficient_privilege then
        refused := true;
      when others then
        raise exception 'LOCKDOWN FAILURE: authenticated: "%" failed with % (%), not 42501', stmt, sqlstate, sqlerrm;
    end;
    if not refused then
      raise exception 'LOCKDOWN FAILURE: authenticated: "%" was allowed', stmt;
    end if;
  end loop;

  reset role;

  -------------------------------------------------------------------------
  -- SECTION 4. Anonymous, no session at all ('{}', not '': see the note in
  -- tenant_isolation_check.sql section 4). Same four statements, same
  -- refusal.
  -------------------------------------------------------------------------

  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;

  foreach stmt in array stmts loop
    refused := false;
    begin
      execute stmt;
    exception
      when insufficient_privilege then
        refused := true;
      when others then
        raise exception 'LOCKDOWN FAILURE: anon: "%" failed with % (%), not 42501', stmt, sqlstate, sqlerrm;
    end;
    if not refused then
      raise exception 'LOCKDOWN FAILURE: anon: "%" was allowed', stmt;
    end if;
  end loop;

  reset role;

  raise notice 'LEGACY LEAD TABLES LOCKDOWN CHECK: ALL ASSERTIONS PASSED (%)', array_to_string(present, ', ');
end $$;

-- Always rollback, as tenant_isolation_check.sql does. Nothing above writes a
-- row, and an aborted transaction needs this statement next regardless.
rollback;
