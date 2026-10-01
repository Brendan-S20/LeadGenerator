# Backlog

Ordered. The top item is the next thing to do. Anything that is not in the current phase lives
below the line and does not get picked up early.

## Phase 1: prove the artifact

1. ~~Composite fixtures, ordinary and hostile~~ done
2. ~~Stage 3 PLAN: SitePlan schema and planning prompt~~ done
3. ~~Stage 4 WRITE: per-page generation with a cached prefix~~ done
4. ~~Stage 5 DRESS: palette tokens, schema.org JSON-LD, image slots~~ done (imagery still pending)
5. ~~Stage 6 QA: the gate, failing rather than warning~~ done
6. ~~Renderer: fast, accessible, mobile first~~ done
7. **Run the pipeline live against a real model.** Every number so far is a fixture replay at $0.00.
   Record the real fixture, measure real cost and latency against the $1.00 and 180 second budget.
8. **Onboarding photo capture.** A one-link upload the owner completes from their phone in under
   two minutes. Worth more than every other imagery task combined, because the photos already exist
   on that phone. See `docs/09-imagery.md`.
8b. Authorized Google Business Profile media pull, under the consent ledger, 30 day rule applies
8c. Platform stock licence negotiated, sublicensing answered in writing, before any stock ships
8d. AI generation for non-representational slots only, provenance recorded in media.license
8e. Logo slot for businesses that have one
9. Stage 1 DISCOVER and stage 2 CONFIRM: Places lookup, the confirmation screen, fact_candidates
10. ~~Preview hosting at `{slug}.northlight.site` with noindex and share token~~ done, ADR-0008
10b. `npm run preview:link <slug>` mint wrapper in `scripts/`; the recipe currently lives in a doc
    comment in `src/app/_lib/preview-token.ts`
10c. Favicon in the renderer output, found missing by the first Lighthouse run
10d. A Lighthouse SEO run against a render with `previewBanner: false`; the preview's baked-in
    noindex makes the current SEO score structurally unmeasurable
10e. ~~Heritage theme horizontal overflow at phone width~~ fixed 2026-09-20, root cause a
    wrapping column flex header; re-measured 390 on every page
10f. ~~Wire dispatch into rotation~~ done 2026-09-20, Brendan approved: trades_emergency (first
    position), trades_replacement, auto_marine; refusals for showroom_retail, professional_b2b
    and medical_dental recorded as comments in packs.ts. Real proof of planner behavior waits
    on the next recorded generation; include a call-out plumber or bare-listing run
10g. ~~preview-demo.ts stale written-to line~~ done 2026-09-20, and the theme override now warns
    when the theme is outside the pack allowlist, since override renders bypass checkPlanFit
10h. ~~Gallery placeholders read as broken images~~ done 2026-09-20 in the elevation pass:
    framed plates with the ask text pulled from the photo slots, preview renders only
10i. ~~Growth review of the notice band and call bar timing~~ done 2026-09-21. Call bar on
    first scroll signed off (scope: packs whose primary action is a call; re-open if that ever
    changes). Band rewrite recommended and handed to the designer in-sprint
10j. **The preview has no claim path.** Growth's finding: no publish, claim or buy action
    exists anywhere in the rendered preview; the only yes is replying to the cold email.
    Growth drafted an owner-addressed block for the end of the home page (fee stated, free
    profile disclosure included, preview renders only). Blocked on Brendan: which tier is
    shown ($149 Foundation vs $299 Growth) and whether the action is Stripe Checkout or a
    reply. If it ships, pipeline-engineer decides whether qa.ts excludes it from the word
    budget the way review bodies are excluded
10k. Make the fold guarantee a standing test, not prose: zero intersections with the call bar
    box at 390x844 in all five themes, in the test suite; the 66px header dependency is
    currently held by a sentence in docs/05 6.1
10l. ~~May WRITE invent reviews?~~ **Ruled 2026-09-21: no, on any surface for a real
    business.** Now an implementation task, still gating item 11: drop Section.reviews from
    the schema, prompts and fixtures (pipeline-engineer), give the QA gate the proof feed
    with per-surface provenance rules (pipeline-engineer), and move review rendering to the
    proof feed alone with the designer deciding what replaces the section visually. One
    coordinated sprint, two agents
10m. Move `maps-content-scan.ts` to a neutral `src/lib/compliance/` layer so the handoff
    write guard can import it directly and scan unconditionally, deleting the injectable
    no-op bypass; add the optional belt-and-braces guard on recordFixture and the
    FixtureProofFeed check in the fake provider's loadFixture. Re-record the gitignored
    out/handoff dev artifacts, which now fail ingest on the dead platform field
11. Generate previews for 25 real prospects from the existing lead pipeline, through the handoff
    channel (`npm run handoff:emit`, Brendan answers, `npm run handoff:ingest`), ADR-0009.
    **Blocked on 10l.**
