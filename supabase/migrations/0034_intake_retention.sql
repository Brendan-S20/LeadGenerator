-- 0034: let the daily purge delete old requests (issue #39).
-- APPLIED to elbcbgvlkhavoebnepes 2026-10-18 at 12:24 AM ET, version
-- 20261018042408 (name 0034_intake_retention), after a BEGIN ... ROLLBACK
-- dry run, before the cron that uses it deployed. Approved by Brendan
-- 2026-10-17 at 9:00 PM ET (issue #39, "Approve All"). Without the grant,
-- /api/cron/intake-purge refuses to start, deletes nothing and alerts ops.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY THIS EXISTS. Privacy (docs/legal/privacy.md, "How long we keep it")
-- says a home page waitlist request and a start form request are kept 180
-- days from when they are sent, unless the sender becomes a customer. The
-- purge (src/app/_lib/intake/retention.ts, through Db.interest and
-- Db.tradeIntake purgeSubmittedBefore) deletes the rest. 0007 and 0028 gave
-- service_role only SELECT and INSERT on these two tables, so it cannot
-- delete without this grant.
--
-- ACCESS. DELETE to service_role, and to no one else. Nothing else changes:
-- RLS stays on with no policy (the 0007 posture) and anon and authenticated
-- hold nothing. The postcondition refuses the transaction if any of that is
-- not true afterwards.
--
-- DEFAULT PRIVILEGES. 0007 and 0028 revoked from public, anon and
-- authenticated only, so Supabase's default privileges may already have
-- given service_role DELETE on the live tables. This grant makes it explicit
-- and checked either way; it does not touch any other privilege.

-- ------------------------------------------------------------------- grants

grant delete on table interest_submissions to service_role;
grant delete on table trade_intake_requests to service_role;

-- ------------------------------------------------------------ postcondition

do $$
declare
  t text;
  rel regclass;
  r text;
begin
  foreach t in array array['interest_submissions', 'trade_intake_requests'] loop
    rel := to_regclass('public.' || t);
    if rel is null then
      raise exception '0034: public.% does not exist', t;
    end if;
    if not (select relrowsecurity from pg_class where oid = rel) then
      raise exception '0034: RLS is off on public.%', t;
    end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then
      raise exception '0034: public.% carries a policy', t;
    end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, rel, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
         or has_any_column_privilege(r, rel, 'SELECT, INSERT, UPDATE, REFERENCES') then
        raise exception '0034: % holds a privilege on public.%', r, t;
      end if;
    end loop;
    foreach r in array array['SELECT', 'INSERT', 'DELETE'] loop
      if not has_table_privilege('service_role', rel, r) then
        raise exception '0034: service_role lacks % on public.%', r, t;
      end if;
    end loop;
  end loop;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Grants only, no table or row is touched. Reversal, by hand, takes the
-- purge back to refusing (it alerts ops daily until the grant is back):
--
--   revoke delete on table trade_intake_requests from service_role;
--   revoke delete on table interest_submissions from service_role;
