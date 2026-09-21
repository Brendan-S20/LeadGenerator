-- The lead bridge, and reconciling tenants/sites with the generate-on-request
-- stores. Sprint 2026-09-21-f.
--
-- This migration only ever ADDS COLUMNS to tables this same migration set
-- created (tenants, sites, site_pages). It never touches public.leads,
-- public.outreach_drafts, public.runs, or northlight_backup_20260921: the one
-- reference to public.leads below is a nullable foreign key living entirely on
-- our own tenants table, which cannot alter leads' own rows, columns, or
-- constraints. Whatever writes public.leads today keeps working unmodified.

-- ------------------------------------------------------------------ lead bridge

-- A scraper lead becomes a prospect (a tenants row in 'preview' status) by
-- reference. Nullable because a tenant can also arrive by CONFIRM's own-typed
-- path or by direct operator entry, with no scraped lead behind it at all.
-- on delete set null rather than cascade or restrict: a lead being removed from
-- the scraper's own table must never be blocked by, or blow away, a tenant that
-- already exists because of it.
alter table tenants
  add column lead_id uuid references public.leads(id) on delete set null;

create index tenants_lead_idx on tenants(lead_id) where lead_id is not null;

-- ------------------------------------------------------- prospect-stage fields

-- src/app/_lib/sites/store.ts's ProspectRecord (slug, facts, proof, seed) is the
-- operator-authored input generate-on-request reads before a site exists. Those
-- fields land here rather than a separate table; see the reconciliation note in
-- 0001_init.sql's tenants comment for why. Renamed with a preview_ prefix so
-- neither is mistaken for the confirmed business_facts table or the live
-- ProofFeed a published site fetches fresh.
alter table tenants
  add column business_name     text,
  add column city              text,
  add column vertical          text,
  -- BusinessFacts-shaped (src/lib/schemas/site.ts), operator-authored, non-Google.
  -- Seeds a speculative preview only. INV-22.
  add column preview_facts     jsonb,
  -- ProofFeed-shaped. CHECK below forbids gbp_live anywhere in it, matching the
  -- refusal src/lib/pipeline/fixture-proof.ts's loadFixtureProof already performs
  -- in application code; this is the same rule enforced a second time, in the
  -- database, so a future write path that skips that loader cannot bypass it.
  add column preview_proof     jsonb,
  -- ADR-0010 presentation seed override. Null means "derive from slug", the
  -- documented default.
  add column presentation_seed text,
  add column preview_sent_at   timestamptz,
  add column replied_at        timestamptz,
  -- INV-10: unclaimed speculative previews are deleted at 90 days. Cleared or
  -- extended by application code once a tenant is claimed; the purge cron
  -- (commented in 0001_init.sql) only ever targets status = 'preview' rows with
  -- no subscription, so a claimed tenant past this timestamp is never at risk.
  add column purge_after       timestamptz not null default now() + interval '90 days';

alter table tenants
  add constraint tenants_preview_proof_no_gbp_live
  check (
    preview_proof is null or (
      not jsonb_path_exists(preview_proof, '$.aggregateProvenance ? (@ == "gbp_live")')
      and not jsonb_path_exists(preview_proof, '$.reviews[*].provenance ? (@ == "gbp_live")')
    )
  );

-- ----------------------------------------------------------- generation records

-- src/app/_lib/sites/store.ts's GenerationRecord (channel, costUsd, ms,
-- startedAt, finishedAt, qa) and FailureRecord (error, at, qa). sites already
-- carries gen_cost_usd, gen_ms and qa_report from 0001_init.sql; the four
-- columns below are what was missing to hold the rest of both shapes.
alter table sites
  add column channel     text,
  add column started_at  timestamptz,
  add column finished_at timestamptz,
  -- FailureRecord.error, for a row whose status is 'qa_failed' or an equivalent
  -- crash state. qa_report already carries FailureRecord.qa when the cause was
  -- the gate rather than an exception.
  add column last_error   text;

-- src/app/_lib/sites/store.ts's StoredSite.pages holds one full rendered HTML
-- document per path, served byte-identical on every later request with no
-- re-render, which is what makes a generation immutable once written. This
-- disagrees with docs/02's stated principle for site_pages, "structured content
-- as JSON, never raw HTML blobs." Per this sprint's instruction, the store is
-- the implemented truth: sections stays the canonical, structured field (and
-- the one docs/02 describes), and rendered_html is added alongside it as a
-- documented, flagged exception, a regenerable serving cache, not a second
-- source of truth. Flagged for the queen: docs/02 section 3 should note this
-- explicitly rather than continue to read as forbidding it.
alter table site_pages
  add column rendered_html text;