12. **Decision gate.** Reply rate under 3 percent on 50 sends means stop and rethink the artifact

## Phase 2: the operator console (approved 2026-09-26, build in full, in order)

Brendan: the read-only back house feels limited and he wants to run the business from it. Build
order, one sprint at a time, each verified before the next. The design record is the Phase 2
operator console ADR. The clause 5 amendment is the compliance-officer's to make, not assumed here.

1. **Dashboard upgrade (read-only, no new write posture, lands first).** Rebuild Overview with live
   KPIs (prospects, previews, subscriptions, revenue, outbound sent vs suppressed, photos pending
   review); a recent-activity feed; a needs-attention queue surfacing pending photo reviews, failed
   generations, and INV-2's 36-hour-unnotified action_log rows (this is also B3's surface); and a
   per-tenant detail page pulling one business's facts, live site preview, photos, subscription and
   action log together.
2. **Operator accounts + the INV-28 clause 5 amendment (the prerequisite for every write below).**
   Named per-operator sign-in and sessions, an append-only who-did-what audit trail, replacing or
   layering over the shared OPS_TOKEN. No console write control ships before this and the
   compliance-officer's clause 5 amendment.
3. **Stock write controls.** Approve/reject/withdraw a stock photo in-console with attestation
   capture, replacing npm run stock.
4. **Owner-photo write controls.** Approve/reject/withdraw an uploaded owner photo (fires the
   re-dress and promote), and mint an upload link, replacing npm run photo-link. Depends on the
   B3 to B5 and U2/U7 owner-photo conditions still holding.
5. **Generation controls.** Regenerate a tenant's site, and clear a stuck qa_failed generation (the
   documented replacement for today's hand-run SQL, closing the known runbook gap).
6. **Customer lifecycle controls.** Pause/cancel a subscription, resend a sign-in link. Highest risk
   (a sign-in link is account access), last, with confirmation and the tightest controls.

Every write control: named-operator only, CSRF-protected, a confirm step on destructive actions,
an action_log row with a consent_grant_id where INV-1 requires one, and the outbox stays redacted.

## Phase 2: make it purchasable

- Supabase schema and RLS, all tables in `docs/02-architecture.md` section 3
- Per-link preview revocation as a table row once tenants land; keep ADR-0008's four invariants
  (slug bound, expiring, 404 refusal, uncacheable). Secret rotation is the only revocation today
- Token-gate `/api/` on preview hosts before any tenant-scoped API exists; the middleware matcher
  excludes it today and only the 501 photos stub lives there
- Host-to-tenant cache invalidation test, joins the derivation describe block in
  `src/middleware.test.ts` when the lookup becomes a database read
- Tenant isolation test, adversarial
- Stripe Checkout, Billing, webhooks, and the mandated fee disclosure on invoices
- Custom domain connect and verify, as a queued job
- Consent ledger UI: the two consent moments
- 48-hour notification pipeline
- Operator console, minimum viable

## From the teardowns, in value order

- Named branded methodology that propagates into the hero action, the process section and every
  service page. The best single idea on any Michigan site in the study, and its own author fails to
  carry it across pages
- Question-architecture service page: H2s are literal customer questions, including one whose honest
  answer helps a competitor
- Learning centre distinct from a blog, as a permanent answer library
- The inspection artifact shown rather than described, for auto and marine
- Catalog and inventory data model in three shapes, with per-vertical facet libraries
- Self-qualification quiz, routed to the right path, never clinical triage
- New patient logistics block, the largest uncontested differentiator in medical
- Freshness rules: compute years from a founding date, auto-unpublish expired offers, flag badges
  over eighteen months old

## Named and not yet built

- ~~Isolation fence scan test before the Vercel import~~ done 2026-09-24 (sprint m).
- Suppression count floor before the first real send (ruling 2026-09-24): postgres isSuppressed
  refuses while count() is below the cutover-verified floor. **The floor is 2**, the live table
  count recorded at the 2026-09-24 cutover.
- ~~Migration 0008_one_ready_site_per_tenant.sql~~ applied 2026-09-24 after the precondition
  query returned zero rows (sprint m).
- Operator path for clearing a qa_failed generation in postgres mode (platform-engineer).
  Files mode deletes failure.json; postgres today is undocumented operator SQL marking the row
  superseded, found at the cutover. Document the runbook step in docs/11 at minimum; decide
  whether the read-only ops console earns a first write control or stays read-only with a
  script in scripts/.
- ~~import-prospect warns (or refuses) when the prospect dir lacks proof.json (platform-engineer).~~ done, sprint ii.
  Silent absence imported a tenant whose preview then 503'd at the QA gate under INV-22
  reviews-no-proof-feed, found at the cutover. The gate was right; the importer should say so
  at import time.

- ~~Compliance re-probe of the F5 strings directly through the schema (as done for F4) before the
  first preview seeds from crawl candidates.~~ done, sprint ii (F5 met, F6 closed; F7 residuals
  review-only, pipeline-engineer folds them in at the next change to the screen).
