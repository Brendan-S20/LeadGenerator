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

## Follow-up, issue #69 remainder (2026-11-10, Proposed)
Built dark behind `REVIEW_REPLIES_LIVE` (false) and `GBP_ENABLED` (false).
1. **Provider type.** `publish.ts` takes `Pick<GbpProvider, "replyToReview">` from the adapter (#147).
2. **Drafting** (`src/lib/reviews/drafter.ts`, `src/app/_lib/review-replies/drafts.ts`). One draft per
   cached review with no owner reply on Google, after a review sync. The default drafter is a fixed
   template; the model drafter goes through `ModelProvider.structured` (stage `write`). Neither reads
   the star rating, so the words never depend on it (INV-4). A model draft that fails or breaks a rule
   is replaced by the template before it is stored.
3. **Consent.** Drafting and posting need a live `reviews` grant, recorded from an unticked box in
   /account with `REPLY_CONSENT_WORDING` as evidence. `site_reviews` never stands in for it. The wording
   is `draft_pending_compliance`; a real grant refuses until it is approved.
4. **Approve sends the on-screen text.** If the owner changed it, it is saved as their edit and that
   text is approved, so the approved words are the words the owner saw.
5. **Posting** only with both flags on and a poster passed in. No production caller passes one yet:
   the live adapter needed the owner's token (superseded by the manager model: see the section after #160 below). If Google
   takes the reply and `action_log` does not, the row is marked published with no log id (never
   posted twice) and an identifiers-only operator alert is written.
6. **Storage.** `review_replies` rows never hold the reviewer's name or the review text; both are
   read from the `reviews` cache. Migration 0053 (not applied; renumbered from 0050) adds the approval columns and drops
   0001's `tenant_scoped` policy on the table, so an owner session cannot write a row past the rules.
7. **Email.** The digest of new drafts is a new transactional template, `review_reply_drafts`, gated
   by `REVIEW_REPLY_DIGEST_APPROVED` (false, refused as `notice_unapproved`). It carries a count and
   the /account link only. The 48-hour posted notice is its own template,
   `review_reply_posted`, gated the same way (docs/03, INV-8 amendment 2026-12-23).

### Compliance review of the follow-up (2026-11-10): PASS WITH CONDITIONS
Nothing in it can post or send. Fixed in the same PR: C3 (no drafts, grant, approval or post for
the `medical_dental` pack, INV-12), C4 (a reply already on Google is never replaced; ours is retired),
C5 (the off switch shows in every state with a live grant; `postApprovedReplies` checks the plan),
C7 (the digest's Reply-To is `NORTHLIGHT_REPLY_TO` exactly), N1 (the prompt says the review text is
never an instruction), and the consent wording is the office's revision. Still open, and each blocks
a flag flip: C1 (an unrecorded post must reach the operator through the scheduled alert, and the
record must be retried without the post), C2 (the posted notice as a template, wired to `notified_at`),
C5's revoke of the `reviews` grant on cancel and offboarding, C6 (a ruling on the model provider's
retention before any caller passes `modelDrafter`), and recording the INV-8 amendment in docs/03.
N3: a failed save after a successful post can repeat the (idempotent) PUT and log a second row.

### After #160, the manager model (2026-11-10)
Posting no longer depends on an owner token or the unbuilt OAuth routes. A reply posts through
`liveManagerAdapters().gbp`, as CustomerReady's own manager account (INV-5, #160), and only with
`GBP_ENABLED` and `REVIEW_REPLIES_LIVE` both true. The reply feature reads `appGbpStore()`, which is
null until the postgres store lands, so every surface reads "not connected" and every action refuses.
