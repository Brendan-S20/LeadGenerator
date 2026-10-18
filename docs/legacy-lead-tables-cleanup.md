# Legacy lead tables: inventory for a separate cleanup

Issue #22. Written 2026-10-16 alongside `supabase/migrations/0029_lock_legacy_lead_tables.sql`,
which locks the tables below to the service role and drops nothing. This file lists everything
in this repository tied to the old lead project, so a later cleanup can remove it in one pass.
It decides nothing on its own. Deleting rows or tables touches third-party data (Google Maps
Content, docs/03-compliance.md ruling 2026-09-23), so the cleanup goes to the
`compliance-officer` before it merges.

## What the old lead project left in the database

Created outside this repository's migrations, on the north-leads Supabase project that also
carries the CustomerReady schema.

| Object | What it is | State after 0029 |
|---|---|---|
| `public.leads` | 546 rows scraped from Google Maps (compliance ruling 2026-09-23). Pointer-use only: `website_url` read in process, row selection, `tenants.lead_id`. | RLS on, no policy, service_role only |
| `public.outreach_drafts` | 181 drafts generated from those rows. Forbidden outright by the same ruling (ToS 3.2.3(c)). | RLS on, no policy, service_role only |
| `public.runs` | The scraper's run log. | RLS on, no policy, service_role only |
| Policy `"authenticated full access"` on each of the three | FOR ALL, TO authenticated, USING true, WITH CHECK true | Dropped by 0029 |
| Schema `northlight_backup_20260921` | A second copy of the 546 lead rows, taken 2026-09-21. The ruling says nothing reads it. | Not touched by 0029. Its grants were not checked; see "Not verified" below. |
| Sequences, triggers and functions on the three tables | Unknown to this repository. 0029 revokes anon and authenticated from any sequence the tables own. | Run the catalog queries below before cleanup |

Catalog queries for whoever runs the cleanup (read only):

```sql
-- triggers on the legacy tables
select event_object_table, trigger_name, action_statement
  from information_schema.triggers
 where event_object_schema = 'public' and event_object_table in ('leads', 'outreach_drafts', 'runs');

-- functions whose body names a legacy table
select n.nspname, p.proname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname not in ('pg_catalog', 'information_schema')
   and p.prosrc ~* '\m(leads|outreach_drafts|runs)\M';

-- views that depend on them
select distinct v.relname as view_name
  from pg_depend d
  join pg_rewrite r on r.oid = d.objid
  join pg_class v on v.oid = r.ev_class
 where d.refobjid in ('public.leads'::regclass, 'public.outreach_drafts'::regclass, 'public.runs'::regclass)
   and v.oid not in ('public.leads'::regclass, 'public.outreach_drafts'::regclass, 'public.runs'::regclass);

-- grants on the backup schema and its tables
select grantee, table_name, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'northlight_backup_20260921';
```

## What this repository holds that points at them

| File | Tie | Cleanup action |
|---|---|---|
| `supabase/migrations/0004_lead_bridge_and_generation_fields.sql` | Adds `tenants.lead_id uuid references public.leads(id) on delete set null` and `tenants_lead_idx`. | Applied migration, never edited. A new migration drops the column and index before `public.leads` is dropped, or the drop fails on the FK. |
| `supabase/migrations/0029_lock_legacy_lead_tables.sql` | This lockdown. | Stays. It is history. |
| `src/lib/providers/db/types.ts` (`leadId` on the tenant type and its input) | Carries `tenants.lead_id`. | Remove with the column. |
| `src/lib/providers/db/postgres.ts` (`lead_id` in the tenant column list, the zod row, the mapper and the insert) | Reads and writes `tenants.lead_id`. No code path passes a non-null value today. | Remove with the column. |
| `src/lib/providers/db/fake.ts` (`leadId`) | The fake's copy of the same field. | Remove with the column. |
| `src/lib/providers/db/postgres.test.ts`, `src/app/_lib/sites/store.pg.test.ts` | Assert `lead_id: null`. | Update with the column. |
| `src/app/_lib/testing/scratch-postgres.ts` | Stubs `public.leads (id uuid primary key)` so 0004 applies, and spares `leads` in `reset()`. | Remove the stub and the exception once 0004's FK is gone. |
| `src/lib/providers/db/legacy-lead-tables.test.ts`, `src/lib/providers/db/legacy-lead-tables.pg.test.ts` | Tests for 0029. | Retire when the tables are dropped. The sweep for open policies in the unit test is worth keeping. |
| `supabase/checks/legacy_lead_tables_lockdown_check.sql` | Live check for 0029. Passes vacuously once the tables are gone. | Retire with the tables. |
| `supabase/checks/tenant_isolation_check.sql`, `supabase/migrations/0001_init.sql`, `0019_customer_view_and_purge_guard.sql`, `src/lib/pipeline/discover/store.ts`, `scripts/import-prospect.ts`, `src/app/_lib/sites/import-cli.ts`, `src/app/_lib/sites/postgres.ts` | Comments stating they never read or write the legacy tables or `lead_id`. | Leave applied migrations alone; trim the others when convenient. |
| `docs/03-compliance.md` (ruling 2026-09-23 and amendments), `docs/adr/0014-tenants-absorbs-the-prospect-record.md`, `docs/project-summary.md`, `.claude/hive/STATE.md` | The rulings and history. | Record the cleanup; do not rewrite the rulings. |