- ~~Ops prospects listing: a "crawl only" state label for candidates-only slugs (today reads
  "unreadable / no facts.json"). src/app/_lib/ops/prospects.ts row().~~ done, sprint ii.
- ~~Ops prospect pages still print "Source: data/prospects/" in postgres mode; the label should
  name the live store (noted sprint l, still true after sprint n).~~ done, sprint ii.
- ADR-0020 addendum (architect): the /_media served path and its no-store choice, the route's
  own second gate, unreadable-library-means-no-stock, and the T1 filter-before-pick order.
- Compliance ruling owed: the themes load fonts.googleapis.com on every preview; S2 covers
  images only, but it is a third-party request (INV-12 angle on medical pages especially).
- INV-29 P3 build: the takedown re-dress command and the customer transactional email.
- ops_audit row missing when an owner-photo promote throws (platform found, sprint ee, needs a
  call, possibly compliance). After an approve or withdraw is recorded, a thrown promote writes no
  ops_audit row, so the operator's act is unaudited. Pre-existing. The banner now tells the truth
  about it; writing the audit row on that path is a ledger change.
- Photo consent wording version 2, CustomerReady (compliance then platform, from the rename
  sprint). The SHA-pinned photo consent (src/app/_lib/photos/copy.ts consentParagraphs) still reads
  "gives Northlight permission ...". It is compared word-for-word and by SHA against docs/03
  wording version 1, so a rename is a compliance act: compliance approves version 2 (the same text
  with CustomerReady), then platform bumps PHOTO_CONSENT_WORDING_VERSION 1 to 2, updates the copy,
  the SHA and the test. Binds before the first real owner consents (same gate as U2/U7).
- Outbound from-name allowlist add customerready (integrations, compliance-adjacent, from the
  rename sprint). src/lib/providers/outbound/compose.ts NAMES_US = /(northlight|the north)/i would
  REJECT a "CustomerReady" from-name. "The North" still passes, so nothing breaks today, but add
  customerready to the regex and update the sender fixtures before any send goes out as CustomerReady.
- Reconcile the copy spec with the renamed code (growth, from the rename sprint). docs/copy-funnel-spec.md
  (the canonical copy source) and docs/00-business-case.md still say Northlight, so the code copy now
  diverges from the spec. Update the spec to CustomerReady; docs/11's northlight.zip/dir dev-instruction
  is internal and can stay or change with the repo name.
- Migrate magic_link, receipt and subscription_canceled templates to payload-carried copy
  (integrations flagged in the SMTP adapter sprint; compliance owns the wording). Those three
  still render from structured data rather than approved payload copy, unlike the photo emails.
  Compliance reviews the exact wording before real delivery.
- G1 (compliance, slice 5 review 2026-09-26), before the first operator regeneration of a
  claimed customer's live served site in production: send the customer a transactional notice to
  the account address that their site was rebuilt, with the site link, on success. Does not reach
  an unclaimed prospect, a speculative preview, or a tenant with nothing served. Binds before the
  production milestone (product domain plus publish path), same posture as P3 and U7. Needs the
  transactional sender.
- Regenerate should generate-then-swap, not supersede-then-generate (architect, availability, from
  the slice 5 review). Today the postgres regenerate supersedes the served row before requestSite,
  so a fresh generation that fails the QA gate leaves a claimed customer with no ready row and the
  live site down until a later success. The slice B promote does compare-and-set (served site
  untouched on failure). Rework regenerate to generate into a new version and swap only on a clean
  gate, with the G1 notice firing on the swap. Fix before the same production milestone.
- Ops owner-photo approve should surface the promote outcome (platform, non-blocking, from the
  slice 4 compliance review). In postgres mode without a live sender, approve records the approval
  and its ops_audit row but the promote returns no_email_sender, so no photo goes up and the
  redirect still reads as success; the mint path already surfaces ?mint=no_email_sender, so approve
  should surface the promote outcome the same way. No customer is misled; it is an operator-truth
  fix.
- Compliance ruling owed before a real owner withdraws half a before/after pair: the
  renderer never shows half a pair, so finishing the takedown would also remove the partner
  photo the owner did not ask about, which B1's unrequested_removal guard rightly refuses.
  Rule whether the partner comes down as a consequence of the request and what the email
  says. Until ruled, a half-pair withdraw records but cannot promote (test-pinned).
- **Before the first real owner's photo is promoted (slice B review, 2026-09-25), in addition to
  U2 and U7:** B3, the INV-2 36-hour unnotified `action_log` alert, sent through the transactional
  provider to The North's own address, tested. B4, withdrawing an approved photo runs the promote
  in the same CLI run, as approve does. B5, growth writes and compliance reviews the photos-up and
  removal emails, covering a promote that both adds and removes; the platform wording in `copy.ts`
  holds until then. See the slice B status under INV-14 in docs/03.
