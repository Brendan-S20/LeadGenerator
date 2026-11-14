# ADR-0062: Social posts: the composer, approve-first or auto-post per business, and a simple blog

- Status: **Proposed** 2026-11-11, pending Brendan on the PR (labels approval: migration, approval:
  legal, approval: visual, needs-brendan). Migration 0065 is NOT APPLIED. `SOCIAL_POSTING_LIVE` is
  unset (false). `GBP_ENABLED` is false. The cron route is not in `vercel.json`.
- Date: 2026-11-11
- Related: issue #180 (Social 7 of 8), parent #173 (decision 4), ADR-0056 (the Page connection),
  ADR-0047 (review reply approval, the pattern reused), ADR-0006 (the Postgres job queue), ADR-0019
  (owner photos), ADR-0005 (provider adapters), INV-1, INV-2, INV-5, INV-9.
- Numbering: renumbered from 0057 to 0062 on 2026-11-12 (Product, review 5875663076): 0057 is #203's, and 0058 to 0061 are held by open PRs (#177, #178, the shop add-on and #43 branches). Migration 0065: renumbered from
  0060 on 2026-11-13 (CR Product), because 0062 and 0064 are already applied in production and
  0063 keeps its slot.

## Context
Connected accounts post nothing. Issue #180 asks for drafts from four triggers (a new blog post,
service or product, and a new or changed offer), a composer in /account, a publishing job with
retries and a failed state, a post history, and the smallest blog. The issue said approve-first only;
Brendan then decided on Nov 10 2026 at 2:30 PM ET, relayed by Helm, in his words: "Let each business
choose approve or auto-post". Both ship in v1, a new business starts on approve-first, and each
switch is recorded with who made it and when. Auto-post still runs the same content and platform
checks.

Brendan's decision 4 in his own words, Nov 13 2026 at 11:35 AM ET, on Helm's card (PR #189,
comment 6858957213):

"CR #189: yes, every business starts on approve-first and only the owner can turn on auto-post"

## Decision
1. **One state machine for every post** (`src/lib/social/post-state.ts`): drafted, approved,
   publishing, published, failed, skipped. Approval stores a sha256 of the exact text and photo;
   publishing refuses on any mismatch (the ADR-0047 rule). Only two things can approve: an owner
   actor, or the business's auto-post setting, named by the audit row that turned it on. There is no
   other system actor.
2. **The mode is per business, approve-first by default, every switch an audit row.**
   `social_posting_settings` holds the mode and the id of the `social_posting_mode_changes` row that
   set it; the file refuses `auto` without one. A change row records from, to, who (account id), the
   kind of actor (owner or operator), and when. Saving the same choice writes nothing. Choosing auto
   needs a live `posts` grant; choosing approve-first never waits on the flag or the grant.
3. **Auto-post runs the same checks** (`checkPost`): the house copy rules and INV-9's offer rule
   against the confirmed record, then each channel's limits (Google 1500 characters and no phone
   number in the text, Instagram 2200 characters, 30 hashtags and a photo, https links). A draft that
   fails waits for the owner with the reason shown. The checks run again when the job claims a post,
   so a rule that changed after approval still blocks.
4. **Consent.** Posting needs a `consent_grants` row of class `posts` (the 0001 enum), granted by an
   unticked box whose words are stored as evidence (`POSTS_CONSENT_WORDING`, draft pending
   compliance). Every post goes through `withConsent` and writes an `action_log` row, which drives
   the 48-hour notice (INV-2). Turning posting off revokes the grant at once, is not behind the flag
   (INV-5), and puts an auto-post business back on approve-first with its own audit row, so turning
   posting on again never quietly resumes auto-posting.
5. **The job is on 0001's `jobs` table** (ADR-0006): type `social_post`, period the post id, so a
   double fire cannot queue a post twice. Throttles and outages retry at 2, 8, 32 and 128 minutes,
   then the post shows failed with the reason and a retry button. A token Meta refuses marks the
   connection "reconnect needed" and fails the post at once. A post that went out but whose
   `action_log` row did not save is failed as `unrecorded`, raised to the operator, and has no retry
   button, because it may already be live.
6. **Drafts are templates, never model copy**, built from the owner's own words and the confirmed
   record, so a draft states nothing new (INV-9). Google's draft carries no link in the text (the
   button carries it); Facebook's ends with the link; Instagram's names the site in words, since a
   caption link is not clickable.
