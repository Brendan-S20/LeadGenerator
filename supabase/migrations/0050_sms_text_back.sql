-- 0050: texting for Command tracking numbers (issue #12, ADR-0050).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0049
-- (issue #11), whose tracking_numbers it sits beside.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   sms_accounts        one row per tenant: the client's Twilio subaccount
--                       (one per client business under HoundStackISV), the
--                       A2P 10DLC registration status as data, a rejection's
--                       reason and whose fault it was, and the owner's
--                       approved missed-call text. Nothing sends unless the
--                       status is 'approved'.
--   sms_account_events  the subaccount's lifecycle steps: created, number
--                       released, campaign deactivated, closed. Insert only.
--   sms_messages        every text in and out of a tenant's number: the
--                       customer's number, the body, the parts billed and
--                       Twilio's message SID (unique, so a retried webhook
--                       never logs a text twice).
--   sms_consent_events  opt-in and opt-out events per tenant and phone:
--                       STOP, START, and the caller's keypress after a
--                       missed call, each with its evidence: the exact
--                       consent words the caller heard, or the person's own
--                       STOP or START text. APPEND ONLY: no update or delete
--                       grant, and a trigger refuses both. The latest event
--                       decides.
--   usage_alerts        the owner's 80% notice (once per resource per
--                       billing period) and the daily spike alert to support
--                       (once per resource per business-local day). Unique
--                       on tenant, resource, kind and key.
--   usage_ledger        metering records: overage per resource per period,
--                       registration fees at cost, resubmits with whether the
--                       customer is billed. Records only. Nothing here talks
--                       to Stripe (approval: billing, #62). Insert only.
--
-- RULES HELD HERE, beside the application's.
--
--   - One texting account per tenant, one tenant per subaccount.
--   - A rejection carries a reason and a fault; nothing else does.
--   - Phone numbers are E.164 US numbers; SIDs are Twilio's shapes.
--   - Consent events are never updated or deleted.
--   - No line item names the provider.
--
-- MIRROR RELATIONSHIP. Table names, the lists and the field shapes are kept
-- in step with src/lib/providers/db/sms.ts, and sms-migration.test.ts checks
-- this file against it.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0049. Application access
-- goes through the service-role db provider, every tenant read keyed by
-- tenant slug (ADR-0017). No public, anon or authenticated table access.
-- service_role may select and insert on every table, and update only
-- sms_accounts. Nothing is deleted by the application. A tenant's own
-- deletion is restricted while consent events exist (they are kept, as
-- outbound_suppressions is, under INV-25).
--
-- DOWN (by hand):
--   drop table usage_ledger;
--   drop table usage_alerts;
--   drop table sms_consent_events;
--   drop function sms_consent_events_append_only();
--   drop table sms_messages;
--   drop table sms_account_events;
--   drop table sms_accounts;
--
-- Precondition: tenants and tracking_numbers (0049) exist; no new table does.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0050: tenants not found';
  end if;
  if to_regclass('public.tracking_numbers') is null then
    raise exception '0050: tracking_numbers not found; apply 0049 first';
  end if;
  if to_regclass('public.sms_accounts') is not null or to_regclass('public.sms_messages') is not null
     or to_regclass('public.sms_consent_events') is not null or to_regclass('public.usage_alerts') is not null
     or to_regclass('public.usage_ledger') is not null or to_regclass('public.sms_account_events') is not null then
    raise exception '0050: texting tables already exist';
  end if;
end $$;

-- ------------------------------------------------------------- sms_accounts

create table sms_accounts (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null unique references tenants(id) on delete cascade,
  subaccount_sid         text unique check (subaccount_sid is null or subaccount_sid ~ '^AC[0-9a-f]{32}$'),
  registration_status    text not null default 'not_started'
                           check (registration_status in ('not_started', 'subaccount_created', 'brand_pending', 'campaign_pending', 'approved', 'rejected', 'closed')),
  rejection_reason       text check (rejection_reason is null or length(rejection_reason) between 1 and 500),
  rejection_fault        text check (rejection_fault is null or rejection_fault in ('ours', 'customer')),
  text_back_template     text check (text_back_template is null or length(text_back_template) between 1 and 320),
  template_approved_at   timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  closed_at              timestamptz,
  constraint sms_accounts_rejection_whole check (
    (registration_status = 'rejected') = (rejection_reason is not null and rejection_fault is not null)
  ),
  constraint sms_accounts_template_dated check ((text_back_template is null) = (template_approved_at is null)),
  constraint sms_accounts_closed_status check ((closed_at is null) or registration_status = 'closed')
);

comment on table sms_accounts is
  'Issue #12: a tenant''s texting subaccount and its A2P 10DLC registration status, as data. Texts send only when approved.';

-- ------------------------------------------------------------- sms_account_events

create table sms_account_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  step        text not null check (step in ('subaccount_created', 'number_released', 'campaign_deactivated', 'subaccount_closed')),
  target      text not null check (length(target) between 1 and 64 and target !~ '^\+1[0-9]{10}$'),
  at          timestamptz not null default now()
);

create index sms_account_events_tenant on sms_account_events (tenant_id, at);

