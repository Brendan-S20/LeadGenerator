# ADR-0045: Business Profile connection, profile sync and live Google reviews, built dark

- Status: **Proposed** 2026-11-09, pending Brendan on the PR (labels approval: legal, approval: migration,
  approval: visual). Migration 0045 is NOT applied. `GBP_ENABLED` is false.
- Date: 2026-11-09
- Related: issues #64, #65, #71, ADR-0005, ADR-0011, ADR-0042, INV-1, INV-2, INV-3, INV-4, INV-5, INV-6,
  INV-8, INV-21, INV-22.

## Context
Growth promises "Google Business Profile kept current" and Google reviews on the owner's site. Only a
stub `GbpProvider` interface and the 0001 tables existed. Google Business Profile API access for the
Cloud project was applied for on Oct 24, 2026 (case 5-3458000042388); at the time of writing nobody has
recorded an answer in the repo. The OAuth consent screen verification for `business.manage` is a
separate wait.

## Decision
1. **One connection per location** (issue #71). 0045 gives `gbp_connections` an id key and at most one
   live row per (tenant, location). A reconnect after a disconnect is a new row; the old one stays as
   history with `revoked_at` set.
2. **Service role only.** 0001's `tenant_scoped` policy let an owner's session read and write
   `gbp_connections`, refresh token ciphertext included, and `reviews`. 0045 drops it on both. The app
   reads them on the server.
3. **Refresh tokens are AES-256-GCM** under `GBP_TOKEN_ENCRYPTION_KEY`, versioned so a key rotation can
   add version 2. No token, code or response body reaches an error message.
4. **A sync writes three fields only: phone, hours and the website link.** Categories and the service
   area need Google's own ids (category gcids, a place id per area). The confirmed record does not hold
   them, and fetching place ids from Places to fill them is a question INV-21 has not ruled on. They are
   named as skipped (`needs_google_ids`), never guessed.
5. **Never a field the owner has not confirmed, never a cleared field, never a half-converted one.** The
   plan reads the fact-confirm attestations; split and overnight hours are skipped (`not_convertible`).
   The website link is written only for a published site, never a preview link.
6. **One write per sync, one `action_log` row per changed field,** each on the `profile_info` grant, with
   `notified_at` null so the 36-hour alert watches it (INV-2). Google refusing the write logs nothing.
7. **Consent per class at connect** (`profile_info`, `reviews`), method `portal_toggle`, evidence the
   exact words. A real connect refuses while the wording is a draft (`copy_not_approved`).
8. **Disconnect writes our side first** (grants and connection revoked), then asks Google to revoke. A
   Google outage never leaves us able to write. Disconnect is not behind the flag (INV-5).
9. **Live reviews are Growth and Command only, newest first, whole or not at all.** No rating filter
   (INV-4, FTC 16 CFR 465). A review too long for the schema is left off, not cut, since Business Profile
   Content may not be altered. Each live review card names "Google review", and the summary links to the
   profile on Google. The feed drops anything fetched more than 30 days ago, and `purge_gbp_content`
   deletes it (INV-6); the nightly schedule is a comment until Brendan turns it on.
10. **The owner change notice is rendered, not sent.** INV-8 holds the transactional template union
    closed; adding `gbp_profile_changed` needs the compliance officer's amendment.
11. **Review requests (#65) prefer the connected profile's own review link** (`metadata.newReviewUri`),
    then the Place ID form. Both pass the composer's `checkReviewLink`.

## Consequences
- Nothing runs until Brendan applies 0045, Google grants API access, the consent screen is verified,
  compliance rules on the consent wording and the notice, and the /account connect screen and /ops view
  are built and screenshot-proven. Each is listed on the PR.
- The store has an in-memory implementation only. The postgres adapter lands after 0045 is applied.
- The live adapter was built from Google's published API reference and tested against a mocked Google.
  The first real call may show a field shape the mock did not; the adapter refuses an unexpected 2xx
  body (`bad_response`) rather than returning part of it.
