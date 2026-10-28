# ADR-0038: Production purges run only through fixed lists, one tenant per statement

- Status: **Proposed** 2026-10-28, pending Brendan on the PR. Migration 0038 is NOT APPLIED.
- Date: 2026-10-28
- Related: issue #96, ADR-0014 condition 2, INV-10, migration 0019.

## Context
Brendan approved, in writing on #96, deleting nine fake fixture tenants from north-leads and keeping
`vandenberg-roofing` and `brendan-test-roofing`. Eight went by hand with `tenant_purges` rows.
`settle-roofing` holds 26 fixture rows in `fact_attestations`, which is append-only for every role
(0001), so neither its attestations nor the tenant could be deleted. All nine are younger than 90
days, so 0019's INV-10 purge never selects them. Doing this by hand on production showed two gaps:
nothing stopped a broad delete of unclaimed prospects, and there was no reviewed way through the
one blocker.

## Decision
1. **`purge-previews --execute` never runs against production.** "Production" is postgres mode on
   any hosted Supabase URL, or one naming the live ref; an unparseable URL counts as production.
   Dry runs are allowed. Turning INV-10 execution on there is a separate, reviewed change.
2. **The one deleting path on production is `purge_allowlisted_fixtures`.** The allowlist and the
   keep list are constants in the function body, not a table, so widening either is a migration.
   A kept or unlisted slug in an execute aborts the whole call before anything is deleted. A slug
   with no tenant is `absent` and writes nothing.
3. **One blocker exception, pinned.** settle-roofing, when `fact_attestations` is its only blocker
   and it holds exactly 26, has its attestations deleted with the append-only trigger disabled for
   that one statement, inside the same subtransaction as the tenant delete and its audit row, as
   the table owner (SECURITY DEFINER). The ACCESS EXCLUSIVE lock means no other session sees the
   trigger off. Any other count, blocker or tenant: no exception.
4. **One tenant per statement.** `tenants_bulk_delete_guard` refuses any statement that deletes
   more than one tenant row, including an organization delete cascading into its tenants. Both
   purge functions already delete one at a time.
5. **The audit says which path.** `tenant_purges` gains `purge_path` (null on rows before 0038,
   `inv10` by default, `fixture_allowlist`), `attestations_deleted` and `note`; a row with deleted
   attestations must carry a note.

## Consequences
- A future fixture cleanup needs a new migration naming its slugs. That is the intended cost.
- A legitimate bulk tenant delete must loop one row at a time. Nothing does one today.
- Reversal is in the migration's footer. Deleted rows cannot be restored.