7. **Triggers never fail the save they follow.** Product: the catalog's save op, a new visible
   product only. Offer: the owner's save; the offer text, terms and end date hash to a version, so a
   changed offer drafts again and an unchanged one does not. Service: on each publish and composer
   visit, compared with the services already seen; the first look only records them. Blog: a post
   drafts on its publish day, within 14 days, so no post points at a page not yet up.
8. **The blog** is owner-written: title, plain paragraphs, one approved owner photo, a publish date
   in the business's zone. `/blog` and `/blog/<slug>` are built per request in the site's chrome
   with no script, the Blog link joins the main menu once a post shows, and the sitemap lists the
   blog only while the site is indexable. The body passes the offer banner's copy rules.
9. **Dark.** `SOCIAL_POSTING_LIVE` gates every entry point. While off: both /account pages answer
   404, every trigger returns before any read, `/blog` is the ordinary 404, and the cron route
   answers `disabled`. Stores are memory in files mode and null in postgres mode until 0065 is
   applied; the `posts` grant lives in the Business Profile store, which is null until 0046 and
   0051 are applied.

## Consequences
- Instagram's publish API accepts JPEG only, and `/_media` serves AVIF and WebP. The photo URL is
  built in one place (`photoUrlOf`); a JPEG variant is needed before the Instagram test run. Facebook
  photo posts should be checked with WebP on the same run.
- A network failure after Meta accepted a post could be retried as a second post. The window is one
  request; the history shows both and the owner can delete one on Facebook. Revisit if seen.
- To go live, in order: apply 0058 and 0065 (and 0046, 0051 for the grant store), land the postgres
  adapters, compliance approves the consent wording and flips `POSTS_CONSENT_STATUS`, add the cron to
  `vercel.json` (every 15 minutes), add a JPEG variant, then the Meta test-mode run and App Review.

## Compliance ruling, 2026-11-11 (PR #189): PASS WITH CONDITIONS
Landed on this branch, the three that blocked merging dark, and four of the flip conditions:
- **M1** only the owner turns auto-post on (`setPostingMode` refuses `owner_only`; 0065
  `social_posting_mode_changes_auto_by_owner`; the memory store mirrors it). An operator may only
  turn it off.
- **M2** back on approve-first, auto-approved posts not yet out return to drafts, and the job
  refuses any auto approval whose switch is no longer the setting.
- **M3** no `posts` grant is recorded while `POSTS_CONSENT_STATUS` is not `approved`.
- **F1 (part)** the officer's replacement wording is in, as posts wording version 1; a grant counts
  only when its evidence is the current version (`POSTS_CONSENT_EVIDENCE`).
- **F3** an `incentive` rule (a review or rating word near a value word) on posts and the blog.
- **F5** auto-post refuses when no confirmed record loads.
- **F6** the Facebook adapter posts the approved text exactly, adding no link to a photo caption.
- **F4 (part)** an `unrecorded` post keeps its live id and link, and the alert names the grant.

Open, each blocking the `SOCIAL_POSTING_LIVE` flip:
- **F2** the 48-hour post notice, a new INV-8 template, and the 36-hour alert shown to cover `posts` rows.
- **F4 (rest)** an `ops_alert`, a needs-attention listing, and an operator command that writes the missing `action_log` row.
- **F7** cancellation and offboarding revoke the `posts` grant and reset to approve-first, by test.
- **F8** Brendan's own line for decision 4. Met on 2026-11-13: recorded word for word in Context
  above.
- **F9** the officer records the photo ruling in docs/03 once the wording is confirmed.
- The wording itself stays `draft_pending_compliance` until the flip commit makes every sentence true.

## Product review, 2026-11-11 (PR #189, review 5860853478)
- **Blog through the per-site check.** On the published branch the blog takes the same three
  answers #185 hands the shop: whether this site indexes, the notice decorator for a prospect
  (outreach) site, and the canonical origin. #185 (`siteIndexable`, `withProspectNotice`,
  `shopSitemapPathsFor`) was not on main when this landed, so the blog is built to that shape:
  `blogPageResponse(slug, path, home, indexable, decorate, origin)` and
  `blogSitemapPaths(slug)`. On today's main these get `PUBLIC_SITES_INDEXABLE`, the outreach
  notice and the home page's canonical. When #185 lands, its `approved`, `notice` and
  `canonical.origin` replace them, and `...await blogSitemapPaths(slug)` joins its one sitemap.
- **Idempotency.** Each send has a key (post, channel, approved hash) saved with `sendStartedAt`
  before the outside call. A later attempt on the same key first asks Meta whether the post is
  up (`findPagePost`, `findInstagramPost`, exact text since the send). If it is there, the
  attempt records it once; if not, it sends. A throttle clears the stamp, because Meta took
  nothing. The Business Profile API gives no such lookup, so an uncertain Google send fails as
  `uncertain` and is never retried by the job or the retry button.
