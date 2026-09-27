# ADR-0024: An audit write never throws, and never undoes the write it describes

- Status: accepted. Records the decision implemented in `src/app/_lib/ops/write-audit.ts`
  (commit bcfe952, sprint 2026-09-27-ff).
- Date: 2026-09-27
- Related: ADR-0022 decisions 3 and 4, ADR-0023 decision 5; INV-28 clause 5 condition 2; INV-14 B2.

## Context
INV-28 clause 5 condition 2 says every console write records one `ops_audit` row naming the
operator. The first writers audited only on the happy path, so a write that had landed (a review
status moved, a library row withdrawn, a served version superseded) followed by a later step that
threw (the promote, a tenant-copy update, the generation) left no row. The fix raised two questions
a future agent could answer the other way: what goes in `detail` when a step threw, and what
happens when the audit insert itself fails after the customer-facing write has already happened.

## Decision
1. **Audit the recorded write on every path.** Once a writer's recording step has landed, it writes
   its one `ops_audit` row whether the later steps succeed or throw, with the thrown step named in
   `detail`. A throw before anything was recorded writes no row: the ledger records acts, not
   attempts.
2. **`detail` names a throw by class, never by message.** `thrownKind` reduces a thrown value to
   the error's class name, plus a `DbError` kind when label-shaped, else `non_error`. No message,
   no stack. A message can carry a query, a path, a slug, an owner address or a secret, and
   `ops_audit` is append-only with no update or delete grant, so anything written there stays.
3. **`recordOpsAudit` never throws; it returns false.** A failed insert logs one server line (action
   label and error class only) and the writer passes the false to `withAuditFlag`, which appends
   `audit=failed` to the redirect. The redirect still reports the true outcome of the write
   (`promoted`, `promote_error`, `gen=regenerated`, and so on); the flag is added beside it, never
   in place of it.
4. **A failed audit does not undo the customer-facing write.** It is surfaced, not rolled back.

Why not fail the whole request when the audit fails: by then the photo is up, the library row is
withdrawn, or the new version is served. Reporting failure for a write that happened invites the
operator to do it again: a second promote, a second regenerate that spends another model call
(about $0.45, ADR-0023), a second minted link or customer notice. A double act on a customer's live
property is worse than a missing accountability row that the operator is told about. Auditing first
was also rejected: an intent row for a write that then fails is a false entry in a ledger that
cannot be corrected. There is no single transaction to wrap: the steps span storage, the database,
email and the model.

## What a future agent must not do, and the test that pins each
- Make `recordOpsAudit` throw or rethrow: `write-audit.test.ts` "recordOpsAudit never throws".
- Put a message, stack or raw error in `detail` or the log line: `write-audit.test.ts` "thrownKind:
  the error class, never the message" and the log assertion; `generation-write.test.ts` checks the
  row never contains the planted message.
- Drop the row when a later step throws: `photo-write.test.ts` (promote, markWithdrawn, readServed,
  reject and mint cases), `stock-write.test.ts` (tenant-copy and tenants-using cases),
  `generation-write.test.ts` condition 2 block.
- Write a row for a throw that recorded nothing: `photo-write.test.ts` "a reject that throws before
  any removal writes no row"; `generation-write.test.ts` "nothing served ... writes no row".
- Let `audit=failed` replace the outcome or turn into a thrown request: `photo-write.test.ts`
  "still reports promoted, with audit=failed added" and siblings; `stock-write.test.ts` "adds
  audit=failed to the redirect instead of throwing"; `generation-write.test.ts` gen=failed and
  gen=regenerated cases.
- Add a console writer that calls `writeOpsAudit` directly or skips the audit. **No test pins this
  today**; it rests on the per-slice compliance review. A scan in `inv28.test.ts` (every allowlisted
  write handler reaches `recordOpsAudit`, and nothing under `src/app/_lib/ops` but `write-audit.ts`
  calls `writeOpsAudit`) is owed, before slice 6's customer writer merges.

## Consequences
- **Visibility is the control.** `audit=failed` is only worth anything if rendered; the banners on
  `/ops/uploads`, `/ops/stock` and `/ops/prospects/[slug]` are owed this sprint. The server log line
  is the durable record of the gap. The operator does not retry the write to recover the row.
- **Minutes and cost.** No infrastructure. An audit insert failure should be rare; zero minutes per
  tenant per month at 100 and at 1000 tenants.
- **Reversible**, except decision 2: a message written into the append-only ledger cannot be taken
  back, which is why it is pinned.
