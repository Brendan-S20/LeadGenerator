-- Subscriptions live flag: the subscription's own mode at the billing
-- provider. Sprint 2026-09-27-hh, platform-engineer, L10-gg4 (docs/03-compliance.md,
-- INV-28, "Ruling 2026-09-27 (sprint hh), the live billing lines and the
-- past-due control", the key and condition (a)).
-- NOT APPLIED by the author. The queen applies migrations, after the
-- scratch-Postgres suite.
--
-- WHY THIS EXISTS. The account page chooses each mode-worded line (the active
-- state line, the renewal line) by the subscription record's OWN live or test
-- flag, copied from Stripe's `livemode` on the subscription's objects when the
-- record is written, never from BILLING_LIVE_ENABLED, the key prefix, NODE_ENV
-- or the host. `subscriptions` had no such column, so the postgres store could
-- not hold the flag and every record reads it as null, which renders neither
-- version of those lines.
--
-- WHAT IT DOES. One nullable boolean column, `subscriptions.live`:
--
--   true   live mode at the provider
--   false  test mode (the fake, or Stripe test mode)
--   null   not known: no billing event has written it yet
--
-- NO DEFAULT, and no backfill here. Condition (a): the column is added
-- nullable and never defaulted, and a backfill writes it only from Stripe's
-- own object. Existing rows stay null until the next billing event for the
-- subscription writes it (`handleBillingEvent`, from the event's `test`).
-- Nothing else changes: no policy, no grant, no trigger, no index. RLS on
-- `subscriptions` (0003) is unchanged and covers the new column.
--
-- Receipt rows need no column: each receipt's own flag rides in the
-- `receipts` jsonb array (`live` on each element), as its other fields do.
--
-- JOIN POINT (integrations-engineer, `src/lib/providers/db/`): the postgres
-- store already hands `live` to `subscriptions.upsert` beside the scalar
-- columns and reads `live` off the row when present
-- (`src/app/_lib/billing/store.ts`). Until the db provider's
-- `SubscriptionFields`, `SUB_COLS`, `SubRaw` and upsert carry `live`, and its
-- `Receipt` schema carries `live` and the `invoice.paid` row, applying this
-- changes nothing observable: the column stays null.

alter table subscriptions
  add column if not exists live boolean;

comment on column subscriptions.live is
  'The subscription''s own mode at the billing provider (Stripe livemode): true live, false test, null unknown. Never defaulted; written only from the provider''s own objects (docs/03 INV-28, sprint hh ruling).';

-- ------------------------------------------------------------------ reverse
--
-- Additive: one nullable column. Dropping it loses only the flag, after which
-- every record reads null again and the account page renders neither mode's
-- lines, which is the safe side. By hand:
--
--   alter table subscriptions drop column if exists live;