- **Stuck posts.** Each run first sweeps posts left in `publishing` for 15 minutes. With tries
  left (Meta) a post goes back to a retry due now, protected by the lookup. With none left, or
  on Google, it fails as `uncertain` and is raised.

## #185 landed (main 5c87066), 2026-11-11
The blog now takes #185's real answers on the published branch: `approved` (`siteIndexable`),
`notice` (outreach or prospect notice) and `canonical.origin`, with `withCanonical`. Its paths
join #185's one sitemap beside the shop's. The interim stand-ins are gone: the local
`outreachDecorator`, the old `sitemapResponse`, and the use of `PUBLIC_SITES_INDEXABLE`. Tested on an
approved site: index, the canonical on the served host, and the sitemap listing.


## Compliance re-check, 2026-11-12 (rule 6, PR #189)
The compliance officer re-checked M1 to M3 at ed0917f: **M1-M3 CLEARED. Compliance no longer
blocks merging while SOCIAL_POSTING_LIVE is off.** Evidence: M1 at posts.ts (`owner_only`),
social-posts.ts (the memory store throws) and 0065 `social_posting_mode_changes_auto_by_owner`;
M2 at `returnAutoApprovals` and the publisher's gate, which is the only way back to the job for
retries, stuck sweeps and owner retries alike; M3 at `ownerAllowPosting` (`copy_not_approved`,
production never sets `allowDraftCopy`). The officer ran the vitest suites (52/52) and
`scripts/social-posts-scratch-proof.sh` (36/36).

**Tenant isolation:** the scratch-Postgres proof satisfies the requirement for this merge. Every
migration up to 0065 runs on a throwaway local Postgres 16 cluster. It shows that anon and
authenticated are refused on all four tables, that a stray grant still shows an owner 0 rows (RLS
with no policy), that the schema's approval rules hold, and that DOWN restores the schema exactly.
The run is now 37/37 with the N3 check.

New items from the re-check:
- **N1, fixed here:** the publisher now checks the wording version (`postsConsentLive`) before
  each post. A grant on older words posts nothing and fails the post as `no_consent`. Tested.
- **N3, fixed here:** in 0065 the setting's foreign key is now `(mode_change_id, tenant_id, mode)`
  to `(id, tenant_id, to_mode)`, so auto can only point at a switch that turned auto on, and only
  an owner can make that switch. Checked in the scratch proof.
- **N2, flip blocker:** a switch to approve-first that lands between the publisher's mode check
  and the send. The postgres adapter must read the mode in the same transaction or lock as the
  claim.
- **Flip blocker:** a tenant isolation test for the postgres adapters through the application's
  own service-role path. It must land before 0065 is applied.

Flip blockers still open: F2, the rest of F4, F7, F9, N2, and the adapter isolation test (F8 is
met, see Context).
`POSTS_CONSENT_STATUS` stays a draft until this office approves the wording in the flip commit.

## N2 respecified and implemented, 2026-11-14 (issue #216, PR #217)
The compliance officer reviewed 0065's two functions (`social_set_posting_mode`,
`social_claim_due_posts`) and ruled that N2 as written on 2026-11-12, "read the mode in the same
transaction or lock as the claim", is not enough for a batched claim. The claim's lock ends when the
claim returns, and a run sends up to 25 posts one after another, so a switch to approve-first that
commits after the claim would not stop an already-leased auto post. The office replaced the spec:
- The mode read with the claim (under the settings row lock) stays as an early, cheap refusal.
- **Re-check before the send.** Inside the `withConsent` callback, after the post is saved as
  `publishing` and after the look-first lookup, and directly before the send, an auto-approved post
  reads the mode fresh (`postingMode`). If it is not `auto` with the switch that approved the post,
  nothing is sent and no `action_log` row is written. The post goes back to the owner as a draft,
  with `sendStartedAt` and `publishKey` cleared, and the job finishes `done`. It is never retried.
- No lock is needed: the `publishing` save completes before the re-read, and a switch commits before
  `returnAutoApprovals` runs, so a switch the re-read misses found the post already `publishing`, a
  send in flight. The office accepts that remainder (one read to one HTTP request).
- Owner-approved posts are not affected by the mode (decision 2).

Implemented in `src/app/_lib/social/publisher.ts` and tested on the memory store and on scratch
Postgres through the postgres adapter. The final ruling and its conditions are recorded on PR #217.
