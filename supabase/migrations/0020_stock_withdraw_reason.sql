-- Stock withdraw reason: the closed reason code a stock photo was withdrawn
-- for, on the library row. Sprint 2026-09-28-jj, platform-engineer A, INV-29
-- P3 notice ruling condition SR1 (docs/03-compliance.md, INV-29, "Ruling
-- 2026-09-28 (sprint jj)"). Numbered after platform B's 0019 on the queen's
-- instruction.
-- NOT APPLIED by the author. The queen applies migrations, after the
-- scratch-Postgres suite.
--
-- WHY THIS EXISTS. SR1: a withdraw requires exactly one of
-- `broke_photo_rules`, `rights_request`, `source_removed`, and records the
-- code on the library row. The P3 customer notice's `reason_line` is chosen by
-- it, so a withdrawal's reason must outlive the run that made it: a re-dress
-- re-run days later sends the notice from the recorded code, never from what
-- an operator types then. `stock_photos` had no column for it.
--
-- WHAT IT DOES. One nullable text column, `stock_photos.withdraw_reason`, and
-- two CHECKs:
--
--   stock_photos_withdraw_reason_code  the value is null or one of the three
--                                      codes (no free text can be stored);
--   stock_photos_withdraw_reason_state only a withdrawn row carries one.
--
-- 0011's guard already makes it write-once: the only move into `withdrawn` is
-- from `approved`, a withdrawn row has no permitted move after it, so the code
-- cannot change once written. One column grant for the service role, beside
-- 0011's withdraw columns. Nothing else changes: no policy, no trigger, no
-- index. Rows withdrawn before this migration keep null (their reason is the
-- takedown's ops_audit row, if any).
--
-- NOT REQUIRED BY THE DATABASE, deliberately. A trigger refusing a withdrawal
-- with no code would break every withdraw from the moment this applies until
-- the adapter writes the column, and an urgent takedown must never fail on
-- deploy order. The app refuses a withdraw without a code before any write
-- (`parseWithdrawReason`, `src/app/_lib/media/stock-takedown.ts`, and the CLI).
-- A follow-up migration can add the trigger once the adapter has shipped.
--
-- JOIN POINT (integrations-engineer, `src/lib/providers/db/`):
-- `StockWithdrawal` gains `reason`, `StockPhotoRow` gains `withdrawReason`;
-- the postgres adapter writes `withdraw_reason` in `stockPhotos.withdraw` and
-- selects it, the fake mirrors it. The platform already hands `reason` to
-- `withdraw` (`withdrawStockPhotos`); the adapter ignores it until then.
--
-- PRECONDITION: none. Additive on an existing table.

alter table stock_photos
  add column if not exists withdraw_reason text;

alter table stock_photos
  add constraint stock_photos_withdraw_reason_code check (
    withdraw_reason is null or withdraw_reason in ('broke_photo_rules', 'rights_request', 'source_removed')
  );

alter table stock_photos
  add constraint stock_photos_withdraw_reason_state check (
    withdraw_reason is null or status = 'withdrawn'
  );

grant update (withdraw_reason) on table stock_photos to service_role;

comment on column stock_photos.withdraw_reason is
  'Why the photo was withdrawn: broke_photo_rules, rights_request or source_removed (docs/03 INV-29 P3 ruling, SR1). Null unless withdrawn; write-once by 0011''s guard. Never free text.';

-- ------------------------------------------------------------------ reverse
--
-- Additive: one column, two CHECKs, one column grant. Dropping the column
-- loses the recorded codes; the takedown's ops_audit rows still carry each
-- code (`stock.withdraw`, detail.reason), and the re-dress re-run reads them
-- there when the row has none. By hand:
--
--   revoke update (withdraw_reason) on table stock_photos from service_role;
--   alter table stock_photos drop constraint if exists stock_photos_withdraw_reason_state;
--   alter table stock_photos drop constraint if exists stock_photos_withdraw_reason_code;
--   alter table stock_photos drop column if exists withdraw_reason;
