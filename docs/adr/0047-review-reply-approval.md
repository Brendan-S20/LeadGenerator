# ADR-0047: Review replies post only the exact text the owner approved

- Status: **Proposed** 2026-11-09, pending Brendan on the PR (labels approval: legal, approval: migration, approval: visual).
- Date: 2026-11-09
- Related: issue #69, issue #64, ADR-0004, ADR-0045 (draft PR #147), INV-1, INV-2, INV-4, INV-6, INV-9.

## Context
Command promises drafted replies to the owner's Google reviews. A reply posts under the owner's
name, so a wrong one is the owner's public statement. Issue #69 requires that nothing posts without
the owner's approval, and that drafts carry no promises, discounts, admissions of fault or customer
personal details beyond the first name Google shows.

## Decision
1. **State machine in `src/lib/reviews/reply-state.ts`.** Statuses are the four in
   `review_replies.status` (0001): `drafted`, `approved`, `published`, `rejected`. The transitions are
   pure functions. Only an `owner` actor may edit, approve or skip. There is no system approval path
   and no auto-approve setting.
2. **Approval is of exact text.** Approving stores the approver, the time and a sha256 of the text.
   Any edit returns the reply to `drafted` and clears the approval. `assertPublishable` refuses when
   the reply is not approved, carries no approver, or its text no longer matches the hash.
3. **Draft rules gate approval and publishing** (`draft-rules.ts`). A rule-breaking draft is stored
   so the owner can fix it, but cannot be approved. The rules are checked again at publish, so a rule
   added after approval still wins.
4. **Publish order** (`publish.ts`): approval check first (no Google call, no consent lookup), then
   `withConsent` with class `reviews`, which writes `action_log` for the 48-hour notice, then
   `published`.
5. **Command only.** `createDraft` refuses Growth, Foundation and no plan.

## Consequences
- Persisting approval needs an additive migration: `approved_by`, `approved_at`,
  `approved_text_hash`, `published_at` on `review_replies`. Not written here (approval: migration).
- The reviewer's display name is Google content (INV-6). The store reads it from `reviews` and must
  not copy it into `review_replies`; reply rows that contain the name purge with the review.
- `withConsent` records after the Google write. If that record fails, the reply is live with no
  notice row. The #64 adapter must be idempotent or the publish job must alert the operator.
- The rules are patterns. They block the plain cases; they are not a legal review of every reply.
