-- 0093: keep a refund that arrived before its order (follow-up to #980).
-- NOT APPLIED anywhere. Brendan approves it (label approval: migration) and it
-- is applied by hand after a BEGIN ... ROLLBACK dry run, after 0066.
--
-- WHY. Stripe does not order its events. A refund of a shop charge that finds
-- no order was noted by event id, account, type and time only, so it could not
-- be matched when the order was recorded later, and that order showed as paid
-- although the buyer had their money back.
--
-- WHAT IT ADDS to shop_order_events: the payment intent id, the cents refunded
-- so far and whether that is the whole charge, set together on a held refund
-- (key evt_held_...) and null on every other row, with an index on
-- (account_id, payment_intent_id). No buyer name, email or address. No row is
-- changed, and no grant or policy: 0066's table grant (service_role select and
-- insert) covers new columns, and row security stays on.
--
-- The app behaves as it did before while these columns are absent, so the
-- deploy and this file can go in either order.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY. Safe to run
-- twice.

do $$
begin
  if to_regclass('public.shop_order_events') is null then
    raise exception '0093 needs the shop order events table (0066)';
  end if;
end $$;

alter table public.shop_order_events
  add column if not exists payment_intent_id text
    check (payment_intent_id is null or payment_intent_id ~ '^pi_[A-Za-z0-9_]{1,200}$'),
  add column if not exists refund_cents integer
    check (refund_cents is null or refund_cents between 0 and 100000000),
  add column if not exists refund_full boolean;

alter table public.shop_order_events
  drop constraint if exists shop_order_events_refund_together,
  add constraint shop_order_events_refund_together check (
    (payment_intent_id is null) = (refund_cents is null) and (payment_intent_id is null) = (refund_full is null)
  );

create index if not exists shop_order_events_payment_idx
  on public.shop_order_events (account_id, payment_intent_id)
  where payment_intent_id is not null;

-- DOWN: supabase/rollbacks/0093_shop_held_refunds.down.sql.
