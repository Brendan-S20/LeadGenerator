-- The atomic promote: one served site replaced by another in one transaction.
-- Sprint 2026-09-25-s, ADR-0019 decision 6 (the one sanctioned replacement of
-- a served site, amending ADR-0017 adapter decision 1), 0008 (one ready row
-- per tenant).
-- NOT APPLIED by the author. The queen applies migrations.
--
-- WHY THIS EXISTS. The owner photo promote swaps a tenant's served site for a
-- rebuilt one. Readers take the tenant's ready row, and 0008's partial unique
-- index allows one, so the new row cannot turn ready while the old one is.
-- Done as separate PostgREST calls (supersede the old, then flip or insert
-- the new), every other session sees the tenant with NO ready row between the
-- two commits, and generate-on-request (ADR-0012) treats "no ready row" as
-- "not generated yet" and starts a generation: a model call on the api
-- channel, and a second site racing the promoted one. PostgREST cannot span
-- two calls with one transaction; a function called as one RPC can. Inside
-- it the old row is superseded first and the new row inserted ready second,
-- so the unique index never holds two ready rows for the tenant, and because
-- both changes commit together no other session can observe zero.
--
-- WHAT IT DOES. Creates one function and sets its privileges. No table,
-- column, index, trigger or row is created, altered or dropped.
--
-- ========================================================== THE CONTRACT
--
--   public.promote_site(p_slug text, p_replaces uuid, p_site jsonb, p_pages jsonb)
--     returns uuid                        the new site row's id
--     language plpgsql, SECURITY INVOKER (runs with the caller's privileges;
--     the caller is service_role, which holds insert and update on sites and
--     insert on site_pages), search_path pinned to public.
--
--   p_slug      the tenant's slug (tenants.slug). The tenant key: every row
--               read or written belongs to this tenant.
--   p_replaces  the id of the site row the caller read as served and built
--               from (the compare-and-set key).
--   p_site      a jsonb object, exactly these keys, snake_case as the columns:
--                 "plan_json"    object, required   -> sites.plan_json
--                 "theme"        object, optional   -> sites.theme (default {})
--                 "channel"      string, required, non-empty -> sites.channel
--                 "gen_cost_usd" number >= 0, required -> sites.gen_cost_usd
--                 "gen_ms"       integer >= 0, required -> sites.gen_ms
--                 "started_at"   ISO 8601 string, required -> sites.started_at
--                 "finished_at"  ISO 8601 string, required -> sites.finished_at
--                 "qa_report"    object, required   -> sites.qa_report
--               Any other key, a missing required key, or a wrong type is
--               refused. (This is the adapter's `generationColumns(output)`
--               in src/lib/providers/db/postgres.ts, key for key.)
--   p_pages     a jsonb array of at least one object, exactly these keys:
--                 "path"          string starting with "/", required
--                 "title"         string, required
--                 "meta"          object, optional (default {})
--                 "sections"      any json but null, required
--                 "rendered_html" string, non-empty, required (the promote
--                                 serves bytes it wrote, never a re-render)
--               Paths are unique per site (0001's unique (site_id, path)).
--
--   What it does, in one transaction:
--     1. resolves the tenant by slug;
--     2. locks the tenant's ready row(s) FOR UPDATE; a concurrent promote or
--        completion for the same tenant waits here;
--     3. refuses unless exactly one ready row exists and it is p_replaces;
--     4. marks p_replaces 'superseded';
--     5. inserts the new site at the tenant's next version, status 'ready',
--        with the p_site columns (a lost race for the version number is
--        retried, at most three times);
--     6. inserts every page of p_pages under the new site;
--     7. returns the new site's id.
--   Any refusal or error rolls all of it back: nothing served changes.
--
--   Errors, by SQLSTATE (the adapter maps on the code; the message is for
--   people and may name ids, so it is never shown to a visitor):
--     NL409  stale: p_replaces is not the tenant's one current ready row
--            (another promote or a regeneration got there first, or nothing
--            is served). Adapter: `{ outcome: "stale", served }`, re-reading
--            what is served now. Never a silent overwrite.
--     NL404  no tenant has p_slug. Adapter: DbError "not_found".
--     22023  a payload is not the shape above. Adapter: "invalid_request";
--            a bug in the caller, never retried.
--     23505  from the unique indexes only if something outside this
--            function breaks the lock's guarantees; treat as stale.
--     40P01  deadlock: a first generation completing for the same tenant
--            at the same instant (it should not, with a site already
--            served). Postgres rolled this call back whole; retryable.
--
--   A stale refusal is expected in normal operation (two approves racing);
--   every other error is a defect.
--
-- ========================================================================
--
-- ACCESS, the 0010 lesson: Postgres grants EXECUTE on a new function to
-- PUBLIC, and Supabase's default privileges grant it to anon and
-- authenticated as well, so PostgREST would expose this as an RPC to any
-- anonymous caller. Revoked from public, anon and authenticated; granted to
-- service_role only. As an invoker function it could not write for anon
-- anyway (0012 revoked their table privileges on media, and sites carries
-- RLS), but the grant is the gate, not the accident.
--
-- PRECONDITION, run first; all must hold:
--
--   select to_regclass('public.sites_one_ready_per_tenant');            -- not null (0008)
--   select to_regprocedure('public.promote_site(text,uuid,jsonb,jsonb)'); -- null
--   select has_table_privilege('service_role', 'sites', 'insert')
--      and has_table_privilege('service_role', 'sites', 'update')
--      and has_table_privilege('service_role', 'site_pages', 'insert');   -- true
--
-- VERIFY AFTER. The first three false, the fourth true:
--
--   select has_function_privilege('public',        'public.promote_site(text,uuid,jsonb,jsonb)', 'execute');
--   select has_function_privilege('anon',          'public.promote_site(text,uuid,jsonb,jsonb)', 'execute');
--   select has_function_privilege('authenticated', 'public.promote_site(text,uuid,jsonb,jsonb)', 'execute');
--   select has_function_privilege('service_role',  'public.promote_site(text,uuid,jsonb,jsonb)', 'execute');

create or replace function public.promote_site(p_slug text, p_replaces uuid, p_site jsonb, p_pages jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tenant   uuid;
  v_ready    uuid[];
  v_version  int;
  v_new      uuid;
  v_attempt  int := 0;
  v_key      text;
  v_page     jsonb;
begin
  -- The payload shapes, before anything is read or locked.
  if p_site is null or jsonb_typeof(p_site) <> 'object' then
    raise exception 'promote_site: p_site must be an object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_site) loop
    if v_key not in ('plan_json', 'theme', 'channel', 'gen_cost_usd', 'gen_ms', 'started_at', 'finished_at', 'qa_report') then
      raise exception 'promote_site: p_site has an unknown key %', v_key using errcode = '22023';
    end if;
  end loop;
  -- One check at a time: SQL does not promise to short-circuit OR, and a
  -- cast of the wrong type must never run before its type check.
  if jsonb_typeof(p_site -> 'plan_json') is distinct from 'object'
     or jsonb_typeof(p_site -> 'channel') is distinct from 'string'
     or jsonb_typeof(p_site -> 'gen_cost_usd') is distinct from 'number'
     or jsonb_typeof(p_site -> 'gen_ms') is distinct from 'number'
     or jsonb_typeof(p_site -> 'started_at') is distinct from 'string'
     or jsonb_typeof(p_site -> 'finished_at') is distinct from 'string'
     or jsonb_typeof(p_site -> 'qa_report') is distinct from 'object' then
    raise exception 'promote_site: p_site is missing a required key or has a wrong type' using errcode = '22023';
  end if;
  if p_site ? 'theme' and jsonb_typeof(p_site -> 'theme') is distinct from 'object' then
    raise exception 'promote_site: p_site.theme must be an object' using errcode = '22023';
  end if;
  if length(p_site ->> 'channel') = 0 then
    raise exception 'promote_site: p_site.channel is empty' using errcode = '22023';
  end if;
  if (p_site ->> 'gen_cost_usd')::numeric < 0 or (p_site ->> 'gen_ms')::numeric < 0
     or (p_site ->> 'gen_ms')::numeric <> trunc((p_site ->> 'gen_ms')::numeric) then
    raise exception 'promote_site: p_site.gen_cost_usd and gen_ms are non-negative, gen_ms whole' using errcode = '22023';
  end if;
  -- ISO 8601 only: Postgres would also read 'now', 'yesterday' and 'epoch'.
  if (p_site ->> 'started_at') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}' or (p_site ->> 'finished_at') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}' then
    raise exception 'promote_site: started_at and finished_at must be ISO 8601 timestamps' using errcode = '22023';
  end if;
  begin
    perform (p_site ->> 'started_at')::timestamptz, (p_site ->> 'finished_at')::timestamptz;
  exception when others then
    raise exception 'promote_site: started_at and finished_at must be timestamps' using errcode = '22023';
  end;

  if p_pages is null or jsonb_typeof(p_pages) <> 'array' or jsonb_array_length(p_pages) = 0 then
    raise exception 'promote_site: p_pages must be a non-empty array' using errcode = '22023';
  end if;
  for v_page in select value from jsonb_array_elements(p_pages) loop
    if jsonb_typeof(v_page) <> 'object' then
      raise exception 'promote_site: every page must be an object' using errcode = '22023';
    end if;
    for v_key in select jsonb_object_keys(v_page) loop
      if v_key not in ('path', 'title', 'meta', 'sections', 'rendered_html') then
        raise exception 'promote_site: a page has an unknown key %', v_key using errcode = '22023';
      end if;
    end loop;
    if jsonb_typeof(v_page -> 'path') is distinct from 'string'
       or jsonb_typeof(v_page -> 'title') is distinct from 'string'
       or jsonb_typeof(v_page -> 'rendered_html') is distinct from 'string'
       or not (v_page ? 'sections') or jsonb_typeof(v_page -> 'sections') = 'null'
       or (v_page ? 'meta' and jsonb_typeof(v_page -> 'meta') is distinct from 'object') then
      raise exception 'promote_site: a page is missing a required key or has a wrong type' using errcode = '22023';
    end if;
    if left(v_page ->> 'path', 1) <> '/' or length(v_page ->> 'rendered_html') = 0 then
      raise exception 'promote_site: a page path starts with / and its rendered_html is not empty' using errcode = '22023';
    end if;
  end loop;

  -- 1. The tenant.
  select t.id into v_tenant from tenants t where t.slug = p_slug;
  if not found then
    raise exception 'promote_site: no tenant has that slug' using errcode = 'NL404';
  end if;

  -- 2 and 3. The compare and set, under a row lock on what is served. A
  -- second promote for the tenant waits here; when the first commits, its
  -- re-check finds the row no longer ready and it is refused as stale.
  select array_agg(s.id) into v_ready
    from (select id from sites where tenant_id = v_tenant and status = 'ready' for update) s;
  if v_ready is null or array_length(v_ready, 1) <> 1 or v_ready[1] <> p_replaces then
    raise exception 'promote_site: the replaced site is not the tenant''s current ready site' using errcode = 'NL409';
  end if;

  -- 4. The old row first, so the index never holds two ready rows.
  update sites set status = 'superseded' where id = p_replaces and tenant_id = v_tenant;

  -- 5. The new row, ready, at the next version.
  loop
    v_attempt := v_attempt + 1;
    select coalesce(max(version), 0) + 1 into v_version from sites where tenant_id = v_tenant;
    begin
      insert into sites (tenant_id, version, status, plan_json, theme, channel, gen_cost_usd, gen_ms, started_at, finished_at, qa_report)
      values (
        v_tenant,
        v_version,
        'ready',
        p_site -> 'plan_json',
        coalesce(p_site -> 'theme', '{}'::jsonb),
        p_site ->> 'channel',
        (p_site ->> 'gen_cost_usd')::numeric,
        (p_site ->> 'gen_ms')::int,
        (p_site ->> 'started_at')::timestamptz,
        (p_site ->> 'finished_at')::timestamptz,
        p_site -> 'qa_report'
      )
      returning id into v_new;
      exit;
    exception when unique_violation then
      -- Only the (tenant_id, version) key can race here (a concurrent
      -- beginGeneration took the number); the ready index is held by the
      -- lock above. Take the next number.
      if v_attempt >= 3 then
        raise;
      end if;
    end;
  end loop;

  -- 6. The pages.
  insert into site_pages (site_id, path, title, meta, sections, rendered_html)
  select v_new,
         p ->> 'path',
         p ->> 'title',
         coalesce(p -> 'meta', '{}'::jsonb),
         p -> 'sections',
         p ->> 'rendered_html'
    from jsonb_array_elements(p_pages) as p;

  -- 7.
  return v_new;
end;
$$;

revoke all on function public.promote_site(text, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.promote_site(text, uuid, jsonb, jsonb) to service_role;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one function and its privileges. No row is touched by applying
-- or reversing, and a site row a promote wrote stays as written. Reversal,
-- by hand, at any time (the application's promote then reports not wired in
-- postgres mode, and nothing served changes):
--
--   drop function if exists public.promote_site(text, uuid, jsonb, jsonb);