Routes and scripts: none. No route, server action, cron job or script in this repository selects
from, inserts into, updates or deletes from `public.leads`, `public.outreach_drafts` or
`public.runs`. Two names look related and are not:

- `scripts/leads.ts`, `src/app/_lib/leads/`, `src/app/site/%5Flead/` and the `leads-notify` and
  `leads-purge` crons serve `site_leads` (0025), the quote requests a published site takes.
- `npm run leads` runs `scripts/leads.ts`, the same `site_leads` CLI.

Whatever wrote the legacy tables (the scraper and anything that produced `outreach_drafts`) lives
outside this repository. If it still runs with an authenticated or anon key, 0029 stops it. That
is the intent; the compliance ruling already forbids re-running the scraper.

## Suggested cleanup order

1. Run the catalog queries above and record the results in the journal.
2. Compliance officer reviews the plan, since deletion and the backup schema both touch Maps
   Content.
3. Migration: drop `tenants.lead_id` and `tenants_lead_idx`, with the code changes in the table
   above in the same PR.
4. Migration: drop `public.outreach_drafts`, `public.runs`, `public.leads` and any trigger, function
   or view the queries found, each guarded with `if exists`.
5. Decide `northlight_backup_20260921` separately. It is the same Maps Content, so the same ruling
   applies to it.

## Open email sign-up in Supabase Auth

Recommendation: turn it off ("Allow new users to sign up" in Authentication settings), and turn
off every Supabase Auth provider this app does not use.

Why it is safe: nothing in CustomerReady uses Supabase Auth. Owner sign-in and claim use magic
links the app mints and verifies itself (`src/app/_lib/accounts/magic-link.ts`, an HMAC token,
single use recorded in `magic_link_uses`, migration 0015) with sessions in `account_sessions`
(0003). Operators sign in through `ops_operators` and `ops_sessions` (0014). The server talks to
Supabase only with the service-role key; `.env.example` deliberately has no anon key. So owners
with existing accounts, new owners claiming a preview, and operators are all unaffected.

Why it matters: open sign-up is what turned the old `"authenticated full access"` policy into
public write access. 0029 closes that hole, but any future policy written for `authenticated`
would reopen it for anyone with an email address. With sign-up off, `authenticated` means only
users someone created on purpose.

What to check before switching: whether the old lead project's own UI still signs people in
through Supabase Auth. Turning off sign-up does not block existing users from signing in, so an
existing old-project login keeps working; it only stops new accounts. The `thenorth_*` objects
and the `thenorth_before_user_created` hook belong to another project on the same database and
are out of scope here; this change leaves the hook disabled.

## Not verified

- The live grants on `northlight_backup_20260921`, and whether that schema is exposed through
  the Data API.
- Which role owns the three legacy tables. REVOKE only removes grants made by the role running
  it; 0029's postcondition raises if any anon or authenticated privilege survives, so a grant
  from another grantor fails the migration loudly rather than passing.
- Whether anything outside this repository still writes the legacy tables.
