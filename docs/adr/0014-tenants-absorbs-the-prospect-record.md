# ADR-0014: `tenants` carries the prospect record; there is no `prospects` table

- Status: accepted. Ratifies the reconciliation call the platform-engineer flagged twice in
  `.claude/hive/JOURNAL.md` (2026-09-21, migration set, and again at apply time), with three
  conditions that are part of the decision, not commentary.
- Date: 2026-09-22
- Related: ADR-0011, ADR-0012, ADR-0010, INV-10, INV-22, migrations 0001 and 0004

## Context

ADR-0012 gates generation on "an operator-created prospect record." `docs/02-architecture.md`
section 3 listed `outbound_prospects` as its own table. When the schema was written, the
platform-engineer put the record on `tenants` instead, as `preview_facts`, `preview_proof`,
`presentation_seed`, `preview_sent_at`, `replied_at`, `purge_after` and `lead_id`, and left a
comment in `0001_init.sql` asking for an architect's ruling. Migrations 0001 to 0005 are applied to
the live north-leads project, so the question arrives already built.

The applied-ness is not why I am ratifying, and I want that on the record. Prospect rows are the
most disposable rows in the database: they purge at ninety days under INV-10 and their sites
regenerate from the record on request under ADR-0012. A reversal could be done by draining rather
than by migrating. The cost of reversal here is low, so the decision has to stand on the merits.

## Decision

**Ratified. One slug-keyed table spans the whole lifecycle, from operator-created prospect to
paying customer.** The reasons, in order of weight:

1. **A separate table forces a promotion step at claim time.** Two slug-keyed tables need a copy,
   and the copy has to run at exactly the moment a customer is watching, with a partial-failure state
   that leaves two rows disagreeing about one business. The absorbed shape has no promotion: claiming
   sets columns on a row that already exists.
2. **Every child table is `tenant_id` keyed.** `sites`, `site_pages`, `fact_candidates`, `media`,
   generation records. With a `prospects` table, a preview's site rows either hang off a polymorphic
   parent with no referential integrity, or get re-parented at claim, which rewrites foreign keys
   during the claim transaction. Both are worse than a status column.
3. **`tenant_status` already starts at `preview`.** docs/02 defined the prospect stage as a tenant
   state before any of this was built. ADR-0011 already says `sites` may exist before
   `business_facts` for the same reason. A separate table would make the enum lie about its own first
   value.
4. **Share tokens, the record gate and the lead bridge all resolve by slug.** ADR-0008 derives the
   token from the slug, ADR-0012's gate reads one row by slug, and `tenants.lead_id` bridges to the
   scraper. One lookup, one row, one identity.

**Condition 1: `status` is load-bearing and no query that means "customers" may omit it.** This is
the real cost of the decision. Unsold prospects now live in the same table as paying customers, so a
count, a billing sweep, a metrics query or a mailing list that forgets `status` silently includes
businesses that never asked for anything. Customer-facing reads go through one accessor or view that
carries the predicate, and that accessor gets a test asserting a `preview` row is excluded.

**Condition 2: purge safety is a guard, not a convention.** The INV-10 cron deletes from `tenants`,
and deletes from `tenants` cascade widely. The predicate stays `status = 'preview'` **and** no
subscription in a state other than `none` **and** `purge_after < now()`, claim clears or extends
`purge_after`, and no tenant holding a registered domain is ever purgeable. A deletion bug here
destroys a paying customer's site, which is the worst outcome available in this schema.

**Condition 3: the tenants table absorbs identity and lifecycle state, not event logs.** The
outbound side of `outbound_prospects`, the touches, does not belong in more tenant columns.
`preview_sent_at` and `replied_at` are the last two of their kind. Per-send history, suppression and
unsubscribe evidence go in an append-only child table keyed by `tenant_id`, which is what the
CAN-SPAM work landing this sprint needs anyway. Anyone tempted to add a third timestamp to `tenants`
should build that table instead.

## Consequences

- **Operator minutes per tenant per month: zero either way.** The schema shape does not touch this
  metric. It touches the claim flow's failure modes, which is why it is worth an ADR.
- **Cost: zero difference at 100 and at 1000 tenants.** Same row count, same storage, one fewer
  index and one fewer join. Nullable columns on a table this size cost nothing measurable in
  Postgres.
- **Naming debt, accepted and stated.** A `tenants` row in `preview` status is not a tenant of
  anything. The alternative names were worse and renaming an applied table is not worth the churn.
  The mitigation is documentation: `docs/02-architecture.md` section 3 should describe `tenants` as
  the slug-identity table spanning prospect and customer, and should drop or redefine
  `outbound_prospects`, which no migration creates. That amendment is the document owner's, not
  mine.
