-- Rollback for 0049_call_tracking.sql. Hand-run only; see README.md.
--
-- Lock, count and drop happen in ONE statement (one DO block = one
-- transaction): both tables are locked ACCESS EXCLUSIVE first, then counted,
-- then dropped, and the lock is held until the drop commits. No row can slip in
-- between the count and the drop, whether or not you wrap it in BEGIN/ROLLBACK.
--
-- Removes call_log and tracking_numbers (and, with them, their indexes,
-- policies, constraints and grants). Refuses, changing nothing, when:
--   * either table holds rows (nothing is deleted silently; export or empty first),
--   * set_call_recording() (0088) exists (roll 0088 back first),
--   * any of 0050's objects exist (sms_accounts, sms_account_events, sms_messages,
--     sms_consent_events, usage_alerts, usage_ledger, or the function
--     sms_consent_events_append_only): 0050 requires tracking_numbers, and 0054, 0076
--     and 0079-0083 build on 0050. Roll those back first.
-- Not undone: the 'call_recording' value 0049 added to action_class. Postgres
-- cannot drop an enum value; it stays, unused. consent_grants and action_log
-- rows of that class, if any, are left alone.
-- Safe to run twice: a table that is already gone is skipped.

do $$
declare
  n bigint;
begin
  if to_regprocedure('public.set_call_recording(uuid,uuid,boolean,text,text,timestamptz)') is not null then
    raise exception '0049 down: 0088 (set_call_recording) is applied; roll it back first';
  end if;
  if to_regclass('public.sms_accounts') is not null or to_regclass('public.sms_account_events') is not null
     or to_regclass('public.sms_messages') is not null or to_regclass('public.sms_consent_events') is not null
     or to_regclass('public.usage_alerts') is not null or to_regclass('public.usage_ledger') is not null
     or to_regprocedure('public.sms_consent_events_append_only()') is not null then
    raise exception '0049 down: 0050 (sms_text_back) objects exist; roll 0050 back first';
  end if;
  -- Dynamic SQL, so the block also runs when a table is already gone.
  if to_regclass('public.tracking_numbers') is not null then
    execute 'lock table public.tracking_numbers in access exclusive mode';
  end if;
  if to_regclass('public.call_log') is not null then
    execute 'lock table public.call_log in access exclusive mode';
  end if;
  if to_regclass('public.call_log') is not null then
    execute 'select count(*) from public.call_log' into n;
    if n > 0 then raise exception '0049 down: call_log has rows; not deleting them'; end if;
  end if;
  if to_regclass('public.tracking_numbers') is not null then
    execute 'select count(*) from public.tracking_numbers' into n;
    if n > 0 then raise exception '0049 down: tracking_numbers has rows; not deleting them'; end if;
  end if;
  execute 'drop table if exists public.call_log';
  execute 'drop table if exists public.tracking_numbers';
end $$;
