-- 0065: social posts with owner approval or auto-post, the posting mode audit, and the tenant blog (issue #180).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run, after 0058 (posts
-- go to the Page 0058 connects). SOCIAL_POSTING_LIVE stays unset (false)
-- until it is applied.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY. Brendan, Nov 10 2026 at 2:30 PM ET, relayed by Helm: "Let each
-- business choose approve or auto-post". Each business picks approve-first
-- or auto-post; a new business starts on approve-first; every switch is
-- recorded with who made it and when. Auto-post still runs every content
-- and platform check before it posts.
--
-- WHAT IT ADDS.
--
--   social_posting_settings      one row per tenant: the mode ('approve' or
--                                'auto', default 'approve'), the audit row
--                                that set it, and the services already seen
--                                (so only a service new to the record drafts).
--                                No row reads as 'approve'.
--   social_posting_mode_changes  one row per switch: from, to, who (the
--                                owner's account id or an operator's), which
--                                kind of actor, and when. Insert only.
--   social_posts                 one row per draft per channel ('google',
--                                'facebook', 'instagram'), from a blog post,
--                                service, product or offer. The text, the
--                                photo (an owner upload), the link, the
--                                status, the approval (owner account id, or
--                                the mode change row for an auto approval,
--                                with a sha256 of the approved text and
--                                photo), the schedule, the failure reason as
--                                an identifier, the channel's post id and
--                                link, and the action_log row of the post.
--   blog_posts                   the tenant's blog: title, body, at most one
--                                photo, publish date.
--
-- The publishing job uses 0001's jobs table (ADR-0006): type 'social_post',
-- period the post id, so unique (tenant_id, type, period) keeps a double fire
-- from queueing a post twice. No change to jobs.
--
-- The posts consent is a consent_grants row of class 'posts' (0001; the
-- action_class enum already carries it). Every post writes an action_log row
-- against it (INV-1, INV-2); social_posts.action_log_id points at it.
--
-- WHAT IT NEVER HOLDS. No token (the Page token stays sealed in 0058), no
-- Meta or Google error text, no reviewer content.
--
-- ACCESS. Service role only, the 0046, 0055 and 0058 pattern: RLS on with no
-- policy, and every grant to public, anon and authenticated revoked. The
-- owner's /account pages read and write through the server, which applies
-- the approval rules; a session writing social_posts directly could mark a
-- post approved past them.
--
-- NUMBERING. Renumbered from 0060 to 0065 on 2026-11-13 (CR Product): 0062
-- and 0064 are already applied in production and 0063 keeps its slot, so
-- this file goes after them. It was 0060 when first drafted (main then
-- ended at 0058; #185 held 0057 and 0059).
--
-- MIRROR RELATIONSHIP. Column names follow src/lib/providers/db/social-posts.ts,
-- src/lib/social/post-state.ts and src/lib/providers/db/blog-posts.ts, and
-- src/lib/providers/db/social-posts-migration.test.ts checks this file
-- against them. The postgres adapters land once this file is applied.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.media') is null or to_regclass('public.action_log') is null then
    raise exception '0065: tenants, media or action_log not found';
  end if;
  if to_regclass('public.social_posts') is not null or to_regclass('public.blog_posts') is not null
     or to_regclass('public.social_posting_settings') is not null or to_regclass('public.social_posting_mode_changes') is not null then
    raise exception '0065: a table this migration adds already exists';
  end if;
end $$;

create table social_posting_mode_changes (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants (id) on delete cascade,
  from_mode         text not null check (from_mode in ('approve', 'auto')),
  to_mode           text not null check (to_mode in ('approve', 'auto')),
  changed_by        text not null check (length(btrim(changed_by)) between 1 and 128),
  changed_by_kind   text not null check (changed_by_kind in ('owner', 'operator')),
  changed_at        timestamptz not null default now(),
  constraint social_posting_mode_changes_moves check (from_mode <> to_mode),
  -- Only the business's owner may turn auto-post on; an operator may only turn it off (compliance M1, PR #189).
  constraint social_posting_mode_changes_auto_by_owner check (to_mode = 'approve' or changed_by_kind = 'owner'),
  constraint social_posting_mode_changes_id_tenant unique (id, tenant_id),
  -- The setting names its switch and that switch's result together (compliance N3, PR #189).
  constraint social_posting_mode_changes_id_tenant_mode unique (id, tenant_id, to_mode)
);

create index social_posting_mode_changes_tenant_idx on social_posting_mode_changes (tenant_id, changed_at desc);

comment on table social_posting_mode_changes is
  'Issue #180: every switch between approve-first and auto-post, with who and when. Insert only. Service role only.';

create table social_posting_settings (
  tenant_id         uuid primary key references tenants (id) on delete cascade,
  mode              text not null default 'approve' check (mode in ('approve', 'auto')),
  mode_change_id    uuid,
  known_services    text[],
  updated_at        timestamptz not null default now(),
  -- The mode is the result of the switch it names: auto can only point at a switch to auto,
  -- which only an owner may make (social_posting_mode_changes_auto_by_owner).
  constraint social_posting_settings_change_fkey foreign key (mode_change_id, tenant_id, mode) references social_posting_mode_changes (id, tenant_id, to_mode),
  -- Auto-post is only ever on because a recorded switch turned it on.
  constraint social_posting_settings_auto_recorded check (mode = 'approve' or mode_change_id is not null)
);

comment on table social_posting_settings is
  'Issue #180: the tenant''s posting mode (no row is approve-first) and the services already seen. Service role only.';

create table blog_posts (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references tenants (id) on delete cascade,
  slug            text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  title           text not null check (length(btrim(title)) between 1 and 120),
  body            text not null check (length(btrim(body)) between 1 and 10000),
  photo_media_id  uuid references media (id) on delete set null,
  publish_on      date not null,
  created_by      text not null check (length(btrim(created_by)) between 1 and 128),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint blog_posts_slug_once unique (tenant_id, slug)
);

create index blog_posts_tenant_idx on blog_posts (tenant_id, publish_on desc);

comment on table blog_posts is
  'Issue #180: the tenant''s blog, written by the owner. Service role only.';

create table social_posts (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references tenants (id) on delete cascade,
  channel           text not null check (channel in ('google', 'facebook', 'instagram')),
  source            text not null check (source in ('blog', 'service', 'product', 'promo')),
  source_id         text not null check (length(source_id) between 1 and 128),
  source_version    text not null check (length(source_version) between 1 and 64),
  status            text not null default 'drafted' check (status in ('drafted', 'approved', 'publishing', 'published', 'failed', 'skipped')),
  text              text not null check (length(text) <= 10000),
  photo_media_id    uuid references media (id) on delete set null,
  link_url          text check (link_url is null or (link_url ~ '^https://' and length(link_url) <= 2048)),
  owner_edited      boolean not null default false,
  scheduled_for     timestamptz,
  approval_kind     text check (approval_kind is null or approval_kind in ('owner', 'auto')),
  approved_by       text check (approved_by is null or length(btrim(approved_by)) between 1 and 128),
  approved_at       timestamptz,
  approved_hash     text check (approved_hash is null or approved_hash ~ '^[0-9a-f]{64}$'),
  attempts          int not null default 0 check (attempts >= 0),
  failure           text check (failure is null or failure in ('reconnect_needed', 'rejected', 'unavailable', 'rate_limited', 'not_connected', 'no_consent', 'checks', 'unrecorded', 'uncertain')),
  failed_at         timestamptz,
  external_id       text check (external_id is null or length(external_id) <= 200),
  external_url      text check (external_url is null or (external_url ~ '^https://' and length(external_url) <= 2048)),
  action_log_id     uuid references action_log (id),
  -- Idempotency: the key of the send in flight (post, channel, approved hash) and when it started.
  -- A later attempt on the same key asks the channel first and never posts twice.
  publish_key       text check (publish_key is null or length(publish_key) <= 200),
  send_started_at   timestamptz,
  published_at      timestamptz,
  skipped_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- One draft per channel per version of a source: a trigger that fires twice drafts once.
  constraint social_posts_once unique (tenant_id, channel, source, source_id, source_version),
  constraint social_posts_approval_whole check (
    (approval_kind is null and approved_by is null and approved_at is null and approved_hash is null)
    or (approval_kind is not null and approved_by is not null and approved_at is not null and approved_hash is not null)
  ),
  -- Nothing reaches approved, posting or posted without an approval.
  constraint social_posts_approved_carries_approval check (status not in ('approved', 'publishing', 'published') or approval_kind is not null),
  constraint social_posts_published_whole check (
    (status = 'published') = (published_at is not null)
    and (status <> 'published' or (action_log_id is not null and external_id is not null))
  ),
  constraint social_posts_failed_reason check (status <> 'failed' or failure is not null),
  constraint social_posts_skipped_dated check ((status = 'skipped') = (skipped_at is not null))
);

create index social_posts_tenant_idx on social_posts (tenant_id, created_at desc);
create index social_posts_due_idx on social_posts (scheduled_for) where status = 'approved';
-- The stuck sweep: posts left in publishing by a run that died mid-send.
create index social_posts_publishing_idx on social_posts (updated_at) where status = 'publishing';

comment on table social_posts is
  'Issue #180: one draft per channel per source, its approval (owner, or the auto-post mode change row), and its outcome. Service role only.';

-- -------------------------------------------------------------------- access

alter table social_posting_mode_changes enable row level security;
alter table social_posting_settings enable row level security;
alter table blog_posts enable row level security;
alter table social_posts enable row level security;
revoke all on table social_posting_mode_changes, social_posting_settings, blog_posts, social_posts from public, anon, authenticated, service_role;
grant select, insert on table social_posting_mode_changes to service_role;
grant select, insert, update on table social_posting_settings to service_role;
grant select, insert, update, delete on table blog_posts to service_role;
grant select, insert, update on table social_posts to service_role;

-- DOWN (by hand). Every table is new, so dropping them restores the schema
-- exactly; jobs rows of type 'social_post' are removed first. Each line below
-- starting "--   " is one line of the down script;
-- social-posts-migration.test.ts extracts and checks it.
--   delete from public.jobs where type = 'social_post';
--   drop table if exists public.social_posts;
--   drop table if exists public.blog_posts;
--   drop table if exists public.social_posting_settings;
--   drop table if exists public.social_posting_mode_changes;
