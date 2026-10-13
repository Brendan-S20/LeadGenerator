-- 0027: tenant_domains, the owner's own domain, and resolve_custom_domain,
-- the one rule that decides whether a custom domain serves (ADR-0030).
-- NOT APPLIED by the author. Brendan reviews the PR first; the queen applies
-- migrations after the scratch-Postgres suite.
--
-- One row per tenant at most. `domain` is the apex form the app stores
-- (src/lib/domains/host.ts): lowercase ASCII or punycode, no port, no
-- trailing dot, no www. `status` mirrors what Vercel last reported:
--   pending        attached at Vercel, no DNS check yet
--   verifying      Vercel wants a TXT record before it will serve
--   misconfigured  verified, but the A or CNAME record is not ours yet
--   verified       verified and configured; the only status that serves
-- `records` holds the DNS records Vercel told us to show the owner.
-- tenant_domain_events is append-only: every attach, check and remove.
--
-- resolve_custom_domain(p_domain) returns a slug only when ALL of these hold:
-- the domain row is verified, tenants.status = 'live', tenants.published_at
-- is set, and the tenant's subscription is state 'active' with live = true.
-- Anything else returns null. The middleware treats null and every error as
-- the plain 404.
--
-- Access: RLS on, tenant policy on owns_tenant like 0001. No public, anon or
-- authenticated access. service_role gets only what the app uses.
--
-- Precondition: tenants, subscriptions and owns_tenant exist; no
-- tenant_domains table yet; tenants.custom_domain is null on every row
--   select count(*) from tenants where custom_domain is not null;  -- expect 0
--
-- Reverse, by hand, after the app code is reverted:
--   drop function if exists resolve_custom_domain(text);
--   drop table if exists tenant_domain_events;
--   drop table if exists tenant_domains;
--   drop function if exists tenant_domains_guard();

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.subscriptions') is null then
    raise exception '0027: tenants or subscriptions not found';
  end if;
  if to_regclass('public.tenant_domains') is not null then
    raise exception '0027: tenant_domains already exists';
  end if;
  if exists (select 1 from tenants where custom_domain is not null) then
    raise exception '0027: tenants.custom_domain is set on some row; reconcile first';
  end if;
end $$;

create table tenant_domains (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null unique references tenants(id) on delete cascade,
  domain           text not null,
  status           text not null default 'pending'
                     constraint tenant_domains_status_check
                     check (status in ('pending','verifying','misconfigured','verified')),
  records          jsonb not null default '[]'::jsonb
                     check (jsonb_typeof(records) = 'array'),
  last_checked_at  timestamptz,
  verified_at      timestamptz,
  created_at       timestamptz not null default now(),
  constraint tenant_domains_domain_shape check (
    domain = lower(domain)
    and length(domain) between 3 and 253
    and domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*$'
    and domain !~ '^www\.'
  ),
  -- Our own domains are never a tenant's. Kept in step with ownDomains() in
  -- src/lib/domains/host.ts.
  constraint tenant_domains_not_ours check (
    domain not in ('customerready.app','vercel.app','localhost')
    and domain !~ '\.(customerready\.app|vercel\.app|localhost)$'
  )
);

create unique index tenant_domains_domain_key on tenant_domains (domain);

comment on table tenant_domains is
  'The owner''s own domain. Only status verified can serve, and only through resolve_custom_domain (ADR-0030).';

create table tenant_domain_events (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references tenants(id) on delete cascade,
  domain      text not null,
  action      text not null check (action in ('attach','check','remove','operator_remove')),
  actor       text not null check (length(btrim(actor)) between 1 and 128),
  result      text not null check (length(btrim(result)) between 1 and 64),
  at          timestamptz not null default now()
);

create index tenant_domain_events_tenant_idx on tenant_domain_events (tenant_id, at desc);

create function tenant_domains_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_table_name = 'tenant_domain_events' then
    raise exception '0027: tenant_domain_events is append-only' using errcode = 'check_violation';
  end if;
  if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id
     or new.domain is distinct from old.domain or new.created_at is distinct from old.created_at then
    raise exception '0027: tenant_domains identity columns are immutable' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger tenant_domains_guard_update before update on tenant_domains
  for each row execute function tenant_domains_guard();
create trigger tenant_domain_events_guard before update or delete on tenant_domain_events
  for each row execute function tenant_domains_guard();

alter table tenant_domains enable row level security;
alter table tenant_domain_events enable row level security;

create policy tenant_domains_tenant_scoped on tenant_domains
  for all using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy tenant_domain_events_tenant_scoped on tenant_domain_events
  for select using (owns_tenant(tenant_id));

revoke all on table tenant_domains from public, anon, authenticated, service_role;
revoke all on table tenant_domain_events from public, anon, authenticated, service_role;
grant select, insert, delete on table tenant_domains to service_role;
grant update (status, records, last_checked_at, verified_at) on table tenant_domains to service_role;
grant select, insert on table tenant_domain_events to service_role;

create function resolve_custom_domain(p_domain text) returns text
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
    and s.state = 'active'
    and s.live is true
  limit 1
$$;

revoke all on function resolve_custom_domain(text) from public, anon, authenticated;
grant execute on function resolve_custom_domain(text) to service_role;
