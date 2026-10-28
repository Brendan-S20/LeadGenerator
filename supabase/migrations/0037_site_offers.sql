-- 0037: site_offers, the owner's one seasonal offer banner (issue #67).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   site_offers  one row per tenant: the short offer the owner typed in
--                /account, an optional terms line, the first and last day it
--                shows (calendar days in the business's own time zone, both
--                inclusive), the account that set it and when. Saving
--                replaces the row; the owner may take it down, which deletes
--                it. The banner is added to each page as it is served, so it
--                comes down after ends_on with no regenerate.
--
-- Until this is applied, the postgres backend's reads fail and the serve path
-- shows no banner (a failed read never fails a page); the /account form's save
-- fails with the generic error. Nothing else reads or writes the table.
--
-- MIRROR RELATIONSHIP. The table name, the text lengths and the 92 day span
-- are kept in step with src/lib/providers/db/site-offers.ts, and
-- site-offers-migration.test.ts checks this file against it. The claims check
-- on the text (src/lib/pipeline/offer-banner.ts) runs before any write.
--
-- ACCESS: RLS on with the owns_tenant policy, as 0026. Application access goes
-- through the service-role db provider, every method keyed by tenant slug
-- (ADR-0017). No public, anon or authenticated table access; service_role may
-- select, insert, update and delete.
--
-- DOWN (by hand): drop table site_offers;
--
-- Precondition: tenants exists; site_offers does not.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0037: tenants not found; apply 0001 first';
  end if;
  if to_regclass('public.site_offers') is not null then
    raise exception '0037: site_offers already exists';
  end if;
end $$;

create table site_offers (
  tenant_id   uuid primary key references tenants(id) on delete cascade,
  offer_text  text not null check (length(btrim(offer_text)) between 1 and 90 and offer_text !~ '[\r\n]'),
  terms       text check (terms is null or (length(btrim(terms)) between 1 and 160 and terms !~ '[\r\n]')),
  starts_on   date not null,
  ends_on     date not null,
  set_by      text not null check (length(btrim(set_by)) between 1 and 128),
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  constraint site_offers_span_check check (ends_on >= starts_on and ends_on - starts_on <= 92)
);

comment on table site_offers is
  'Issue #67: one owner-set seasonal offer per tenant, shown as a banner on every page from starts_on through ends_on in the business''s time zone.';

create index site_offers_ends_on_idx on site_offers (ends_on);

alter table site_offers enable row level security;

create policy site_offers_tenant_scoped on site_offers for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

revoke all on table site_offers from public, anon, authenticated, service_role;
grant select, insert, update, delete on table site_offers to service_role;

do $$
begin
  if has_table_privilege('anon', 'public.site_offers', 'SELECT')
     or has_table_privilege('authenticated', 'public.site_offers', 'SELECT') then
    raise exception '0037: site_offers is readable by a client role';
  end if;
end $$;
