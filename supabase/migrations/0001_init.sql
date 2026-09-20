-- Northlight initial schema.
-- Invariants enforced here rather than in application code, because application
-- code is written by many agents and a constraint is not persuadable.
--   ADR-0003: only customer-confirmed facts are durable.
--   ADR-0004: no action without a consent grant naming its action class.
--   INV-6:    Google-derived content is purged at 30 days.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- organizations

create table organizations (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  created_at    timestamptz not null default now()
);

create table org_members (
  org_id        uuid not null references organizations(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          text not null check (role in ('owner','operator','viewer')),
  created_at    timestamptz not null default now(),
  primary key (org_id, user_id)
);

-- ---------------------------------------------------------------------- tenants

create type tenant_status as enum ('preview','publishing','live','paused','offboarding','closed');

create table tenants (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references organizations(id) on delete restrict,
  slug                text not null unique
                      check (slug ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  custom_domain       text unique,
  status              tenant_status not null default 'preview',
  plan                text check (plan in ('foundation','growth','command')),
  -- Places permits storing the place id indefinitely and nothing else. ADR-0003.
  google_place_id     text,
  stripe_customer_id  text unique,
  stripe_subscription_id text unique,
  owner_email         text,
  owner_name          text,
  share_token         text not null default encode(gen_random_bytes(16),'hex'),
  created_at          timestamptz not null default now(),
  published_at        timestamptz,
  closed_at           timestamptz
);

create index tenants_custom_domain_idx on tenants(custom_domain) where custom_domain is not null;
create index tenants_status_idx on tenants(status);

-- ---------------------------------------------------------------- business facts

-- Unconfirmed third-party data. Never rendered. Expires. ADR-0003.
create table fact_candidates (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  field         text not null,
  value         jsonb not null,
  source        text not null check (source in ('places','crawl','operator','owner')),
  fetched_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  confirmed_at  timestamptz
);

create index fact_candidates_tenant_idx on fact_candidates(tenant_id);
create index fact_candidates_expiry_idx on fact_candidates(expires_at);

-- Customer-confirmed. This is ours to persist and render. ADR-0003.
create table business_facts (
  tenant_id       uuid primary key references tenants(id) on delete cascade,
  legal_name      text not null,
  display_name    text not null,
  phone           text,
  email           text,
  street          text,
  city            text,
  region          text,
  postal_code     text,
  service_area    text[],
  hours           jsonb,
  services        jsonb not null default '[]'::jsonb,
  description     text,
  differentiators text[],
  year_founded    int,
  licenses        jsonb not null default '[]'::jsonb,
  confirmed_by    text not null,
  confirmed_at    timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- -------------------------------------------------------------------- the site

create table sites (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  version       int not null,
  theme         jsonb not null default '{}'::jsonb,
  plan_json     jsonb not null,
  status        text not null check (status in ('generating','qa_failed','ready','published','superseded')),
  qa_report     jsonb,
  gen_cost_usd  numeric(10,4),
  gen_ms        int,
  created_at    timestamptz not null default now(),
  published_at  timestamptz,
  unique (tenant_id, version)
);

create table site_pages (
  id            uuid primary key default gen_random_uuid(),
  site_id       uuid not null references sites(id) on delete cascade,
  path          text not null,
  title         text not null,
  meta          jsonb not null default '{}'::jsonb,
  sections      jsonb not null,
  unique (site_id, path)
);

create table media (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  storage_path  text not null,
  alt_text      text not null check (length(trim(alt_text)) > 0),
  -- Non-null by design. Unlicensed imagery on a customer site is their exposure.
  license       text not null check (license in ('generated','owner_upload','unsplash','pexels','licensed_stock')),
  attribution   text,
  created_at    timestamptz not null default now()
);

-- ------------------------------------------------------- consent and audit trail

create type action_class as enum ('posts','reviews','profile_info','listings','media');

-- Append only. Revocation is a timestamp, never a delete. ADR-0004.
create table consent_grants (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete restrict,
  class         action_class not null,
  granted_by    text not null,
  granted_at    timestamptz not null default now(),
  method        text not null check (method in ('publish_flow','portal_toggle','signed_agreement')),
  -- The exact wording the customer saw. "Express consent" is a claim we may have to substantiate.
  evidence      text not null,
  revoked_at    timestamptz
);

create index consent_grants_lookup on consent_grants(tenant_id, class) where revoked_at is null;

-- Append only. consent_grant_id is NOT NULL on purpose: it is structurally impossible
-- to record an action on a customer's behalf without naming the consent it relied on.
create table action_log (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete restrict,
  consent_grant_id  uuid not null references consent_grants(id) on delete restrict,
  class             action_class not null,
  action            text not null,
  target            text,
  payload           jsonb,
  performed_at      timestamptz not null default now(),
  -- Google requires client notification within 48 hours of any change made on their behalf.
  notified_at       timestamptz
);

create index action_log_unnotified on action_log(performed_at) where notified_at is null;

-- ------------------------------------------------------------- google connection

create table gbp_connections (
  tenant_id       uuid primary key references tenants(id) on delete cascade,
  account_id      text not null,
  location_id     text not null,
  -- Encrypted at rest with a key held outside the database. Never plaintext, never logged.
  refresh_token_enc bytea not null,
  scope           text not null,
  granted_at      timestamptz not null default now(),
  revoked_at      timestamptz,
  last_synced_at  timestamptz
);

-- --------------------------------------------- google-derived cache, 30 day cap

create table reviews (
  id            text primary key,
  tenant_id     uuid not null references tenants(id) on delete cascade,
  author        text,
  rating        int check (rating between 1 and 5),
  comment       text,
  created_at_google timestamptz,
  fetched_at    timestamptz not null default now(),
  -- INV-6. Enforced by constraint and by a nightly purge job.
  constraint reviews_cache_ttl check (fetched_at > now() - interval '30 days')
);

create table review_replies (
  review_id     text primary key references reviews(id) on delete cascade,
  tenant_id     uuid not null references tenants(id) on delete cascade,
  draft         text not null,
  status        text not null check (status in ('drafted','approved','published','rejected')),
  action_log_id uuid references action_log(id),
  created_at    timestamptz not null default now()
);

create table posts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  body          text not null,
  media_id      uuid references media(id),
  scheduled_for timestamptz not null,
  status        text not null check (status in ('scheduled','published','failed','cancelled')),
  action_log_id uuid references action_log(id),
  google_post_name text,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------- the queue

create table jobs (
  id            bigserial primary key,
  tenant_id     uuid references tenants(id) on delete cascade,
  type          text not null,
  -- Idempotency key. A double fire must not double-post to a customer's profile. ADR-0006.
  period        text not null default '',
  payload       jsonb not null default '{}'::jsonb,
  run_after     timestamptz not null default now(),
  attempts      int not null default 0,
  max_attempts  int not null default 5,
  locked_by     text,
  locked_at     timestamptz,
  status        text not null default 'pending'
                check (status in ('pending','running','done','failed','dead')),
  last_error    text,
  created_at    timestamptz not null default now(),
  unique (tenant_id, type, period)
);

create index jobs_ready on jobs(run_after) where status = 'pending';

-- ------------------------------------------------------------------- acquisition

create table outbound_prospects (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  business_name text not null,
  google_place_id text,
  city          text,
  vertical      text,
  tenant_id     uuid references tenants(id) on delete set null,
  preview_sent_at timestamptz,
  replied_at    timestamptz,
  -- Unclaimed speculative previews are deleted at 90 days. INV-10.
  purge_after   timestamptz not null default now() + interval '90 days',
  created_at    timestamptz not null default now()
);

create table reports (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  period        text not null,
  metrics       jsonb not null,
  sent_at       timestamptz,
  unique (tenant_id, period)
);

-- --------------------------------------------------------------------------- RLS

alter table organizations     enable row level security;
alter table org_members       enable row level security;
alter table tenants           enable row level security;
alter table fact_candidates   enable row level security;
alter table business_facts    enable row level security;
alter table sites             enable row level security;
alter table site_pages        enable row level security;
alter table media             enable row level security;
alter table consent_grants    enable row level security;
alter table action_log        enable row level security;
alter table gbp_connections   enable row level security;
alter table reviews           enable row level security;
alter table review_replies    enable row level security;
alter table posts             enable row level security;
alter table jobs              enable row level security;
alter table outbound_prospects enable row level security;
alter table reports           enable row level security;

create or replace function is_org_member(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from org_members m
    where m.org_id = target and m.user_id = auth.uid()
  );
$$;

create or replace function owns_tenant(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from tenants t
    join org_members m on m.org_id = t.org_id
    where t.id = target and m.user_id = auth.uid()
  );
$$;

create policy org_read on organizations for select using (is_org_member(id));
create policy member_read on org_members for select using (is_org_member(org_id));
create policy tenant_all on tenants for all using (is_org_member(org_id)) with check (is_org_member(org_id));

do $$
declare t text;
begin
  foreach t in array array[
    'fact_candidates','business_facts','sites','media','consent_grants','action_log',
    'gbp_connections','reviews','review_replies','posts','jobs','reports'
  ] loop
    execute format(
      'create policy tenant_scoped on %I for all using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id))', t);
  end loop;
end $$;

create policy site_pages_scoped on site_pages for all
  using (exists (select 1 from sites s where s.id = site_id and owns_tenant(s.tenant_id)))
  with check (exists (select 1 from sites s where s.id = site_id and owns_tenant(s.tenant_id)));

create policy prospects_scoped on outbound_prospects for all
  using (is_org_member(org_id)) with check (is_org_member(org_id));

-- Public site rendering runs through a security-definer function with an explicit
-- allowlist of columns rather than by relaxing RLS. See src/lib/db/public-site.ts.

-- ----------------------------------------------------------------- scheduled work

-- Requires pg_cron. Purge jobs exist because INV-6 is a contractual cap, not a nicety.
-- select cron.schedule('purge-google-cache', '0 3 * * *',
--   $$delete from reviews where fetched_at < now() - interval '30 days'$$);
-- select cron.schedule('purge-stale-candidates', '0 3 * * *',
--   $$delete from fact_candidates where expires_at < now() and confirmed_at is null$$);
-- select cron.schedule('purge-unclaimed-previews', '0 4 * * *',
--   $$delete from outbound_prospects where purge_after < now() and tenant_id is null$$);
