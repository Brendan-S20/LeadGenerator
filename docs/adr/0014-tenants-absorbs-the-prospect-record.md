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
