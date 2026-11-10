-- 0050: owner text alerts and the missed-call instant reply (issue #68, ADR-0050).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0049. It
-- reads 0049's tracking_numbers and nothing else unapplied.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   owner_alert_settings    one row per tenant: the owner's mobile, whether
--                           alerts are on, the live grant while on, the
--                           SHA-256 of the words agreed to, the IP and time
--                           of the opt in, and when and how alerts were last
--                           turned off (the /account toggle, or STOP).
--   owner_alert_log         one row per alert considered: the trigger (missed
--                           call, inbound text, form, or the opt-in
--                           confirmation) and its ref (call SID, message SID,
--                           request id, grant id), unique per tenant, so a
--                           second callback for the same call never sends a
--                           second alert. Claimed 'pending', then settled
--                           once as sent, skipped (with the reason) or
--                           failed. A sent row names its grant and message
--                           SID. local_day is the business's own date, for
--                           the 20 a day cap.
--   instant_reply_settings  one row per tenant: whether the owner turned on
--                           the missed-call reply, the live grant while on,
--                           the words' SHA-256, the IP and time. The reply
--                           speaks in the business's name, so it is an act on
--                           the owner's behalf with its own consent (INV-1).
--   missed_call_keypresses  the caller's opt in to the instant reply: one row
--                           per call, with the caller, the key pressed, the
--                           prompt's version and the time. Only '1' consents.
--   missed_call_replies     one row per keypress: sent, skipped (with the
--                           reason: no owner grant, no keypress, withheld
--                           caller, campaign not approved, suppressed,
--                           landline, lookup failed) or failed. A sent reply
--                           names the owner's sms_instant_reply grant.
--                           billable is true for a sent reply: it counts
--                           toward the plan's 200 texts.
--   action_class            gains 'sms_owner_alerts' (the owner's consent to
--                           alert texts from CustomerReady) and
--                           'sms_instant_reply' (the owner's consent to the
--                           missed-call reply in the business's name). Not
--                           Google action classes (the 'call_recording'
--                           precedent, 0049). A grant of either never
--                           satisfies any other class.
--   consent_grants.method   gains 'sms_keyword': a START texted from the
--                           owner's registered mobile. Allowed only for
--                           'sms_owner_alerts'.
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
--   - Alerts on implies a live grant is named.
--   - A sent alert names its grant and message SID; a skipped one its reason.
--   - One alert row per tenant, trigger and ref; one keypress per call; one
--     reply per keypress.
--   - A keypress and its number belong to the same tenant.
--   - Numbers are E.164 US numbers; SIDs and hashes are their shapes.
--   - Consent evidence outlives nothing: owner_alert_settings,
--     instant_reply_settings, missed_call_keypresses and missed_call_replies
--     are ON DELETE RESTRICT from tenants (as consent_grants is), so a tenant
--     holding consent records cannot be deleted out from under them.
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
-- not consent evidence); every consent table restricts, as above.
--
-- DOWN (by hand):
--   drop table missed_call_replies;
--   drop table instant_reply_settings;
--   drop table missed_call_keypresses;
--   drop table owner_alert_log;
--   drop table owner_alert_settings;
--   alter table consent_grants drop constraint consent_grants_sms_keyword_is_owner_alerts;
--   alter table consent_grants drop constraint consent_grants_method_check;
--   alter table consent_grants add constraint consent_grants_method_check
--     check (method in ('publish_flow', 'portal_toggle', 'signed_agreement', 'photo_link'));
--   -- (refuses while any sms_keyword grant exists, which is correct)
--   -- 'sms_owner_alerts' and 'sms_instant_reply' stay in action_class, unused, unless the type is
--   -- rebuilt as 0012's down describes.
--
-- Precondition: tenants, consent_grants and 0049's tracking_numbers exist;
-- none of the new tables does.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0050: tenants not found';
  end if;
  if to_regclass('public.consent_grants') is null then
    raise exception '0050: consent_grants not found';
  end if;
  if to_regclass('public.tracking_numbers') is null then
    raise exception '0050: tracking_numbers not found; apply 0049 first';
  end if;
  if to_regclass('public.owner_alert_settings') is not null
     or to_regclass('public.owner_alert_log') is not null
     or to_regclass('public.missed_call_keypresses') is not null
     or to_regclass('public.missed_call_replies') is not null
     or to_regclass('public.instant_reply_settings') is not null then
    raise exception '0050: growth SMS tables already exist';
  end if;
end $$;

-- ------------------------------------------------------------- consent

alter type action_class add value if not exists 'sms_owner_alerts';
alter type action_class add value if not exists 'sms_instant_reply';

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

-- ------------------------------------------------------------- instant_reply_settings

create table instant_reply_settings (
  tenant_id         uuid primary key references tenants(id) on delete restrict,
  enabled           boolean not null default false,
  consent_grant_id  uuid references consent_grants(id) on delete restrict,
  consent_version   text not null check (consent_version ~ '^[0-9a-f]{64}$'),
  consent_ip        text check (consent_ip is null or length(consent_ip) between 1 and 64),
  consented_at      timestamptz not null,
  stopped_at        timestamptz,
  updated_at        timestamptz not null default now(),
  constraint instant_reply_settings_on_has_grant check (not enabled or consent_grant_id is not null),
  constraint instant_reply_settings_off_has_no_grant check (enabled or consent_grant_id is null)
);

comment on table instant_reply_settings is
  'Issue #68: the owner''s consent to the missed-call reply in the business''s name. On needs a live sms_instant_reply grant.';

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

-- ------------------------------------------------------------- missed_call_keypresses

create table missed_call_keypresses (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references tenants(id) on delete restrict,
  tracking_number_id  uuid not null,
  provider_call_sid   text not null unique check (provider_call_sid ~ '^CA[0-9a-f]{32}$'),
  caller              text check (caller is null or caller ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  digits              text not null check (digits ~ '^[0-9*#]{1,4}$'),
  consented           boolean generated always as (digits = '1') stored,
  prompt_version      text not null check (prompt_version ~ '^[0-9a-f]{64}$'),
  pressed_at          timestamptz not null,
  constraint missed_call_keypresses_id_tenant unique (id, tenant_id),
  constraint missed_call_keypresses_number_tenant foreign key (tracking_number_id, tenant_id)
    references tracking_numbers (id, tenant_id) on delete restrict
);

comment on table missed_call_keypresses is
  'Issue #68: the caller''s keypress on the missed-call prompt, with the prompt version. Only 1 is consent to the one reply.';

-- ------------------------------------------------------------- missed_call_replies

create table missed_call_replies (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references tenants(id) on delete restrict,
  keypress_id          uuid not null unique,
  consent_grant_id     uuid references consent_grants(id) on delete restrict,
  status               text not null check (status in ('sent', 'skipped', 'failed')),
  skip_reason          text check (skip_reason is null or skip_reason in ('no_owner_grant', 'no_keypress', 'no_caller', 'campaign_not_approved', 'suppressed', 'landline', 'lookup_failed')),
  provider_message_sid text check (provider_message_sid is null or provider_message_sid ~ '^SM[0-9a-f]{32}$'),
  billable             boolean not null default false,
  created_at           timestamptz not null default now(),
  constraint missed_call_replies_keypress_tenant foreign key (keypress_id, tenant_id)
    references missed_call_keypresses (id, tenant_id) on delete restrict,
  constraint missed_call_replies_sent_has_sid check (status <> 'sent' or (provider_message_sid is not null and consent_grant_id is not null)),
  constraint missed_call_replies_billable_is_sent check (billable = (status = 'sent')),
  constraint missed_call_replies_skip_has_reason check ((status = 'skipped') = (skip_reason is not null))
);

comment on table missed_call_replies is
  'Issue #68: the one instant reply per keypress. A sent reply is billable against the plan''s included texts.';

create index missed_call_replies_tenant_created on missed_call_replies (tenant_id, created_at desc);

-- ------------------------------------------------------------- access

alter table owner_alert_settings enable row level security;
alter table instant_reply_settings enable row level security;
alter table owner_alert_log enable row level security;
alter table missed_call_keypresses enable row level security;
alter table missed_call_replies enable row level security;

create policy owner_alert_settings_tenant_scoped on owner_alert_settings for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy instant_reply_settings_tenant_scoped on instant_reply_settings for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy owner_alert_log_tenant_scoped on owner_alert_log for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy missed_call_keypresses_tenant_scoped on missed_call_keypresses for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy missed_call_replies_tenant_scoped on missed_call_replies for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table owner_alert_settings from public, anon, authenticated, service_role;
revoke all on table instant_reply_settings from public, anon, authenticated, service_role;
revoke all on table owner_alert_log from public, anon, authenticated, service_role;
revoke all on table missed_call_keypresses from public, anon, authenticated, service_role;
revoke all on table missed_call_replies from public, anon, authenticated, service_role;
grant select, insert, update on table owner_alert_settings to service_role;
grant select, insert, update on table instant_reply_settings to service_role;
grant select, insert, update on table owner_alert_log to service_role;
grant select, insert, update on table missed_call_keypresses to service_role;
grant select, insert, update on table missed_call_replies to service_role;

do $$
declare
  t text;
begin
  foreach t in array array['owner_alert_settings', 'instant_reply_settings', 'owner_alert_log', 'missed_call_keypresses', 'missed_call_replies'] loop
    if has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      raise exception '0050: % is readable by a client role', t;
    end if;
  end loop;
end $$;
