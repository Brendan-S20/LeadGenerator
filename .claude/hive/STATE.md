# Hive state

Read this first. Update it when ownership or status changes.

## Phase

**Phase 1, in progress, now running in Claude Code.** The repository lives at
`github.com/Brendan-S20/LeadGenerator` (branch `claude/stoic-lamport-ns7vdn`, currently the
default). First-session verification on 2026-09-20: agents load, commands register, the style hook
fires and blocks, toolchain green (typecheck, 65 tests, build with the Middleware bundle present,
fixture preview QA PASS). The generation pipeline runs end to end against fixtures and renders a
complete five page site that passes the QA gate. Sprint 2026-09-20-b ran two agents in parallel
under the one-writer rule with no collisions, measured Lighthouse for the first time (98 to 99
performance, 100 accessibility, all four themes, mobile), and shipped share-token preview hosting
(ADR-0008). Not yet done: a live model call (no key has been used, so cost and latency are
unmeasured), image generation, the database, and billing. See `docs/04-roadmap.md` and
`docs/11-running-locally.md`.

## Critical path

| Item | Owner | Status | Blocks |
|---|---|---|---|
| Google Business Profile API access application | Brendan | **approved** for Cloud project 4023184502 (recorded 2026-11-11, ADR-0045 note); consent screen verification still open | all of Phase 3 |
| Product domain registered | Brendan | not started | Phase 1 preview hosting |
| Outbound sending domains, separate from transactional | Brendan | not started | Phase 1 outbound test |

## Social posting (issue #173 phases)

