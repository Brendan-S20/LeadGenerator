-- 0079: how many media files a text carried (issue #62).
--
-- NOT APPLIED. Brendan's approval, then applied by hand after Sentry's pass
-- and a BEGIN ... ROLLBACK dry run. One plain file: no BEGIN or COMMIT,
-- nothing CONCURRENTLY.
--
-- WHAT IT ADDS. One column on sms_messages (0050):
--
--   media_count  smallint, 0 to 10 (Twilio's limit). Above 0 the message is a
--                picture message for usage billing.
--
-- Rows written before this read 0. A constant default, so no row is rewritten
-- and nothing is backfilled. Grants and policy (0050) are not touched.
--
-- Nothing names the column while SMS_PICTURE_COUNTING_LIVE is false
-- (src/app/_lib/sms/flag.ts). Apply this before flipping it.
--
-- DOWN (by hand):
--   alter table sms_messages drop column media_count;
--
-- Precondition: 0050 applied (sms_messages exists) and the column absent.

do $$
begin
  if to_regclass('public.sms_messages') is null then
    raise exception '0079: sms_messages not found; apply 0050 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'sms_messages' and column_name = 'media_count'
  ) then
    raise exception '0079: sms_messages.media_count already exists';
  end if;
end $$;

alter table sms_messages
  add column media_count smallint not null default 0
    constraint sms_messages_media_count_range check (media_count between 0 and 10);

comment on column sms_messages.media_count is
  'Issue #62: media files on the message. Above 0 it counts as one picture message.';
