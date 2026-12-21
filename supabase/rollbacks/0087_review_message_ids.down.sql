-- Rollback for 0087_review_message_ids.sql. Hand-run only; see
-- supabase/rollbacks/README.md (added by the 0049/0086 rollbacks PR).
--
-- Lock, count and drop happen in ONE DO block (one transaction): the table is
-- locked ACCESS EXCLUSIVE first, then counted, then dropped, and the lock is
-- held until the drop commits. No row can slip in between the count and the
-- drop, whether or not you wrap it in BEGIN/ROLLBACK. No BEGIN or COMMIT of its
-- own, so a dry run never commits.
--
-- Removes review_request_messages (its indexes, trigger and policy go with it)
-- and the guard function. Refuses, changing nothing, when the table holds rows:
-- they map sent emails to customers for bounce handling. Export or let the 90-day
-- purge empty it first. Safe to run twice. Nothing from 0042 is touched.

do $$
declare
  n bigint;
begin
  if to_regclass('public.review_request_messages') is not null then
    execute 'lock table public.review_request_messages in access exclusive mode';
    execute 'select count(*) from public.review_request_messages' into n;
    if n > 0 then raise exception '0087 down: review_request_messages has rows; not deleting them'; end if;
  end if;
  execute 'drop table if exists public.review_request_messages';
  execute 'drop function if exists public.review_request_messages_guard()';
end $$;
