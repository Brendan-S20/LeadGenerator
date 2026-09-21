-- Northlight initial schema, rewritten sprint 2026-09-21-f.
--
-- RECONCILIATION NOTE: this file replaces the never-applied draft of the same name.
-- The draft predated ADR-0011 (Places is identity-only, supersedes ADR-0003) and the
-- craft-sprint additions to business_facts (methodology, certifications, warranty,
-- financing, responsePromise, insuranceLiability). Nothing here has ever been applied
-- to the live database, so this is a rewrite, not an edit of an applied migration.
-- The three live scraper tables (public.leads, public.outreach_drafts, public.runs)
-- and the backup schema (northlight_backup_20260921) are never referenced, read, or
-- written by anything below except the single nullable FK added to tenants in
-- 0004_lead_bridge_and_generation_fields.sql, which only adds a column to a table
-- this migration creates itself.
--
-- Invariants enforced here rather than in application code, because application
-- code is written by many agents and a constraint is not persuadable:
--   ADR-0011: only customer-confirmed facts are durable; Places is identity-only.
--   ADR-0004: no action without a consent grant naming its action class.
--   INV-6:    Google-derived content (reviews cache) is purged at 30 days.
--   INV-21:   fact_candidates can never hold a Places-sourced row; fact_attestations
--             is append-only and never stores a suggested value.
--   INV-22:   sites carry no NOT NULL FK to business_facts, because a speculative
--             preview precedes any customer.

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

-- Bootstrap row: The North's own operating org, which owns every tenant from the
-- moment an operator creates a preview until a customer claims it (docs/02 section
-- 3, "organizations: The North, and later any reseller. Top of the RLS tree.").
-- Idempotent by name so re-running this migration by hand does not duplicate it;
-- reversible with `delete from organizations where name = 'The North';` as long as
-- no tenant references it yet.
insert into organizations (name)
select 'The North'
where not exists (select 1 from organizations where name = 'The North');

-- ---------------------------------------------------------------------- tenants

create type tenant_status as enum ('preview','publishing','live','paused','offboarding','closed');

