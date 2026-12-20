-- Rollback for 0086_owner_notice_outbox.sql. Hand-run only; see README.md.
--
-- Lock, count and drop happen in ONE statement (one DO block = one
-- transaction): the table is locked ACCESS EXCLUSIVE first, then counted, then
-- dropped, and the lock is held until the drop commits. No row can slip in
-- between the count and the drop, whether or not you wrap it in BEGIN/ROLLBACK.
--
-- Removes owner_notice_outbox (its index, constraints and policy go with it).
-- Refuses, changing nothing, when it holds rows: unsent notices would be lost.
-- Safe to run twice.

do $$
declare
  n bigint;
begin
  if to_regclass('public.owner_notice_outbox') is not null then
    execute 'lock table public.owner_notice_outbox in access exclusive mode';
    execute 'select count(*) from public.owner_notice_outbox' into n;
    if n > 0 then raise exception '0086 down: owner_notice_outbox has rows; not deleting them'; end if;
  end if;
  execute 'drop table if exists public.owner_notice_outbox';
end $$;
