-- 0073: one open Business Profile manager invitation per location (issue #474).
--
-- NOT APPLIED. Brendan applies migrations by hand after approval.
--
-- 0051's `gbp_manager_invites_open_tenant` allows one open invitation per
-- tenant, so once location 1 is accepted, location 2 (issue #71) cannot be
-- invited. This adds which location an invitation is for and scopes the open
-- index to (tenant, location). Disconnect and removal already live on the
-- invitation row (`remove_requested_at`, `removed_at`, `last_failure*`), so
-- they are tracked per location from here.
--
-- `location_position` is `business_locations.position` (1 to 5). Not a foreign
-- key: location 1 is the business facts and may have no row. Every existing
-- invitation is location 1's, which the default records.

do $$
begin
  if not exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'gbp_manager_invites') then
    raise exception '0073 needs 0051 (gbp_manager_invites)';
  end if;
end $$;

alter table public.gbp_manager_invites
  add column location_position int not null default 1
  constraint gbp_manager_invites_location_position check (location_position between 1 and 5);

drop index public.gbp_manager_invites_open_tenant;

create unique index gbp_manager_invites_open_location
  on public.gbp_manager_invites (tenant_id, location_position)
  where state in ('invited', 'pending', 'accepted');

-- DOWN (by hand). Fails while any tenant has two open invitations: remove the
-- extra locations' access first, never delete a row to make it pass.
--   drop index public.gbp_manager_invites_open_location;
--   create unique index gbp_manager_invites_open_tenant on public.gbp_manager_invites (tenant_id) where state in ('invited', 'pending', 'accepted');
--   alter table public.gbp_manager_invites drop column location_position;
