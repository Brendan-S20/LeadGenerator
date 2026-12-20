-- Rollback for 0049_call_tracking.sql. Hand-run only; see README.md.
--
-- Removes call_log and tracking_numbers (and, with them, their indexes,
-- policies, constraints and grants). Refuses to run when:
--   * either table holds rows (nothing is deleted silently; export or empty first),
--   * set_call_recording() (0088) exists (roll 0088 back first).
-- Not undone: the 'call_recording' value 0049 added to action_class. Postgres
-- cannot drop an enum value; it stays, unused. consent_grants and action_log
-- rows of that class, if any, are left alone.

do $$
declare
  n bigint;
begin
  if to_regprocedure('public.set_call_recording(uuid,uuid,boolean,text,text,timestamptz)') is not null then
    raise exception '0049 down: 0088 (set_call_recording) is applied; roll it back first';
  end if;
  -- Dynamic, so the script also runs (and does nothing) when a table is already gone.
  if to_regclass('public.call_log') is not null then
    execute 'select count(*) from public.call_log' into n;
    if n > 0 then raise exception '0049 down: call_log has rows; not deleting them'; end if;
  end if;
  if to_regclass('public.tracking_numbers') is not null then
    execute 'select count(*) from public.tracking_numbers' into n;
    if n > 0 then raise exception '0049 down: tracking_numbers has rows; not deleting them'; end if;
  end if;
end $$;

drop table if exists public.call_log;
drop table if exists public.tracking_numbers;
