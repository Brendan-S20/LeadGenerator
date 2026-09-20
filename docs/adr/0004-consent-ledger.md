# ADR-0004: Consent is a first-class append-only ledger

- Status: accepted
- Date: 2026-09-20

## Context
Google's API policy forbids automating review replies, listing edits, posts, or other actions
without prior specific and express consent, and requires notifying the client within 48 hours of
any change made on their behalf. Violation can disable the Cloud project without warning, which
would take down every tenant at once.

## Decision
`consent_grants` is append-only and scoped per action class (`posts`, `reviews`, `profile_info`,
`listings`, `media`). `action_log.consent_grant_id` is NOT NULL with a foreign key. Recording an
action without naming its consent is structurally impossible.

## Consequences
- Any code path that cannot supply a grant fails at insert time. That is correct behavior, not a bug.
- Revocation is a timestamp, never a delete, so the history of what was permitted when survives.
- Grants store the exact wording shown at grant time, because "express consent" is a claim we may
  have to substantiate.
- A cron job alerts when any action row passes 36 hours unnotified, giving 12 hours of headroom
  on the 48-hour rule.
