-- 0033: the SSL state of the owner's own domain (ADR-0035, issue #42).
-- APPLIED to elbcbgvlkhavoebnepes 2026-10-18 at 2:07 AM ET,
-- version 20261018060728 (name 0033_tenant_domain_ssl),
-- after a BEGIN ... ROLLBACK dry run and before this code deployed. Brendan
-- approved the merge at 1:19 AM ET Oct 18. It goes in after 0027: with DATA_BACKEND=postgres the tenant_domains
-- adapter selects and writes `ssl_status`, so serving this code against a
-- database with 0027 and no 0033 makes every domain read on /account fail,
-- and the Domain section hides itself (`unsupported`). No custom domain can
-- serve before 0027 anyway.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHY THIS EXISTS. The Domain section used to say "Your site is live on this
-- domain, with SSL." from verification alone. Now the adapter reads Vercel's
-- certificate list (GET /v8/certs) at each attach and check, and the section
-- shows the SSL line only when the cert is issued and resolve_custom_domain
-- actually serves the tenant. The last answer is kept here so /account reads
-- it without a call to Vercel on every page view:
--   pending   no current cert for the apex and www yet
--   issued    a current cert names the apex and one names www
--   failed    the only cert for the apex has expired
-- Null means no check has written it yet (a row from before 0033).
--
-- MIRROR RELATIONSHIP.
--
--   tenant_domains.ssl_status  <- TenantDomainRow.ssl (src/lib/providers/db/types.ts)
--
-- The values are SSL_STATUSES in src/lib/providers/db/tenant-domains.ts, the
-- column is in TENANT_DOMAIN_COLS in tenant-domains-postgres.ts, and
-- ssl-status-migration.test.ts checks this file against both.
--
-- SERVING IS UNCHANGED. resolve_custom_domain (0027) does not read this
-- column: a verified domain serves as before. The SSL state only decides what
-- the owner is told.
--
-- ACCESS: 0027's posture stays (RLS on, the tenant policy, service_role only).
-- 0027 grants UPDATE on named columns only, so this adds `ssl_status` to them.
--
-- Precondition: tenant_domains exists without the column
--   select column_name from information_schema.columns
--   where table_name = 'tenant_domains' and column_name = 'ssl_status';  -- no rows

do $$
begin
  if to_regclass('public.tenant_domains') is null then
    raise exception '0033: tenant_domains not found; apply 0027 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tenant_domains' and column_name = 'ssl_status'
  ) then
    raise exception '0033: tenant_domains.ssl_status already exists';
  end if;
end $$;

-- ------------------------------------------------------------------ column

alter table tenant_domains
  add column ssl_status text
  constraint tenant_domains_ssl_status_check check (ssl_status is null or ssl_status in ('pending', 'issued', 'failed'));

grant update (ssl_status) on table tenant_domains to service_role;

-- ------------------------------------------------------------ postcondition

-- Refuses the transaction unless the column exists as nullable text with its
-- CHECK, service_role can update it, and RLS is still on.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tenant_domains' and column_name = 'ssl_status'
      and data_type = 'text' and is_nullable = 'YES'
  ) then
    raise exception '0033: public.tenant_domains.ssl_status is missing, not text, or not nullable';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = to_regclass('public.tenant_domains') and conname = 'tenant_domains_ssl_status_check' and contype = 'c'
  ) then
    raise exception '0033: public.tenant_domains has no tenant_domains_ssl_status_check';
  end if;
  if not has_column_privilege('service_role', 'public.tenant_domains', 'ssl_status', 'UPDATE') then
    raise exception '0033: service_role cannot update tenant_domains.ssl_status';
  end if;
  if not (select relrowsecurity from pg_class where oid = to_regclass('public.tenant_domains')) then
    raise exception '0033: RLS is off on public.tenant_domains';
  end if;
end $$;

-- ------------------------------------------------------------------ reverse
--
-- Additive: one nullable column and one column grant, nothing existing is
-- altered. Reversal, by hand, only after rolling back the code that reads
-- and writes `ssl_status` (dropping the column also drops its CHECK and its
-- grant; the stored SSL states are lost and the next check writes them
-- again):
--
--   alter table tenant_domains drop column if exists ssl_status;
