# ADR-0045: Business Profile connection, profile sync and live Google reviews, built dark

- Status: **Proposed** 2026-11-09, pending Brendan on the PR (labels approval: legal, approval: migration,
  approval: visual). Migration 0046 was applied on Nov 9, 2026 (`schema_migrations` version
  20261109174140; this line said NOT applied until Dec 2, 2026). `GBP_ENABLED` is false.
- Follow-up note 2026-11-11 (issue #179): **Google Business Profile API access is approved** for Cloud
  project 4023184502 (case 5-3458000042388), per Helm. The Context below is kept as written on
  2026-11-09; the consent screen verification for `business.manage` and the rest of the flag's
  conditions in `src/app/_lib/gbp/flag.ts` still stand. `createPost` gains a photo, a button and the
  offer and event kinds in ADR-0056; nothing calls it.
- Follow-up note 2026-11-12 (issue #64, the acceptance audit of 2026-11-10): **the postgres store, the
  disconnect on cancellation and the purge job exist, dark.** `src/app/_lib/gbp/store-postgres.ts` is
  `GbpStore` over 0046 and 0051 (both applied) and migration **0062 (applied in production, checked read-only 2026-12-24)**, which adds two
  SECURITY DEFINER functions: `gbp_cache_reviews` locks the connection row and refuses a revoked row or
  a missing live `site_reviews` grant inside the one transaction that writes the reviews and the
  snapshot (the compliance officer's condition on PR #161), and `gbp_revoke_connection` revokes, nulls
  the snapshot and deletes the cached reviews together (finding 10). The review sync now makes that one
  write (`GbpStore.cacheReviews`). `appGbpStore()` selects the postgres store in postgres mode. A
  `subscription.canceled` event runs `disconnectManager` after the record is saved
  (`src/app/_lib/gbp/cancel.ts`, best effort, never thrown; INV-5). The nightly purge is
  `/api/cron/gbp-purge` in `vercel.json` (0046's `purge_gbp_content` at 29 days), answering `disabled`
  while the flag is off; the pg_cron line in 0046 stays a comment. `GBP_ENABLED` is unchanged.
- Follow-up note 2026-12-06 (issue #468): **API access was applied for and approved; the approving case
  is 2-7449000041654, not 5-3458000042388.** Applied Oct 24, 2026 (case 5-3458000042388, issue #64).
  Google rejected that case on Oct 28, 2026 (the website URL on the application did not exactly match
  the one on the Business Profile), then approved project 4023184502 on Oct 29, 2026 at the default 300
  QPM under case 2-7449000041654. Source: Google Business Profile support's two emails to the owner.
  Not checked here: the consent screen verification, and that the APIs are switched on in the Console.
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
1. **One connection per location** (issue #71). 0046 gives `gbp_connections` an id key and at most one
   live row per Google location across all tenants (`unique (location_id) where revoked_at is null`),
   so two tenants can never cache the same location's reviews under Google's global review ids. A
   connect for a location another tenant holds is refused as `location_taken`, before any call to
   Google. A reconnect after a disconnect is a new row; the old one stays as history with `revoked_at`.
1a. **A review's tenant is its connection's tenant.** `reviews (connection_id, tenant_id)` references
   `gbp_connections (id, tenant_id)` through a composite foreign key, backed by
   `unique (id, tenant_id)` on the connections table.
2. **Service role only.** 0001's `tenant_scoped` policy let an owner's session read and write
   `gbp_connections`, refresh token ciphertext included, and `reviews`. 0046 drops it on both. The app
   reads them on the server. The security-definer `purge_gbp_content` runs with `search_path = ''`, names
   every table as `public.*`, and only service_role may execute it. 0046's DOWN block restores exactly
   what was there before (all privileges for anon, authenticated and service_role from Supabase's default
   privileges, and both `tenant_scoped` policies), proven on scratch Postgres 16 by a down and up cycle.
   `GBP_ENABLED` and every entry point's `enabled` option are tests-only; `flag-guard.test.ts` fails if a
   production caller passes `enabled`.
3. **No owner token is held (superseded 2026-11-10 by the manager model, below).** The connection row
   stores no token: 0051 holds `refresh_token_enc` null on every row. Every call is made as
   CustomerReady's own manager account, whose refresh token is an environment secret
   (`GBP_MANAGER_REFRESH_TOKEN`). The AES-256-GCM helpers stay in the adapter, unused by the app. No
   token, code or response body reaches an error message.
4. **A sync writes three fields only: phone, hours and the website link.** Categories and the service
   area need Google's own ids (category gcids, a place id per area). The confirmed record does not hold
   them, and fetching place ids from Places to fill them is a question INV-21 has not ruled on. They are
   named as skipped (`needs_google_ids`), never guessed.
5. **Never a field the owner has not confirmed, never a cleared field, never a half-converted one.** The
   plan reads the fact-confirm attestations; split and overnight hours are skipped (`not_convertible`).
   The website link is written only for a published site, never a preview link.
5a. **Never revert Google.** Before a write the sync reads Google's pending updates and skips those
   fields (`google_update_pending`). It writes a field only when the confirmed value changed since our
   last write (read back from our own `action_log` rows), and skips a field whose value on Google moved
   since that write (`changed_on_google`) for a person to decide. A sync runs on a fact confirmation
   or change, never as a nightly reconciliation.
6. **One write per sync through `withConsent`, one `action_log` row per sync** on the `profile_info`
   grant, recording our values only (`{ changes: [{ field, after }] }`). Google's prior value is Content
   and never enters the append-only log or the owner's email (INV-6). `notified_at` stays null so the
   36-hour alert watches the row (INV-2). Google refusing the write logs nothing; a write that lands with
   no row raises `ConsentRecordError` for an ops alert and is never retried.
7. **Consent per ticked class when the owner says they sent the invitation** (was: at connect), each its own unticked toggle, method `portal_toggle`,
   evidence the exact words. `profile_info` covers the profile writes. Showing reviews on the owner's site
   is `site_reviews`, a non-Google class added to `action_class` in 0046, which never satisfies a
   `reviews` lookup, so display consent can never authorize a reply. A real connect refuses while the
   wording is a draft (`copy_not_approved`).
8. **Disconnect writes our side first** (grants and connection revoked, cached Content dropped), then
   takes CustomerReady's manager account off the location through the Account Management API (was: ask
   Google to revoke the owner's token). A Google outage never leaves us able to write; a failed removal
   is retried and shown on /ops against INV-5's seven business days. Disconnect is not behind the flag
   (INV-5).
9. **Live reviews are Growth and Command only, newest first, whole or not at all.** No rating filter
   (INV-4, FTC 16 CFR 465). The newest six with text are taken first; one too long for the schema is
   left off, not cut, and never replaced by an older one. Live reviews render only with the link back
   to Google. Each card names "Google review". Content is dropped at 29 days by the feed and by
   `purge_gbp_content`, which refuses a cutoff past 30 days or under 1 day and keys the snapshot on
   `snapshot_fetched_at`; the nightly schedule is a comment until Brendan turns it on.
10. **The owner change notice is rendered, not sent.** INV-8 holds the transactional template union
    closed; adding `gbp_profile_changed` needs the compliance officer's amendment.
11. **Review requests (#65) prefer the connected profile's own review link** (`metadata.newReviewUri`),
    then the Place ID form. Both pass the composer's `checkReviewLink`.

## Compliance review, 2026-11-09 (PR #147)
PASS WITH CONDITIONS. Findings 1, 2, 3, 5, 6, 7, 9 and 11, rulings (b), (c) and (e), and migration
conditions M1 to M3 are in this PR, each with a test that fails on f68ba2d. **Finding 4, open at review,
decided 2026-11-10 (below).** INV-5
says we take manager access, never owner. This design uses the signing owner's own OAuth refresh token,
which carries owner powers. Either the manager-invitation model is built (the owner invites The North's
account as Manager; we accept through the Account Management API; disconnect removes us), or a new ADR,
an INV-5 amendment from the compliance officer and Brendan's written override go in the journal. The
migration does not depend on the choice. `GBP_ENABLED` stays false until it is made. Keeper (2026-11-09)
adds that an owner token covers every location the owner manages. The part of that this PR can close is
closed: `finishConnect` now reads the named location with the token just issued and refuses
`location_not_accessible` before writing any grant or row. The token's breadth itself remains finding 4.

### Finding 4 decided: the manager-invitation model (2026-11-10)
Brendan decided on 2026-11-10 at 1:46 AM ET, relayed by Helm, in his words: "Build the Google Business
Profile manager model". Recorded on PR #147. This is the manager-invitation model, not an INV-5
amendment: INV-5 is unchanged, there is no override in the journal, and no ADR keeps the owner-token
design. Built dark in the PR that refs #147 (migration 0051, not applied):
- **The owner invites us.** /account shows the INV-5 lines already approved (the claim page's profile
  clause and `DISCLOSURE_GBP`), the steps, a link to Google's own profile screen and its help page, and
  the address in `GBP_MANAGER_EMAIL`. The owner invites that address as Manager on Google, then tells
  us they sent it, ticking the consent classes. The consent wording is unchanged and still
  `draft_pending_compliance`, so a real submission refuses `copy_not_approved`.
- **We accept as our own account.** A poller (behind the adapter, mocked in tests) lists invitations
  sent to `GBP_MANAGER_ACCOUNT_ID`, matches one to exactly one waiting tenant by the confirmed business
  name in memory, declines any role but Manager (`not_manager_role`), accepts, then checks with the
  manager credential what `finishConnect` used to check with the owner's token: the location is
  readable, it is filed under our account, we hold it as Manager and not Owner, and someone other than
  us still owns it (`no_owner`). A refused check takes our account back off the location.
- **State per tenant and location:** `invited`, `pending`, `accepted`, `declined` (with its reason) and
  `removed`, plus the last failed step (`accept_failed`, `location_unresolved`, `decline_failed`,
  `remove_failed`), shown to the owner on /account and to ops on /ops/gbp (not in the nav while dark).
- **The owner-token connect path is gone.** `connect.ts` (`finishConnect`, `accessTokenFor`, the token
  `disconnect`) is deleted; `owner-token-guard.test.ts` fails if an application file calls the owner
  OAuth or token-encryption helpers; the store and 0051 both refuse a connection row with a token.
- **`profileManagerAccessOf` reads the accepted record.** It is false while the flag is off, with no
  app store, or without an accepted, unrevoked relationship. Every tenant is false today.
- **Not built:** guided verification for an unclaimed profile (PRD 5.2; Google forbids automating
  verification), invite reminders (no email or SMS is sent), the cron route for the poller and the
  removal retry, and the postgres store. The deep link is Google's profile home and help page; a
  deeper link into the "people and access" screen was not verified, since no live Google call is made.

## Consequences
- Nothing runs until Brendan applies 0046 and 0051, Google grants API access, the consent screen is verified,
  compliance rules on the consent wording and the notice, and the /account connect screen and /ops view
  are built and screenshot-proven. Each is listed on the PR.
- The store has an in-memory implementation and, since the 2026-11-12 note, a postgres one over 0046, 0051
  and 0062. The compliance re-review the PR #147 conditions asked for is on PR #199: PASS WITH CONDITIONS,
  nothing before merge; before the flag flips, 0062 applied, and a scheduled route for the removal retry.
- The live adapter was built from Google's published API reference and tested against a mocked Google.
  The first real call may show a field shape the mock did not; the adapter refuses an unexpected 2xx
  body (`bad_response`) rather than returning part of it.
