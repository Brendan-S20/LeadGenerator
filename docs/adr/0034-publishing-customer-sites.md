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
7. **The quote form is not part of publishing.** Amended 2026-11-18 (issue #259, LL2-S2's
   public-serving branch): the surface header is `public` on the two published branches and
   `preview` on every other, but no form turns on with it. `leadFormState` reads the code constant
   `LEAD_CAPTURE_LIVE` before the surface, so forms stay inert until ADR-0028's own reviewed step
   with LF1 to LF10. Until this amendment the header was `preview` on every branch.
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

## Amendment 2026-10-28: outreach publishing, Take offline, and take-down requests (issue #98)

- Status: **Proposed** on the #98 draft PR. Migration 0039 is NOT APPLIED. PUBLISH_LIVE stays false.
  Needs: Brendan's approval of 0039 (`approval: migration`), the screenshots (`approval: visual`), a
  legal read of the outreach notice and the take-down words (`approval: legal`), and this
  amendment's INV-28 clause 5 entry reviewed by the compliance officer.
- Take-down SLA: **5 business days** (Brendan, Leadership, 2026-10-30), counted from when we confirm
  the request is from the business.

### Context
Brendan changed the model on 2026-10-28: we publish a prospect's site first, the way a directory lists
a business, and the owner buys to take it over or asks us to take it down. Decision 2 required an
active plan and the owner's review, so no unsold prospect could ever publish, ops had no publish
control, and ops could take a site down only by pausing or canceling billing.

