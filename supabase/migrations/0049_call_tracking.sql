-- 0049: tracking_numbers and call_log, Command call tracking (issue #11, ADR-0049).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run. It reads nothing
-- 0044, 0046 (both applied Nov 9, 2026) and the draft 0048 add.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   tracking_numbers  one row per Twilio number bought for a tenant: where it
--                     shows (source: the site, or the Google Business
--                     Profile), the number, Twilio's number SID and the
--                     account it lives in (a #12 subaccount), the owner's
--                     phone it forwards to, what the owner's phone shows as
--                     the caller, and whether recording is on with the grant
--                     that allows it. released_at is set by #12's teardown
--                     and by nothing in this feature.
--   call_log          one row per call to a tracking number: when, the
--                     caller's number (null when withheld), how long the
--                     owner's leg was connected, Twilio's dial status and
--                     machine detection result as reported, the status
--                     worked out from them, the source, and whether it was
--                     recorded. Twilio's call SID is unique, so a repeated
--                     webhook never logs a call twice.
--   action_class      gains 'call_recording': the owner's consent to record
--                     forwarded calls. Not a Google action class (the
--                     'site_photos' precedent, 0012). A grant of it never
--                     satisfies any other class.
--
-- Recording is off for every new number (recording_enabled defaults false,
-- recording_grant_id null), and a CHECK holds that a number records only
-- while it names a grant. The application writes the grant to
-- consent_grants and an action_log row naming it in the same step; turning
-- recording off revokes the grant and logs that against it.
--
-- Until this is applied, the postgres backend's call tracking store refuses
-- every call (fail closed) and the feature is behind CALL_TRACKING_LIVE, a
-- code flag that is false. Nothing else reads or writes these tables.
--
-- RULES HELD HERE, beside the application's.
--
--   - One live number per tenant and source, and one live row per number
--     (partial unique indexes on released_at is null).
--   - A number never forwards to itself.
--   - Numbers are E.164 US numbers; SIDs are Twilio's shapes.
--   - recording_enabled implies recording_grant_id is not null.
--   - A call row belongs to the tenant of its number (same tenant_id).
--
-- MIRROR RELATIONSHIP. Table names, the source, status and caller ID lists
-- and the field shapes are kept in step with
-- src/lib/providers/db/call-tracking.ts, and call-tracking-migration.test.ts
-- checks this file against it.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0042 and 0048. Application
-- access goes through the service-role db provider, every tenant read keyed
-- by tenant slug (ADR-0017). No public, anon or authenticated table access;
-- service_role may select, insert and update. Rows are not deleted by the
-- application; a tenant's own deletion cascades.
--
-- DOWN (by hand):
--   drop table call_log;
--   drop table tracking_numbers;
--   -- 'call_recording' stays in action_class, unused, unless the type is
--   -- rebuilt as 0012's down describes.
--
-- Precondition: tenants and consent_grants exist; neither new table does.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0049: tenants not found';
  end if;
  if to_regclass('public.consent_grants') is null then
    raise exception '0049: consent_grants not found';
  end if;
  if to_regclass('public.tracking_numbers') is not null or to_regclass('public.call_log') is not null then
    raise exception '0049: call tracking tables already exist';
  end if;
end $$;

-- ------------------------------------------------------------- action_class

alter type action_class add value if not exists 'call_recording';

-- ------------------------------------------------------------- tracking_numbers

create table tracking_numbers (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  source              text not null check (source in ('site', 'gbp')),
  e164                text not null check (e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  provider_sid        text not null unique check (provider_sid ~ '^PN[0-9a-f]{32}$'),
  provider_account    text not null check (provider_account ~ '^AC[0-9a-f]{32}$'),
  forward_to          text not null check (forward_to ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  caller_id_mode      text not null default 'caller' check (caller_id_mode in ('caller', 'tracking')),
  recording_enabled   boolean not null default false,
  recording_grant_id  uuid references consent_grants(id) on delete restrict,
  provisioned_at      timestamptz not null default now(),
  released_at         timestamptz,
  constraint tracking_numbers_not_self check (forward_to <> e164),
  constraint tracking_numbers_recording_has_grant check (not recording_enabled or recording_grant_id is not null),
  constraint tracking_numbers_released_after check (released_at is null or released_at >= provisioned_at),
  constraint tracking_numbers_id_tenant unique (id, tenant_id)
);

comment on table tracking_numbers is
  'Issue #11: a Twilio number per tenant and source. Recording is off by default and needs a call_recording grant.';

create unique index tracking_numbers_live_source on tracking_numbers (tenant_id, source) where released_at is null;
create unique index tracking_numbers_live_e164 on tracking_numbers (e164) where released_at is null;

-- ------------------------------------------------------------- call_log

create table call_log (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete cascade,
  tracking_number_id  uuid not null,
  provider_call_sid   text not null unique check (provider_call_sid ~ '^CA[0-9a-f]{32}$'),
  source              text not null check (source in ('site', 'gbp')),
  caller              text check (caller is null or caller ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  started_at          timestamptz not null,
  duration_seconds    integer check (duration_seconds is null or duration_seconds >= 0),
  dial_status         text check (dial_status is null or length(dial_status) between 1 and 32),
  answered_by         text check (answered_by is null or length(answered_by) between 1 and 32),
  status              text not null default 'in_progress' check (status in ('in_progress', 'answered', 'missed', 'voicemail')),
  recorded            boolean not null default false,
  created_at          timestamptz not null default now(),
  constraint call_log_number_tenant foreign key (tracking_number_id, tenant_id)
    references tracking_numbers (id, tenant_id) on delete cascade
);

comment on table call_log is
  'Issue #11: every call to a tracking number. Status is worked out from Twilio''s dial status and machine detection.';

create index call_log_tenant_started on call_log (tenant_id, started_at desc);

-- ------------------------------------------------------------- access

alter table tracking_numbers enable row level security;
alter table call_log enable row level security;

create policy tracking_numbers_tenant_scoped on tracking_numbers for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy call_log_tenant_scoped on call_log for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table tracking_numbers from public, anon, authenticated, service_role;
revoke all on table call_log from public, anon, authenticated, service_role;
grant select, insert, update on table tracking_numbers to service_role;
grant select, insert, update on table call_log to service_role;

do $$
begin
  if has_table_privilege('anon', 'public.tracking_numbers', 'SELECT')
     or has_table_privilege('authenticated', 'public.tracking_numbers', 'SELECT')
     or has_table_privilege('anon', 'public.call_log', 'SELECT')
     or has_table_privilege('authenticated', 'public.call_log', 'SELECT') then
    raise exception '0049: a call tracking table is readable by a client role';
  end if;
end $$;
