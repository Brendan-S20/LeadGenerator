-- 0052: owner text alerts for new requests (issue #68, ADR-0052).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run. 0050 is #158's
-- (#12 texting) and 0051 is #160's (GBP manager invites); this file reads
-- neither and touches nothing they add. It needs only tenants and
-- consent_grants, which 0001 creates.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   owner_alert_settings  one row per tenant: the owner's mobile, whether
--                         alerts are on, the live grant while on, the
--                         SHA-256 of the words agreed to (the opt-in and the
--                         Terms and Privacy links shown beside it), the IP
--                         and time of the opt in, and when and how alerts
--                         were last turned off (the /account toggle, or STOP).
--   owner_alert_log       one row per alert considered: the trigger (missed
--                         call, inbound text, form, or the opt-in
--                         confirmation) and its ref (call SID, message SID,
--                         request id, grant id), unique per tenant, so a
--                         second callback for the same call never sends a
--                         second alert. Claimed 'pending', then settled once
--                         as sent, skipped (with the reason) or failed. A sent
--                         row names its grant and message SID. local_day is
--                         the business's own date, for the 20 a day cap.
--   action_class          gains 'sms_owner_alerts': the owner's consent to
--                         alert texts from CustomerReady. Not a Google action
--                         class (the 'call_recording' precedent, 0049). A
--                         grant of it never satisfies any other class.
--   consent_grants.method gains 'sms_keyword': a START texted from the
--                         owner's registered mobile. Allowed only for
--                         'sms_owner_alerts'.
--
-- The missed-call "press 1" text to the caller, with its prompt, keypress
-- consent and send record, is #158's (0050), not this file's: nothing here
-- stores a caller's consent or a text to a caller.
--
-- The application writes each opt in as a consent_grants row (the exact
-- words as evidence) and an action_log row naming it, in the same step; every
-- opt out, by /account or by STOP, revokes the grant and logs that against it.
--
-- Until this is applied, the postgres backend's growth SMS store refuses
-- every call (fail closed) and the feature is behind GROWTH_SMS_ALERTS_LIVE,
-- a code flag that is false. Nothing else reads or writes these tables.
--
-- RULES HELD HERE, beside the application's.
--
--   - Alerts on implies a live grant is named; off names none.
--   - A sent alert names its grant and message SID; a skipped one its reason.
--   - One alert row per tenant, trigger and ref.
--   - Numbers are E.164 US numbers; SIDs and hashes are their shapes.
--   - The consent record outlives nothing: owner_alert_settings is ON DELETE
--     RESTRICT from tenants, as consent_grants is.
--
-- MIRROR RELATIONSHIP. Table names, the lists and the field shapes are kept
-- in step with src/lib/providers/db/growth-sms.ts, and
-- growth-sms-migration.test.ts checks this file against it.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0049. Application access goes
-- through the service-role db provider, every tenant read keyed by tenant
-- slug (ADR-0017). No public, anon or authenticated table access;
-- service_role may select, insert and update. Rows are not deleted by the
-- application. owner_alert_log cascades with its tenant (it is a send log,
-- not consent evidence); owner_alert_settings restricts, as above.
--
-- DOWN (by hand):
--   drop table owner_alert_log;
--   drop table owner_alert_settings;
--   alter table consent_grants drop constraint consent_grants_sms_keyword_is_owner_alerts;
--   alter table consent_grants drop constraint consent_grants_method_check;
--   alter table consent_grants add constraint consent_grants_method_check
--     check (method in ('publish_flow', 'portal_toggle', 'signed_agreement', 'photo_link'));
--   -- (refuses while any sms_keyword grant exists, which is correct)
--   -- 'sms_owner_alerts' stays in action_class, unused, unless the type is
--   -- rebuilt as 0012's down describes.
--
-- Precondition: tenants and consent_grants exist; neither new table does.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0052: tenants not found';
  end if;
  if to_regclass('public.consent_grants') is null then
    raise exception '0052: consent_grants not found';
  end if;
  if to_regclass('public.owner_alert_settings') is not null
     or to_regclass('public.owner_alert_log') is not null then
    raise exception '0052: owner alert tables already exist';
  end if;
end $$;

-- ------------------------------------------------------------- consent

alter type action_class add value if not exists 'sms_owner_alerts';

alter table consent_grants drop constraint consent_grants_method_check;
alter table consent_grants
  add constraint consent_grants_method_check
    check (method in ('publish_flow', 'portal_toggle', 'signed_agreement', 'photo_link', 'sms_keyword')),
  -- Compared as text: an enum value added in this migration cannot be used as
  -- a literal until it commits (0012's precedent).
  add constraint consent_grants_sms_keyword_is_owner_alerts
    check (method <> 'sms_keyword' or class::text = 'sms_owner_alerts');

-- ------------------------------------------------------------- owner_alert_settings

create table owner_alert_settings (
  tenant_id         uuid primary key references tenants(id) on delete restrict,
  mobile            text not null check (mobile ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  enabled           boolean not null default false,
  consent_grant_id  uuid references consent_grants(id) on delete restrict,
  consent_version   text not null check (consent_version ~ '^[0-9a-f]{64}$'),
  consent_ip        text check (consent_ip is null or length(consent_ip) between 1 and 64),
  consented_at      timestamptz not null,
  stopped_at        timestamptz,
  stop_via          text check (stop_via is null or stop_via in ('account', 'sms_stop')),
  updated_at        timestamptz not null default now(),
  constraint owner_alert_settings_on_has_grant check (not enabled or consent_grant_id is not null),
  constraint owner_alert_settings_off_has_no_grant check (enabled or consent_grant_id is null)
);

comment on table owner_alert_settings is
  'Issue #68: the owner''s mobile and opt in for new-request texts. On needs a live sms_owner_alerts grant.';

create index owner_alert_settings_mobile on owner_alert_settings (mobile);

-- ------------------------------------------------------------- owner_alert_log

create table owner_alert_log (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references tenants(id) on delete cascade,
  trigger              text not null check (trigger in ('missed_call', 'inbound_text', 'form', 'opt_in_confirmation')),
  trigger_ref          text not null check (length(trigger_ref) between 1 and 128),
  caller               text check (caller is null or caller ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  status               text not null default 'pending' check (status in ('pending', 'sent', 'skipped', 'failed')),
  skip_reason          text check (skip_reason is null or skip_reason in ('not_opted_in', 'repeat_caller', 'daily_cap', 'campaign_not_approved')),
  consent_grant_id     uuid references consent_grants(id) on delete restrict,
  provider_message_sid text check (provider_message_sid is null or provider_message_sid ~ '^SM[0-9a-f]{32}$'),
  local_day            date not null,
  created_at           timestamptz not null default now(),
  constraint owner_alert_log_once unique (tenant_id, trigger, trigger_ref),
  constraint owner_alert_log_sent_names_grant check (status <> 'sent' or (consent_grant_id is not null and provider_message_sid is not null)),
  constraint owner_alert_log_skip_has_reason check ((status = 'skipped') = (skip_reason is not null))
);

comment on table owner_alert_log is
  'Issue #68: every owner alert considered, once per trigger. Owner alerts never count toward the plan''s texts.';

create index owner_alert_log_tenant_day on owner_alert_log (tenant_id, local_day);
create index owner_alert_log_tenant_caller on owner_alert_log (tenant_id, caller, created_at desc) where caller is not null;

-- ------------------------------------------------------------- access

alter table owner_alert_settings enable row level security;
alter table owner_alert_log enable row level security;

create policy owner_alert_settings_tenant_scoped on owner_alert_settings for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy owner_alert_log_tenant_scoped on owner_alert_log for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table owner_alert_settings from public, anon, authenticated, service_role;
revoke all on table owner_alert_log from public, anon, authenticated, service_role;
grant select, insert, update on table owner_alert_settings to service_role;
grant select, insert, update on table owner_alert_log to service_role;

do $$
declare
  t text;
begin
  foreach t in array array['owner_alert_settings', 'owner_alert_log'] loop
    if has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      raise exception '0052: % is readable by a client role', t;
    end if;
  end loop;
end $$;