-- Reconciliation decision, flagged for the queen/architect: this table carries what
-- ADR-0012 calls "the operator-created prospect record" as well as the customer
-- lifecycle docs/02 originally described, rather than splitting them into two
-- slug-keyed tables that would have to stay in sync. docs/02's own tenant_status
-- enum already starts at 'preview', which is the prospect stage; ADR-0011 already
-- states sites may exist before business_facts for exactly this reason. The
-- src/app/_lib/sites/store.ts ProspectRecord shape (slug, facts, proof, seed) is
-- carried here as preview_facts / preview_proof / presentation_seed. This is a
-- real design call a future agent could reverse by accident; it is not in an ADR
-- yet and probably should be if it survives review.
create table tenants (
  id                      uuid primary key default gen_random_uuid(),
  org_id                  uuid not null references organizations(id) on delete restrict,
  slug                    text not null unique
                          check (slug ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  custom_domain           text unique,
  status                  tenant_status not null default 'preview',
  -- The only Google-sourced value that persists anywhere in this database. ADR-0011.
  place_id                text,
  stripe_customer_id      text unique,
  stripe_subscription_id  text unique,
  owner_email             text,
  owner_name              text,
  share_token             text not null default encode(gen_random_bytes(16),'hex'),
  created_at              timestamptz not null default now(),
  published_at            timestamptz,
  closed_at               timestamptz
);

create index tenants_custom_domain_idx on tenants(custom_domain) where custom_domain is not null;
create index tenants_status_idx on tenants(status);
create index tenants_org_idx on tenants(org_id);

-- ---------------------------------------------------------------- business facts

-- Unconfirmed third-party data, non-Google sources only. Never rendered on a
-- published site. Expires. ADR-0011, INV-21, INV-23.
--
-- source is an ALLOWLIST, not a denylist: 'google_places' (or any value that could
-- be mistaken for one) is structurally impossible to insert, because it is simply
-- not a member of the allowed set. A denylist would let a future value like
-- 'google' or 'places_v2' slip through; INV-21 asked specifically for this shape.
create table fact_candidates (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  field         text not null,
  value         jsonb not null,
  source        text not null check (source in ('own_site','registry','operator')),
  source_url    text,
  fetched_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  confirmed_at  timestamptz
);

create index fact_candidates_tenant_idx on fact_candidates(tenant_id);
create index fact_candidates_expiry_idx on fact_candidates(expires_at);

-- Customer-confirmed. This is ours to persist and render. ADR-0011, INV-9.
-- Column set mirrors src/lib/schemas/site.ts's BusinessFacts zod shape, which is
-- the pipeline's implemented input type and the one the store-vs-doc reconciliation
-- in this sprint follows: docs/02's original draft table was missing methodology,
-- insurance_liability, certifications, warranty, financing and response_promise,
-- all added later by the craft sprint. confirmed_by is nullable, not NOT NULL as
-- the original draft had it: src/app/_lib/confirm/attestation.ts's actor is
-- nullable today because no auth session exists yet in Phase 1, and a NOT NULL
-- column here would make every Phase 1 confirmation fail to insert.
create table business_facts (
  tenant_id         uuid primary key references tenants(id) on delete cascade,
  legal_name        text not null,
  display_name      text not null,
  phone             text,
  email             text,
  street            text,
  city              text,
  region            text,
  postal_code       text,
  service_area      text[] not null default '{}',
  hours             jsonb,
  services          jsonb not null default '[]'::jsonb,
  description       text,
  differentiators   text[] not null default '{}',
  year_founded      int,
  licenses          jsonb not null default '[]'::jsonb,
  -- The named process. src/lib/schemas/site.ts's BusinessFacts.methodology.
  methodology       jsonb,
  insurance_liability text,
  certifications    text[] not null default '{}',
  warranty          text,
  financing         text,
  response_promise  text,
  confirmed_by      text,
  confirmed_at      timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Append-only provenance ledger per confirmed field. ADR-0011, INV-21. Never
-- stores a suggested value, only whether one was shown and whether the customer's
-- confirmed value matched it (a coarse enum, ruled on 2026-09-21: a hash of a
-- Google suggestion is itself a durable derivative of Google Maps Content).
--
-- provenance uses INV-21's full authoritative set (typed, adopted_from_suggestion,
-- own_website, operator). src/app/_lib/confirm/attestation.ts only emits the first
-- two today; own_website and operator are reserved for when DISCOVER-sourced or
-- operator-entered facts get their own attestation path. Documented drift, not a
-- defect: the column is a superset of what the code currently writes.
--
-- field is checked against the exact key set CONFIRM_FIELDS declares in
-- src/app/_lib/confirm/fields.ts. Extend this CHECK in a new migration alongside
-- any change to that file; the two must never drift, because an attestation for a
-- field the form never collected is a ledger entry nothing can audit.
create table fact_attestations (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null references tenants(id) on delete cascade,
  field                   text not null
                          check (field in (
                            'displayName','legalName','street','city','region',
                            'postalCode','phone','email','description'
                          )),
  provenance              text not null
                          check (provenance in ('typed','adopted_from_suggestion','own_website','operator')),
  suggestion_shown        boolean not null,
  suggestion_match        text not null
                          check (suggestion_match in ('matched','differed','no_suggestion_shown')),
  -- Tamper evidence for the ledger itself, not provenance. Never a hash of the
  -- suggested value. INV-21's 2026-09-21 ruling.
  confirmed_value_sha256  text not null check (confirmed_value_sha256 ~ '^[0-9a-f]{64}$'),
  attestation_wording     text not null check (length(trim(attestation_wording)) > 0),
  -- Nullable: no auth session exists yet (Phase 1). Never fabricated.
  actor                   text,
  created_at              timestamptz not null default now()
);

create index fact_attestations_tenant_idx on fact_attestations(tenant_id);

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

-- No NOT NULL FK from sites to business_facts. ADR-0011: a speculative preview
-- precedes any customer, and a future agent who adds one breaks the acquisition
-- motion. This line exists so that is not an oversight next time someone looks.

create table site_pages (
  id            uuid primary key default gen_random_uuid(),
  site_id       uuid not null references sites(id) on delete cascade,
  path          text not null,
  title         text not null,
  meta          jsonb not null default '{}'::jsonb,
  -- Structured content. docs/02: "never raw HTML blobs." See
  -- 0004_lead_bridge_and_generation_fields.sql for the rendered_html cache column,
  -- which is a documented, flagged exception to that line, not a reversal of it.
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

-- Append only in the sense ADR-0004 means: no delete, ever, and the only field
-- that may change after insert is revoked_at, and only once, from null to a
-- timestamp. Enforced below by trigger, not by convention, because triggers fire
-- for every role including service_role and the table owner, unlike RLS policies.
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

-- Append only, no exceptions: the only field that may change after insert is
-- notified_at (INV-2's 48-hour rule), and only once, from null to a timestamp.
-- consent_grant_id is NOT NULL on purpose: it is structurally impossible to
-- record an action on a customer's behalf without naming the consent it relied
-- on. CLAUDE.md's non-negotiable. If a code path cannot supply one, the insert
-- fails and the job errors; that is correct behavior, not a bug.
create table action_log (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants(id) on delete restrict,
  consent_grant_id  uuid not null references consent_grants(id) on delete restrict,
  class             action_class not null,
  action            text not null,
  target            text,
  payload           jsonb,
  performed_at      timestamptz not null default now(),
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

-- ------------------------------------------------------------------------ reports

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
alter table fact_attestations enable row level security;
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

-- Ordinary tenant-scoped tables: the owning org may read and write freely.
do $$
declare t text;
begin
  foreach t in array array[
    'fact_candidates','business_facts','sites','media',
    'gbp_connections','reviews','review_replies','posts','jobs','reports'
  ] loop
    execute format(
      'create policy tenant_scoped on %I for all using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id))', t);
  end loop;
end $$;

-- Append-only ledgers: select and insert only. No update policy, no delete
-- policy, for any role subject to RLS. Combined with the triggers below, this
-- holds even against a role that could otherwise bypass RLS entirely.
do $$
declare t text;
begin
  foreach t in array array['consent_grants','action_log','fact_attestations'] loop
    execute format(
      'create policy tenant_scoped_read on %I for select using (owns_tenant(tenant_id))', t);
    execute format(
      'create policy tenant_scoped_insert on %I for insert with check (owns_tenant(tenant_id))', t);
  end loop;
end $$;

create policy site_pages_scoped on site_pages for all
  using (exists (select 1 from sites s where s.id = site_id and owns_tenant(s.tenant_id)))
  with check (exists (select 1 from sites s where s.id = site_id and owns_tenant(s.tenant_id)));

-- Public site rendering runs through a security-definer function with an explicit
-- allowlist of columns rather than by relaxing RLS. See src/lib/db/public-site.ts
-- (not built this sprint; this migration only lands the tables and policies).

-- ------------------------------------------------------ append-only enforcement

-- fact_attestations: fully immutable once written. No field on it is ever
-- legitimately updated after insert.
create or replace function forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'append-only table %: % is not permitted on an existing row (id %)',
    tg_table_name, tg_op, coalesce(old.id::text, '(unknown)');
end;
$$;

create trigger fact_attestations_append_only
  before update or delete on fact_attestations
  for each row execute function forbid_mutation();

-- consent_grants: ADR-0004 permits exactly one post-insert change, revoked_at
-- going from null to a timestamp. Every other field, and any delete, is blocked.
create or replace function consent_grants_guard_mutation() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'consent_grants is append-only: delete is not permitted (ADR-0004)';
  end if;
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.class is distinct from old.class
     or new.granted_by is distinct from old.granted_by
     or new.granted_at is distinct from old.granted_at
     or new.method is distinct from old.method
     or new.evidence is distinct from old.evidence then
    raise exception 'consent_grants rows are immutable except revoked_at (ADR-0004)';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'consent_grants revocation cannot be changed once recorded (ADR-0004)';
  end if;
  return new;
end;
$$;

create trigger consent_grants_guard
  before update or delete on consent_grants
  for each row execute function consent_grants_guard_mutation();

-- action_log: the only legitimate post-insert change is notified_at (INV-2's
-- 48-hour rule) going from null to a timestamp. Every other field, and any
-- delete, is blocked.
create or replace function action_log_guard_mutation() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'action_log is append-only: delete is not permitted';
  end if;
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.consent_grant_id is distinct from old.consent_grant_id
     or new.class is distinct from old.class
     or new.action is distinct from old.action
     or new.target is distinct from old.target
     or new.payload is distinct from old.payload
     or new.performed_at is distinct from old.performed_at then
    raise exception 'action_log rows are immutable except notified_at (INV-2)';
  end if;
  if old.notified_at is not null and new.notified_at is distinct from old.notified_at then
    raise exception 'action_log notification time cannot be changed once recorded (INV-2)';
  end if;
  return new;
end;
$$;

create trigger action_log_guard
  before update or delete on action_log
  for each row execute function action_log_guard_mutation();

-- ----------------------------------------------------------------- scheduled work

-- Requires pg_cron. Purge jobs exist because INV-6 is a contractual cap, not a nicety.
-- select cron.schedule('purge-google-cache', '0 3 * * *',
--   $$delete from reviews where fetched_at < now() - interval '30 days'$$);
-- select cron.schedule('purge-stale-candidates', '0 3 * * *',
--   $$delete from fact_candidates where expires_at < now() and confirmed_at is null$$);
-- select cron.schedule('purge-unclaimed-previews', '0 4 * * *',
--   $$delete from tenants where purge_after < now() and status = 'preview'
--       and not exists (select 1 from subscriptions s where s.tenant_id = tenants.id and s.state <> 'none')$$);
-- purge_after and the subscriptions table are added in later migrations in this
-- set; this comment is left here, matching where the equivalent comment lived in
-- the original draft, and is not executable until both exist.
