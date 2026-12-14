-- 0082: claims before a create at the texting provider (issue #12).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0050 and 0080.
--
-- Before asking the provider for a subaccount, profile, brand, Messaging
-- Service, campaign or number, the app records a *_requested step. The unique
-- index lets one run hold each attempt, so two publishes at once cannot both
-- create. request_refused frees an attempt the provider refused.
-- One constraint swap and one index: no table, column, grant or row changes.
--
-- DOWN (by hand, only while no row uses a new step):
--   drop index sms_account_events_claim_once;
--   alter table sms_account_events drop constraint sms_account_events_step_check;
--   alter table sms_account_events add constraint sms_account_events_step_check
--     check (step in ('subaccount_created', 'profile_created', 'brand_submitted', 'messaging_service_created', 'campaign_submitted', 'number_bought', 'number_attached', 'number_released', 'campaign_deactivated', 'subaccount_closed'));

do $$
begin
  if to_regclass('public.sms_account_events') is null then
    raise exception '0082: sms_account_events not found; apply 0050 first';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'sms_account_events_step_check' and pg_get_constraintdef(oid) like '%number_bought%'
  ) then
    raise exception '0082: apply 0080 first';
  end if;
end $$;

alter table sms_account_events drop constraint sms_account_events_step_check;
alter table sms_account_events add constraint sms_account_events_step_check
  check (step in ('subaccount_created', 'profile_created', 'brand_submitted', 'messaging_service_created', 'campaign_submitted', 'number_bought', 'number_attached', 'number_released', 'campaign_deactivated', 'subaccount_closed', 'subaccount_requested', 'profile_requested', 'brand_requested', 'messaging_service_requested', 'campaign_requested', 'number_requested', 'request_refused'));

create unique index sms_account_events_claim_once on sms_account_events (tenant_id, step, target)
  where step in ('subaccount_requested', 'profile_requested', 'brand_requested', 'messaging_service_requested', 'campaign_requested', 'number_requested');
