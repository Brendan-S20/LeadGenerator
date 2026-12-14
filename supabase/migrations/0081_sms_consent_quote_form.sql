-- 0081: text consent from the quote form (issue #68).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0050 and 0076.
--
-- Lets sms_consent_events.source be 'quote_form'. One constraint swap: no
-- table, column, grant or row changes, and the append-only trigger stays.
--
-- DOWN (by hand, only while no row uses quote_form):
--   alter table sms_consent_events drop constraint sms_consent_events_source_check;
--   alter table sms_consent_events add constraint sms_consent_events_source_check
--     check (source in ('call_keypress', 'keyword_stop', 'keyword_start', 'inbound_text'));

do $$
begin
  if to_regclass('public.sms_consent_events') is null then
    raise exception '0081: sms_consent_events not found; apply 0050 first';
  end if;
end $$;

alter table sms_consent_events drop constraint sms_consent_events_source_check;
alter table sms_consent_events add constraint sms_consent_events_source_check
  check (source in ('call_keypress', 'keyword_stop', 'keyword_start', 'inbound_text', 'quote_form'));
