-- 0063: custom order requests with artwork files (issue #178, Shop 5 of 8, parent #173).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run. SHOP_ENABLED stays
-- unset (false) and CUSTOM_ORDER_INTAKE_APPROVED stays false until it is.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT CHANGES.
--
--   site_leads            the pack CHECK gains 'apparel_print', so a custom
--                         order request is a quote request like any other
--                         (ADR-0028): the owner's list, the lead_received
--                         email, the throttles and the purge all apply. The
--                         order fields ride in `extra`, inside 0025's 1 KB cap.
--                         A unique (tenant_id, id) is added so a file can name
--                         its request and its tenant together.
--   site_lead_files       new: one row per artwork file, the bytes in the row
--                         (bytea), at most 4 per request and 3 MB each, PNG,
--                         JPEG or PDF. The composite foreign key to
--                         site_leads (tenant_id, id) is ON DELETE CASCADE, so
--                         every delete of a request (the owner's, a
--                         requester's, the retention purge of ADR-0028 and
--                         ADR-0036) deletes its files in the same statement.
--                         There is no storage bucket and no object to orphan.
--
-- RULES HELD HERE, beside the application's
-- (src/lib/providers/db/custom-order-files.ts and src/lib/schemas/custom-order.ts).
--
--   - A file row names its tenant, and its request through (tenant_id,
--     lead_id), so it can never sit under another tenant's request.
--   - The bytes and the recorded size and hash agree.
--   - A file is never changed: no UPDATE grant, and a trigger refuses one for
--     any role that ever gets a wider grant.
--
-- ACCESS: RLS on with no policy, as 0025. Service role may select, insert
-- and delete; nobody may update. The owner reads through the signed-in
-- account route only, keyed by the session's tenant (ADR-0017).
--
-- NUMBERING. On origin/main 381eb1a (2026-11-12) the last migration is 0059.
-- Open PRs hold 0060 (#189), 0061 (#193, shop orders) and 0062 (#199). This
-- file was first 0061 and moved to 0063 when #193 took that number. Renumber
-- at merge if another lands first.
--
-- MIRROR RELATIONSHIP. Names and limits are kept in step with
-- src/lib/schemas/custom-order.ts and src/lib/providers/db/custom-order-files*.ts;
-- custom-order-migration.test.ts checks this file against them.
--
-- Precondition: tenants and site_leads exist; site_lead_files does not.

do $$
begin
  if to_regclass('public.tenants') is null or to_regclass('public.site_leads') is null then
    raise exception '0063: tenants or site_leads not found';
  end if;
  if to_regclass('public.site_lead_files') is not null then
    raise exception '0063: site_lead_files already exists';
  end if;
end $$;

-- ------------------------------------------------------ 1. site_leads, widened

alter table site_leads drop constraint site_leads_pack_check;
alter table site_leads add constraint site_leads_pack_check check (pack in (
  'trades_emergency',
  'trades_replacement',
  'showroom_retail',
  'auto_marine',
  'professional_b2b',
  'apparel_print'
));

alter table site_leads add constraint site_leads_tenant_id_key unique (tenant_id, id);

-- ------------------------------------------------------- 2. site_lead_files

create table site_lead_files (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants (id) on delete cascade,
  lead_id       uuid not null,
  position      smallint not null check (position between 0 and 3),
  filename      text not null check (length(filename) between 1 and 120 and filename !~ '[[:cntrl:]/\\]' and filename = btrim(filename)),
  content_type  text not null check (content_type in ('image/png', 'image/jpeg', 'application/pdf')),
  byte_size     integer not null check (byte_size between 1 and 3145728),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  data          bytea not null,
  created_at    timestamptz not null default now(),
  constraint site_lead_files_lead_fk foreign key (tenant_id, lead_id)
    references site_leads (tenant_id, id) on delete cascade,
  constraint site_lead_files_position_once unique (lead_id, position),
  constraint site_lead_files_bytes_match check (octet_length(data) = byte_size and encode(sha256(data), 'hex') = sha256)
);

create index site_lead_files_tenant_idx on site_lead_files (tenant_id, lead_id);

comment on table site_lead_files is
  'Issue #178: artwork files sent with a custom order request. Deleted with their site_leads row (ON DELETE CASCADE), so they follow its retention. Service role only.';

create function site_lead_files_guard_update() returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '0063: a stored file cannot be changed' using errcode = 'check_violation';
end;
$$;

create trigger site_lead_files_guard_update
  before update on site_lead_files
  for each row execute function site_lead_files_guard_update();

-- -------------------------------------------------------------------- access

alter table site_lead_files enable row level security;

revoke all on table site_lead_files from public, anon, authenticated, service_role;
grant select, insert, delete on table site_lead_files to service_role;
revoke all on function site_lead_files_guard_update() from public, anon, authenticated;

do $$
begin
  if has_table_privilege('anon', 'public.site_lead_files', 'SELECT') or has_table_privilege('authenticated', 'public.site_lead_files', 'SELECT') then
    raise exception '0063: site_lead_files is readable by a client role';
  end if;
  if has_table_privilege('service_role', 'public.site_lead_files', 'UPDATE') then
    raise exception '0063: site_lead_files is updatable';
  end if;
end $$;

-- DOWN (by hand). Reversal discards every stored artwork file and every
-- apparel_print request, so it runs only after the custom order code is
-- reverted, and only once those requests are deleted or exported under the
-- retention duty. Each line below starting "--   " is one line of the down
-- script; custom-order-migration.test.ts and
-- scripts/custom-order-scratch-proof.sh extract and run it.
--   drop table if exists public.site_lead_files;
--   drop function if exists public.site_lead_files_guard_update();
--   alter table public.site_leads drop constraint if exists site_leads_tenant_id_key;
--   delete from public.site_leads where pack = 'apparel_print';
--   alter table public.site_leads drop constraint site_leads_pack_check;
--   alter table public.site_leads add constraint site_leads_pack_check check (pack in ('trades_emergency', 'trades_replacement', 'showroom_retail', 'auto_marine', 'professional_b2b'));
