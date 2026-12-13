-- 0078: save a location and its audit event in one transaction (issue #62).
--
-- NOT APPLIED. Brendan applies migrations by hand after approval. One plain
-- file: no BEGIN or COMMIT, nothing CONCURRENTLY.
--
-- WHY. The "Extra location" charge starts and stops with these rows
-- (src/app/_lib/locations/charged-change.ts). Written one at a time, a failed
-- event left the row and the charge disagreeing. The event is stamped with the
-- billed moment, not the database's clock, so the interval matches the charge.
--
-- Only `commit` in store-postgres.ts calls it, and nothing calls that yet.
-- Apply before anything does; without it every such save fails and saves nothing.
--
-- DOWN (by hand):
--   drop function public.save_business_location(uuid, uuid, uuid, jsonb, text, timestamptz);
--
-- Precondition: 0044 applied.

do $$
begin
  if to_regclass('public.business_locations') is null or to_regclass('public.location_events') is null then
    raise exception '0078: location tables not found; apply 0044 first';
  end if;
  if to_regprocedure('public.save_business_location(uuid, uuid, uuid, jsonb, text, timestamptz)') is not null then
    raise exception '0078: save_business_location already exists';
  end if;
end $$;

-- p_row holds business_locations' written columns. It replaces the row at its
-- position that is not removed, or inserts one under p_location_id. A retry
-- with the same ids changes nothing.
create function public.save_business_location(
  p_tenant_id uuid,
  p_location_id uuid,
  p_event_id uuid,
  p_row jsonb,
  p_nap_sha256 text,
  p_at timestamptz
) returns void
language plpgsql security invoker set search_path = public as $$
declare
  r business_locations;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text, 78));
  if exists (select 1 from location_events where id = p_event_id) then
    return;
  end if;
  r := jsonb_populate_record(null::business_locations, p_row);

  select id into v_id from business_locations
    where tenant_id = p_tenant_id and position = r.position and status <> 'removed'
    for update;

  if v_id is not null then
    update business_locations set
      slug = r.slug, display_name = r.display_name, service_area_only = r.service_area_only,
      street = r.street, city = r.city, region = r.region, postal_code = r.postal_code,
      phone = r.phone, hours = r.hours, service_area = r.service_area, services = r.services,
      licenses = r.licenses, gbp_location_id = r.gbp_location_id, status = r.status,
      confirmed_by = r.confirmed_by, confirmed_at = r.confirmed_at,
      removed_by = r.removed_by, removed_at = r.removed_at
    where id = v_id;
  else
    v_id := p_location_id;
    insert into business_locations (
      id, tenant_id, position, slug, display_name, service_area_only, street, city, region,
      postal_code, phone, hours, service_area, services, licenses, gbp_location_id, status,
      confirmed_by, confirmed_at, removed_by, removed_at
    ) values (
      v_id, p_tenant_id, r.position, r.slug, r.display_name, r.service_area_only, r.street, r.city, r.region,
      r.postal_code, r.phone, r.hours, r.service_area, r.services, r.licenses, r.gbp_location_id, r.status,
      r.confirmed_by, r.confirmed_at, r.removed_by, r.removed_at
    ) on conflict (id) do nothing;
  end if;

  if r.status in ('confirmed', 'removed') then
    insert into location_events (id, tenant_id, location_id, kind, actor, nap_sha256, created_at)
    values (
      p_event_id, p_tenant_id, v_id, r.status,
      case r.status when 'confirmed' then r.confirmed_by else r.removed_by end,
      p_nap_sha256, p_at
    );
  end if;
end $$;

revoke all on function public.save_business_location(uuid, uuid, uuid, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.save_business_location(uuid, uuid, uuid, jsonb, text, timestamptz) to service_role;