- **Reversal path, if a future agent needs it.** Additive and cheap: create `prospects` with the
  `preview_*` columns, copy rows where `status = 'preview'`, point the store's reads at it, drop the
  columns in a later migration once nothing reads them. Or simply stop writing the columns and let
  the ninety day purge drain the old rows. Nothing about this is a one-way door.
- **What would change my answer.** If prospect records ever grow a retention rule that differs from
  a customer's, for example a data-deletion request path for an uninvited business that must not
  touch customer rows, the containment argument for a separate table becomes stronger than the
  join argument against it. That is the trigger to revisit, and it is not true today.

## Addendum 2026-09-28 (sprint jj): conditions 1 and 2 built in 0019

Built by platform-engineer B in `supabase/migrations/0019_customer_view_and_purge_guard.sql`
(not applied at writing; the queen applies it), `src/app/_lib/sites/status.ts`, `purge*.ts` and
`/api/cron/purge`. Each point below is one a later agent could simplify away as redundant; each
simplification reopens the worst outcome this schema has.

1. **One customer predicate.** `is_customer(status, subscription_state)` is true when status has
   left `preview` or the subscription state is anything but `none`. `customer_tenants` (security
   invoker, service role only) is the one view that means customers; `isCustomer` in `status.ts` is
   its TypeScript mirror and a parity test covers all 36 combinations. Do not write a second
   predicate inline, and do not reduce it to `status <> 'preview'`: see point 2.
2. **The guard reads every durable sign of a request, not `tenants.status`.** Nothing moves status
   off `preview` and nothing writes `purge_after`; claim is recorded on `subscriptions`. So every
   claimed or paying tenant today reads `status = 'preview'`. `tenant_purge_blockers` checks
   status, domain, Stripe ids, owner, publish, the subscription's state, claim and billing history,
   account sessions, confirmed facts, attestations, consent grants, action log, GBP connection,
   photo requests and owner media. It is SECURITY DEFINER so RLS cannot hide a blocker. A future
   table that records something a tenant asked for must add a blocker here and in `purge.ts`, or the
   guard goes blind to it.
3. **The BEFORE DELETE trigger ignores `purge_after`.** It fires for every role, owner and service
   role included, and refuses only on blockers. That keeps early deletion of an unclaimed prospect on
   request working, which is this ADR's own revisit trigger answered without a second table. Adding
   a `purge_after` test to the trigger would break that path.
4. **A 90-day `created_at` floor** in the purge query, beside the ADR's predicate. `purge_after` is
   a writable column; INV-10's 90 days is a fact about the row's age and must not rest on it.
5. **A subtransaction per tenant.** One refusal or failure is reported as `failed` and never aborts
   the batch; the audit row and the delete commit or roll back together.
6. **The audit names the slug by SHA-256 only** (`tenant_purges`, append-only). A readable slug list
   would retain what INV-10 deletes. Retention of the audit table is with compliance.
7. **Side doors shut.** No delete of a subscription carrying a claim or billing history, no
   `subscriptions.state` back to `none`, no `tenants.status` back to `preview`, no TRUNCATE (trigger
   and revoked grant) on either table. Without these, a purge could empty the evidence first and then
   pass the guard.
8. **Not scheduled; dry run is the default.** 0001's cron stays a comment, the route runs dry and is
   not in `vercel.json`, and only `p_execute => true` deletes. Turning execution on is a separate
   decision with compliance review. **That act is the one-way door here:** a purged tenant is gone.

**Open.** Condition 3's per-send history table is not built. When it is, it must decide its purge
behavior explicitly: `on delete restrict` makes every emailed prospect unpurgeable and defeats
INV-10; a silent cascade may delete evidence compliance wants kept. Suppression is unaffected either
way (no foreign key reaches it, INV-25). Also open: claim does not yet clear or extend `purge_after`
as condition 2 asked. The blockers make that no longer load-bearing for safety, but the column is
misleading on every claimed row, so nothing may read `purge_after` as meaning "still a prospect."
A canceled customer stays blocked forever under this guard; any customer data retention rule is a
separate path, never a loosening of this one.

**Consequences.** $0 infrastructure at 100 and 1000 tenants (functions, triggers and one small audit
table). Operator minutes stay zero once execution is scheduled; until then the purge costs nothing
because it does nothing. Everything in 0019 is additive and reversible by hand as its footer lists,
except rows already purged.
