-- Rollback for 0088_call_recording_toggle.sql. Hand-run only; see
-- supabase/rollbacks/README.md (added by the 0049/0086 rollbacks PR).
--
-- Drops set_call_recording(). No table is created by 0088, so there is nothing
-- to count or lock. Nothing 0049 made is touched. Rows the function already
-- wrote (consent_grants, action_log, tracking_numbers.recording_*) are data and
-- stay as they are. After this, the recording toggle in the app fails until the
-- function exists again; with CALL_TRACKING_LIVE false nothing calls it.
-- Safe to run twice. One DO block, so one statement; no BEGIN or COMMIT of its
-- own, so a dry run (BEGIN; \i file; ROLLBACK;) never commits.

do $$
begin
  execute 'drop function if exists public.set_call_recording(uuid, uuid, boolean, text, text, timestamptz)';
end $$;