- ADR-0017 amendment (architect): promote as the one sanctioned replacement of a served site,
  the null transactional sender in postgres mode, the `promote_failed` channel, and the
  post-timeout reconcile in sites.promote.
- ADR-0021 addendum (architect): the owner-photo layout decisions from slice B, SlotKind-keyed
  owner map (one before/after pair, accepted v1 limit), owner variants written at approval by
  writeVariants, no XMP on owner photos by design.
- docs/05 section for filled owner-photo slots (designer): the owner block, closing band alt
  suppression, and the filled-pair caption drop are implemented but undocumented.
- DRESS reads approved owner photos at generation time (pipeline-engineer): today only the
  promote path places them; a fresh generation for a tenant with approved photos should too.
- Pipeline-gate ownership of ADR-0019 decision 6's QA image rule (pipeline-engineer): the gate
  change landed in slice B under platform; pipeline-engineer reviews and takes ownership.
- Lighthouse with a real hero photo (qa-verifier, slice B exit says 90/95 floors): waits on the
  first synthetic-but-realistic hero fixture or Brendan's own photo through the real link (U6:
  never a real owner's photo in test artifacts).
- Storage hygiene: delete a rejected photo's stored bytes; sweep orphan variants from a partly
  failed put.
- docs/07 does not yet describe frame nouns (industry-analyst noted it; additive doc line).
- Middleware asset-extension exclusion for the control host (platform, from the marketing-visuals
  sprint). The host-routing middleware rewrites every non-excluded control-host path to /control,
  so bare /brand/*.webp, /marketing/*.webp and app/icon.png all 404 and next/image's optimizer
  self-fetch 400s. The marketing page works around it by static-importing images and using
  favicon.ico. The general fix is a static-asset-extension exclusion in the matcher, so root
  static assets and next/image serve on the control host.
- Contact hours list renders days in stored (alphabetical) order, Friday before Monday
  (designer; seen in the sprint u proof, predates it). Render weekday order starting
  Monday, or the business's stated order; display only, the fact is untouched.
- Standing rule from the ADR-0020 header note (architect, 2026-09-25): the /u/<token> upload
  link carries a write credential in its PATH, so any future access log, analytics hook or
  request tracer on the control host must redact /u/ paths the way the ops outbox does (B2).
  Nothing logs request URLs today; this line exists so the first thing that does knows.

- Dedupe normalizeEmail: `src/app/_lib/accounts/store.ts` carries a pre-existing second
  trim+lowercase implementation; the canonical one is `src/lib/providers/outbound/normalize.ts`.
  Harmless today, drift risk later (found by qa-verifier, sprint j).

- ADR-0014's three conditions (platform-engineer): a single accessor/view carrying the
  status-aware predicate with a test that a preview row is excluded from customer queries; the
  INV-10 purge guard (status = 'preview' AND no subscription AND purge_after < now(), never a
  tenant holding a registered domain); per-send history and suppression evidence in an
  append-only child table, not new tenants columns. That child table is also what INV-25's
  suppression enforcement needs; build them together.
- Register domain-transfer-out-never-gated (ADR-0013 clause 5) as an invariant at the next free
  INV number (compliance-officer), once Brendan decides ADR-0013.

- **CAN-SPAM invariant (compliance-officer, F5 of the 2026-09-21 sprint-g review). BLOCKS the
  25-prospect send.** docs/03 today governs only infrastructure separation (INV-8), nothing about
  message content or opt-out. Needed before the first outbound: accurate from-name and subject,
  physical postal address, working unsubscribe honored within 10 business days, and a suppression
  list that survives across campaigns and re-sends.
- Scheduled-activation subscription state plus dated-start reminder (platform-engineer +
  integrations-engineer, from competitive-pricing.md 4.3). The reminder mail routes per the INV-8
  boundary written into that section: cold until claimed, transactional after.
- ADR: registrant of record for customer domains (architect, decision is Brendan's; buyer-side
  research recommends customer-always, no we-hold-it option). Open question 2 in STATE.md.
- Human task, Brendan or a trial signup: settle whether Thryv Signature's "hands-on Google
  Business Profile help" is managed service or guided self-serve; determines our only true bundle
  competitor at $399.
- Michigan telemarketing provisions review (compliance-officer) before any discovery calls are
  dialed.

- Packs for restaurants and personal services, and for recurring home services
- Informational content workstream: Michigan and county specific cost, permit and seasonal
  questions. This is the query tier where AI Overviews actually appear, unlike city pages
- Missed-call-to-text and after-hours capture. 18 percent of home services calls go unanswered on
  weekdays and 41 percent on weekends, so a perfect site feeding an unanswered phone is the modal
  failure in this market
- Template footprint audit: measure how similar our own output is across tenants, because an
  identical DOM skeleton across hundreds of domains is a scaled-content fingerprint
- An experimentation layer. Nobody has run a proper multi-site test of sticky call bars, before and
  after galleries, or price-range display on local service sites. We will be in a position to

## Below the line, do not start early

- Google Business Profile integration (blocked on API approval)
- Review loop, post scheduler, listings sync
- Monthly report generation
- AI search visibility tracking
- SMS, multi-location, white label, expansion beyond Metro Detroit

- From sprint ff (2026-09-27): W2 (compliance) widen `sitePhotoActions.listForOps` to every
  action_log class, with a test over every class the schema allows, in the same commit as the first
  non-site_photos action_log writer. W3 (compliance, Brendan): OPS_ALERT_TO and CRON_SECRET in
  production and one scheduled run seen returning 200, before the first real owner photo promote.
  Owner-photo carry-forward in regenerate (ADR-0023 decision 7): carry the approved owner map into
  the candidate with the promote's B1 check, before the first real owner photo. Optional: persist the
  cron's last outcome so the dashboard can say the last alert failed (needs a small migration).
  scripts/screenshot-ops.tsx fixture should add the lifecycle and rebuiltNotices groups, then make
  them required on NeedsAttentionView. An approved neutral account line for a pause-unknown read
  (growth then compliance), optional.
- Move the owner image rule into the pipeline gate (pipeline-engineer, from the sprint gg review):
  `ownerImageFindings` (src/app/_lib/photos/promote.ts) scans only img and source src/srcset, so an
  unknown or withdrawn `/_media/<id>/` in og:image, twitter:image, JSON-LD (raw string, not parsed),
  preload links and imagesrcset, CSS url(), video poster, SVG image, or a bare relative `_media/...`
  passes; nothing checks a photo sits at its own kind's position. Not leaking today (the renderer
  draws owner photos only in picture/source/img; generation places none). Fix: `ownerPhotos` on
  RenderedGateContext, fail any `/_media/<id>/` neither placed stock nor in the map using the S2
  imageRefs scanner and parsed JSON-LD, check position, delete the app copy. Needs one owner for
  qa-rendered.ts and served-gate.ts in the same wave.
- Standing rule from the sprint gg QA (queen): run the scratch-Postgres suite (`npx vitest run pg.test`
  with NORTHLIGHT_SCRATCH_PG_URL, NORTHLIGHT_POSTGREST_BIN and NORTHLIGHT_REQUIRE_SCRATCH_PG=1, see
  docs/11) before applying any migration to the live database. 0017 was applied with its own test
  green but an older FK assertion in stock.pg.test.ts red; the default run skips pg files silently.
- /ops/stock write view: the approve attestation sits in an overflow-x table cell and is cut off at
  1280; an operator must scroll inside the table to read it before ticking the box (designer).
- screenshot-stock.tsx and screenshot-uploads.tsx shoot 1280 only; add 390 (qa tooling).
- /ops/uploads has the same in-cell confirm text pattern the stock attestation had; move it to the
  shared ops-follow row (designer, from sprint gg).
- Done in sprint gg, remove when next pruning: ADR-0017 amendment, ADR-0021 addendum, docs/05 owner
  slots, docs/07 frame nouns, storage hygiene, normalizeEmail dedupe (already done in sprint o),
  copy spec reconcile, owner-photo carry-forward, /ops/stock attestation layout.
- From sprint hh: build the signed Stripe webhook route and Stripe createCheckoutSession (with
  client_reference_id = tenant slug), then delete /api/billing/webhook; gg4 screenshots and ROSCA
  checkout screenshots to compliance; gg5 test-clock proof; gg6 customer cancel via the live path;
  ruling on the mode lock (a test subscriber later buying live). (The invoice.paid `in_` id match
  and pinning the 10 files-mode tests landed in sprint ii.)
- Security review 2026-09-28 (sprint ii), routed in wave B: H1 /claim/<slug> ungated prospect oracle
  and first-come ownerEmail lock; M1 JSON-LD script breakout (proven) plus gate script-close mismatch
  and no CSP on the tenant site route; M2 customer emails bypass transactionalEmailFromEnv (fake
  outbox on Vercel); M3 checkout context files-only, unvalidated sessionId, no account check on
  approve; M4 three ops read routes and sign-out skip the ops_sessions row check; L1 /api/interest
  caps and rate limit; L2 next.config ops headers never match; L3 customer sign-out; L4 preview
  redirect single-slash; L5 crawler resolves names to private IPs; L6 files-mode session path;
  L7 Host header with '@'. All fixed and compliance-reviewed in sprint ii, except the M3
  checkout context postgres store, which lands with the Stripe checkout work above.
- From sprint jj (2026-09-28): (1) ~~0019 and 0020 live, E1 recorded, takedown pushed~~ done 2026-09-28; (2) the notice flip for stock_photo_removed needs F1 to F6 in one
  reviewed commit (a required-reason migration, flip-time copy, a transitive INV-8 import scan or
  moving isSiteLinkOnly, EMAIL_FOOTER and noticeDate into src/lib, the audit-failed re-run warning,
  a delivering sender and Brendan's Reply-To line); (3) purge execute waits on E1 to E8, E6 date no
  earlier than 2026-12-20; (4) publish must re-render with the custom-domain siteUrl, drop
  x-robots-tag noindex for published sites, and serve robots.txt and sitemap.xml per tenant host
  (seo 10d); (5) B8: the site export carries /_fonts and /_icon; (6) the /ops takedown runs every
  re-dress in one request: settle the request time limit before the console runs on Vercel;
  (7) vandenberg-roofing's stored live page predates the rename ("Northlight" banner): regenerate
  it; (8) growth: site_rebuilt v2 with the optional plan_line; (9) pipeline: F7 residuals; rerun
  `npm run footprint` over recorded live generations once they exist; (10) 44 backlog lines above
  were audited done on 2026-09-28 (see the sprint jj journal) and should be struck in one pass.
- From sprint kk (2026-09-29): KK7-H heritage and tenure claims ("since", "est.", "founded", "N years", "family owned", "generations", "locally/veteran/woman/minority owned", "award-winning") checked against yearFounded and facts in offers.ts plus the gate, due by the close of sprint ll and before any real business gets a site (industry-analyst then pipeline-engineer); KK7-F1 an offer's terms rendered beside its action and checked within the section; C2-R the landing network log records origin and time per load; KK6-F1 to F3 and F5 before FACT_CONFIRM_STEP_ENABLED (growth copy, claimed-state lines per gate state, privacy line, regenerate refuses an unconfirmed version); PB1 claim and checkout refuse law, insurance and financial advice before live billing; sample gallery flip waits on Brendan's LARA entity search of the six names and a web check of "Quarrenby".
- From sprint kk12 (2026-09-30): KK7-H stays open, BLOCK on KK12-F1 to F4 in offers.ts (span exemptions after and before a tenure span, finalist or nominee upgraded to winner), each with a test red on b6f9456. KK12-H6 unread tenure wordings, KK12-A1 honors without the word award, KK12-A2 lowercase award names, KK12-H7 "since 87" carry KK7-H's deadline (close of sprint ll, before the API channel writes for a real business or any preview reaches a prospect). KK12-R1 verbatim attributed review text exempt from the copy scan (pipeline-engineer, compliance reviews first) and KK12-H8 "father and son owned" supports family owned: no deadline, both false blockers.
- From sprint kk13 (2026-09-30): KK7-H still held on KK13-F4b (a win word anywhere in the sentence voids the copy-side nomination pass) and KK13-F2b (warranty exemption before "for" only for a plain count; the warranty row reads warrantied, and warranted before for/against/to). Same deadline: KK13-H6S (qa.ts reads a trust signal as value plus label; four tenure patterns in offers.ts; option b refused), KK13-H9, KK13-H10, KK13-A3, KK13-A4, KK13-W1 (warranty and guarantee lengths checked against the record, INV-9). No deadline: KK13-N1 cross-sentence nomination then win.
- From sprint kk14 (2026-09-30): KK7-H CLOSED (compliance PASS on 6060aef). Carry KK7-H's deadline (close of sprint ll, before the API channel writes for a real business or a preview reaches a prospect): KK14-S1 "yrs" in every tenure pattern (first), KK14-F4c a nomination reading only when nothing but punctuation or a year follows the nomination phrase, KK14-A5 rankings and honors without award words, KK14-W1b numberless warranty terms (lifetime, a decade) checked against the term on record, KK14-H11 "Roofing Warren 30 years" and the business name as subject. No deadline: KK14-N2 warranty count supporting "N years on the job"; KK13-N1 stays [I].
- From sprint kk15 (2026-09-30): KK14 carries PASS. Phrase enumeration stops; three structural rules replace it, carrying KK7-H's deadline: KK15-P3 no rating in written copy, ratings only from the ProofFeed (first, qa.ts); KK15-P1 every number the model writes matches a number in business_facts, with a closed exempt list (physical units, a number quoted by the customer's own FAQ question); KK15-P2 a closed list of rank and honor words needs the same phrase on record when it describes the business. Upstream, before the measured live run: architect ADR on rendering founding year, warranty, honors and ratings from structured facts through fixed templates.
- From sprint kk16 (2026-09-30): P2 PASS; P3 BLOCK on KK16-P3b (platform scores, N/10, out of five, rated <word> on <platform>, review percentages; "for" joins unit exemptions). P2 exemption: best/top/most/favorite right after our/my unless in/of/around/anywhere/ever follows or -in-class/-rated. P1 spec ruled (claim numbers M1 to M4, E1, E2, same value and kind of measure, prices in scope). Same deadline: KK16-P2a, KK16-P2b. Vandenberg home.json financing sentence ($189 a month, wrong math, trigger terms) dropped before the page is shown outside The North.
- From sprint kk17 (2026-09-30): KK15-P3 CLOSED; P2, P2a, P2b PASS. P1 switches on after (a) thing's age, (b) E3 advice to the reader, (c) hold/good for and N more, (d) insuranceLiability as money land red-first, and the three true positives are fixed (tallypine label to "jobs completed", vandenberg services heading and body, vandenberg FAQ). Vandenberg financing line becomes the kk17 replacement (no "up to 84 months"). Every stored vandenberg version must be superseded or regenerated before /site is shown outside The North (needs a live DB read, Brendan's call). Sample gallery flag stays off until tallypine is re-recorded through the handoff channel. Carries: KK17-F1 Reg Z triggering terms blocked unless the record holds the payment schedule (kk15 deadline); KK17-P1b plural round counts (kk15 deadline); KK17-P3c decimal with a unit is a measurement (before the live run).
- From sprint kk18 (2026-09-30): 917c1b1 and f324f7d PASS; P1 stays on. Closed: KK15-P2, P3, KK16-P2a, P2b, P3b, KK17-P3c, KK17 (c) and (d), switch-on, copy decisions. Fix now, kk15 deadline: KK18-E3b (E3 only for time spans with yourself or an advice verb opening), KK18-A1 (company, business, firm, shop, outfit, crew, team name the business), KK18-F1b (every span in a financing section or credit sentence is a repayment period; N-month before financing/loan/terms; service-price support only without a credit word), a gate test that "98% positive reviews." blocks, P1b gap ("Thousands of satisfied Warren homeowners"). Before the first real promote: dry-run the served-site check over every stored ready version, counts only in the journal, regenerate or supersede failures (live DB read, Brendan's call).
- From sprint kk19 (2026-09-30): a576d57 PASS. KK15-P1 closes on KK19-E3c (E3 only with "yourself" or before/until/after/while you after the span; opening-word list dropped). KK17-F1 closes on KK19-F1c (a span whose value and unit are in the record financing text is a repayment period anywhere unless E1; mos/mos. read as months) and KK19-F1d (the label carve-out removes only "monthly"). Three P1b phrasings labeled [I].
- From sprint kk20 (2026-09-30): KK17-F1 CLOSED. KK15-P1 closes on KK20-E3d (delete the before/until/after/while you branch; E3 is only "yourself"), pre-approved without re-probe. Still on the kk15 deadline: the stored-version served-gate dry run (counts only) and superseding stored vandenberg versions, both needing a live DB read (Brendan's call). Standing: ADR-0026 decision, tallypine re-record before the gallery flag, KK7-F1, KK12-R1, KK12-H8, and the [I] items.
- From sprint kk21 (2026-09-30): ADR-0026 contract 2 PASS on fix-now KK21-N1 (displayName and legalName count as verbatim entries), KK21-W1 (contract 2 P1 ignores fact strings with warrant/guarante), KK21-G1 (trust cell reads "Guarantee" when the text says guarante and not warrant). Template sentences pinned. Carries before the measured live run: channel and contract 2 on every new write, claimsContract in StoredSiteInputs, served gate at the stored contract (platform); contract 2 cells rendered and screenshot (designer); regenerate the stored "$189 a month" version (Brendan, from /ops). [I]: unread tenure wordings, numberless warranty terms, business names containing a banned word.
- ADR-0026 built end to end (2026-09-30): 118371e, 95ccca0, sites wiring, 8d0d306, 2f4f694, 999da38. Left: `gateSample` in src/lib/pipeline/fixture-samples.ts takes the fixture contract (pipeline-engineer, before any contract 2 sample re-record); tallypine re-record under contract 2 before the gallery flag; the stored "$189 a month" version regenerated from /ops (Brendan), then re-run the served-gate audit.
- From sprint kk22 (2026-09-30): KK6 copy PASS with four rewrites (FACTS_REPORT_NOTE_HELP, FACTS_HELD_LINE, facts_held, FACT_LABELS.warranty) plus PV2 and the privacy confirmed-facts line; FACT_CONFIRM_COPY_STATUS flips to approved in the commit that pins every string. Before FACT_CONFIRM_STEP_ENABLED: F2 wiring and a confirmed-only test (platform), F4, F5, KK22-T1 import scan pinning which modules read fact_corrections. KK7-F1: render primaryTerms beside the primary action (designer). Recommended: Brendan commits in writing to resolving every fact report; /ops shows open reports under needs-attention.
- PB1 (2026-09-30, queen): option A in build, claim and checkout refuse every professional_b2b tenant (fail closed on the pack). Option B later: an owner-confirmed practiceArea fact (schema, CONFIRMABLE_FACT_KEYS, 0021 CHECK lists, confirm label via growth and compliance) so only law, insurance and financial advice are refused. KK6-F5 landed in 9b294d7, off until the step flag flips; photo promote and stock re-dress not refused (they rebuild the served facts version only).
- From sprint kk23 (2026-09-30): kk22 builds PASS. KK23-F1c done in e8a47b6. Before FACT_CONFIRM_STEP_ENABLED: KK23-F1a (closed condition-word list in a free-offer sentence blocks outside the verbatim terms), KK23-F1b (an offer with terms never named in title or meta description), KK23-F5a (flip commit journals the count of paid tenants with no confirmation of their served version), the narrower approved privacy sentence if the page publishes with the flag on. Before BILLING_LIVE_ENABLED and any outbound or preview to a professional business: KK23-PB1a truthful held line replacing plan buttons (growth, then compliance). Before the gallery flag: KK23-PB1b (option B, remove the tallypine card, or an approved not-open label).
- From sprint kk24 (2026-09-30): KK7-F1 CLOSED (F1a to F1c pass). PB1a committed in 074cd42, sent to compliance. Before FACT_CONFIRM_STEP_ENABLED flips: compliance passes PB1a; KK23-F5a count (paid tenants without a confirmation of their served facts version, counts only) in the flip commit journal, a live DB read; the flip commit goes to compliance. Brendan decides when to flip.
- From sprint kk25 (2026-09-30): FACT_CONFIRM_STEP_ENABLED ON (compliance PASS). Carries: KK25-C1 before BILLING_LIVE_ENABLED (checkout continue and approve re-check the facts gate, or settle only the confirmed facts version; test plants a regenerate between choose and approve). Privacy page with the PV2 report paragraph publishes before any traffic reaches the control host. Recommended: Brendan commits in writing to resolving every fact report; open reports in /ops needs-attention.
- From sprint kk26 (2026-09-30): KK25-C1 CLOSED (c3990aa). KK26-L1 joins L10, built with the Stripe live checkout and signed webhook (Stripe is last by Brendan's order): 30-minute hosted session expiry, regenerate refused as checkout_open during an open session (fail closed), settlement backstop recording served vs confirmed facts version with a counts-only ops_alert. Tests: regenerate refused during an open session, allowed after it completes or expires.
- From sprint kk27 (2026-10-01): PB1 option B merges with PRACTICE_AREA_RELEASE_ENABLED false. Before it flips: KK27-T1 licensed titles (CPA and the MCL 339.723 list, enrolled agent) supported only by a matching licenses or certifications entry, also before any professional_b2b preview reaches a prospect; the operator verification rule (held or absent to released checked against the business's own website or a public registry, source named) in docs/11 and the facts:corrections and import-prospect help; digest exclusion tests and ADR-0027; practiceArea confirmable with label "Type of business" and the six approved value strings; FACT_CONFIRM_FIELDS gains practiceArea; 0022 applied live. Law, insurance and financial advice stay held under PB1 until counsel and the insurer and SEC rules.
- From sprint kk28 (2026-10-01): KK27-T1 PASS. Before PRACTICE_AREA_RELEASE_ENABLED: KK28-N1 (a licensed title in displayName or legalName without a matching licence refuses at import, as a record-level gate blocker, and at the confirm step), migration 0023 fact_corrections.verified_source applied live with resolve verifiedSource, the import source recorded in ops_audit with a named operator failing closed, practiceArea confirmable with the approved label and values, the flip to compliance. Recommended: exempt a title right after your/their unless we are/I am/as precedes.
- From sprint kk29 (2026-10-01): KK28-N1, 0023 (live) and the import source record MET. Before PRACTICE_AREA_RELEASE_ENABLED flips: KK29-T1b (the your/their exemption lapses after a copula or with the business name word in the sentence); practiceArea confirmable with "Type of business" and the six values, in FACT_CONFIRM_FIELDS, keys pinned to 0022's CHECK lists both ways; the skipped verified-source contract cases green on fake and scratch-pg; the flip commit to compliance; Brendan decides when to release.
- From sprint kk31 (2026-10-01): practice-area release MERGED (compliance PASS, Brendan approved): accounting, bookkeeping and consulting can claim and choose a plan after confirming "Type of business"; law, insurance and financial advice stay held. Recommended: the /ops prospect view shows the area and its audit source; import-prospect warns when an area is set on a non-professional_b2b record. Tallypine re-record still stands before the gallery flips. Every sale still needs BILLING_LIVE_ENABLED and L10 including KK26-L1.
- From sprint ll1 to ll5 (2026-10-01): ops email sign-in live (0024); landing design system and v5 copy shipped; lead capture fully built and OFF (0025 live, form inert on every site, delivery, owner list, purge, notice). Before LEAD_CAPTURE_LIVE: product privacy page published (needs Brendan's mailing address), terms T0 to T6 through counsel, CONTACT_INBOX_LIVE (Workspace), public serving on the owner's domain and live billing (L10 incl. KK26-L1), then the switching commit to compliance. Deploy B of ADR-0029 (retire OPS_TOKEN) after Brendan signs in by email.
