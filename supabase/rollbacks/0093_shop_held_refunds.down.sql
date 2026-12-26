-- Rollback for 0093_shop_held_refunds.sql. Hand-run only; see
-- supabase/rollbacks/README.md.
--
-- Drops the index and the three columns (the column checks and the
-- "together" check go with them). Refuses while any held refund is stored:
-- dropping the columns would lose what an order still to be recorded needs.
-- The app works without the columns, as it did before 0093. Safe to run twice.
-- One DO block, so one statement; no BEGIN or COMMIT of its own.

do $$
declare
  held bigint;
begin
  if to_regclass('public.shop_order_events') is null or not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'shop_order_events' and column_name = 'payment_intent_id'
  ) then
    return;
  end if;
  lock table public.shop_order_events in access exclusive mode;
  execute 'select count(*) from public.shop_order_events where payment_intent_id is not null' into held;
  if held > 0 then
    raise exception '0093 down: % held refund(s) stored; check them first', held;
  end if;
  execute 'drop index if exists public.shop_order_events_payment_idx';
  execute 'alter table public.shop_order_events
    drop column if exists payment_intent_id, drop column if exists refund_cents, drop column if exists refund_full';
end $$;
