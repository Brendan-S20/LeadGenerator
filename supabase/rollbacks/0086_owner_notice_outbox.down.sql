-- Rollback for 0086_owner_notice_outbox.sql. Hand-run only; see README.md.
--
-- Removes owner_notice_outbox (its index, constraints and policy go with it).
-- Refuses to run when it holds rows: unsent notices would be lost.

do $$
declare
  n bigint;
begin
  if to_regclass('public.owner_notice_outbox') is not null then
    execute 'select count(*) from public.owner_notice_outbox' into n;
    if n > 0 then raise exception '0086 down: owner_notice_outbox has rows; not deleting them'; end if;
  end if;
end $$;

drop table if exists public.owner_notice_outbox;
