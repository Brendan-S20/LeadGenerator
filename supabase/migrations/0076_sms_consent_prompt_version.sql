-- 0076: which version of the missed-call prompt a caller agreed to (issue #68).
--
-- NOT APPLIED. Brendan applies it by hand after Sentry's pass and a
-- BEGIN ... ROLLBACK dry run. One plain file: no BEGIN or COMMIT, nothing
-- CONCURRENTLY.
--
-- WHAT IT ADDS. One nullable column on sms_consent_events (0050):
--
--   prompt_version  text, the SHA-256 hex (64 lowercase hex characters, the
--                   shape of owner_alert_settings.consent_version, 0052) of the
--                   exact consent words the caller heard. `evidence` already
--                   holds those words; this names their version.
--
-- It stays nullable because rows written before this have none. The rule that
-- a call_keypress opt in carries it is held by the application only
-- (src/lib/providers/db/sms.ts, checkConsent); every other source writes null.
-- The append-only trigger and the grants (0050, 0054) are not touched.
--
-- DOWN (by hand):
--   alter table sms_consent_events drop column prompt_version;
--
-- Precondition: 0050 applied (sms_consent_events exists) and the column absent.

do $$
begin
  if to_regclass('public.sms_consent_events') is null then
    raise exception '0076: sms_consent_events not found; apply 0050 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'sms_consent_events' and column_name = 'prompt_version'
  ) then
    raise exception '0076: sms_consent_events.prompt_version already exists';
  end if;
end $$;

alter table sms_consent_events
  add column prompt_version text
    constraint sms_consent_events_prompt_version_shape check (prompt_version is null or prompt_version ~ '^[0-9a-f]{64}$');

comment on column sms_consent_events.prompt_version is
  'Issue #68: sha256 hex of the exact consent words the caller heard (evidence). Set on call_keypress opt ins; null on other sources and on older rows.';
