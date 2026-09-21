-- QUEEN-RUN ONLY. Not a migration, never numbered into supabase/migrations/, never
-- applied by a migration runner. Run this by hand, once, after
-- 0001_init.sql, 0002_photos.sql, 0003_money_loop.sql and
-- 0004_lead_bridge_and_generation_fields.sql have all applied cleanly.
--
-- Purpose: prove, on the live database, that RLS actually stops one tenant's
-- session from reading or writing another tenant's rows. Not assumed from the
-- policy text, exercised. CLAUDE.md: "a stale mapping serves one customer's
-- site on another customer's domain... It has a test and the test does not get
-- skipped." This is that test's database-layer sibling: the host-routing test
-- already covers the middleware, this covers Postgres itself.
--
-- Everything below runs inside one transaction and ends in ROLLBACK. Nothing
-- persists, win or lose. It creates its own two throwaway organizations, two
-- throwaway auth.users rows, two throwaway tenants and one row in every
-- tenant-scoped table worth checking, then reads/writes them under a simulated
-- end-user session (SET LOCAL ROLE + a request.jwt.claims sub, the same
-- mechanism Supabase's own auth.uid() reads, so this exercises the exact
-- function every policy in 0001_init.sql and 0003_money_loop.sql calls). It
-- never reads, writes, or references public.leads, public.outreach_drafts,
-- public.runs, or northlight_backup_20260921.
--
-- STRUCTURED SO FAILURES ARE LOUD: every assertion either RAISEs EXCEPTION with
-- a message beginning "ISOLATION FAILURE" (which aborts the whole transaction,
-- so a single failure stops the script rather than being silently skipped) or
-- is itself expected to error (append-only mutation attempts), in which case
-- the wrapper re-raises with an "ISOLATION FAILURE" prefix if no error
-- occurred where one was required. A clean run ends with a single NOTICE:
-- "TENANT ISOLATION CHECK: ALL ASSERTIONS PASSED" and then rolls back.
--
-- Caveat the runner should know before executing: the auth.users insert below
-- uses the standard Supabase-managed columns (id, instance_id, aud, role,
-- email, encrypted_password, email_confirmed_at, created_at, updated_at,
-- raw_app_meta_data, raw_user_meta_data, is_super_admin). This was verified
-- against Supabase's documented auth schema shape, not against the live
-- project's actual auth.users table, which no agent this sprint can reach. If
-- the live project's auth schema has additional NOT NULL columns, that insert
-- is the one statement in this file likely to need adjusting; nothing else
-- here depends on auth.users beyond satisfying org_members' foreign key.

begin;

do $$
declare
  org_a           uuid := gen_random_uuid();
  org_b           uuid := gen_random_uuid();
  user_a          uuid := gen_random_uuid();
  user_b          uuid := gen_random_uuid();
  tenant_a        uuid := gen_random_uuid();
  tenant_b        uuid := gen_random_uuid();
  grant_a         uuid := gen_random_uuid();
  visible_count   int;
  affected_count  int;
  saw_error       boolean;
