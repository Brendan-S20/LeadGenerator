-- 0092: one more owner notice kind, reply_unconfirmed (issue #69).
-- NOT APPLIED anywhere. Brendan approves it (label approval: migration) and it
-- is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- The email an owner gets when they disconnected, or turned drafted replies
-- off, while a reply was still unconfirmed. Only the list of allowed kinds on
-- public.owner_notice_outbox changes. No row, column, grant or policy changes,
-- and nothing here sends anything: the send stays behind its own constant.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY.

do $$
begin
  if to_regclass('public.owner_notice_outbox') is null then
    raise exception '0092 needs the owner notice outbox (0086)';
  end if;
end $$;

alter table public.owner_notice_outbox
  drop constraint owner_notice_outbox_kind_check,
  add constraint owner_notice_outbox_kind_check
    check (kind in ('gbp_change', 'reply_digest', 'reply_posted', 'reply_unconfirmed'));

-- DOWN (by hand, only while no reply_unconfirmed row exists).
--   alter table public.owner_notice_outbox
--     drop constraint owner_notice_outbox_kind_check,
--     add constraint owner_notice_outbox_kind_check
--       check (kind in ('gbp_change', 'reply_digest', 'reply_posted'));
