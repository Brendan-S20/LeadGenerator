-- 0080: texting registration steps (issue #12).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0050.
--
-- Widens sms_account_events.step so the registration can record each thing the
-- provider accepted: the profile, brand, Messaging Service, campaign and number.
-- The campaign_submitted row's target is the campaign SID the teardown needs.
-- One constraint swap: no table, column, grant or row changes.
--
-- DOWN (by hand, only while no row uses a new step):
--   alter table sms_account_events drop constraint sms_account_events_step_check;
--   alter table sms_account_events add constraint sms_account_events_step_check
--     check (step in ('subaccount_created', 'number_released', 'campaign_deactivated', 'subaccount_closed'));

do $$
begin
  if to_regclass('public.sms_account_events') is null then
    raise exception '0080: sms_account_events not found; apply 0050 first';
  end if;
end $$;

alter table sms_account_events drop constraint sms_account_events_step_check;
alter table sms_account_events add constraint sms_account_events_step_check
  check (step in ('subaccount_created', 'profile_created', 'brand_submitted', 'messaging_service_created', 'campaign_submitted', 'number_bought', 'number_attached', 'number_released', 'campaign_deactivated', 'subaccount_closed'));