begin
  -------------------------------------------------------------------------
  -- SETUP. Runs as the connecting role (postgres / service_role via the SQL
  -- editor or MCP), which owns these tables and is not subject to RLS. This
  -- is deliberate: provisioning is an operator/service action in the real
  -- system too, never a browser-authenticated one.
  -------------------------------------------------------------------------

  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, is_super_admin
  ) values
    (user_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'isolation-test-a@example.invalid', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb, false),
    (user_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'isolation-test-b@example.invalid', '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb, false);

  insert into organizations (id, name) values
    (org_a, 'Isolation Test Org A'),
    (org_b, 'Isolation Test Org B');

  insert into org_members (org_id, user_id, role) values
    (org_a, user_a, 'owner'),
    (org_b, user_b, 'owner');

  insert into tenants (id, org_id, slug) values
    (tenant_a, org_a, 'isolation-test-tenant-a'),
    (tenant_b, org_b, 'isolation-test-tenant-b');

  insert into business_facts (tenant_id, legal_name, display_name)
  values (tenant_a, 'Isolation Test Tenant A LLC', 'Isolation Test Tenant A');

  insert into consent_grants (id, tenant_id, class, granted_by, method, evidence)
  values (grant_a, tenant_a, 'profile_info', 'isolation-test', 'portal_toggle', 'isolation test evidence text');

  insert into action_log (tenant_id, consent_grant_id, class, action)
  values (tenant_a, grant_a, 'profile_info', 'isolation-test-action');

  insert into fact_attestations (
    tenant_id, field, provenance, suggestion_shown, suggestion_match,
    confirmed_value_sha256, attestation_wording
  ) values (
    tenant_a, 'displayName', 'typed', false, 'no_suggestion_shown',
    repeat('0', 64), 'isolation test attestation wording'
  );

  insert into subscriptions (tenant_id, state) values (tenant_a, 'none');

  -------------------------------------------------------------------------
  -- SECTION 1. Cross-tenant SELECT: user B must see zero rows of tenant A's,
  -- across every tenant-scoped table with data in it.
  -------------------------------------------------------------------------

  perform set_config('request.jwt.claims', json_build_object('sub', user_b, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into visible_count from tenants where id = tenant_a;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: tenants: user B sees % of tenant A''s rows', visible_count;
  end if;

  select count(*) into visible_count from business_facts where tenant_id = tenant_a;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: business_facts: user B sees % of tenant A''s rows', visible_count;
  end if;

  select count(*) into visible_count from fact_attestations where tenant_id = tenant_a;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: fact_attestations: user B sees % of tenant A''s rows', visible_count;
  end if;

  select count(*) into visible_count from consent_grants where tenant_id = tenant_a;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: consent_grants: user B sees % of tenant A''s rows', visible_count;
  end if;

  select count(*) into visible_count from action_log where tenant_id = tenant_a;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: action_log: user B sees % of tenant A''s rows', visible_count;
  end if;

  select count(*) into visible_count from subscriptions where tenant_id = tenant_a;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: subscriptions: user B sees % of tenant A''s rows', visible_count;
  end if;

  -------------------------------------------------------------------------
  -- SECTION 2. Cross-tenant UPDATE: user B's write to tenant A's row must
  -- affect zero rows (RLS's USING clause hides the row from the UPDATE's own
  -- target list; this is not the same code path as SELECT and is worth
  -- proving separately).
  -------------------------------------------------------------------------

  update tenants set custom_domain = 'stolen-by-b.example.invalid' where id = tenant_a;
  get diagnostics affected_count = row_count;
  if affected_count <> 0 then
    raise exception 'ISOLATION FAILURE: tenants: user B''s UPDATE affected % of tenant A''s rows', affected_count;
  end if;

  update business_facts set display_name = 'Hijacked by B' where tenant_id = tenant_a;
  get diagnostics affected_count = row_count;
  if affected_count <> 0 then
    raise exception 'ISOLATION FAILURE: business_facts: user B''s UPDATE affected % of tenant A''s rows', affected_count;
  end if;

  update subscriptions set state = 'active' where tenant_id = tenant_a;
  get diagnostics affected_count = row_count;
  if affected_count <> 0 then
    raise exception 'ISOLATION FAILURE: subscriptions: user B''s UPDATE affected % of tenant A''s rows', affected_count;
  end if;

  -------------------------------------------------------------------------
  -- SECTION 3. Symmetry check: user A must equally be unable to see or
  -- write tenant B's row. Isolation that only holds in one direction is not
  -- isolation, it is luck in the test data's ordering.
  -------------------------------------------------------------------------

  perform set_config('request.jwt.claims', json_build_object('sub', user_a, 'role', 'authenticated')::text, true);

  select count(*) into visible_count from tenants where id = tenant_b;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: tenants: user A sees % of tenant B''s rows', visible_count;
  end if;

  update tenants set custom_domain = 'stolen-by-a.example.invalid' where id = tenant_b;
  get diagnostics affected_count = row_count;
  if affected_count <> 0 then
    raise exception 'ISOLATION FAILURE: tenants: user A''s UPDATE affected % of tenant B''s rows', affected_count;
  end if;

  -------------------------------------------------------------------------
  -- SECTION 4. Anonymous (no session at all) must see nothing outside the
  -- security-definer public-render path this migration set does not build.
  -- '{}' rather than '' on purpose: auth.uid() casts this setting to json
  -- before reading "sub", and an empty string is not valid json, which the
  -- dry run against a local stub caught as a real bug in this file, not a
  -- theoretical one. A valid empty object with no "sub" key is what an
  -- anon request actually carries.
  -------------------------------------------------------------------------

  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;

  select count(*) into visible_count from tenants;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: tenants: anon sees % rows with no session at all', visible_count;
  end if;

  select count(*) into visible_count from business_facts;
  if visible_count <> 0 then
    raise exception 'ISOLATION FAILURE: business_facts: anon sees % rows with no session at all', visible_count;
  end if;

  -------------------------------------------------------------------------
  -- SECTION 5. Append-only ledgers resist even their legitimate owner. User
  -- A owns tenant A and still must not be able to alter or delete an
  -- attestation, or delete a consent grant, or rewrite one of its immutable
  -- fields. This is RLS (no update/delete policy) backed by a trigger (fires
  -- for every role, including one that could otherwise bypass RLS), so it is
  -- tested as the role that would otherwise have full tenant_scoped access.
  -------------------------------------------------------------------------

  perform set_config('request.jwt.claims', json_build_object('sub', user_a, 'role', 'authenticated')::text, true);
  set local role authenticated;

  saw_error := false;
  begin
    update fact_attestations set suggestion_match = 'matched' where tenant_id = tenant_a;
  exception when others then
    saw_error := true;
  end;
  if not saw_error then
    -- No error is only acceptable if RLS silently affected zero rows (no
    -- update policy exists, so this is the expected outcome, not the
    -- trigger firing, since RLS is evaluated first for this role).
    get diagnostics affected_count = row_count;
    if affected_count <> 0 then
      raise exception 'ISOLATION FAILURE: fact_attestations: owner''s UPDATE affected % rows (append-only violated)', affected_count;
    end if;
  end if;

  saw_error := false;
  begin
    delete from consent_grants where id = grant_a;
  exception when others then
    saw_error := true;
  end;
  if not saw_error then
    get diagnostics affected_count = row_count;
    if affected_count <> 0 then
      raise exception 'ISOLATION FAILURE: consent_grants: owner''s DELETE affected % rows (append-only violated, ADR-0004)', affected_count;
    end if;
  end if;

  raise notice 'TENANT ISOLATION CHECK: ALL ASSERTIONS PASSED';
end $$;

-- Always rollback. This file must never leave test data behind, and if every
-- assertion above passed there is nothing here worth keeping; if any assertion
-- failed the transaction is already aborted and this statement simply clears
-- that aborted state, which is the correct thing to run next regardless.
rollback;
