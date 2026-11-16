-- ============================================================================
-- MIGRATION GATE: needs-brendan, NOT APPLIED.
-- Do not apply this anywhere (production, preview or the live north-leads
-- project) until Brendan approves it in writing on the PR. The code in the
-- same PR (issue #221) ships without it: new prospects record their pack, and
-- an operator can set a missing one on /ops. This file only fills the gap for
-- tenants created before that.
-- ============================================================================
--
-- 0067: backfill tenants.vertical from the /start request a prospect was made
-- from (issue #221, refs #66, #219, #220).
--
-- Apply by hand after a BEGIN ... ROLLBACK dry run, reading the NOTICE lines
-- first. One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so
-- it runs inside the caller's transaction.
--
-- WHY. The photo link mint reads the pack from tenants.vertical and refuses
-- `no_pack` without one. Before #221 no app path wrote that column for a new
-- tenant, so in production only reds-roofing has one.
--
-- WHAT IT DOES. Data only, no schema change. For each tenant whose vertical
-- IS NULL, it finds the trade_intake_requests rows the console would match to
-- it (the same business name and the same phone digits, the rule in
-- src/app/_lib/ops/intake-write.ts `matchingRequest`), maps each request's
-- trade to a pack, and fills the vertical only when that is unambiguous:
--   * at least one matching request;
--   * every matching request's trade maps to a pack (an unknown trade on any
--     of them leaves the tenant alone);
--   * all of them map to the same pack.
-- A tenant with a vertical already set is never touched, valid or not. A
-- tenant with no matching request is left for an operator to set on /ops.
-- Detroit Doo Disposal is excluded by slug and by name, whatever it matches.
--
-- THE MAP. trade_pack below MIRRORS INTAKE_TRADES in
-- src/app/_lib/intake/schema.ts, the one trade-to-pack map the intake form,
-- the prospect writer and the generator's pack pin read. It is not a second
-- source: src/app/_lib/ops/backfill-vertical-migration.test.ts fails if the
-- two differ by one entry.
--
-- REVERSAL. Every row filled raises one NOTICE, `0067 filled <slug> <pack>`.
-- To undo, set vertical back to null for exactly those slugs:
--   update tenants set vertical = null where slug in (<the slugs from the NOTICEs>);
--
-- NUMBERING. main holds up to 0066 on 2026-11-16 (0060 and 0061 were
-- reserved by drafts that did not land on main). This takes 0067; renumber
-- at merge if another lands first.
--
-- Precondition: tenants (0001) and trade_intake_requests (0028) exist.

do $$
declare
  filled record;
begin
  if to_regclass('public.tenants') is null or to_regclass('public.trade_intake_requests') is null then
    raise exception '0067 needs tenants and trade_intake_requests';
  end if;

  for filled in
    with trade_pack (trade, pack) as (
      values
        ('plumbing', 'trades_emergency'),
        ('drains', 'trades_emergency'),
        ('hvac', 'trades_emergency'),
        ('locksmith', 'trades_emergency'),
        ('roofing', 'trades_replacement'),
        ('siding', 'trades_replacement'),
        ('windows', 'trades_replacement'),
        ('remodeling', 'trades_replacement'),
        ('auto_repair', 'auto_marine'),
        ('marine', 'auto_marine')
    ),
    candidates as (
      select
        t.id as tenant_id,
        t.slug,
        t.business_name,
        regexp_replace(regexp_replace(coalesce(t.preview_facts ->> 'phone', ''), '\D', '', 'g'), '^1(\d{10})$', '\1') as digits
      from public.tenants t
      where t.vertical is null
        and t.business_name is not null
        and t.slug not like 'detroit-doo%'
        and t.business_name not ilike '%doo disposal%'
    ),
    matches as (
      select c.tenant_id, c.slug, tp.pack
      from candidates c
      join public.trade_intake_requests r
        on r.business_name = c.business_name
       and regexp_replace(regexp_replace(r.phone, '\D', '', 'g'), '^1(\d{10})$', '\1') = c.digits
      left join trade_pack tp on tp.trade = r.trade
      where length(c.digits) >= 10
    ),
    unambiguous as (
      select tenant_id, slug, min(pack) as pack
      from matches
      group by tenant_id, slug
      having count(*) filter (where pack is null) = 0
         and count(distinct pack) = 1
    )
    update public.tenants t
       set vertical = u.pack
      from unambiguous u
     where t.id = u.tenant_id
       and t.vertical is null
    returning t.slug, t.vertical
  loop
    raise notice '0067 filled % %', filled.slug, filled.vertical;
  end loop;
end
$$;
