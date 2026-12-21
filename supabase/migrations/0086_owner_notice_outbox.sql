-- 0086: a durable outbox for the owner notices we promise within 48 hours
-- (issues #64 and #69; Terms section 3, INV-2).
-- NOT APPLIED anywhere. Brendan approves it on the PR (label approval: migration)
-- and it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One row per notice owed: the profile change email, the review reply digest and
-- the reply posted email. A row is written in the same request that made the
-- notice due; a cron drains it and retries until it is sent. The payload holds
-- our own values only (INV-6): never a review, a reviewer's name or Google's text.
-- Nothing here sends anything; every send stays behind its approval constant.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0086 needs the tenants table (0001)';
  end if;
end $$;

create table public.owner_notice_outbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kind text not null check (kind in ('gbp_change', 'reply_digest', 'reply_posted')),
  -- Makes enqueue idempotent: the same write or the same reply is never queued twice.
  dedupe_key text not null check (length(dedupe_key) between 1 and 200),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  -- created_at plus 48 hours: the promise. A row still unsent after it is overdue.
  due_by timestamptz not null,
  attempts integer not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 80),
  sent_at timestamptz,
  gave_up_at timestamptz,
  unique (tenant_id, kind, dedupe_key)
);

create index owner_notice_outbox_pending on public.owner_notice_outbox (created_at)
  where sent_at is null and gave_up_at is null;

-- Service role only. Supabase's default privileges grant ALL on a new public
-- table to anon, authenticated and service_role, so revoke explicitly from all
-- of them, then grant service_role only what the postgres outbox store uses:
-- select (pending, read-back), insert (enqueue upsert, ON CONFLICT DO NOTHING)
-- and update (markSent, markFailed). It never deletes.
alter table public.owner_notice_outbox enable row level security;
revoke all on public.owner_notice_outbox from public, anon, authenticated, service_role;
grant select, insert, update on public.owner_notice_outbox to service_role;
-- Explicit deny for the client roles, so the table has a policy (no
-- rls_enabled_no_policy finding) and "service role only" is stated here.
-- service_role bypasses RLS.
create policy owner_notice_outbox_no_client_access on public.owner_notice_outbox
  for all to anon, authenticated using (false) with check (false);

-- DOWN (by hand).
--   drop table public.owner_notice_outbox;
