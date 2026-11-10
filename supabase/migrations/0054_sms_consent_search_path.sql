-- 0054: pin search_path on the sms_consent_events append-only trigger function
-- (issue #12, PR #158). Fixes the Supabase advisor warning
-- function_search_path_mutable on public.sms_consent_events_append_only.
--
-- 0050 created the function without a fixed search_path. 0050 is applied to
-- production and is never edited; this file is the fix.
--
-- WHAT IT CHANGES. One property of one function: search_path is set to the
-- empty string, so nothing the caller's session puts on its search path can
-- change what the function resolves. The body only raises an exception and
-- names no table, type or function, so it needs no schema qualification and
-- behaves exactly as before. The function's name, arguments, body, owner and
-- grants are unchanged, and the trigger sms_consent_events_no_update is not
-- touched: it still refuses every update and delete on sms_consent_events.
--
-- SAFE TO RE-RUN. ALTER FUNCTION ... SET replaces the setting, so a second run
-- leaves the same state. No BEGIN or COMMIT, so it runs inside the caller's
-- transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- DOWN (by hand):
--   alter function public.sms_consent_events_append_only() reset search_path;
--
-- Precondition: 0050 is applied (the function exists).

do $$
begin
  if to_regprocedure('public.sms_consent_events_append_only()') is null then
    raise exception '0054: public.sms_consent_events_append_only() not found; apply 0050 first';
  end if;
end $$;

alter function public.sms_consent_events_append_only() set search_path = '';
