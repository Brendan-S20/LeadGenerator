-- 0053: review replies keep the owner's approval of exact text, issue #69.
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0046 (it
-- references gbp_connections.id, which 0046 adds) and after #160's 0051 (the
-- manager model: a connection holds no token, and a reply posts as
-- CustomerReady's own manager account). REVIEW_REPLIES_LIVE and
-- GBP_ENABLED stay false in code until it is applied.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
-- NUMBERING: renumbered from 0050 to 0053 on Product's request. 0049 and 0050
-- are held by open drafts, 0051 by #160, which lands first.
--
-- WHY. 0001's review_replies has draft, status and action_log_id only. The
-- approval gate (ADR-0047) needs who approved, when, and a sha256 of the
-- approved text, so a reply whose text changed after approval can never post
-- after a database round trip. Also: which connected location the reply
-- posts to, which drafter wrote it, whether the owner changed it, and when it
-- posted.
--
-- WHAT IT CHANGES on review_replies. Additive columns only, and checks:
--   connection_id        the location the reply posts to; the reply's tenant
--                        is its connection's tenant (as reviews in 0046).
--   draft_source         'template' or 'model'.
--   owner_edited         true once the owner changed the draft.
--   approved_by          the owner account that approved (never a system id).
--   approved_at, approved_text_hash
--                        set together, with approved_by, or not at all.
--   published_at         set exactly when status is 'published'.
--   updated_at
-- An approved or published row must carry its approval.
--
-- WHAT IT NEVER HOLDS. The reviewer's name or the review's text: those stay in
-- reviews, which the 29-day purge empties, and a reply row cascades away with
-- its review (0001's on delete cascade), so a draft that used the reviewer's
-- first name goes with it (INV-6).
--
-- ACCESS. 0001 gave review_replies the tenant_scoped policy, which lets an
-- owner's session write rows directly, past the draft rules and the approval
-- hash. This drops it, as 0046 did for gbp_connections and reviews: RLS stays
-- on with no policy, so only service_role (the app, server side) reads or
-- writes.
--
-- Preconditions, checked below before anything changes: 0046 is applied
-- (gbp_connections.id and its (id, tenant_id) unique key exist, which the new
-- foreign key needs), and review_replies is empty. It has had 0 rows since
-- 0001, and the new not-null connection_id has no value to backfill.

do $$
begin
  if to_regclass('public.review_replies') is null or to_regclass('public.gbp_connections') is null then
    raise exception '0053: review_replies or gbp_connections not found';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'gbp_connections' and column_name = 'id'
  ) then
    raise exception '0053: apply 0046 first (gbp_connections.id is missing)';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'gbp_connections_id_tenant_key' and conrelid = 'public.gbp_connections'::regclass
  ) then
    raise exception '0053: apply 0046 first (gbp_connections_id_tenant_key is missing)';
  end if;
  if exists (select 1 from review_replies) then
    raise exception '0053: review_replies has rows; this migration assumes it is empty';
  end if;
end $$;

alter table review_replies
  add column connection_id uuid not null,
  add column draft_source text not null default 'template' check (draft_source in ('template', 'model')),
  add column owner_edited boolean not null default false,
  add column approved_by text check (approved_by is null or length(btrim(approved_by)) between 1 and 128),
  add column approved_at timestamptz,
  add column approved_text_hash text check (approved_text_hash is null or approved_text_hash ~ '^[0-9a-f]{64}$'),
  add column published_at timestamptz,
  add column updated_at timestamptz not null default now();

alter table review_replies
  add constraint review_replies_connection_tenant_fkey
    foreign key (connection_id, tenant_id) references gbp_connections (id, tenant_id) on delete cascade,
  add constraint review_replies_draft_length check (length(btrim(draft)) between 2 and 1000),
  add constraint review_replies_approval_whole check (
    (approved_by is null and approved_at is null and approved_text_hash is null)
    or (approved_by is not null and approved_at is not null and approved_text_hash is not null)
  ),
  add constraint review_replies_approved_carries_approval check (
    status not in ('approved', 'published') or approved_by is not null
  ),
  add constraint review_replies_published_dated check ((status = 'published') = (published_at is not null));

create index review_replies_tenant_idx on review_replies (tenant_id, status);

drop policy if exists tenant_scoped on review_replies;
revoke all on review_replies from public, anon, authenticated;

-- DOWN (by hand), only while review_replies is still empty. Before this file,
-- anon, authenticated and service_role held all privileges on the table
-- (Supabase's default privileges) and it carried 0001's tenant_scoped policy.
-- Each line below starting "--   " is one line of the down script.
--   grant all on public.review_replies to anon, authenticated;
--   create policy tenant_scoped on public.review_replies for all using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));
--   drop index if exists public.review_replies_tenant_idx;
--   alter table public.review_replies drop constraint review_replies_published_dated, drop constraint review_replies_approved_carries_approval,
--     drop constraint review_replies_approval_whole, drop constraint review_replies_draft_length, drop constraint review_replies_connection_tenant_fkey;
--   alter table public.review_replies drop column updated_at, drop column published_at, drop column approved_text_hash, drop column approved_at,
--     drop column approved_by, drop column owner_edited, drop column draft_source, drop column connection_id;
