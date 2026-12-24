-- 0090: a durable record of each try to post a review reply, issue #69.
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run.
-- REVIEW_REPLIES_LIVE and GBP_ENABLED stay false in code until it is applied;
-- without this table the code refuses to post.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY.
--
-- WHY. A call to Google whose answer is lost may still have posted the reply.
-- The app writes a row here just before the call, and removes it once the post
-- is recorded or is known not to have happened.
--
-- WHAT IT CHANGES. One new table, empty. No existing table, row, column,
-- grant or policy changes. No key to reviews or review_replies on purpose: a
-- disconnect and the cache purge delete those rows, and the record must
-- outlive them. A deleted tenant takes its records with it.
--
-- WHAT IT NEVER HOLDS. The reply's words (only their sha256), the review's
-- text or the reviewer's name (INV-6).
--
-- ACCESS. RLS on with no policy and no client grant: service_role only, which
-- gets what the store uses (insert with on conflict do nothing, read, delete).

create table if not exists public.review_reply_attempts (
  review_id text primary key,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  connection_id uuid not null,
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  attempted_at timestamptz not null
);

create index if not exists review_reply_attempts_tenant_idx on public.review_reply_attempts (tenant_id);

alter table public.review_reply_attempts enable row level security;
revoke all on public.review_reply_attempts from public, anon, authenticated, service_role;
grant select, insert, delete on public.review_reply_attempts to service_role;

-- DOWN (by hand). Loses any open record, so only with REVIEW_REPLIES_LIVE false.
--   drop table if exists public.review_reply_attempts;
