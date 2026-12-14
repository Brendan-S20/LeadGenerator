-- 0083: a quote form tick is pending until the number confirms (issue #68).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0081.
--
-- Lets sms_consent_events.event be 'opt_in_pending' (quote form only, and one
-- per tenant and phone) and sms_messages.kind be 'consent_request'. Three
-- constraints and one index: no table, column, grant or row changes, and the
-- append-only trigger stays.
--
-- DOWN (by hand, only while no row uses the new values):
--   drop index sms_consent_events_pending_once;
--   alter table sms_consent_events drop constraint sms_consent_events_pending_is_form;
--   alter table sms_consent_events drop constraint sms_consent_events_event_check;
--   alter table sms_consent_events add constraint sms_consent_events_event_check
--     check (event in ('opt_in', 'opt_out'));
--   alter table sms_messages drop constraint sms_messages_kind_check;
--   alter table sms_messages add constraint sms_messages_kind_check
--     check (kind in ('inbound', 'text_back', 'reply', 'keyword_reply'));

do $$
begin
  if to_regclass('public.sms_consent_events') is null then
    raise exception '0083: sms_consent_events not found; apply 0050 first';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'sms_consent_events_source_check' and pg_get_constraintdef(oid) like '%quote_form%'
  ) then
    raise exception '0083: apply 0081 first';
  end if;
end $$;

alter table sms_consent_events drop constraint sms_consent_events_event_check;
alter table sms_consent_events add constraint sms_consent_events_event_check
  check (event in ('opt_in', 'opt_out', 'opt_in_pending'));
alter table sms_consent_events add constraint sms_consent_events_pending_is_form
  check ((source = 'quote_form') = (event = 'opt_in_pending'));
create unique index sms_consent_events_pending_once on sms_consent_events (tenant_id, phone)
  where event = 'opt_in_pending';

alter table sms_messages drop constraint sms_messages_kind_check;
alter table sms_messages add constraint sms_messages_kind_check
  check (kind in ('inbound', 'text_back', 'reply', 'keyword_reply', 'consent_request'));
