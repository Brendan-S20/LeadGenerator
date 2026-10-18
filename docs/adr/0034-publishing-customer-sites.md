# ADR-0034: Publishing a customer site, owner review first, behind a launch hold

- Status: **Accepted** 2026-10-18 (Brendan approved the merge of #44 at 1:19 AM ET after the
  screenshot review). Migration 0032 is APPLIED to elbcbgvlkhavoebnepes
  (2026-10-18, version 20261018061042, name 0032_publish_reviews). PUBLISH_LIVE stays false.
- Date: 2026-10-17
- Related: ADR-0001 (host to tenant mapping and its cache), ADR-0003 (render from confirmed facts),
  ADR-0008 (preview share tokens), ADR-0014 (tenants absorbs the prospect), ADR-0019 decision 6 (the
  served-bytes gate), ADR-0024 (an audit write never throws), ADR-0025 (operator pause), ADR-0028
  (lead capture), ADR-0030 (custom domains), INV-10, INV-11, INV-22, issues #41 and #1.

## Context
Every tenant site has only ever served behind its share token, noindex, with the preview banner.
`tenants.status` never left `preview`, `tenants.published_at` was never written, and the custom
domain rule (0027) waited on both. Issue #41 asks for the whole path: the owner reviews the exact
pages that will go public, a server-side publish runs the QA gate and moves the tenant to live, and
the site serves at `https://<slug>.customerready.app` with no token. Issue #1's launch hold still
stands: nothing goes public for a real business until Brendan says so.

## Decision
1. **The publish render is one function.** `readPublishable` (`src/app/_lib/publish/pages.ts`)
   renders the served version's stored inputs with `previewBanner: false` and `surface: "publish"`
   against the tenant's record, only while the record's facts are the ones the version was built
   from. The owner's review, the QA gate and the public host all read it, so the reviewed bytes,
   the gated bytes and the served bytes are the same. Robots is added at serve time, never baked in.
2. **The publish step** (`publishSite`) is the one transition preview -> publishing -> live. It
   checks, cheapest first and before any tenant write (0019 refuses a return to `preview`): not a
   sample; `PUBLISH_LIVE`; not already live and not closed; an active plan (`state = active`,
   `live = true`) not paused at the provider; facts confirmed (`FACT_CONFIRM_STEP_ENABLED`, the
   checkout gate); the pages exist; the owner's latest review names this version and these bytes;
   the served-bytes gate passes on the publish surface (invented composite reviews, SG1 and the
   INV-11 state rules all block). Then `publishing`, then `live` with `published_at`, then a
   `publish` ledger row naming the version. Each refusal writes a `refused` row with its code and
   the QA blocker rule ids, best effort, for ops.
3. **Owner review.** /account lists every page with a link to the preview host with
   `?view=publish`, behind the same share token, which the site route answers with the publish
   render (only for an active plan, so an unsold prospect's preview always keeps its banner). The
   owner ticks one box and presses Confirm and publish. The confirmation records the account id,
   the signed-in address, the time, the version and a sha256 of the bytes (`publish_reviews`).
   A regenerate, a photo promote or a fact change makes it stale.
4. **Test mode.** A test-mode plan does not publish and does not serve without the token.
   `PUBLISH_TEST_MODE_ALLOWED` (`src/lib/domains/published.ts`, false) is the one switch, read by
   the publish step and by the edge lookup alike, and is for a test deployment only. The SQL rule
   returns the plan's mode so the two never disagree.
5. **Serving.** `resolve_published_tenant(p_slug)` (0032) is the one rule for a tenant's own
   subdomain: `status = 'live'`, `published_at` set, subscription `active` with a known mode. The
   middleware asks it before the gate; a yes rewrites with the published flag, anything else
   (files mode, an error, a timeout) is today's gate exactly. The site route checks the tenant's
   own status again and serves only the version the last publish named; a later regenerate or
   promote answers the retry page until the owner reviews and it publishes again.
6. **Caching (ADR-0001).** The subdomain lookup never caches a yes, so an unpublish is seen on the
   next request on every isolate with no purge channel. A no is cached 30 s: the slug is the Host
   label itself, so a stale no can only delay a publish, never serve one tenant on another's host.
   Pages stay `no-store`. The custom domain keeps ADR-0030's 60 s positive cache, and the route's
   status check closes that window: a cancel takes the custom domain down on the next request too.
7. **The quote form is not part of publishing.** The surface header stays `preview` on every
   branch, so forms stay inert until ADR-0028's own reviewed step with LF1 to LF10.
8. **Indexing.** `PUBLIC_SITES_INDEXABLE` (false) decides a published page's robots: false sends
   `noindex, nofollow` in the header and a robots meta; true sends `index, follow`. It governs
   custom domains too. Brendan turns it on separately from publishing.
9. **Unpublish.** Pause moves a live tenant to `paused`; cancel and offboarding to `offboarding`
   (`unpublishTenant`). Hooked into the billing webhook's `subscription.canceled` (the account
   page's cancel and Stripe's both arrive there), the operator pause and the operator's immediate
   cancel. A failed payment does not unpublish: the SQL rule stops serving while past due, and a
   recovered payment serves again with no new review. A paused tenant publishes again through the
   same step.
10. **Launch hold.** `PUBLISH_LIVE` (false, `launch-flags.ts`) refuses every publish before any
    read. The owner can still review and confirm; the confirmation counts once it turns on.

## Consequences
- Nothing goes public until Brendan flips `PUBLISH_LIVE`, applies 0032 (before that, postgres mode
  refuses publish as `unavailable` and every host keeps the gate) and has live billing, since only a
  live-mode plan publishes.
- One extra RPC per uncached tenant-host request, bounded by 1.5 s; a public page renders from its
  stored inputs on each request (pure, no model call).
- The approved cancel and pause notices say the site "is still up" and "stays up". That stays true
  of the private link, which keeps working; the public address goes down. Compliance should read
  those lines again before `PUBLISH_LIVE` turns on.
- The approved past-due line says "Nothing on your site changes while we retry", but both SQL rules
  (0027 and 0032) want `state = 'active'`, so a public site stops serving while past due. Either the
  rules accept `past_due` or the line changes; Brendan decides before `PUBLISH_LIVE` turns on.
- A promote or regenerate after publish takes the public site to the retry page until the owner
  reviews again. An automatic republish through the same gate is the follow-up.
