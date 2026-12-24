-- 0084: the plan each running subscription holds when plan recording starts
-- (issue #62).
--
-- NOT APPLIED. Brendan applies migrations by hand after approval, after 0077
-- and in the same sitting as turning PLAN_CHANGE_RECORD_LIVE on. One plain
-- file: no BEGIN or COMMIT, nothing CONCURRENTLY.
--
-- A plan bought before recording has no row, so its periods could never be
-- counted. This writes the plan held now, dated now: what was held earlier is
-- not guessed, so the first counted period is the first to start afterwards.
-- A tenant with any row already is left alone, so a second apply adds nothing.
--
-- DOWN: none needed. The rows go with 0077's `drop table`.

do $$
begin
  if to_regclass('public.subscription_plan_changes') is null then
    raise exception '0084: subscription_plan_changes not found, apply 0077 first';
  end if;
end $$;

insert into public.subscription_plan_changes (tenant_id, tier, effective_at)
select s.tenant_id, s.tier, now()
from public.subscriptions s
where s.state in ('active', 'past_due')
  and s.tier is not null
  and not exists (select 1 from public.subscription_plan_changes c where c.tenant_id = s.tenant_id);
