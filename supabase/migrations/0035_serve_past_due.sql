-- 0035: a site stays up while Stripe retries a failed payment (issue #52).
-- NOT APPLIED. Brendan approves it on the PR, and it is applied by hand after
-- a BEGIN ... ROLLBACK dry run, like 0032 and 0034. Until it is applied, the
-- two serving functions keep 0027's and 0032's bodies and a past_due site
-- stops serving on the first failed charge.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY THIS EXISTS. Brendan decided on 2026-10-18 at 11:29 PM ET that on a
-- failed payment Stripe retries for about two weeks and the site stays up
-- until the subscription cancels. The account page already tells the owner
-- "Nothing on your site changes while we retry", and Terms section 9 says the
-- site stays up while Stripe tries again. Both serving functions answered
-- only for subscriptions.state = 'active', so a past_due site went dark at
-- once. When the last retry fails, Stripe cancels the subscription, the
-- webhook moves the record to 'canceled' and unpublishes the tenant, and
-- both functions stop answering.
--
-- WHAT CHANGES. In resolve_published_tenant (0032) and resolve_custom_domain
-- (0027), `s.state = 'active'` becomes `s.state in ('active', 'past_due')`.
-- Nothing else in either function changes: the same tenant status, the same
-- published_at test, the same mode tests (0032 a known mode, 0027 live is
-- true), the same return values, the same security definer and search_path.
-- `create or replace` keeps each function's grants, and the postcondition
-- refuses the transaction unless anon and authenticated still hold no
-- execute and service_role still does.
--
-- MIRROR RELATIONSHIP. The TypeScript reading of the same rule, for the
-- owner's account page and the fake used in tests, is `servesPlanState` in
-- src/app/_lib/publish/publish.ts. serve-past-due-migration.test.ts checks
-- this file against both earlier bodies and against that function.
--
-- DOWN (by hand, restores 0027 and 0032 exactly):
--   create or replace function resolve_published_tenant(p_slug text) returns text
--   language sql stable security definer set search_path = public as $$
--     select case when s.live then 'live' else 'test' end
--     from tenants t join subscriptions s on s.tenant_id = t.id
--     where t.slug = lower(p_slug) and t.status = 'live' and t.published_at is not null
--       and s.state = 'active' and s.live is not null
--     limit 1
--   $$;
--   create or replace function resolve_custom_domain(p_domain text) returns text
--   language sql stable security definer set search_path = public as $$
--     select t.slug
--     from tenant_domains d join tenants t on t.id = d.tenant_id join subscriptions s on s.tenant_id = t.id
--     where d.domain = lower(p_domain) and d.status = 'verified' and t.status = 'live'
--       and t.published_at is not null and s.state = 'active' and s.live is true
--     limit 1
--   $$;

-- ---------------------------------------------------------------- the rules

create or replace function resolve_published_tenant(p_slug text) returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when s.live then 'live' else 'test' end
  from tenants t
  join subscriptions s on s.tenant_id = t.id
  where t.slug = lower(p_slug)
    and t.status = 'live'
    and t.published_at is not null
    and s.state in ('active', 'past_due')
    and s.live is not null
  limit 1
$$;

create or replace function resolve_custom_domain(p_domain text) returns text
language sql
stable
security definer
set search_path = public
as $$
  select t.slug
  from tenant_domains d
  join tenants t on t.id = d.tenant_id
  join subscriptions s on s.tenant_id = t.id
  where d.domain = lower(p_domain)
    and d.status = 'verified'
    and t.status = 'live'
    and t.published_at is not null
    and s.state in ('active', 'past_due')
    and s.live is true
  limit 1
$$;

-- ------------------------------------------------------------ postcondition

do $$
declare
  f text;
  r text;
begin
  foreach f in array array['resolve_published_tenant(text)', 'resolve_custom_domain(text)'] loop
    if to_regprocedure('public.' || f) is null then
      raise exception '0035: public.% is missing', f;
    end if;
    if not has_function_privilege('service_role', 'public.' || f, 'EXECUTE') then
      raise exception '0035: service_role cannot execute public.%', f;
    end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_function_privilege(r, 'public.' || f, 'EXECUTE') then
        raise exception '0035: % can execute public.%', r, f;
      end if;
    end loop;
  end loop;
end
$$;
