-- Photo capture. docs/09-imagery.md, INV-14.
--
-- The owner has the photos on the phone in their pocket. This is the table that
-- gets them onto their site without a login, a password, or a dashboard.

create table photo_requests (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  pack          text not null,
  -- The token is the credential. Unguessable, single tenant, and it expires.
  token         text not null unique,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '30 days',
  last_opened_at timestamptz,
  completed_at  timestamptz
);

create index photo_requests_token on photo_requests(token) where completed_at is null;

-- Which slot each photo fills, so the renderer knows which one is the before.
alter table media
  add column slot text,
  add column photo_request_id uuid references photo_requests(id) on delete set null,
  -- A job photo carries the customer's home address in its GPS tags. That is
  -- not ours to publish, so nothing renders until it has been stripped.
  add column exif_stripped boolean not null default false;

alter table media
  add constraint media_owner_upload_is_stripped
  check (license <> 'owner_upload' or exif_stripped);

alter table photo_requests enable row level security;
create policy photo_requests_scoped on photo_requests for all
  using (owns_tenant(tenant_id)) with check (owns_tenant(tenant_id));

-- The upload page itself reads through a security-definer function keyed on the
-- token, never by relaxing RLS. See src/lib/photos/request.ts.
create or replace function photo_request_by_token(t text)
returns table (id uuid, tenant_id uuid, pack text, expires_at timestamptz, completed_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.tenant_id, r.pack, r.expires_at, r.completed_at
  from photo_requests r
  where r.token = t and r.expires_at > now();
$$;

-- select cron.schedule('purge-expired-photo-requests', '0 5 * * *',
--   $$delete from photo_requests where expires_at < now() - interval '30 days' and completed_at is null$$);
