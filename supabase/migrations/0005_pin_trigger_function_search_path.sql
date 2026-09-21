-- Advisor hardening, sprint 2026-09-21-f. Supabase lint 0011: trigger functions
-- with a role-mutable search_path. Pin them to public so no caller-controlled
-- search_path can swap in a shadowing schema. The scraper's own touch_updated_at
-- has the same lint and is deliberately left alone: the merge agreement is that
-- nothing of the scraper's is modified, and its risk profile is unchanged from
-- before this migration set existed.
--
-- Applied to the live project by the queen on 2026-09-21, same session as
-- 0001 through 0004. This file exists so the repo's migration set and the live
-- database never disagree about what has run.
alter function public.forbid_mutation() set search_path = public;
alter function public.consent_grants_guard_mutation() set search_path = public;
alter function public.action_log_guard_mutation() set search_path = public;