### Decision
11. **Outreach publish.** `publishOutreach` (`src/app/_lib/publish/outreach.ts`) publishes an
    UNCLAIMED tenant (subscription state `none`) for the operator, with no plan and no owner review.
    It keeps every other check of decision 2, in order: not a sample; `PUBLISH_LIVE`; not live, not
    closed; unclaimed; not taken down at the business's request (16); the publish render exists for the current facts; a dialable 10 digit US phone
    (#54); the outreach content rule (12); the served-bytes gate on the publish surface. It writes
    `publishing`, then `live` with `published_at`, then one `publish` row with result `outreach` and
    actor `operator:<id>`. Billing flags play no part: outreach needs no plan, and `BILLING_LIVE_ENABLED`
    gates purchase only.
12. **What an outreach site may show.** The publish render of the stored version, from the preview
    facts that passed the QA gate (INV-9 holds: no claim beyond the record), with no reviews and no
    rating (the business gave us none) and no owner photos. At serve time, every page gets the
    take-down notice (13). The quote form stays inert (decision 7).
13. **The take-down notice and request.** Each page of an outreach site carries, at the bottom, who
    made it, that the business has not reviewed it, and a link to `/takedown/<slug>` on the control
    host (`outreach-notice.ts`). It is added as the page is served and never stored, so the owner's
    review never sees it and it comes off the moment the owner pays. The form stores one row in
    `takedown_requests` (0039), throttled, with a honeypot, and answers the same for a slug we do
    not hold. Ops reads the queue at `/ops/takedowns`.
14. **Serving.** 0039 gives `resolve_published_tenant` a second branch: a live, published tenant
    whose newest publish row has result `outreach` and that nobody has bought (no subscription, or
    `none` or `claimed`) answers `live`. 0035's paid branch is unchanged and is read first. A
    canceled plan answers nothing. Custom domains are untouched.
15. **The owner's path is unchanged after purchase.** Once claimed, a publish goes through decision 2
    and the owner's review. Ops may press Publish on a claimed tenant; it calls `publishSite` with
    actor `operator:<id>`, which refuses unless the owner's latest review matches this version and
    these bytes, so ops can republish after a fix the owner has reviewed and never over a stale
    review. Ops checks the phone first on this path too, until #78 adds it to `publishSite`.
16. **Take offline.** A write operator, with the typed slug, calls `unpublishTenant` with
    `operator_hold` (our decision) or `owner_takedown_request` (the business asked). Both move the
    tenant to `paused`, which the publish step accepts again later. Billing is not read or written:
    a paying owner's plan carries on. The second cause closes the slug's open take-down requests,
    and from then on outreach refuses the tenant (`takedown_requested`): a site the business asked
    us to remove goes back up only if the owner buys it and publishes through decision 2.
    The causes are `publish_events.result` codes, which 0032 holds to a pattern, so no enum changes.
17. **The dry run.** `/ops/prospects/<slug>` shows `publishReadiness`: every check of both paths, no
    writes, each blocker by code with whether it blocks outreach, the owner's path, or both.
18. **Ops writes.** `POST /ops/publishing/act` is an INV-28 clause 5 allowlist addition:
    `requireWriteOperator` first, CSRF, the typed slug, one `ops_audit` row per attempt.

### Consequences
- A site can be public for a business that never agreed to it. That is the model Brendan chose. The
  facts are preview facts the owner has not confirmed (ADR-0003 reads confirmed facts for rendering a
  paid site); the QA gate and the content rule are what stand between a prospect record and the
  public. Legal reads the notice words and this exposure before PUBLISH_LIVE turns on.
- The take-down SLA is 5 business days from when we confirm the request is from the business
  (Brendan, Leadership, 2026-10-30). The request page's confirmation says so; the words change if
  the SLA does.
- `takedown_requests` holds a requester's name and email with no retention window yet. A purge like
  0034's for /start requests is the follow-up.
- An owner part way through checkout (`claimed`) keeps the outreach site up, with the notice.
  An owner who cancels after buying goes through decision 9 as before: the site comes down.
- A regenerate after an outreach publish takes the public site to the retry page until ops
  publishes again, the same as decision 5 for an owner's site.

## Amendment 2026-11-17: one pause rule for both paths (issue #251)

- Status: **Proposed** on the #251 draft PR. No migration. `approval: legal` (the pause notice
  version 2 and the account page's paused line, docs/03 "Ruling 2026-11-17 (issue #251)"),
  `approval: visual` and `approval: billing` (no price, charge or invoice behavior changes; L4's
  `void` stays).

### Context
Decision 9 hooked the operator pause but not a pause started in Stripe: only
`subscription.canceled` unpublished from the webhook, so a Dashboard pause left the public site up.
The Consequences note above said the "stays up" lines would be read again before `PUBLISH_LIVE`
turned on. It is on, and the account page and the pause notice still said the site stays up, which
was false after an operator pause.

### Decision
19. **The rule, for both paths.** A paused plan's site leaves its public address, and the private
    link keeps working. Resuming puts it back up through the same publish step, with no new review
    unless the content changed.
20. **The webhook.** `subscription.updated` carries `paused` from Stripe's `pause_collection` (absent
    when the object omits the field, and then no site moves). For a running plan's own update, not
    older than the last one acted on (`pause_state_at:<ISO>` in the processed-key ledger, the same
    device as the tier's), the handler, after the record is saved:
    - paused: `unpublishTenant(slug, "paused", "billing")`, as the operator pause does. A site that
      is not live answers `not_live` and nothing is written.
    - resumed: only when the tenant is `paused` and its last unpublish row's cause is `paused`, it
      calls `publishSite(slug, "billing")`. A site ops took offline (`operator_hold`,
      `owner_takedown_request`) stays down. While any take-down request for the slug is still open
      (`takedownRequests.openCountForTenant`, a per-tenant count outside the ops fence), nothing is
      put up and a `refused` row with `takedown_requested`, actor `billing`, tells ops why. A refusal (QA, a stale review, the launch hold, a pause
      the provider still holds, the facts gate) leaves the site down and writes its `refused` row,
      which the business record's Publishing row shows. A later update retries through the same
      step; there is no other way back up.
21. **The words.** The pause notice is version 2 (body.4 only) and the account page's paused line
    changes, both proposed for legal in docs/03. The email's site fact is `offline_while_paused`.
    Neither promises a return in every case: the site is offline until the plan turns back on, and
    a site that changed while paused can go back up after the owner reviews it. The cancel button's
    fine print while paused (`CANCEL_BUTTON_FINE_PRINT_PAUSED`) says the public site stays offline;
    every other state keeps the general line.
22. **A hold or take-down during a pause stands over the resume.** Decision 16's Take offline is
    offered on a `paused` tenant too. There, `unpublishTenant` moves nothing but writes the operator's
    cause as the newest unpublish row and revokes the index approval, answering `recorded` (a
    repeat of the same cause answers `not_live`). Decision 20's resume reads that row and leaves the
    site down; a take-down still closes the slug's open requests.
23. **Only an operator publishes over ops** (Product review 5931586252). `publishSite` refuses
    every actor but `operator:<id>` while the site is down with an operator hold or a take-down as
    its newest unpublish cause (`offline_hold`, `takedown`), or while a take-down request for the
    slug is open (`takedown_requested`), through one check, `ownerPublishHold`. The owner's Confirm
    and publish and the billing resume are both held; the ops console's Publish is not. /account
    shows the owner a held line in place of the review form. A read that fails refuses. This
    narrows decision 16: a site the business asked us to remove no longer goes back up when the
    owner buys it and publishes; an operator publishes it, once ops is satisfied the buyer may.
24. **Pause only from the ops console** (compliance conditions 2 and 3, Product review 5931860290).
    The console's pause is the only pause that tells the owner; ops never pauses in the Stripe
    Dashboard (`docs/12-go-live.md` section 5). A Dashboard pause that the webhook takes down
    sends nothing; ops Home lists it as a pause notice owed (`billingPauseOwedAt`: the tenant is
    `paused`, its newest unpublish row is `paused` by `billing`, and no pause notice has gone out
    since; read, not written, because `ops_audit` requires an operator). The console's pause then
    sends the approved notice through the follow-up path with the operator's reason and resume
    choice. And the console's pause holds its notice (`held_unpublish_failed`) when the take-down
    fails, since the notice says the public site is offline; the repeat pause retries the
    take-down and sends it once the site is down. Emailing straight from the webhook is a
    follow-up, not this decision.

### Consequences
- A Stripe-side pause sends no owner email, as before; only the operator pause sends the notice.
  Decision 24 makes it visible to ops and gives ops the way to send it.
- An update Stripe's adapter ignores (`pending_update`, an unmapped price, a tier not for sale) moves
  no site either. A pause cannot be set while a plan change waits on payment in practice, but a
  grandfathered tier no longer for sale would not unpublish on a Dashboard pause. The SQL serving
  rule does not read the pause, so that site would stay up until ops pauses it from the console.
- A resume while the owner's content changed waits on the owner's review, by design, and the lines
  say so. A resume refused for another reason (QA, the launch hold) also leaves the site down; the
  lines do not promise otherwise.
- A site held only because a take-down request was open comes back on the next update once the
  request is closed without a take-down. Stripe sends no update just for that, so ops publishes it
  from the console if the plan is already running.

## Amendment 2026-11-17: photo-scoped take-downs and holds (issue #257)

- Status: **Proposed** on the #257 draft PR. Migration 0067 (not applied). Brendan approved the
  product decision ("CR #257: yes, placeholder for now and keep the site up", Nov 17 2026, 10:50 AM
  ET), the three public lines (12:02 PM ET) and the migration (12:05 PM ET). `approval: visual` and
  the compliance officer's review (docs/03, "Ruling 2026-11-17 (issue #257), PROPOSED") remain.

### Context
Decision 13's form asked only who was writing, so every request read as a request about the whole
site, and decision 16's Take offline was the only way to honor one. A complaint about one photo took
a paying customer's whole site down, and an open request held the owner's publish (decision 23) and
the billing resume (decision 20). Brendan decided on Nov 17 2026 that billing continues while a site
is held or taken down, and that a disputed photo is replaced while its request is reviewed.

### Decision
25. **Photo-scoped take-downs and holds.**
    - The form asks what should come down (`site`, `photo`, `text`) and which one. 0067 adds
      `takedown_requests.scope` (default `site`, so every earlier row keeps today's behavior),
      `target` and `media_id`, the resolutions `photo_removed` and `text_fixed`, and
      `site_photo_holds` (one open hold per tenant and media id, RLS and grants as 0039).
    - A photo request whose address names a media id the tenant draws (`mediaIdsIn` over the served
      pages, `galleryShowingIds`) is stored with it and held at once, at most 3 automatic holds per
      site per Eastern day. Anything else is stored for ops. The answer page is the same for every
      slug.
    - A held id serves the plain placeholder on `/_media` and the owner's gallery thumbnail, with
      the same gate headers; its `<img>` alt is emptied per response; a gallery pair with a held
      half drops. The ops back-office serve still shows the real photo.
    - Only `site` requests count in `openCountForTenant`, so only they hold the owner's publish
      (decision 23) and the billing resume (decision 20). The billing code is unchanged. A `site`
      or `text` request revokes the index approval; a `photo` request does not.
    - Ops: Remove for good is the existing owner withdraw or stock library withdraw, which now
      close the hold (`removed`) and the request (`photo_removed`); Restore and Decline are new
      writes on `POST /ops/publishing/act` (no new route; decision 18's allowlist entry), each with
      an `ops_audit` row; Hold this photo (with a reason) is the same route. Take offline still
      closes every open request for the slug.

### Consequences
- A disputed photo is off the page from the next view, and the business keeps its site, its index
  approval and its plan.
- Files mode keeps holds in process, like the requests: a restart forgets them.
- A manual hold of a stock copy is not offered in the console yet (owner uploads only); a stock
  photo named in a request is still held automatically and removed through the stock withdraw.
- A stock replacement for a held photo would be a bound 8 change and is a later issue.