-- ------------------------------------------------------------- sms_messages

create table sms_messages (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references tenants(id) on delete cascade,
  direction        text not null check (direction in ('inbound', 'outbound')),
  kind             text not null check (kind in ('inbound', 'text_back', 'reply', 'keyword_reply')),
  counterpart      text not null check (counterpart ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  business_number  text not null check (business_number ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  body             text not null check (length(body) <= 1600),
  segments         integer not null check (segments >= 0),
  provider_sid     text unique check (provider_sid is null or provider_sid ~ '^(SM|MM)[0-9a-f]{32}$'),
  at               timestamptz not null,
  created_at       timestamptz not null default now(),
  constraint sms_messages_inbound_kind check ((direction = 'inbound') = (kind = 'inbound'))
);

comment on table sms_messages is
  'Issue #12: every text in and out of a tenant''s tracking number. segments is the billed part count.';

create index sms_messages_tenant_at on sms_messages (tenant_id, at desc);
create index sms_messages_tenant_counterpart on sms_messages (tenant_id, counterpart, at desc);

-- ------------------------------------------------------------- sms_consent_events

create table sms_consent_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete restrict,
  phone       text not null check (phone ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  event       text not null check (event in ('opt_in', 'opt_out')),
  source      text not null check (source in ('call_keypress', 'keyword_stop', 'keyword_start', 'inbound_text')),
  evidence    text not null check (length(evidence) between 1 and 1600),
  at          timestamptz not null,
  created_at  timestamptz not null default now()
);

comment on table sms_consent_events is
  'Issue #12, INV-7 and INV-25: text consent per tenant and phone. Append only; the latest event decides.';

create index sms_consent_events_lookup on sms_consent_events (tenant_id, phone, at desc);

create function sms_consent_events_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'sms_consent_events is append only';
end $$;

create trigger sms_consent_events_no_update before update or delete on sms_consent_events
  for each row execute function sms_consent_events_append_only();

-- ------------------------------------------------------------- usage_alerts

create table usage_alerts (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  resource    text not null check (resource in ('texts', 'call_minutes')),
  kind        text not null check (kind in ('owner_80', 'spike')),
  key         date not null,
  count       integer not null check (count >= 0),
  baseline    numeric not null check (baseline >= 0),
  at          timestamptz not null default now(),
  constraint usage_alerts_once unique (tenant_id, resource, kind, key)
);

comment on table usage_alerts is
  'Issue #12: the owner''s 80% notice, once per resource per period, and the spike alert to support, once per resource per day. Never blocks a text or a call.';

-- ------------------------------------------------------------- usage_ledger

create table usage_ledger (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id) on delete restrict,
  kind           text not null check (kind in ('overage', 'registration_one_time', 'registration_monthly', 'registration_resubmit', 'extra_number')),
  period_key     date not null,
  line_item      text not null check (length(line_item) between 1 and 64 and line_item !~* 'twilio'),
  discriminator  text not null default '' check (length(discriminator) <= 64),
  units          integer not null check (units >= 0),
  unit_cents     integer not null check (unit_cents >= 0),
  amount_cents   integer not null check (amount_cents = units * unit_cents),
  billable       boolean not null,
  at             timestamptz not null default now(),
  constraint usage_ledger_once unique (tenant_id, period_key, kind, line_item, discriminator)
);

comment on table usage_ledger is
  'Issue #12: metering records for texts, minutes, numbers and registration fees. Records only; billing is #62 (approval: billing).';

-- ------------------------------------------------------------- access

alter table sms_accounts enable row level security;
alter table sms_account_events enable row level security;
alter table sms_messages enable row level security;
alter table sms_consent_events enable row level security;
alter table usage_alerts enable row level security;
alter table usage_ledger enable row level security;

create policy sms_accounts_tenant_scoped on sms_accounts for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy sms_account_events_tenant_scoped on sms_account_events for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy sms_messages_tenant_scoped on sms_messages for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy sms_consent_events_tenant_scoped on sms_consent_events for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy usage_alerts_tenant_scoped on usage_alerts for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
create policy usage_ledger_tenant_scoped on usage_ledger for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table sms_accounts from public, anon, authenticated, service_role;
revoke all on table sms_account_events from public, anon, authenticated, service_role;
revoke all on table sms_messages from public, anon, authenticated, service_role;
revoke all on table sms_consent_events from public, anon, authenticated, service_role;
revoke all on table usage_alerts from public, anon, authenticated, service_role;
revoke all on table usage_ledger from public, anon, authenticated, service_role;

grant select, insert, update on table sms_accounts to service_role;
grant select, insert on table sms_account_events to service_role;
grant select, insert on table sms_messages to service_role;
grant select, insert on table sms_consent_events to service_role;
grant select, insert on table usage_alerts to service_role;
grant select, insert on table usage_ledger to service_role;

do $$
declare
  t text;
begin
  foreach t in array array['sms_accounts', 'sms_account_events', 'sms_messages', 'sms_consent_events', 'usage_alerts', 'usage_ledger'] loop
    if has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('authenticated', 'public.' || t, 'SELECT') then
      raise exception '0050: % is readable by a client role', t;
    end if;
  end loop;
end $$;