| Phase | Status |
|---|---|
| 6/8 Facebook and Instagram connection (#179) | merged as #186, dark; migration 0058 not applied |
| 7/8 Composer, approve-first or auto-post per business, simple blog (#180) | draft PR, dark behind SOCIAL_POSTING_LIVE; migration 0065 not applied; ADR-0062 |

## Current sprint

**No sprint open (2026-10-01).** Sprints kk through mm2 are closed and pushed; the last is mm2,
landing v6 (bc3c5b6, compliance PASS f5551ff). Code is ahead of the backlog: the kk31 /ops
practice-area view and import warning, and `gateSample` at the fixture contract, are built.
Brendan asked to keep usage low: the queen works directly and spawns an agent only when a review
or a bounded build needs one. Every open item waits on Brendan:

| Item | Unblocks |
|---|---|
| Set OPS_SESSION_SIGNING_SECRET in Vercel, run `npm run ops-account -- create` (docs/12 step 2); live DB has 0 operators | ADR-0029 Deploy B, retiring OPS_TOKEN |
| LARA six-name search and a Google check of "Quarrenby" | sample gallery: capture script, manifest, C8 test, shots, tallypine re-record, then compliance |
| Vandenberg regenerate: tried 2026-10-10 at Brendan's request, refused `no_email_sender`, nothing written. The tenant holds the cutover test claim (fake .invalid owner) and 0019's guard refuses demoting it. Proceeds only with a sender and Brendan's OK to send the notice to that address | the "$189 a month" line leaves storage |
| Mailing address | product privacy page, then LEAD_CAPTURE_LIVE with terms T0 to T6, CONTACT_INBOX_LIVE, L10 |
| Growth and Command pricing; founder photo decision (FOUNDER_PHOTO_APPROVED false) | tier copy; founder band |
| Google Workspace, Stripe, Anthropic (last, by Brendan's order) | contact inbox, live billing, the measured live run |

The after-purchase change channel (copy-funnel-spec 15.15 item 1) returns with Phase 3 (docs/03).

Was: **Sprint 2026-09-29-kk, closed.** Brendan: "more consumer/B2B ready; the home site is lacking a lot;
the test website feels very bland and the images are still not populating." Audits: out/audit-kk/
(designer), docs/research/landing-audit-2026-09-29.md (growth). Brendan's decisions 2026-09-29, in
writing: keep three prices; yes to a gallery of labeled sample sites; his name and a short founder
note; cancel anytime only, no money-back guarantee. Live: customerready.app is the control host.

| Work | Owner | Paths | Wave |
|---|---|---|---|
| Landing copy: result-first hero, deliverables, how it works, founder note (facts from Brendan only), FAQ to 8 to 10, sample labels, truthful form confirmation; privacy and terms drafts | growth | `docs/copy-funnel-spec.md`, `docs/legal/*.md` | A |
| Rulings: sample gallery labeling and fixture phone and license numbers (Q3), a non-representational hero image kind (Q1), band placement (Q2), whether a requested preview link is transactional (F1), then the copy | compliance-officer | `docs/03-compliance.md` | A, B |
| Tenant sites without photos: no empty-frame grids, type-led hero, trade icon set by lookup, service-area diagram, wide-screen rhythm, pack-filtered accents, grain and reduced-motion reveals | designer | `src/lib/render/**`, `src/lib/design/**`, `docs/05-design-system.md` | A |
| Six to eight sample businesses across packs, fictional and labeled, recorded through the handoff channel behind the schemas and QA gate | pipeline-engineer | `src/lib/pipeline/__fixtures__/**`, `src/lib/pipeline/fixture*` | A |
| Landing structure: nav, footer, sample gallery route serving rendered samples with a visible label and noindex decision, /privacy and /terms routes, the form's truthful confirmation; copy wired in wave B | platform-engineer | `src/app/control/**` except ops, `src/app/samples/**`, `public/**` | A, B |

Prior: **Sprint 2026-09-28-jj, closed 2026-09-28.** Brendan: "Continue".
Pushed: SEO 10d (published render SEO 92, the 8 points are Lighthouse's own robots fetch blocked by
the tenant CSP), footprint audit (no sourced threshold; 3 skeletons per theme), typed LocalBusiness
subtype only when the listed service names the trade (INV-9 guard) and BreadcrumbList through real
pages, tenant favicon served from /_icon (tenant hosts 404 the product icon), fold guarantee as a
standing Chromium test, `npm run preview:link`, the INV-10 purge guard and dry-run purge (0019,
compliance PASS, execute waits on E1 to E8), and the rulings for all of it.

Also pushed after 0019 and 0020 were applied live (Brendan allowed it in writing, E1 verified): the
INV-29 P3 stock takedown (removal only, reason code required, re-dress through promote, owed-notice
tracking, /ops withdraw and needs attention), `stock_photo_removed` v1 behind
STOCK_REMOVED_NOTICE_APPROVED false (F1 to F6 before any flip), Db.previewPurge, and the 0020
withdraw_reason adapter.

Incident 2026-09-28: a platform walk ran `next start` with .env.local copied in and served one
stored page read-only from the live project. No write, no generation, no email. Rule: every local
server or test run in this environment unsets SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, sets
DATA_BACKEND=files, and never copies .env.local.

Prior: Sprint 2026-09-28-ii closed 2026-09-28 (Brendan: "leave Stripe, Anthropic and Google
Workspace for last; ensure everything else is completed and working; QA what we have and apply the
refinements recommended"). Landed and pushed, every wave compliance-reviewed with nothing blocking:
an independent security review, all findings fixed (H1 claim gated by the share token and owner
written only on verify, M1 JSON-LD escape plus a browser-faithful gate and a tenant CSP, M2 customer
email through the real sender, M3 checkout bound to the account, M4 ops routes and sign-out honor
session rows, L1 to L7), except the M3 checkout context postgres store, which lands with Stripe
checkout; INV-30 self-hosted fonts pinned by hash, zero third-party loads (B6 22/22), foundry on
one published variable Inter file with metric-matched local() fallbacks, F1 met under the new
standing Lighthouse rule (median of three at 97 or more, at most one run below); F6 closed; a first
generation places a claimed tenant's approved owner photos (GP1 to GP7, promote kept alive with
after(), maxDuration 300 on /site); the GP5 owner-ledger alert as a second ops_alert kind (template
count still nine); INV-28 clause 5 amended with the S1 scan. Final QA: tsc and build exit 0, full
suite 3275 passed with the one guard finding fixed and rerun, scratch Postgres 147/147 including
tenant isolation, style, dash, secrets and U6 scans clean, foundry and ironwood previews walked on
next start with fonts only from /_fonts.

Carried: B8 fonts in the site export; F7 residuals (review-only, pipeline at the next screen
change); GP4a proof on the deployed host with the U2, U7 and W3 go-live proof (recommended); the
L10 list before BILLING_LIVE_ENABLED; Brendan to reconnect the Vercel project.

Prior: Sprint 2026-09-27-hh closed 2026-09-28 (Brendan: "Continue"). Landed and
pushed, every piece compliance-reviewed: the owner image rule now lives in gateRenderedSite, closing
every share-image, JSON-LD, CSS, preload and position bypass (ADR-0019 addendum); half a
before/after pair withdrawn now finishes with its partner as ruled (pair line, rows per grant,
partner untouched); Stripe customer portal for card updates with a configuration allowlist checked
every session and the sessionId only from the account's own record; inspect returns live, next
charge and retry dates; live-mode billing lines keyed on each object's own flag (0018 applied live,
scratch suite 147/147); invoice.paid events and receipt rows; the unsigned billing webhook refuses
outside files mode and a record's mode cannot be flipped by an event of the other mode; ops upload
and stock confirms readable, danger buttons styled. ADR-0025 addenda. Suite 2846 passed.

Open before BILLING_LIVE_ENABLED (L10): signed Stripe webhook route and Stripe createCheckoutSession
(set client_reference_id to the tenant slug); ROSCA checkout screenshots and the gg4 live/test/missing
screenshots reviewed by compliance; gg5 test-clock proof and portal screenshot; gg6 customer cancel
through the live path; Brendan's after-last-retry choice (AFTER_LAST_RETRY) and its wording; a ruling
on the mode lock for a test subscriber who later buys live.

Prior: Sprint 2026-09-27-gg closed 2026-09-27 (Brendan: "complete anything remaining
that does not need my input, then QA and adjust"). Landed and pushed: regenerate carries served owner
photos forward from live rows (ADR-0023 amended); the promote finishes an unlogged live version's
ledger before any other refusal, per photo id, dated at its own finish (CF2, CF4 closed); owner photo
per-position size floors; W2 (listForOps reads every action_log class); rejected stock bytes deleted
with guards, orphan sweep built but unscheduled; 0017 binds stock media paths (GG-H1, applied live);
every sprint gg copy ruling live (withdrawn cancel claim removed, truthful tier cards with Coming lines
and no recommendation badge, conditional domain sentence on offer surfaces, magic_link v2 now that
single use is live, rankings answer re-cut); tier ladder buttons aligned; stock attestation readable
at 390 and 1280; docs/05, docs/07, ADR-0021/0023 addenda, spec aligned. Full QA: VERIFIED after fixes
(2666 tests, 139/139 scratch-Postgres, build, Lighthouse 100/100 on two themes, all surfaces
screenshot-proven, middleware probes exact). Live deployment lead-generator-six-psi.vercel.app returns
DEPLOYMENT_NOT_FOUND: Brendan to reconnect the Vercel project. Pricing (docs/copy-funnel-spec.md 10.4)
and L10 gg1 to gg6 before BILLING_LIVE_ENABLED are Brendan's.

Prior: Sprint 2026-09-27-ff closed 2026-09-27, three waves, all pushed. Landed: owner
photo consent wording v2 (Brendan, in writing, "Apply consent v2"); ADR-0023 regenerate builds a
gated candidate and swaps through promote_site, never taking a live site down, with the G1
site_rebuilt notice (pinned, G1_NOTICE_APPROVED true on compliance's four tests) and the G2 console
re-send; slice 6d customer lifecycle (pause, cancel, resend sign-in link) under L1 to L10 and L4a,
refusing until live billing and a sender exist, reading state from Stripe inspect; single-use
sign-in links (0015 applied, proven live); approved payload copy for magic_link, receipt,
subscription_canceled and the operator notices; EXPORT_SITE_NO_DOMAIN on customer surfaces; B3 the
36-hour unnotified alert (ops_alert template, Vercel cron every 6 hours, Brendan confirmed Pro); the
audit=failed banners; control-host public assets; hours in weekday order; ADR-0024 (audit never
throws) and ADR-0025 (billing lifecycle); stock library across all five packs with a position (32
approved) after 0016 fixed the pack CHECK that refused digits. Compliance reviewed every wave:
PASS, nothing blocking. Go-live steps for Brendan are in docs/12-go-live.md.

Open compliance conditions carried: G2-adjacent gap (a failed regenerate audit insert hides a
failed notice, accepted); W2 widen listForOps past site_photos before any other action_log class is
written; W3 OPS_ALERT_TO and CRON_SECRET set and one 200 cron run seen before the first real owner
photo promote (joins U2, U7); L10 preconditions before BILLING_LIVE_ENABLED; owner-photo
carry-forward in regenerate (owner_photos_served refuses today) before the first real owner photo.

Prior: Sprint 2026-09-27-ee closed 2026-09-27. Landed: the copy spec and business
case reconciled to CustomerReady; compliance approved photo consent wording version 2 and the
outbound from-name /\b(customerready|the north)\b/i (Northlight and the spaced "Customer Ready"
refused), with the outbound change; owner-photo approve and withdraw now report the real promote
outcome (no more false success when no sender is configured). Decided, no code: vandenberg keeps
ONE stock band. The designer proved no service page has a safe neighbor pair, because every
service-page FAQ carries its price answer (the conversion rule) and the neighbor rule refuses a
section with a number; the only fit is deleting a price, which the queen refused. The real route
to more photos is the owner's own photo slots (ADR-0019), gated on email.

HELD FOR BRENDAN, consent wording version 2 applied to code: compliance approved it (docs/03
INV-14, heading "Ruling 2026-09-27 ... wording version 2", v2 SHA ff699ea5...), but the
permission system refused the platform agent's edit to src/app/_lib/photos/copy.ts, and the
queen does not route around a refusal. It needs Brendan's direct go-ahead. The change, W1 to W4:
version 2 plus the one word in copy.ts line 86, keep the v1 SHA and add v2 in copy.test.ts, the
test reads the v2 block and still proves v1, and a test that a v1 grant does not skip consent.
Same change must update src/app/_lib/photos/photos.pg.test.ts line 312 (hard-codes
wordingVersion 1) and the handler.test.ts comment near line 293. The live consent screen reads
"Northlight" until then; no real owner can reach it (U2/U7).

Prior: Sprint 2026-09-27-dd closed 2026-09-27: marketing-site visuals shipped. The
CustomerReady logo (option 1) wired into the control-host landing header, a favicon from option
4's CR monogram, and a real generated vandenberg site (previewBanner off) in a browser frame as
the hero product shot; growth's copy unchanged. Images static-imported to dodge the control-host
middleware's root-path rewrite. Middleware 30/30, full suite 2089 passed, screenshot-proven at
390 and 1280. Test-site (vandenberg) stock photos remain held on Brendan re-adding
PEXELS_API_KEY to the env settings (so it persists) plus a pack change to place more atmosphere
bands.

Prior: Sprint 2026-09-26-cc closed 2026-09-27: the CustomerReady rename shipped (74
files: customer-facing brand, the customerready.app domain defaults, the product docs; internal
identifiers left as-is). Middleware gating intact on the new domains (30/30), full suite 2089
passed. Three follow-ups backlogged, none blocking: the SHA-pinned photo consent wording needs a
compliance version bump to CustomerReady (before the first real owner), the outbound from-name
allowlist needs customerready added (before any CustomerReady send), and the copy-funnel spec
needs reconciling with the renamed code.

Prior: Phase 2 operator console is 5 of 6 slices shipped: dashboard, operator accounts,
stock write controls, owner-photo write controls, generation controls. Slice 6 (customer
lifecycle: pause/cancel a subscription, resend a sign-in link) is GATED and raised to Brendan
2026-09-26: both its controls depend on the two things he sequenced last. Resend-sign-in-link
needs the transactional email sender (parked). Pause/cancel needs live Stripe billing (never
shipped, still test money) AND, per clause 5 condition 5, sends the customer a notification,
so it needs the sender too. Building slice 6 now yields controls that refuse in production
until those land. Awaiting his call: defer slice 6 until email and billing land, or build it
now gated (refusing without them).

Prior: Sprint 2026-09-26-aa closed 2026-09-26: Phase 2 slice 5, generation controls, complete
across files and postgres. Regenerate (typed-slug) and clear_failed (plain confirm) from /ops
under requireWriteOperator, mutation-proven; db.sites.supersedeReady/supersedeFailed added
(concurrency-proven on a real scratch database); postgres path wired off its refusal; docs/11
updated. Compliance clause 5 review PASS WITH CONDITIONS: G1 (a claimed customer is notified
when their live site is regenerated) is a standing condition before the production milestone,
backlogged with the regenerate generate-then-swap availability rework.

Prior: Sprint 2026-09-26-z closed 2026-09-26: Phase 2 slice 4, owner-photo write controls,
shipped. Approve/reject/withdraw an uploaded owner photo and mint an upload link from
/ops/uploads under requireWriteOperator, mutation-proven; the dual ledger (consent action_log
row plus ops_audit row); typed-slug confirm on withdraw; mint keeps its no_email_sender refusal.
Compliance clause 5 review: PASS, no conditions. An owner withdraw carries its removal notice in
band, so the stock W2 gap does not recur. A flaky test was fixed test-only (ledger code
unchanged).

Prior: Sprint 2026-09-26-y closed 2026-09-26: Phase 2 slice 3, stock write controls, the first
console write control, shipped. Approve/reject/withdraw from /ops/stock under requireWriteOperator,
mutation-proven that a read-only OPS_TOKEN session cannot reach a write; one ops_audit row per
write; CSRF plus confirm; C4 scan widened by exactly one route. Compliance clause 5 PASS WITH
CONDITIONS: W1 (withdraw confirm shows the live-site count) landed in the merge, W2 (in-use
withdrawal owes notice and re-dress) stays INV-29 P3 with the confirm page warning it is
urgent-takedown-only.

Prior: Sprint 2026-09-26-x closed 2026-09-26: Phase 2 slice 2, operator accounts, complete.
Migration 0014 (ops_operators, ops_sessions, append-only ops_audit) applied and verified on
the live database (no audit update/delete grants, trigger present, RLS on). gate.ts read vs
write capability, requireWriteOperator reads the live session row server-side (fails closed on
revoked, expired, disabled), the shared passphrase read-only forever; the postgres OpsAccounts
adapter and the ops-account CLI wired (0a via platform, backend via integrations). ADR-0022
decision 3 amended to the non-email mechanism; INV-28 clause 5 amended (compliance) to permit
named console writes under the six conditions. Brendan-side to use it live: set
OPS_SESSION_SIGNING_SECRET in Vercel, and create his operator via npm run ops-account (types
his own passphrase; the queen never sees it).

Prior: Sprint 2026-09-26-w closed 2026-09-26: Phase 2 slice 1, the read-only
dashboard, shipped (69cb11d). Overview KPI tiles, a four-group needs-attention queue
(stock and owner photos pending, qa_failed, INV-2 36-hour-unnotified rows) and an activity
feed with the outbox redaction; per-tenant detail extended. All GETs, INV-28 and fence
green, full suite 1972 passed, screenshot-proven at 390 and 1280. Revenue labeled not yet
modeled (billing is test money); stock-pending null in files mode.

GATE ON SLICE 2: Phase 2 slice 2 (operator accounts) as ADR-0022 drafts it signs operators
in via magic link, which needs the transactional email provider Brendan parked for last, and
slices 3 to 6 (the write controls) all depend on named accounts. Raised to Brendan 2026-09-26:
wait for the email provider, or choose a non-email operator sign-in so the write controls can
proceed now. Awaiting his call before opening the slice 2 sprint.

Was: Sprint 2026-09-26-w open: Phase 2 slice 1, the read-only dashboard (ADR-0022, backlog Phase 2
item 1). Brendan approved the six-slice console program 2026-09-26, build in full, in order, one
sprint at a time. This slice adds NO write posture: all GETs, stays inside INV-28 as written.
Platform rebuilds Overview with live KPIs (prospects, previews, subscriptions, revenue, outbound
sent vs suppressed, photos pending review), a recent-activity feed, a needs-attention queue
(pending photo reviews, qa_failed generations, INV-2 36-hour-unnotified action_log rows, which
is also B3's surface), and a per-tenant detail page pulling one business's facts, site status
with a link to the now-working site viewer, photos, subscription and action log together. One
track, platform owns src/app/control/ops/** and src/app/_lib/ops/** read helpers.

Prior: Sprint 2026-09-26-v closed 2026-09-26: the back-office site viewer's broken images fixed.
An operator-gated GET route (a2af377) serves stock and owner photos on the control host reusing
serve.ts's resolveServableVariant unchanged; site-view re-roots /_media src and srcset to it.
Compliance rule 6 PASS WITH CONDITIONS (docs/03 INV-14, both conditions hold in tree). Proven
against the live store: 7 media URLs re-rooted, real bytes returned, unknown id 404s; full suite
1963 passed, INV-28 and fence green. Vercel redeploys from the branch to show it live.

Prior: Sprint 2026-09-26-u closed 2026-09-26: Brendan's eight audit rulings
and the INV-29 credit retirement, three tracks (4b798cc, c506b69, 72bbb99), full suite
1949 passed 0 failed on the combined tree, vandenberg regenerated to version 6 with all
of it visible and screenshot-proven. Ruling 1 was Brendan's keep-both licence call,
recorded in docs/05. Open follow-up rulings recorded: the home reviews heading ("What
neighbors said") is also a model label over proof-feed reviews, left alone because
ruling 8 named service pages only; weekday ordering of the contact hours list
(backlog). Waiting on Brendan: the transactional email provider key and sending domain
(gates real owner photos, B3, U2, U7), ANTHROPIC_API_KEY (the measured run), the Pexels
key rotation into env settings and Vercel, the name.

Was: Sprint 2026-09-26-u open: Brendan's eight audit rulings land, plus the INV-29 credit
amendment's code. Brendan decided all eight judgment calls 2026-09-26 in chat: (1) the
licence stays in BOTH the hero plate and the trust bar, his call against the audit's
recommendation, recorded in docs/05 so audits stop flagging it; (2) the method badge
moves below the lead; (3) the phone nav scroller gains a right-edge fade; (4) hours
render as "7 am to 5 pm"; (5) the contact page gains a closing call to action; (6) serif
themes set person names in the heading font; (7) the licence chip takes a full row when
its label would wrap past two lines; (8) service-page reviews bands take a neutral
heading that is true for mixed reviews. Also: no visible Pexels credit on customer pages
(INV-29 amendment 2026-09-26, commit 96d56dc).

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Rulings 2, 3, 4, 6, 7; remove the credit figcaption and its checkPresentation pair; docs/05 amendments for all of these plus ruling 1 (the accepted licence repeat) and the retired credit-line text | designer | `src/lib/render/html.ts` and tests, `src/lib/design/**`, `docs/05-design-system.md`, `out/screenshots/` |
| Ruling 5 (contact close) and ruling 8 (neutral reviews heading), by whatever honest mechanism works with EXISTING stored inputs (renderer or plan-level; fixture re-record needs the handoff channel, avoid if possible); drop only the S6 credit-anchor checks from qa-rendered.ts per the amendment, keeping band-only, placement-record and row-match | pipeline-engineer | `src/lib/pipeline/**`, `src/lib/schemas/**`, `src/lib/prompts/**` |
| One-line ADR-0020 decision 5 amendment: the visible credit path retired 2026-09-26 by the INV-29 amendment, S8 and the export credits file carry the duties | architect | `docs/adr/0020-*.md` |

After all land: queen verifies, commits, regenerates vandenberg, screenshots the result.

Prior: the stock feature is live end to end (2026-09-26): migrations 0011 to 0013
applied, both buckets in use, 3 cumulus-sky photos reviewed at full size and approved,
vandenberg version 5 ready with a credited stock:atmosphere placement, screenshot-proven.
The Pexels key was chat-provided and used per invocation only (never persisted); Brendan
should rotate it and put the new value in the cloud environment settings and Vercel.
Before the first real owner's photo: U2 and U7 (a live transactional adapter plus
Brendan's written journal line that NORTHLIGHT_REPLY_TO is read), B3 (the 36-hour
unnotified alert), and the half-pair withdraw ruling (backlog). Still open elsewhere:
ANTHROPIC_API_KEY for the measured live run, the 8 audit judgment calls, the name.

Prior: Sprint 2026-09-25-t closed 2026-09-25: the key-independent remainder, four tracks,
all landed. B4 shipped: withdraw finishes the takedown in the same CLI run (5129cd3), with
the no-sender order accepted as record-then-refuse, since the media route stops serving a
withdrawn photo at once and the takedown never waits on the notice. B5 shipped end to end
in one sprint: growth drafted, compliance approved verbatim with three conditions (docs/03
INV-14 B5 status, 11b9414), and all three landed pinned by test, including the per-id net
count fix for a bug growth found (a failed send then a withdraw could email a false add)
and a composer guard refusing any /u/ or tokened link. The ADR-0017 amendment and the
ADR-0020 and ADR-0021 addenda are in (0318645), docs/05 gained the filled-slot section
7.1 (7318b75), and both storage buckets are live with 0011, 0012 and 0013 preconditions
verified holding. Was: Sprint 2026-09-25-t open: the key-independent remainder. Brendan, 2026-09-25: "Let's
continue with what else is remaining". Four parallel tracks, disjoint paths. The queen
created both storage buckets on the live database (stock-photos 25MB avif/webp/jpeg/png,
owner-photos 10MB jpeg/webp/avif, both private) and verified the 0011, 0012 and 0013
preconditions all hold. Migrations stay unapplied: 0011's header requires a live Pexels
host confirmation (key not in this workspace; it is on Vercel, which does not reach here)
and 0012 depends on 0011's media columns, so the set applies in order at the smoke test.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| B4: withdrawing an approved photo runs the promote in the same CLI run, as approve does; the served page drops the frame, the ledger row is written, the removal email is queued; tests | platform-engineer | `src/app/_lib/photos/**`, `scripts/photo-link.ts` |
| ADR-0017 amendment (promote as the sanctioned replacement, null sender in postgres mode, promote_failed channel, post-timeout reconcile); ADR-0020 addendum (/_media no-store, the route's second gate, unreadable-library-means-no-stock, T1 filter-before-pick, token-in-path header note); ADR-0021 owner-layout addendum (SlotKind-keyed map and its one-pair limit, variants at approval, no XMP on owner photos) | architect | `docs/adr/**` |
| docs/05 filled-slots section: the owner block, closing band alt suppression, filled-pair caption drop, as built in slice B | designer | `docs/05-design-system.md` |
| B5 drafts: the photos-up and removal transactional emails, covering a promote that both adds and removes; hand the wording back to the queen as text, do not edit copy.ts (platform owns it); compliance reviews before it lands | growth | hand-back only, no code paths |

Prior: Sprint 2026-09-25-s closed 2026-09-25: ADR-0019 slice B, review to promote, shipped
as one merge. Compliance reviewed before the commit (rule 6): PASS WITH CONDITIONS, B1
(served photos come down only when the owner asked; variants_unreadable and
unrequested_removal refusals write nothing) and B2 (the outbox redacts every /u/ and
query-carrying URL substring) landed and mutation-proven in the same merge. Grouped
action_log rows ruled sufficient. U2 and U7 stay unmet until a live transactional
adapter delivers and Brendan confirms in writing in the journal that NORTHLIGHT_REPLY_TO
is an inbox he reads; until then postgres mode refuses to mint links (no sender) and the
promote refuses no_email_sender. B3 (INV-2 36-hour unnotified alert), B4 (withdraw runs
the promote in the same CLI run) and B5 (growth writes, compliance reviews the photos-up
and removal emails, covering add-and-remove) are recorded in the backlog as conditions
before the first real owner's photo is promoted. Migrations 0011, 0012, 0013 authored,
not applied. Stored generation inputs make the rebuild model-free; pre-change sites,
the live vandenberg included, refuse promote with no_inputs until regenerated.

Was: Sprint 2026-09-25-s open: ADR-0019 slice B, review to promote. Brendan, in writing,
2026-09-25: "Continue with slice B". Two parallel build tracks under a queen-fixed contract,
then a compliance review before the queen commits (rule 6 and ADR-0019's own condition).

Queen-fixed contract so the tracks run in parallel:
- `OwnerPhotoRender` lives in `src/lib/photos/owner.ts` (designer-owned): per owner SlotKind,
  { mediaId, variants: root-relative /_media-style paths by width and format, width, height,
  alt }. The renderer's photo slots take an optional map of slot to OwnerPhotoRender and render
  the plate when absent. Alt is operator-or-template text off the media row, never a model.
- The promote (platform) rebuilds the site from the STORED pages with no model call: renderSite
  with the same inputs plus the approved photo map, full QA gate, then insert-new-ready and
  supersede-old (0008's index arbitrates the race; this is the one sanctioned replacement of a
  served site, ADR-0017 decision 1 as amended by ADR-0020's re-dress language).
- Both transactional emails go through providers().email (INV-8: claimed customers are
  transactional): the link email (reply-to asserted watched, U2) and the photos-are-up email
  in the SAME change as the promote, stamping notified_at on the action_log row the promote
  writes on the site_photos grant (INV-1 amendment, INV-2). U7: the recommended email variant.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Owner photos in the visual layer: OwnerPhotoRender, the photo slots render approved photos (variants, aspect per slot, lazy below the fold, alt from the record), plates stay for empty slots, per-theme screenshots at 390 and 1280 with and without photos, AA held | designer | `src/lib/photos/owner.ts` (new), `src/lib/render/html.ts` visual layer and test, `src/lib/design/**`, `out/screenshots/` |
| Review to promote: approve triggers writeVariants then the promote (rebuild, full QA gate, swap; a QA fail leaves the served site untouched and the approval recorded with the failure); reject deletes the stored object per decision 3; the two emails per the contract with tests asserting reply-to and notified_at; /ops/uploads gains thumbnails via an ops-gated owner-variant serving route (requireOperator in the handler, INV-28 scan stays green, no write control); the /_media route learns owner variants for preview hosts; REAL_OWNER_LINK_CONDITIONS flips U2 and U7 to met when their tests exist; action_log row per promote on the grant in force | platform-engineer | `src/app/_lib/photos/**`, `src/app/_lib/media/serve.ts` owner additions, `src/app/_lib/sites/**` promote path, `src/app/control/ops/uploads/**`, `scripts/photo-link.ts` verbs, `src/app/site/%5Fmedia/**` owner case |

After both land: compliance-officer reviews slice B against U1 to U7, the INV-1 amendment's
action_log duty, INV-2, INV-8 and INV-28 before the queen commits. Then the architect owes the
ADR-0017 decision 1 amendment note and the ADR-0021 owner-layout addendum (recorded follow-ups).

Prior: Sprint 2026-09-25-r closed 2026-09-25: slice A built (44fd151; U1, U3, U4, U5 met by test,
U2 partial, real-owner links refused until U2 and U7), the consent approved as wording
version 1, the owner storage writer landed, nine audit fixes shipped and the demo site
regenerated (new ready row, 6/6 pages). Eight styling judgment calls await Brendan. Queen
live steps stack behind PEXELS_API_KEY injection: smoke, both buckets, 0011 and 0012, the
walkthroughs, the sprint q close. Was: Sprint 2026-09-25-r open: ADR-0019 slice A (Brendan accepted the ADR in writing 2026-09-25)
plus the Vandenberg styling audit. Four parallel tracks, disjoint paths. Sprint q's live
steps still wait on PEXELS_API_KEY injection and run interleaved when it lands.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Consent wording draft for the photo upload's Agree tap, per ADR-0019 decision 4 (a permission, never ownership; takedown on request; the site_photos class; what the owner is told about where photos appear), marked pending compliance review (INV-1; the office reviews before any real owner sees it), plus the upload page's full copy (title, help lines, done state) in the funnel-spec style | growth | `docs/copy-funnel-spec.md` new section only |
| Slice A app build: migration 0012 (rework photo_requests per ADR-0019: hashed token column, expiry and cap fields, retire 0002's plaintext token column and drop photo_request_by_token, additive and reversible, authored NOT applied); the photo-link mint CLI (npm run photo-link -- <slug>, claimed tenants only, prints the one URL once); the /u/<token> upload surface on the control host with its handler beside it (phone-first, no account, consent recorded as a consent_grants row with class site_photos and method photo_link before any byte lands, one photo minimum viable, JS-free fallback per the ADR); uploaded photos land pending in media with license owner_upload and consent_grant_id set; /ops gains a read-only uploads view (INV-28: no write control); the api/photos stub and capture=environment issues the ADR names are fixed or removed | platform-engineer | `supabase/migrations/0012_*.sql`, `src/app/control/u/**`, `src/app/_lib/photos/**` (new), `src/app/_lib/media/**` owner additions, `src/app/control/ops/uploads/**` (new), `scripts/photo-link.ts` (new), `src/app/api/photos/**` removal |
| Owner photo storage: extend the storage provider with an owner-photos writer (private bucket owner-photos, the same sanitizing re-encode and variant scheme as stock minus the XMP credit, which for owner photos carries nothing third-party; caps per ADR-0019; keyless fake), and the db additions the platform track names for owner media rows if any beyond 0011's columns | integrations-engineer | `src/lib/providers/storage/**`, `src/lib/providers/db/**` owner additions |
| The Vandenberg styling and consistency audit (Brendan, 2026-09-25: "there's some styling and consistency issues"): render the current fixture site fresh in its rotation themes, screenshot every page at 390 and 1280, look, list every inconsistency (spacing, type scale, component drift between pages, alignment, color use), fix what is unambiguous within the visual layer, and hand back a numbered list with before/after screenshots for anything judgment-call sized | designer | `src/lib/design/**`, `src/lib/render/html.ts` visual layer, `out/screenshots/` |

Prior: sprint 2026-09-25-q open: stock ships under INV-29. Brendan has generated the Pexels key
(PEXELS_API_KEY set in the environment; injects at next container provision). Two waves.
Wave 1, parallel, disjoint paths, no code dependencies:

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Stock slot design: name the stock-only slot kind(s) per INV-29 placement bound 2 (atmosphere, texture, section backdrop), where they sit per pack, and the media record shape for INV-29's required fields (columns vs checked jsonb; the CHECK that a pexels row missing any field fails); an ADR-0019 addendum or short ADR | architect | `docs/adr/` only |
| S7 rewrite: the four ownership strings in docs/copy-funnel-spec.md (sections 1, 2, 8.6) rewritten so no surface says or implies the customer owns a photo they do not own; owner photos stay claimed as theirs; the two "you keep everything" lines stand; wording goes to compliance for review before the designer applies it to code in wave 2 | growth | `docs/copy-funnel-spec.md` only |
| Per-pack stock subject allowlists per INV-29 placement bounds 2 and 3: for each shipped pack, the safe non-representational search subjects (texture, sky, tools-as-texture, material close-ups), each vetted against the barred list (no people, brands, buildings, finished trade results, before/after lookalikes) | industry-analyst | `src/lib/industry/` pack data or a docs file it owns; no code outside packs |

Wave 1 closed 2026-09-25: ADR-0020 (proposed), the S7 wording approved with changes and the
spec brought to match (353cb8a), the subject allowlists with alt templates (ab27e43, 58 tests
run by the queen since the analyst had no shell). Wave 2a open, three parallel tracks:

| Task | Owner agent | Owns for wave 2a |
|---|---|---|
| The live Pexels adapter behind the ruled profile: search and fetchForStorage against the real API shapes (request shapes proven by scripted fetch; one live smoke deferred to the queen when PEXELS_API_KEY injects), terms URL, terms version ("Last updated: November 15th, 2024") and read date (2026-09-25) pinned as constants and required in the record, the fetched URL recorded, RULED_PROFILES gains pexels (the pinned-empty test moves to pinning exactly that), attribution and rate-limit duties per the API guidelines as data. S1: compliance reviews before merge; the queen routes that review | integrations-engineer | `src/lib/providers/stock/**`, `.env.example` stock comment update |
| Migration 0011 per ADR-0020 (media columns, four CHECKs, stock_photos library table, service-role only, authored NOT applied), the media/stock store behind the db provider (refuses provider=fake outside tests and scratch), the stock CLI (npm run stock: fetch, approve, reject, withdraw; approval is a named operator act carrying the bound 3 attestation; queries refused unless isAllowlistedStockQuery passes), and the read-only /ops/stock view (requireOperator first, INV-28 scan must stay green, no write control: approval is CLI-only) | platform-engineer | `supabase/migrations/0011_*.sql`, `src/lib/providers/db/**` stock additions per ADR-0020, `src/app/_lib/media/**` or equivalent (new), `scripts/stock.ts` (new), `src/app/control/ops/stock/**` (new) |
| The S7 code commit exactly per the ruling (html.ts owner block and EXPORT_SITE, copy.ts:29, page.tsx panel and FAQ A, html.test.ts pin asserting the retired strings absent, docs/05:541 quote), screenshot-proven at 390 and 1280; then src/lib/photos/stock.ts (StockSlotKind, STOCK_SAFE_NEIGHBORS per ADR-0020), src/lib/design/stock-positions.ts (the fixed per-pack map; an empty list is valid), the atmosphere band component with the S6 credit line markup, sized per ADR-0020's floors, no text on the band | designer | `src/lib/render/html.ts` and test, `src/app/_lib/accounts/copy.ts` strings, `src/app/control/page.tsx` strings, `docs/05-design-system.md`, `src/lib/photos/stock.ts` (new), `src/lib/design/**`, `out/screenshots/` |

Wave 2a closed 2026-09-25, all three tracks merged: the S1-passed Pexels adapter with the
mechanical 92-day terms refusal (2c320c3), the S7 strings and the atmosphere band (06b35d1),
and the library, migration 0011 (authored, NOT applied), CLI and /ops/stock (cb67c3c). S1,
S7 met; bound 7 ruled with the T1 tenant filter owed at placement. Wave 2b open, three
parallel tracks:

| Task | Owner agent | Owns for wave 2b |
|---|---|---|
| The db and storage interfaces the platform track names: Db.stockPhotos and Db.stockMedia exactly per the 2026-09-25 platform journal list (insertPending and insertFromLibrary idempotent-by-return, approve/reject/withdraw with not_found and conflict, listApproved, listAll, listBySlug, the fenced listForOps, markWithdrawn), postgres against 0011's schema, fake parity, plus the storage provider: StockBytesStore.put over the private stock-photos bucket with the ADR-0019 sanitizing re-encode and INV-29 S8 (photographer and Pexels page written into every variant, read back by test) | integrations-engineer | `src/lib/providers/db/**`, `src/lib/providers/storage/**` (new), providers types/index |
| The placement stage and the gates: DRESS maps approved library photos into StockImage render input (root-relative variant paths, credit and alt from the record) and calls the store's place; compliance's T1 filter before every pick (subject frame nouns vs the tenant's confirmed service names, whole word, case-insensitive; skip renders no stock); S2 in the QA gate (any img, srcset, picture source or CSS url() whose host is not our origin fails, proven with a planted Pexels URL); the S5 test set (no stock in an owner SlotKind, JSON-LD image/logo, og:image, canPublishCityPage, readiness, or a review component; the alt template never yields the business name, we, our, or a place) | pipeline-engineer | `src/lib/pipeline/**`, `src/lib/schemas/**` additions |
| Subject frame nouns for T1: each allowlist subject gains the nouns naming what is in its frame (the ruling under INV-29 bound 7), and AllowlistStockKind becomes an import of StockSlotKind from src/lib/photos/stock.ts so the two cannot drift | industry-analyst | `src/lib/industry/stock-subjects.ts` and test |

**Sprint q is code-complete (2026-09-25).** Wave 2b (875098e, 7f17702, 2e7e0ec) and wave 2c
(fce9964, the /_media route behind the preview gate, generation wiring, the 2b follow-ups)
are merged; 1704 tests green with scratch Postgres. The queen's live steps wait only on
PEXELS_API_KEY injecting at the next container provision: the one-call smoke confirming the
two Pexels hosts, the private stock-photos bucket (public false; avif, webp, jpeg, png;
25 MB), migration 0011, then the real fetch, review, place, serve walkthrough and the sprint
close. Was wave 2b close note: Wave 2b closed 2026-09-25, all three tracks merged (875098e, 7f17702, 2e7e0ec): frame nouns,
placement with T1 (order clarified by compliance: filter before the pick), the S2 rendered
gate, the S5 set, the stock db tables and the storage writer with S8 in XMP (ADR-0021
proposed). Tree green: 1671 tests with scratch Postgres. Wave 2c open, one track:

| Task | Owner agent | Owns for wave 2c |
|---|---|---|
| The /_media serving route and the generation wiring: a route serving stock variants at /_media/<tenant media id>/<width>.<avif or webp> from the storage bucket via the media row (resolving through stockVariantPath), tenant-scoped, behind the same gate as the site it decorates (the preview share cookie on tenant hosts; 404 fail-closed, noindex, no-store, long-lived immutable cache within the gate is the owner's call to justify), streaming bytes never redirecting to the bucket; then generate.ts passes siteUrl and the stock port into generateSite and stores result.stock, only now that the route exists (the pipeline's warning: wire the port before the route and every band 404s); plus the platform follow-ups from 2b: media/stock.pg.test.ts moves off its SQL double onto the real adapter, the redundant stockTablesFrom runtime check and DbWithStock go, tenant isolation gains stockMedia.listBySlug coverage, and the scratch-postgres header line says 0001 to 0011 | platform-engineer | `src/app/site/**` or `src/middleware.ts` additions as needed for the route (never weakening the preview gate), `src/app/_lib/sites/generate.ts`, `src/app/_lib/media/**`, `src/app/_lib/testing/scratch-postgres.ts` |

Queen after 2c: confirm the two Pexels hosts against the live smoke once PEXELS_API_KEY
injects, create the private stock-photos bucket, apply 0011 live; real fetch, review, place,
serve walkthrough with screenshots; close sprint q. Recorded follow-ups, not this wave: P3's
re-dress and customer email, the rejected-bytes and orphan-variant deletion, docs/07's frame
nouns mention, an ADR-0020 addendum for the served path (architect).

Prior close: sprint 2026-09-25-p closed: free stock photos, licensed and bounded. The adapter shipped
keyless (8a04dbd); INV-29 registered: Pexels only for v1, self-hosted, credited, reviewed,
never in an owner slot, never posing as the business's own work; Unsplash refused, Pixabay
deferred. The key Brendan sends is PEXELS_API_KEY; an Unsplash or Pixabay key is not wired.
The build sprint (stock slot kind, Pexels adapter under S1 review, S2 to S8, growth's rewrite
of the four ownership strings, docs/09 correction, media migration extension) waits on
Brendan hearing the placement bounds and the key. Was: free stock photos, licensed and bounded. Brendan's brief, in
writing, 2026-09-25: add stock photos that are free to use; an API key follows. Backlog 8c
gates this: the platform licence and the sublicensing question are answered in writing before
any stock photo ships. Two parallel tracks, disjoint paths.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Stock licensing ruling (backlog 8c): read the current licence AND separate API terms of Unsplash, Pexels and Pixabay at the source; rule which are usable for our shape (The North selects and places photos on a customer-owned site; the customer may later export the site and keep running it; the ownership promise in the funnel copy); rule where stock may appear (atmosphere and structure yes; anything presented as the business's own work, team, premises or results never, per INV-9's spirit); attribution and hotlink duties per provider; what media.license must record; register or amend the invariant docs/03 needs. Hand exact text to the queen if Edit is unavailable | compliance-officer | `docs/03-compliance.md` (via queen if needed) |
| Stock provider adapter, provider-neutral: interface in src/lib/providers (search by subject and orientation, returns candidates with licence metadata and provider terms version; a select step that records provenance per INV-14 into the media shape ADR-0019 sketched), keyless fake with fixture images for dev and tests, env row naming for the real key (never VERCEL_ prefixed), and the real adapter stubbed behind the ruling: no live provider call until the ruling lands and names the provider | integrations-engineer | `src/lib/providers/stock/` (new), `src/lib/providers/types.ts` additions, `index.ts`, `.env.example` stock lines |

Prior close: sprint 2026-09-24-o closed: the back house tells the truth (backend-aware labels, crawl-only
state, the qa_failed runbook, --no-proof refusal, catalog-driven scratch reset, one
normalizeEmail, the suppression floor of 2) and imagery has its design, ADR-0019, **proposed and
awaiting Brendan's accept or reject** before slice A builds. Migration 0010 applied to live
(photo_request_by_token EXECUTE revoked from anon and authenticated, verified). Was: the back house tells the truth, and imagery gets a design. Two
parallel tracks, disjoint paths. The measured live run stays armed and waits only on
ANTHROPIC_API_KEY (sprint n's open item).

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Ops truth and small debts: postgres-mode labels stop claiming file stores (overview "Phase 1 file stores" and "counts files in data/", prospect "Source: data/prospects/"); a "crawl only" state label for candidates-only slugs; docs/11 gains the operator runbook for clearing a qa_failed generation in postgres mode (the supersede step from the cutover); import-prospect warns loudly when proof.json is absent; scratch-postgres.ts header names 0001 to 0009 and reset() clears gate state; the duplicate normalizeEmail in accounts/store.ts routes to the canonical outbound normalize; the suppression count floor per ruling 2026-09-24 (postgres isSuppressed refuses while count() is below 2, the cutover-verified floor, with tests) | platform-engineer | `src/app/_lib/ops/**`, `src/app/_lib/sites/import-cli.ts` and test, `src/app/_lib/suppression/**`, `src/app/_lib/accounts/store.ts`, `src/app/_lib/testing/scratch-postgres.ts`, `docs/11-running-locally.md` |
| Owner photo capture design (backlog 8, docs/09-imagery.md): the one-link phone upload an owner completes in under two minutes. An ADR covering: link minting and expiry (the preview-token pattern), the upload surface (phone-first, no account), storage (Supabase Storage under the tenant, service-role only), the consent moment and how the grant is recorded (INV-1, INV-14: owner-authorized only), media records and license provenance, what the renderer needs, and the moderation or review step before a photo renders on a preview. Design only, no code | architect | `docs/adr/` new file only |

Prior sprint 2026-09-24-n: make it watchable. Brendan's brief: the name decision is parked; he
wants the product semi functional to look at. Two gaps stand between today and that: every
generation is still a fixture replay (the ADR-0009 measured live run is the open milestone),
and the deployed Vercel app cannot show a generated site because preview hosts need the parked
domain. The naming decision stays open; nothing registers a domain this sprint.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Live-channel bootstrap: when ANTHROPIC_API_KEY and the stage model vars are set, the app-wide bootstrap registers anthropicModelProvider instead of fixture replay, channel recorded as "api"; keyless behavior unchanged. Ops preview view: an operator-gated, read-only route under /control/ops/prospects/[slug] serving a generated site's stored pages with internal navigation working, noindex and no-store, 404 fail-closed behind the existing ops gate, no write control | platform-engineer | `src/app/_lib/sites/provider-bootstrap.ts` and test, `src/app/control/ops/prospects/[slug]/**`, `src/app/_lib/ops/**` additions |
| Ops login (Brendan, in writing, 2026-09-24: the back house sits behind a login): a sign-in form replaces the token-in-URL entry; constant-time verify against OPS_TOKEN, expiring httpOnly session cookie, sign-out, every /ops surface checks the session, 404 fail-closed unchanged, token never accepted from a URL again. Shipped 5c9ee4f; ADR-0018; scrypt-derived session key 26499c0. INV-28 registered 00d34c3, amended 92fa930 (amendment 2026-09-24b): C2 done (26499c0); C1 (Brendan) rotates OPS_TOKEN with a fresh value, and OPS_TOKEN stays unset on internet-reachable deployments until C3 and C4 land | see C3/C4 row below; Brendan (C1) | same ops paths as above plus `src/app/control/ops/**` entry/session modules |
| ~~INV-28 C3 and C4~~ **all met, status 2026-09-24d** (docs/03): tracks f629eaa and e5d3bed, the 24c reserve-then-recount reorder 3534605, 0009 applied live, the office's probe re-run compared 0 of 300. **C1 is unblocked: Brendan sets a fresh OPS_TOKEN himself in the deployment's env settings; the value is never given to an agent or placed anywhere recorded.** Original two-track plan follows for the record. Two owners in sequence. Queen-fixed contract for the gate-state table interface (clause 5 carve-out, exactly three methods): `db.opsSigninFailures.countSince(since: Date): Promise<number>`, `.insert(): Promise<void>` (no arguments, no values from the request), `.deleteExpired(): Promise<void>` (the 24 hour horizon is the provider's constant). Track 1, integrations-engineer: the interface in providers/db types, postgresDb against `ops_signin_failures`, the fake, colocated tests. Track 2 after track 1 lands, platform-engineer: migration 0009 per clause 5's exact spec (two columns, RLS no policies, 0007 revoke pattern), the sign-in path per clause 4 (delete expired, count, at 100 refuse without verifying even a correct passphrase with the same response and delay, fail closed on counter errors, insert only on sub-cap failure, success writes nothing), the SIGN_IN_FAILURE_DELAY_MS comment fix, and the C4 scan test (a through f, bite proven by mutation, layout comment names INV-28) | integrations-engineer then platform-engineer | track 1: `src/lib/providers/db/**`; track 2: `supabase/migrations/0009_*.sql`, `src/app/control/ops/**`, `src/app/_lib/ops/**` |

Build tasks landed 2026-09-24 with live proof (postgres-mode walkthrough against the real
database, browser click-through, screenshots at 1280 and 390): the bootstrap registers the
live Anthropic provider when ANTHROPIC_API_KEY, MODEL_PLAN and MODEL_WRITE are all set
(channel recorded as "api"; keyless behavior unchanged), and the ops console serves stored
sites read-only at /ops/prospects/[slug]/site behind the ops gate with noindex, no-store and
CSP sandbox (test-pinned). Still open in this sprint, queen-run after the key lands: the one
measured live generation (budget $1.00 and 180 s, ADR-0009), model choice confirmed against
current pricing at run time. Waits on Brendan adding ANTHROPIC_API_KEY to the cloud
environment (and Vercel when he wants live generation there).

Prior close: **the store-swap cutover is complete (2026-09-24): the app runs against the live
north-leads database and INV-25 item 5 records as applied** (journal entry of the same date
carries the four required facts, counts only). All four live checks passed: unsubscribe round
trip landing exactly one row, magic-link sign-in, ops console, preview serve with noindex and
the owner block. The suppression count floor value is 2, the count verified at cutover.
**The Vercel import is unblocked on our side**; it waits on Brendan's domain decision (and the
env rows: real SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATA_BACKEND=postgres, the four
generated secrets; never placeholder values, never any VERCEL_-prefixed name).

Sprint 2026-09-24-m closed: the fence test (compiler-based scan, proven to bite in
both import and member-access form) and migration 0008 (authored, precondition zero rows on
live, applied; the race probe through the real adapter showed 39/40 pairs hitting the 23505
path with exactly one ready row surviving every time). The compliance pre-import condition is
met. Note for the publish flow: 0008 covers ready only; revisit when publish writes exist.

Prior close: sprint 2026-09-23-l closed and verified (qa exact-count reproduction plus five
adversarial probes; compliance PASS WITH CONDITIONS, all conditions applied including the
write-first unsubscribe ruling 2026-09-24). Cutover: 0006 confirmed live, 0007 applied and
verified, backfill 1/1 via the authorized MCP path, C2 closed by Brendan. Before the
first real send: the suppression count floor (2), the reverse-export script, the F5 re-probe.

Closed sprint 2026-09-23-l: the store swap. Brendan's brief: swap the file stores to the live Supabase
database; he is adding SUPABASE_SERVICE_ROLE_KEY to the cloud environment and his .env.local.
Build is keyless (fakes and scratch Postgres); live verification is queen-run once the key
lands. Vercel import waits on this sprint plus the domain.

Contracts fixed by the queen so the tracks run in parallel:
- The store APIs keep names, arguments and result shapes; return types become Promise<T> in
  both backends (supabase-js is async-only, ADR-0017 finding 1). Every call site is checked by
  a type-aware no-misused-promises guard or an equivalent test, because an unawaited
  readSession is always truthy and reads as signed in.
- The files backend refuses at module load when VERCEL is set (finding 2: a read-only empty
  data tree answers not-suppressed for everyone).
- One DATA_BACKEND variable, no per-store override; the suppression count check gates the one
  flip for all stores (finding 3).
- Backend selection: DATA_BACKEND env, 'files' (default, today's behavior, keyless dev and
  tests) or 'postgres'. Selection happens once, in each store module, never per call site.
- The database client is a provider (ADR-0005): src/lib/providers/db/, supabase-js with the
  service-role key, server-only, plus an in-memory fake implementing the same interface for
  tests. The interface the stores code against is thin and typed per table, declared in
  providers/db/types; no raw supabase-js type leaks into app code.
- Suppression backfill order is INV-25's: every event file is copied into outbound_suppressions
  BEFORE any read is served from the table; the backfill script is idempotent (insert by id, on
  conflict do nothing) and the swap for suppression flips only after the queen verifies row
  counts match.
- The single-flight generation map stays in process and its multi-instance caveat stands until
  ADR-0006's job lease replaces it; this sprint does not attempt it.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| The db provider: supabase-js client behind a typed per-table interface, in-memory fake, server-only guard, env wiring | integrations-engineer | `src/lib/providers/db/` (new), `src/lib/providers/types.ts` additions, `index.ts`, `.env.example` db lines |
| The swap: postgres backends for prospects/sites, accounts, sessions, subscriptions, interest, suppression behind name-and-shape-stable async store APIs; DATA_BACKEND switch; suppression backfill script; scratch-Postgres integration tests; plus ADR-0017 findings 2, 4 and 6 (VERCEL refusal in the files backend, store list functions and a generating status so the ops console reads the database, a prospect writer or import script with The North's org_id) and migration 0007_interest_submissions.sql (no policies, service-role only) with the interest backend real rather than stubbed | platform-engineer | `src/app/_lib/**` store modules and their tests, `scripts/backfill-suppression.ts` (new), `supabase/migrations/0007_interest_submissions.sql` (new), `docs/11-running-locally.md` swap section |
| ADR-0017: the swap shape, backfill order, multi-instance posture | architect | `docs/adr/` new file only |

Prior close: sprint 2026-09-23-k closed: discovery breadth, F4 and F5 claim-screen refusals, the
local operator CLI (npm run discover, opaque slugs per C1), and the read-only crawl detail page,
all compliance-reviewed (PASS WITH CONDITIONS, C1 fixed in-close, run conditions in docs/03
under INV-23). Before the first preview seeds from crawl candidates: compliance re-probes F5.

Closed sprint 2026-09-23-k: see the crawl. Brendan's brief: improve anchor discovery, re-crawl the dropped
sites that served HTML, and run it locally so he can view what is going on. The pointer ruling
bars lead URLs from a model context after the pilot, so: the queen re-crawls only the three
written records (their domains are own-site data in their own candidate files); every other
re-crawl runs through the new local operator CLI, where Brendan supplies the URL himself, which
is the operator path and needs no ruling. Compliance reviews the crawler diff before merge
(rule 6).

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Anchor discovery breadth (nav and footer parsing, robots-permitted sitemap.xml, common-path probing inside the page cap), the F4 claim-screen patterns with the probe strings as tests, the local operator CLI (npm run discover) with watchable compliant output, docs/11 section | pipeline-engineer | `src/lib/pipeline/discover/`, `src/lib/schemas/discover.ts`, `scripts/discover-run.ts` (new), `package.json` scripts, `docs/11-running-locally.md` |
| Read-only crawl detail in the back house: /control/ops/prospects/[slug] showing candidates per field with provenance and the crawl log aggregates; no write control (the raw-token cookie stays acceptable only while /ops stays read-only) | platform-engineer | `src/app/control/ops/prospects/[slug]/` (new), `src/app/_lib/ops/candidates.ts` (new) |

Prior close: sprint 2026-09-23-j closed and verified; the pilot crawl ran under the compliance
conditions. Yield: 3 written prospect records from 24 crawls of the tier-A pool; half the pool
sits behind robots or bot protection and was dropped compliantly. See the journal.

Closed sprint 2026-09-23-j: the crawl and the suppression list. Brendan's brief: continue with the crawls
and INV-25 enforcement. Machinery this sprint; the pilot crawl run is queen-driven after
verification because only the queen may hold lead pointers in process (INV-22 pin: website_url
is never persisted, so no pointer list is ever written to a file or an agent prompt).

Contracts fixed by the queen so the tracks run in parallel:
- Email normalization: lowercase, trim, nothing cleverer; one function, exported from
  `src/lib/providers/outbound/`, used by every suppression read and write.
- `SuppressionGate` interface lives in `src/lib/providers/outbound/types` (integrations-engineer
  declares it): `isSuppressed(email: string): Promise<boolean>`. The platform-engineer's store
  implements it. `send()` takes the gate as a required constructor dependency; a suppressed
  address makes `send()` return a typed refusal that callers must handle, never a silent skip
  and never an exception that looks like infrastructure failure.
- Unsubscribe token: HMAC over the normalized address with `OUTBOUND_UNSUBSCRIBE_SECRET`, no
  expiry by design (INV-25), verified by the endpoint before the synchronous append.
- The outbound provider is a separate tree from `providers/email` and neither imports the
  other (INV-8). No real sender exists this sprint; the fake writes `data/outbound-outbox/`.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| DISCOVER crawler with INV-23 enforced structurally: robots.txt and rate limits in the fetcher, typed atomic-fact extraction, per-field provenance, Maps-content scan on output, fixture-HTML tests only | pipeline-engineer | `src/lib/pipeline/discover/` (new), additions to `src/lib/schemas/` |
| Outbound provider with INV-25 items 1-2 structural: suppression check inside send, closed template union that cannot construct a message missing postal address, ad disclosure, or unsubscribe URL; fake; INV-8 separation | integrations-engineer | `src/lib/providers/outbound/` (new), `src/lib/providers/types.ts` additions, `index.ts` |
| Suppression store (append-only, file now, migration 0006 for the table with consent_grants-style guards), unsubscribe endpoint (no session, synchronous write, never expires), the proving tests including re-send refusal end to end | platform-engineer | `src/app/_lib/suppression/` (new), `src/app/api/unsubscribe/` (new), `supabase/migrations/0006_suppression.sql` (new), `.env.example` |

Prior close: sprint 2026-09-23-i, qa-verifier VERIFIED (542/542, copy diffed live against
the spec, screenshot scripts re-run). Standing out of it: ADR-0013 accepted and implemented in
copy; INV-27; the kickback is a tiebreak never a reason (FTC ruling in docs/03); the no-website
lead rows are unusable and the compliant tier-A pool is the has-website rows (29+); BBB and
unread directories are not sources; fresh prospecting has three written conditions.

Closed sprint 2026-09-23-i: the two answers become work. Brendan, in writing, 2026-09-23: (1) registrant is
the customer; streamline buy-or-bring, seek a registrar with a revenue share; (2) the scraper
leads came from Google Maps, so INV-21/22 bar their content from seeding previews and the
compliance officer rules on exactly what the lead rows may still be used for.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Rulings: Maps-sourced leads (what may seed the top-25), affiliate-kickback disclosure duties, register the transfer-out invariant per ADR-0013 clause 5 | compliance-officer | `docs/03-compliance.md` |
| ADR-0013 to accepted with Brendan's direction and the revenue-share constraint | architect | `docs/adr/` |
| Registrar and reseller options research: customer-as-registrant with revenue share, buy and bring-over flows, API shape | integrations-engineer | `docs/research/registrar-options.md` |
| Implement the re-cut funnel spec on the landing and funnel surfaces, primary gated lines, screenshots | designer | `src/app/control/page.tsx` and control funnel pages' presentation markup and CSS (never actions or logic), `src/app/_lib/accounts/copy.ts` copy strings per spec, `docs/05-design-system.md`, `out/screenshots/` |

Prior sprint: sprint 2026-09-22-h closed and verified (qa VERIFIED; compliance PASS WITH CONDITIONS,
all four conditions fixed in-close). New since: INV-25 and INV-26 registered, ADR-0013 pending
Brendan, ADR-0014 ratified, the export pair single-sourced in code with the domain word gated on
ADR-0013, the operator console live behind OPS_TOKEN. Next build item: designer implements the
re-cut funnel spec.

Closed sprint 2026-09-22-h: research becomes product. Four parallel tracks, all keyless, none waiting on
Brendan's open answers (scraper provenance and the registrant decision stay open; the ADR records
the recommendation and waits).

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| CAN-SPAM invariant (sprint-g F5): content rules, unsubscribe, suppression list | compliance-officer | `docs/03-compliance.md` |
| Two ADRs: registrant of record (decision pending Brendan) and tenants-absorbs-prospects ratification | architect | `docs/adr/` new files only |
| Back-house operator console, read-only v1, operator-token gated | platform-engineer | `src/app/control/ops/` (new), `src/app/_lib/ops/` (new) |
| Funnel copy re-cut to the evidence-ranked wedge (ownership, no-sales-call, no-contract, preview last) | growth | `docs/copy-funnel-spec.md` |

Closed sprint 2026-09-21-g, verified by qa-verifier and compliance-officer (one BLOCK,
fixed in-close, cleared on re-read). See the journal for the full close entry.

Standing rulings out of sprint g that every future copy or outbound task obeys:
- The Hibu twelve-month claim is refuted by Hibu's own terms and is banned from all customer-facing
  use; the ownership attack (domain registered to Hibu, licence-on-exit) is the sourced replacement.
- The 7-business-day number applies to Google Business Profile control only, never to the site or
  domain export, until the export flow ships and is measured. Two sentences, never merged.
- Any mail to an unsigned prospect is cold and waits on the outbound stack (INV-8); the seam is
  the subscription record. A CAN-SPAM invariant (compliance-officer) blocks the 25-prospect send.
- Foundation stays on the page as the anchor and out of outbound until measured minutes per tenant
  are under 27. "Growth is the tier outbound sells" is suspended while Growth's ship line is "Everything
  in Foundation. Nothing more is included yet." (docs/03, ruling 2026-09-29 sprint kk, PS10).
- One exception to "any mail to an unsigned prospect is cold": a single preview link sent once to the
  address a visitor typed on our own form asking for it, under R1 to R8 (docs/03, end of INV-25).
- Unpublished competitor prices are always written as "owners report," with the AU-only flag
  traveling with any LocaliQ term.

Closed sprint 2026-09-21-f: the database against north-leads, plus the front house. Migrations
0001 through 0005 are applied to the live Supabase project (elbcbgvlkhavoebnepes); the tenant
isolation check ran against the real database and every assertion passed; the three scraper
tables are untouched (546/181/8) and the advisor's one real finding is fixed (0005). The landing
page (spec section 8), the Northlight product palette (docs/05 section 10), and the elevated
claim/checkout/account/confirm surfaces shipped with screenshot proof at 390 and 1280, no
horizontal overflow, disclosures verbatim. Runtime store swap still waits on client keys.
Open threads for the next sprint: back-house operator console, serving glue (real prospect
slugs currently replay the demo fixture), top-25 verified A-tier prospect records, `/api/interest`
submissions do not yet become prospects, `?sent=1` copy pending growth review, tenants-absorbs-
prospects wants an ADR from the architect.

Closed sprint 2026-09-21-e: the money loop. Brendan's brief, in writing: complete the product as a
subscription service without API keys, test data where necessary; he overrides the business
case's build-billing-later guidance knowingly. Boundary stated to him: published is a recorded,
billed state; sites stay noindex behind tokens until domains exist. Tier presentation: full
ladder, Growth highlighted, per business case 4.3, reversible on his word. Database stays
file-backed test stores until he answers the Supabase org question.

Contracts fixed by the queen so the tracks run in parallel:
- Billing provider (`providers().billing`): `createCheckoutSession({tenantSlug, tier})` returns
  a session with a redirect path; webhook-shaped events (`checkout.completed`,
  `subscription.canceled`, `payment.failed`) arrive through a `handleEvent` the app registers.
  The fake settles instantly, marks everything TEST plainly, and emits the same event shapes
  Stripe test mode would.
- Email provider (`providers().email`): transactional only (INV-8), `send({to, template,
  data})`; the fake writes to a dev outbox directory the back-house can list. No cold outreach
  templates exist in it, ever.
- Subscription record (file store beside sites): none -> claimed (account attached) -> active
  (tier, startedAt, TEST marker) -> past_due -> canceled. Month to month, cancel anytime, no
  setup fee, per the pricing ladder. Publish is a state on the tenant record requiring active.
- Accounts: email-keyed, magic-link sign-in via signed token sent through the email provider;
  in test mode the link is readable in the dev outbox. No passwords, no external auth service.
- Invoices and checkout copy carry the mandated disclosures: the fee itemized, and the
  statement that a Google Business Profile is free to create and manage yourself.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| Billing and email provider interfaces plus fakes with test-mode event shapes | integrations-engineer | `src/lib/providers/billing/` (new), `src/lib/providers/email/` (new), `src/lib/providers/types.ts`, `index.ts`, colocated tests |
| Accounts, claim, subscribe, publish state machine, magic-link auth, webhook handling | platform-engineer | `src/app/claim/` and `src/app/account/` under control routes, `src/app/_lib/accounts/` and `_lib/billing/` (new), tenant/subscription file stores, colocated tests |
| Funnel copy: owner block with the claim path, tier ladder, checkout and receipt words, disclosures | growth | done; canonical spec at `docs/copy-funnel-spec.md` |
| Owner block rendered on preview home pages per the spec | designer | `src/lib/render/html.ts` and its test, `docs/05-design-system.md`, `out/screenshots/` |

Standing direction from Brendan: perfect, every company must feel different, excel at UI, IA and
UX. The structural-differentiation test (every theme pair differs in at least 3 of 9 structural
choices) enforces the "feel different" half mechanically.

Generation channel decision, per Brendan: handoff for development and fixture recording, the API
for the one measured live run and for production. The quality floor is structural; relaxing
ingest validation is Brendan's written call only.

### File ownership map

| Path | Owner agent | Sprint |
|---|---|---|
| `src/lib/pipeline/`, `src/lib/prompts/`, `src/lib/schemas/` | pipeline-engineer | Phase 1 |
| `src/lib/render/`, `src/app/`, `middleware.ts` | platform-engineer | Phase 1 |
| `src/lib/design/`, renderer visual layer | designer | Phase 1 |
| `src/lib/seo/` | seo-engineer | Phase 1 |
| `src/lib/industry/` | industry-analyst | Phase 1 |
| `src/lib/providers/` | integrations-engineer | Phase 1 |

Two agents must never own the same path in the same sprint. The queen assigns; workers do not
claim paths for themselves.

## Standing decisions

- Acquisition is preview-first. Free preview, pay to publish. ADR-0002.
- One Vercel project, one Supabase project, RLS isolation. ADR-0001.
- Only customer-confirmed facts are persisted or rendered. ADR-0003.
- Consent is an append-only ledger and `action_log.consent_grant_id` is NOT NULL. ADR-0004.
- No provider SDK outside `src/lib/providers/`. ADR-0005.
- Postgres is the queue. ADR-0006.
- The model picks a theme id and makes no other design decision. ADR-0007.
- Every site is built from an industry pack, chosen by the planner. docs/07-industry-packs.md.
- Reading grade, word budget and banned superlatives are QA gates.
- City pages publish only through the four-input gate, capped to the real service area. INV-15.
- Photography: owner authorized first, then licensed stock. Never scraped. INV-14.
- No SMS before Phase 4, and not without a per-client 10DLC plan approved by Brendan. INV-7.

## Open questions for Brendan

1. ~~Product name.~~ Answered 2026-09-20: run with "Northlight" for now. The name is shallow in
   the code (env-driven domains, a package name, the watermark), so nothing blocks on it. The
   final call is gated on the two moments that lock it in: registering the product domains and
   the first outbound send. Do a trademark knockout search before either; the name is crowded
   (a Chicago theatre, publishing imprints, several agencies).
0. ~~Which of the four themes earn their place~~ Partially answered 2026-09-20: Foundry earns
   its spot, per Brendan, with plenty of improvement still wanted. Heritage is broken at phone
   width and being fixed. Ironwood and harbor await a verdict. A fifth theme is being designed
   (sprint 2026-09-20-d). Standing direction: each signup must feel different; excel at UI, IA
   and UX.
2. ~~Registrant of record.~~ Answered 2026-09-23, Brendan in writing: streamline the customer
   buying or bringing over their own domain, registered to them; seek a registrar that offers a
   kickback (revenue share). ADR-0013 accepted with that constraint.
3. Does this live under The North's Supabase organization alongside the AM portal, or its own?
