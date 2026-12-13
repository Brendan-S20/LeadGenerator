-- 0077: which plan a tenant held from when (issue #62).
--
-- NOT APPLIED. Brendan applies migrations by hand after approval. One plain
-- file: no BEGIN or COMMIT, nothing CONCURRENTLY.
--
-- One row per plan held: the first checkout and each change after it. The
-- period close (src/app/_lib/sms/period-close.ts) prorates each part of a
-- billing period by these rows. Nothing writes or reads the table yet.
--
-- ACCESS: RLS on with no policy. service_role may select and insert. No
-- public, anon or authenticated access. Rows are never edited.
--
-- DOWN (by hand):
--   drop table public.subscription_plan_changes;

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0077: tenants not found';
  end if;
  if to_regclass('public.subscription_plan_changes') is not null then
    raise exception '0077: subscription_plan_changes already exists';
  end if;
end $$;

create table public.subscription_plan_changes (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  tier          text not null check (tier in ('foundation', 'growth', 'command')),
  effective_at  timestamptz not null,
  created_at    timestamptz not null default now(),
  constraint subscription_plan_changes_once unique (tenant_id, effective_at)
);

comment on table public.subscription_plan_changes is
  'Issue #62: the plan a tenant held from effective_at. Read to prorate a billing period.';

alter table public.subscription_plan_changes enable row level security;
revoke all on table public.subscription_plan_changes from public, anon, authenticated, service_role;
grant select, insert on table public.subscription_plan_changes to service_role;
