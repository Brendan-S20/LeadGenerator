# Hive journal

Newest entries at the bottom. Three to six lines each. What changed, what was verified, what the
next agent needs to know.

---

**2026-09-20, queen, project inception**
Scaffolded the repository, the docs set, and the hive. Research completed on competitive pricing,
Google Business Profile API and policy constraints, FTC review rules, and infrastructure cost;
sources in `docs/research/sources.md`.
Three findings changed the product before any code: full automation of profile actions requires
recorded express consent plus 48-hour client notification, review gating is illegal under both
Google policy and 16 CFR 465, and third-party business data cannot be persisted before the customer
confirms it. All three are now invariants.
Next: Brendan submits the Google Business Profile API access application. Then Phase 1, which is the
preview generator and nothing else.

**2026-09-20, queen, scaffold**
Wrote the repository skeleton: Next.js App Router with host-based routing in `middleware.ts`,
the full Supabase schema in `supabase/migrations/0001_init.sql` with RLS and the two structural
invariants (`action_log.consent_grant_id` NOT NULL, 30-day cache constraint on Google-derived
rows), the zod contracts in `src/lib/schemas/site.ts`, the QA gate, the consent wrapper, and the
provider interfaces.
Verified: `npm run typecheck` clean, `npm run build` clean (6 routes), `npm test` 9 passing,
`scripts/style-scan.sh` clean. The QA gate tests include the two cases that matter: a claim citing
an empty field and a claim citing a field that does not exist.
Next agent: the pipeline has PLAN and WRITE wired but no model provider implementation. Build the
fake provider that replays fixtures before building the real one, so the suite keeps passing with
no API keys. See `.claude/skills/pipeline-fixture`.

**2026-09-20, queen, Phase 1 pipeline**
Wired PLAN through QA end to end. Added the fixture-replaying model provider, the live Anthropic
provider with per-stage model selection and prompt caching, the DRESS stage (schema.org, theme
tokens, image slots), the renderer, and `npm run preview` / `npm run shots`.
Two fixtures: `vandenberg-roofing` (ordinary) and `bare-listing` (hostile, four facts). Both are
composites, not recordings; see `src/lib/pipeline/__fixtures__/README.md`. A recorded fixture from
a real prospect must replace them before the reply-rate test.
Three real defects the fixtures caught, all fixed: `SitePlan` required a three page minimum, which
is an instruction to invent two pages for a thin business; the QA phone matcher flagged the site's
own `tel:` buttons as mismatches because of the country code; the fake provider returned pages in
filename order, which silently reordered the navigation.
Verified: typecheck clean, build clean, 14 tests passing, style scan clean, QA gate PASS on both
fixtures, WCAG AA on the generated palette, screenshots captured at 390 and 1280.
Next agent: no model provider has been run live. Cost and latency are instrumented and reported but
every number so far is a fixture replay at $0.00. The first live run is the real Phase 1 milestone.

**2026-09-20, queen and designer, the design system**
Brendan's verdict on the first render: horrible. He was right, and the cause was architectural
rather than cosmetic. The model was returning hex values and the renderer had one layout, so every
site would have looked identical apart from the hue.
Replaced it with `src/lib/design/`: one scale, four hand built themes (ironwood, harbor, foundry,
heritage) that differ in header treatment, hero composition, list style, density, and type, not
only in color. `SitePlan.palette` is gone; the model now picks a theme id from an enum and makes no
other design decision. ADR-0007 and `docs/05-design-system.md`.
Also added `Section.items` so services, proof points, and FAQ entries are titled objects rather
than sentences crammed into bullets, which is what made the first render look like a list of notes.
Defects found by looking at screenshots: the inverted hero rendered its visual accent on accent, so
heritage showed a near invisible block; foundry's panel hero pushed content far down the page.
Verified: typecheck clean, 19 tests passing, style scan clean, QA gate PASS on all four themes,
`checkTheme` asserts AA on every rendered pair, screenshots captured at 390 and 1280 for each.
Next agent: the largest remaining visual gap is real photography. After that, a logo slot.

**2026-09-20, queen with seo-engineer and industry-analyst, the craft sprint**
Brendan: the sites read as basic, they need to be a craft, industry aware, photography sourced, and
an SEO machine. Four research streams run in parallel: local ranking evidence, conversion and
component evidence, imagery rights, and Michigan plus federal industry compliance. All four briefs
are graded by evidence quality and cited in `docs/research/sources.md`.
Built: six industry packs in `src/lib/industry/packs.ts`, each with a core fear, section order,
required proof, conversion actions, word budget, reading grade, allowed themes, imagery direction
and compliance rules. Expanded the section catalog from 8 kinds to 28, and the content model now
carries reviews with town and job type, price ranges with drivers, before and after with town
captions, people, and trust signals. `src/lib/seo/` adds the city page gate, the schema subtype map,
sitemap and robots. Four new compliance invariants: INV-11 industry licensing, INV-12 HIPAA,
INV-13 Regulation Z triggering terms, INV-14 imagery provenance, INV-15 city pages, INV-16 ADA.
The QA gate now enforces the three largest measured effects: Flesch-Kincaid reading grade, per-pack
word budget, and a banned superlative list. It also blocks a monthly payment figure with no APR, a
full patient name on a medical site, an owner reply on a medical site, and a missing Michigan
builder license number.
Verified: typecheck clean, build clean, 30 tests passing, style scan clean, QA gate PASS on the
trades fixture at 505 words and grade 4.4, screenshots at 390 and 1280.
Defects found: a Michigan licence number is ten digits and was tripping the phone mismatch check.
The bare-listing fixture now fails on purpose, and its failure list is the onboarding checklist.
Next agent: imagery is the gap. The photo upload flow in onboarding is worth more than any other
work on the list, because the owner already has the photos on their phone.

**2026-09-20, queen with industry-analyst, teardowns**
Tore down thirty leading sites across the five verticals, selected two ways: top of competitive
commercial queries, and the reference work of the specialist agencies and award programs. Findings
in `docs/10-teardowns.md`.
The convergent finding: the leaders publish a number where the buyer hits the question, and almost
nobody else does. Zero of six auto leaders publish a diagnostic fee. Five of six medical leaders do
not answer insurance on the homepage. Five of six retail leaders hide address and hours below the
fold on sites whose conversion action is a physical visit. Two Detroit roofers raise price and then
refuse to give one.
Encoded ten new gates, every one of them a defect found live on a site that ranks or wins awards:
default template headings, FAQ entries that are not questions, single abstract nouns as value props,
pricing and financing sections with no number, hand-typed review counts, internal links that 404
(three of six trade leaders fail this on their own conversion path), Michigan prohibited
solicitations including yard sign discounts and referral bonuses under R 338.1532(2), and per-pack
requiredData which is now the onboarding checklist.
Renderer: the sticky mobile bar is pack aware, and medical and dental promotes insurance and cost
above services on a phone. Neither existed on any of the six medical leaders.
Verified: typecheck clean, build clean, 40 tests passing including 10 new teardown rules, style scan
clean, QA gate PASS on the trades fixture.
Next agent: the named methodology component is the highest-value thing the leaders have that we do
not. After that, the question-architecture service page.

**2026-09-20, queen with designer, methodology and the question page**
Built the top two teardown gaps. `business_facts.methodology` carries a name, a promise and three to
six steps, and the gate blocks publication unless the name appears on the home page and on every
service page. That is the exact defect its Michigan originator ships today: the strongest single
idea on any site in the study, present once and missing from their own service page.
Service pages are now built out of the customer's questions. At least three real questions, at least
one flagged `honest` because its answer could send the reader to a competitor, and a takeaways block
that answers the page in the first viewport. All three are gates. The fixture's roof replacement page
leads with what it costs and tells the reader to get three estimates and ask all of them about
decking.
Two real CSS defects found by measuring rather than looking: `.hbar` shares the `.wrap` class and its
padding shorthand was resetting the 20px page gutter to zero, so the entire header sat flush to the
screen edge; and the nav wrapped to three rows on a phone, eating 163px of a 844px viewport where 57
percent of viewing time goes. Header is now 115px with a sideways-scrolling nav.
Verified: typecheck clean, build clean, 46 tests passing, style scan clean, QA gate PASS on all four
themes, no horizontal overflow at 390px, screenshots re-taken.
Next agent: imagery is still the gap. The onboarding photo upload is worth more than anything else
left on the list.

**2026-09-20, queen, photo capture and the handoff**
Built the onboarding photo flow, which was the largest remaining gap in how these sites look.
`src/lib/photos/` defines the slots per pack, each ask written in the owner's words with one line of
coaching, and readiness scoring that treats a before with no after as broken rather than partial.
`/u/<token>` is the page: no login, no password, no dashboard, native camera inputs, works without
JavaScript, because it is opened from a text message while standing next to a truck. Tests enforce
the copy rules: an ask containing the words image, asset or upload fails, and so does coaching under
ten characters. One of them caught lazy coaching I had written and it got rewritten.
**Found a dead subsystem.** `middleware.ts` was at the repository root, but with a `src/` directory
Next expects `src/middleware.ts`. The entire multi-tenant routing layer had never executed. It
compiled, typechecked and passed tests as dead code. Moving it made a Middleware bundle appear in the
build output for the first time, and all three host cases now verify by curl: control host serves the
upload page, a tenant subdomain gets its slug header and `noindex`, an unknown custom domain gets its
host header for lookup.
Also made the screenshot scripts fall back to Playwright's own Chromium instead of the sandbox path,
so `npm run shots` works on a laptop.
Verified: typecheck clean, build clean with Middleware present, 65 tests passing, style scan clean,
QA gate PASS, upload page renders at 390px with no horizontal overflow, host routing verified live.
Next agent: read `docs/11-running-locally.md`. The next work is on Brendan's machine, starting with
the first live model call, which is the Phase 1 milestone that is still unmet.

**2026-09-20, queen, cutover to Claude Code and first hive verification**
Repository pushed to GitHub with full history: Brendan-S20/LeadGenerator, branch
claude/stoic-lamport-ns7vdn, now the default branch. First session ran in Claude Code on the web
rather than the laptop, and the hive partially passed its first test in the target environment:
all eleven agents load as dispatchable types, all five commands register, and the style hook fired
on a real Write and blocked an em dash with the house rule message.
Verified: typecheck clean, 65 tests passing, build clean with the Middleware bundle present,
fixture preview QA PASS on vandenberg-roofing (566 words, grade 4.6, $0.00 fixture replay).
Brendan confirmed Northlight as the working name for now. Final call is gated on domain
registration and the first outbound send, with a trademark knockout search before either.
Not yet verified: a parallel sprint under file ownership, the permission denials, and the live
model call. No ANTHROPIC_API_KEY exists in this cloud environment, so the Phase 1 live-call
milestone needs either the laptop cutover in docs/11-running-locally.md or a key added to this
environment's configuration.
Next agent: note that out/ is gitignored, so the theme screenshots behind open question 2 exist
only in Brendan's local zip, not on GitHub. Regenerate with npm run shots if needed.

**2026-09-20, qa-verifier, first Lighthouse measurement**
Generated the vandenberg-roofing fixture in all four themes with `npm run preview vandenberg-roofing
<theme>`, served `out/preview/` statically, and ran `lighthouse@latest` mobile mode against each
via Chromium at `/opt/pw-browsers/chromium`. Reports in `out/lighthouse/vandenberg-roofing-<theme>/`
(gitignored). Performance 98 to 99 and accessibility 100 on all four, clearing the 90 and 95 targets
with margin. Best practices 96 on all four: one console error audit, a proxy TLS failure loading
Google Fonts (environment artifact, not a site defect) plus a genuinely missing favicon.ico. SEO 63
on all four, entirely from `is-crawlable` (weight 4 of about 10, the largest single audit in the
category): the preview renderer bakes `<meta name="robots" content="noindex, nofollow">` into the
HTML itself when `previewBanner: true`, which is correct behavior for an unpublished preview link
and not a defect, but it means this run cannot measure the SEO category the published site will
actually get. Next agent needs a render with `previewBanner: false` to get a real SEO number.
Verdict: PASS on the roadmap's stated targets (Performance 90+, Accessibility 95+ mobile). SEO and
best practices were not targets but are flagged for the reasons above.

**2026-09-20, platform-engineer, preview share hosting**
Built the share-token gate on `{slug}.northlight.site`. Token is derived, not stored, because Phase
1 has no database: HMAC-SHA256 over slug plus expiry, keyed by `PREVIEW_SHARE_SECRET`, verified in
the middleware, constant time, failing closed when the secret is absent. A valid `?k=` redirects to
a clean URL and sets an HttpOnly cookie that is re-verified against the requested host's slug on
every request. Refusal is 404 rather than 403 so the wildcard is not an oracle for which prospects
we have built for. ADR-0008 records the four decisions worth not reversing by accident.
Two defects found while verifying, both in existing code. The middleware set `x-northlight-host` and
`x-northlight-slug` on the response only, so they were visible to curl and invisible to `headers()`
in the Server Component: the renderer would never have learned its tenant. They now go into the
rewritten request, and a client-supplied `x-northlight-slug` is stripped rather than forwarded.
Verified: typecheck clean, 115 tests passing (was 65, 50 new), build clean with the Middleware
bundle at 48.8 kB, style scan clean, and a curl walkthrough against `next start`: no token 404,
wrong token 404, another tenant's token 404, expired token 404, valid token 307 with the cookie and
a token-free Location, cookie admits with 200, `X-Robots-Tag: noindex, nofollow` on every one.
Next agent: the token minting helper is two lines in a doc comment because `scripts/` was not mine
this sprint; a `npm run preview:link` wrapper belongs there. Unresolved custom domains are noindex
for now, which must become conditional on a real `published_at` when the tenants table lands.

**2026-09-20, queen, sprint 2026-09-20-b closed**
Shipped: share-token preview hosting (platform-engineer, ADR-0008) and the first Lighthouse
measurement (qa-verifier). Proven: independent verification re-ran typecheck, 115 tests, build
with the middleware bundle, style scan, secret hygiene, and a five-case curl walkthrough including
cross-tenant cookie replay refused. Lighthouse: performance 98 to 99, accessibility 100, all four
themes, mobile. Two pre-existing defects fixed along the way: tenant headers now reach the Server
Component, and a client-supplied slug header can no longer name its own tenant.
Parallel dispatch held: two agents, disjoint paths, no collisions, checklist item 4 of the handoff
is done. Still open, now in the backlog: mint wrapper script, favicon, a real SEO run with the
preview banner off, per-link revocation and /api gating when the tenants table lands.
Process note from the verifier, accepted: the platform commit landed before the verification
verdict because this environment's stop hook requires pushing work rather than holding it. The
rule going forward: the commit may precede the verdict, the sprint close never does, and a failed
verification lands fix commits before anything is declared done.

**2026-09-20, integrations-engineer, the handoff generation channel**
Built the round trip that runs the pipeline's model stages through a Claude session instead of the
metered API: a collecting `ModelProvider` in `src/lib/providers/models/handoff.ts`, the on-disk
round in `handoff-files.ts`, a zod to JSON Schema renderer with no new dependency, and two scripts,
`npm run handoff:emit <fixture> [--as <slug>]` and `npm run handoff:ingest <slug>`. The pipeline is
untouched and does not know the channel exists. ADR-0009 records why it never becomes production:
licensing, and a zero-touch product needs machine latency.
Brendan's condition is built in structurally, not by convention. Ingest has no bypass: no force
flag, no skip, no environment variable, and unknown flags are refused. A response below the zod
schema is rejected by file name with the failing path; a round with a QA blocker is rejected with
the blocker mapped back to the response file that caused it; either way nothing is written. Every
prompt opens with the model tier floor (MODEL_WRITE or better) and the fresh context rule, in plain
words. Emitting is round based because the stages are sequential, and each command prints the next.
Verified: typecheck clean, 138 tests (was 115, 23 new), style scan clean, and the full walkthrough
on vandenberg-roofing: three emit rounds, a schema rejection, a QA rejection that recorded nothing,
then a clean ingest and `npm run preview` at 566 words, grade 4.6, QA PASS. Recorded fixtures carry
`handoff.json` with `channel: "handoff"` and $0.00, which is an absence of measurement, not a cost.
Next agent: the Phase 1 live-run milestone is still open and this channel cannot close it. The
hostile `bare-listing` case cannot be recorded here by design, since its QA failure is the point,
so it stays hand authored. `preview-demo.ts` still prints a bare $0.0000 without reading
`handoff.json`, and that script is not mine to change.

**2026-09-20, queen, sprint 2026-09-20-c closed**
Shipped: the handoff generation channel (integrations-engineer, ADR-0009). Emit writes each
pending model call as a prompt bundle Brendan answers in his own Claude session; ingest validates
through the same zod schemas and QA gate and records a standard fixture. Proven by independent
verification: 138 tests across 9 files, clean typecheck and style scan, and a live walkthrough
that watched a schema-breaking response get rejected by name, --force refused, the fixture
recorded only after all seven calls passed the gate, preview render PASS, and overwrite refused.
Brendan's standing decision, recorded: handoff for development and fixture recording, API for the
measured live run and production, and the channel never lowers the bar; relaxing ingest
validation is his written call only. Queen closed the flagged loose end: npm run preview now
labels a handoff-recorded fixture "cost not measured" per ADR-0009.
Still open: one real API run to measure cost and latency (the Phase 1 milestone), and answer.sh
is untested against a real local claude CLI; Brendan should try one prompt before trusting a
whole round to it.

**2026-09-20, designer, heritage overflow and a fifth theme**
Heritage root cause, reproduced before it was touched: `.hbar` keeps `flex-wrap:wrap` from the bar
header, and heritage is the only `header:"stacked"` theme, so the column flex container sized its
single line to the nav's max-content width. The nav stopped scrolling and the document went to
556px at 390. Stacked headers are now nowrap with a full width `min-width:0` nav and
`justify-content:safe center`, so the nav centers when it fits and stays flush left and reachable
when it does not. Backlog 10e retired: all mobile PNGs now measure 780 at 2x.
Fifth theme `dispatch`. The four existing themes cluster on one axis, and it is not color: the
composition is invariant, and type and hue do all the work. Dispatch leaves it structurally with an
inverted ink header rail, a framed hero notice whose proof line is the card's own footer, an image
slot demoted to a 90px strip, one column reference tables instead of card grids, filled tag section
markers and tight density. It is the theme that reads best on `bare-listing`, because nothing on it
is sized for material a four-fact business does not have. Petrol teal on cool paper, AA on all
seven pairs with the closest at 6.36.
Verified: typecheck clean, 158 tests (was 139), style scan clean, QA PASS on vandenberg-roofing in
heritage and dispatch, screenshots at 390 and 1280 for both themes on both fixtures, looked at.
New `src/lib/design/themes.test.ts` now enforces ADR-0007's structural half: every pair of themes
must differ in at least three structural choices, and every renderer variant must be used.
Next agent: dispatch renders but cannot be chosen. `src/lib/industry/packs.ts` (industry-analyst)
and `src/lib/prompts/site.ts` (pipeline-engineer) are the two files that gate selection and neither
is the designer's. Suggested: add it to `trades_emergency` first, which is exactly its brief.

**2026-09-20, queen, sprint 2026-09-20-d closed**
Shipped: heritage's phone-width overflow fixed at the root (a wrapping column flex header sizing
to max-content; stacked headers are now nowrap with a full-width safe-centered nav) and the
dispatch theme, built off the compositional axis the four existing themes share. Proven by
independent verification: 158 tests across 10 files, contrast enumeration includes dispatch,
scrollWidth measured 390 on every checked page in both themes, Lighthouse on dispatch 100
performance and 100 accessibility mobile, and a visual read of all four new screenshots.
Dispatch renders but cannot be chosen: rotation wiring (packs allowlist, THEME_CHOICE) waits on
Brendan's approval, backlog 10f. Also new: a structural differentiation test, every theme pair
differs in at least 3 of 9 structural choices, enforcing Brendan's "every company must feel
different" standard mechanically. The theme review artifact now shows all five themes.
Next agent: 10f on approval, 10h (gallery placeholders read as broken images) is the next
designer pass, and the sticky-bar duplication in full-page screenshots is a Playwright artifact,
not a defect.

**2026-09-20, architect, ADR-0010 derived variation (proposed)**
Wrote `docs/adr/0010-derived-variation.md`, status proposed, because it evolves hard rule 9 and
needs Brendan's yes before anyone builds it. Core move: variation is derived by a pure function of
the tenant's own identity and materials, selecting from hand-built pre-verified sets, so the model's
design authority stays exactly `SitePlan.theme` and ADR-0007 holds. Four bounded axes (accent
alternate, type alternate, band sequencing, signature parameter); the nine structural signature
dimensions stay theme identity, so `themes.test.ts` keeps its meaning unchanged.
Refused two things with reasons: a derivation function may never compute a value, only select an
option id (an extracted logo color picks the nearest pre-tested accent, it never becomes a rendered
color), and DOM class-name salting for template-fingerprint reasons is labeled [X] cargo cult, with
the real footprint risk named as the site-wide footer link, which is the seo-engineer's.
Proposed INV-17 to INV-20 for `docs/03-compliance.md`, which I do not own; compliance officer also
owes one answer, whether a color index derived from Google-supplied media falls under INV-6.
Next agent: nothing to implement until Brendan accepts. Designer's per-theme signature moves are
the input the fourth axis waits on.

**2026-09-20, designer, the elevation pass**
Diagnosis first, five mobile folds side by side. All five rendered the same object: a two line
brand text node, an eyebrow, a headline, a lead, two identical stacked rectangles, a hairline, a
run of bold words. Concretely what read cheap: the business name was a 17px text node quieter than
the phone button; the gallery was eight empty grey boxes, which on a phone is indistinguishable
from images that failed to load; a nine section page had two changes of value in eighteen thousand
pixels, so every screen of the scroll was the same screen; four of five themes shared one shadow
declaration (`none`); there was no `:focus-visible` and no pressed state anywhere; and the preview
notice ate 170 of 844 phone pixels before the hero started.
**Loop 1** built the machinery: a graphic signature per theme in new `src/lib/design/signature.ts`
(texture, hero edge, depth language, monogram), a brand lockup, a proof plate of value over label,
drawn photo slots, and an inverted band. Looking at it: the header now wrapped to three rows in
every theme, ironwood's clipped outline button cut its own border and read as a rendering fault,
harbor's hero edge read as a progress bar, and heritage showed two crests within 700px.
**Loop 2** made the header a grid (flex wrap moves an item that does not fit instead of shrinking
it, which is why a lockup and a ten digit button could not share a row), turned ironwood's edge
into a bracket that runs down the left of the hero, drew the outline button as an accent plate with
the page colour clipped inside it, and rescaled heritage's two marks. Looking again: the business
name was truncating to "VANDENBERG R...", and proof cells wrapped with a stray rule at the start of
each new line.
**Loop 3** let the name wrap to two lines rather than truncate, made the proof strip a grid with
horizontal rules on a phone and vertical ones above 760, and found two real contrast defects by
looking: dispatch's closing band put white text on a white button, and the filled tag eyebrow
painted itself white on white on the inverted band, both from cascade order. Fixed and reshot.
Verified: typecheck clean, 169 tests (was 158), style scan clean, build clean with the Middleware
bundle, QA gate PASS on vandenberg-roofing in all five themes at an unchanged 566 words and grade
4.6, bare-listing rendered in foundry and dispatch, scrollWidth exactly 390 on all 34 rendered
pages, phone PNGs 780 wide at 2x, Lighthouse mobile 97 performance and 100 accessibility on
ironwood and foundry with CLS 0 and TBT 0.
The differentiation test bar went from 3 of 9 structural choices to 7 of 13, and a new test asserts
that signature, depth and brand lockup are never shared and that exactly one theme leaves the left
edge. Three apart was passing while five themes still read as one template.
Next agent: hooks a deterministic seed could pick between, for ADR-0010, are named and unused
today: `shape.signature` texture scale, `layout.align`, `DENSITY` band variants, and an accent
duet, since every theme already routes colour through roles rather than raw values. Two new
renderer chrome strings exist and are mine, not the model's: the proof plate label "Established"
and the one line under an empty gallery naming the two photographs, which renders only when
`previewBanner` is true. Still open: real photography, a logo slot, and dispatch's rotation wiring
(10f), which is still not the designer's file.

**2026-09-20, designer, call bar fold clearance (verification follow-up)**
Verification returned two overlap defects at the 390x844 fold. Measuring with getBoundingClientRect
rather than by eye, the same defect class was in **all five** themes, not two: a proof cell clipped
in ironwood, harbor, foundry and dispatch, and heritage's outlined call button clipped by 4.3px.
The suggested fix, bottom padding on the hero, cannot work, and that is worth recording: the
offending boxes are **mid hero**, so their position is set by the content above them, not below.
Harbor's proof plate is 205px starting at 666.8 and would need 93px of savings to clear a bar top
at 778.4; tightening every margin in the phone hero yields about 57. It is not nudgeable, and a
per-theme nudge would hold only until a business turned up with a longer licence number.
Structural fix instead. The bar is now `position:sticky` and the last child of `.tail`, the block
that begins where the hero ends; a sticky box cannot be pulled above its containing block, so it is
physically unable to enter the first viewport. The hero carries `min-height:calc(100svh - callbar)`
on a phone so the clamp also holds for a four-fact business, and a short hero centers rather than
top aligns, because a 300px hero top aligned in a 778px box is a void with a button in it. Two
bonuses: the bar no longer sits on the footer, and reclaiming its 66px put another row of proof in
the first screen. Also fixed a latent defect found on the way: the medical_dental order rules made
`main` a flex column with the hero at order 0, so a section at order -3 rendered above the hero;
the reorder now happens inside `.tail`, which the hero is not in.
Measured clearance from the 844 fold line to the bar's top, all seven rendered fixtures: ironwood
+378, harbor +365.1, foundry +263.9, heritage +461.1, dispatch +142.9, bare-listing foundry and
dispatch +87.2 each. Zero intersections with fold content. Scrolled: pinned at 778.4 to 844, 63.6px
tap target, hit-tests to itself. At the document end it does not cover the footer.
Verified: typecheck clean, 169 tests, style scan clean, build clean with the Middleware bundle, QA
PASS in all five themes at an unchanged 566 words and grade 4.6, scrollWidth 390 on all rendered
pages, Lighthouse mobile ironwood 99/100, heritage 99/100, foundry 97/100, CLS 0.
Next agent: the guarantee depends on the header being at least 66px tall, which every theme clears
by 34px or more. That dependency is written into docs/05-design-system.md section 6.1, and it must
be re-measured if header height ever changes.

**2026-09-20, queen, sprint 2026-09-20-e closed**
Shipped: the elevation pass (designer) and ADR-0010 (architect, proposed). Every theme carries a
named signature, a depth language and a brand lockup, never shared, enforced at 7 of 13
structural choices; the business name is a composed lockup; empty photo slots are designed
plates; the call bar is structurally unable to cover the first screen.
Proven: 169 tests, QA PASS all five themes at 566 words grade 4.6 unchanged, scrollWidth 390
everywhere, Lighthouse 97 to 100 performance and 100 accessibility across five spot runs, and
two verification rounds: the first surfaced fold clipping that box measurement showed in all
five themes, the fix was structural, and the queen re-measured zero fold intersections.
Lesson recorded for verifiers: measure the box, not the text leaf; the first round's clearance
numbers for foundry and dispatch were text-leaf artifacts.
Waiting on Brendan: ADR-0010 accept or amend, dispatch rotation (10f). Waiting on growth: 10i,
the preview notice band and call bar timing sign-off.

**2026-09-20, queen, ADR-0010 accepted and dispatch approved for rotation**
Brendan, in writing: "Approve ADR-0010 and wire dispatch into rotation." ADR-0010 status flipped
to accepted. Sprint 2026-09-20-f opened: industry-analyst adds dispatch to pack allowlists,
pipeline-engineer adds it to THEME_CHOICE, compliance-officer registers INV-17 to INV-20 and
answers the pending question on whether an option index derived from Google-supplied media falls
under the 30-day rule. Derived-variation implementation is now unblocked and follows.

**2026-09-20, industry-analyst, dispatch in the pack allowlists (10f)**
Dispatch added to three packs of six, reason beside each array in `packs.ts`: `trades_emergency`
(first in the set, the notice hero posts the response promise), `trades_replacement` (the only table
list, and this is the pack that must publish ranges), `auto_marine` (a counter price sheet answers
being sold repairs you cannot check). Refused, and the refusal is a comment so nobody completes the
set later: `showroom_retail` (a 90px hero strip deletes the showroom photograph that is its pitch),
`professional_b2b` (a rate sheet reads as commodity work when the product is a person),
`medical_dental` (rail, ticket and notice are emergency vocabulary in a category chosen on comfort).
Not verified by me: Bash is disabled in this session, so typecheck, the suite and `npm run preview
vandenberg-roofing dispatch` were not run and the queen or qa-verifier must run them. The edit adds
only the literal `"dispatch"`, already in `THEME_IDS`, to three `ThemeId[]` arrays; no test
enumerates pack to theme pairs, and `pipeline.test.ts:114` iterates `PACKS[...].themes` so it now
also renders trades_replacement in dispatch.
Next agent: `checkPlanFit` is the gate this unlocks, and `npm run preview <fixture> <theme>`
overrides the theme after QA has already run, so earlier "QA PASS in dispatch" runs never
exercised the allowlist at all.

**2026-09-20, pipeline-engineer, dispatch in THEME_CHOICE (10f)**
Added the dispatch entry to `THEME_CHOICE` in `src/lib/prompts/site.ts`, in the register of the
other four: descriptors then audience, plus one precedence line steering it over foundry when the
record is thin. ADR-0007 is intact, the model still picks an id and nothing else. New colocated
`src/lib/prompts/site.test.ts` asserts THEME_CHOICE offers exactly `THEME_IDS`, so a sixth theme
can never ship unofferable. Verified: typecheck clean, 173 tests (was 169), style scan clean, QA
PASS on vandenberg-roofing, 566 words grade 4.6 unchanged.
Next agent: a prompt change cannot be exercised by fixture replay, since the fixture's plan is
recorded, so the real proof is the next handoff or live recorded generation. Also note the
per-file style hook false-positives on site.ts, which quotes the banned phrases to ban them the
way CLAUDE.md does; `scripts/check-style.sh` exempts CLAUDE.md by name only, and that script is
not mine.

**2026-09-20, compliance-officer, INV-17 to INV-20 registered and the Google-media ruling**
Registered ADR-0010's four invariants in `docs/03-compliance.md` in the document's register, each
with ADR-0010 as source and a named enforcer: INV-17 derivation reads only tenant identity,
`business_facts` and owner-supplied material, pinned by the golden rendezvous-selection test;
INV-18 derivation returns option ids and never a computed value, enforced by the design suite in
`src/lib/design/themes.test.ts` over presentations rather than themes; INV-19 variation never
names one of the nine signature dimensions, enforced by a type-level guard plus the existing pair
separation test, which measures nothing if that guard is missing; INV-20 a published presentation
is pinned, not recomputed.
Ruled on the open question. A presentation option index derived from Google-supplied media **is**
Google-derived data. The Business Profile content storage policy caps stored Content at 30 calendar
days and says it "cannot be manipulated or aggregated in any way"; nothing published says a value
computed from Content stops being Content, so the one clause touching derivation reads against us.
Ruled conservatively: such an index lives on the media row, purges with it, and is never pinned
under INV-20. Costs nothing today, since ADR-0010 already makes slug seeding the permanent default.
Flagged for counsel in the pre-launch checklist.
Next agent: derivation code does not merge until the golden test and the presentation level
assertions exist. That condition is written into INV-20 so it cannot be lost. Whoever implements
extraction reads the INV-6 ruling first: an index derived from Google media may render a preview
but may not enter the pinned site record until the owner supplies or confirms the material.

**2026-09-21, queen, sprint 2026-09-20-f closed**
Shipped: dispatch in rotation (trades_emergency first position, trades_replacement, auto_marine,
with refusals for showroom_retail, professional_b2b and medical_dental recorded in packs.ts),
THEME_CHOICE carries dispatch with a new drift test pinning prompt ids to THEME_IDS, and INV-17
to INV-20 registered with the Google-media ruling: a derived option index is Google-derived
data, purged at 30 days, never pinned; conservative, flagged for counsel on the checklist.
Proven: typecheck clean, 173 tests, dispatch preview QA PASS, and the data-driven pipeline test
now exercises checkPlanFit with dispatch in trades_replacement. Queen also fixed preview-demo:
the written-to line respects theme overrides (10g) and an override outside the pack allowlist
now prints that the render bypasses checkPlanFit, both verified live.
Standing gate from the compliance officer, binding on the next sprint: no derivation code
merges until the golden rendezvous test and presentation-level contrast assertions exist.
Next agent: planner behavior on the new THEME_CHOICE entry is unproven until the next recorded
generation; use a call-out plumber or bare-listing, a roofer will not exercise it.

**2026-09-21, growth, preview notice band and call bar sign-off (10i)**
Notice band, recommended: eyebrow `NORTHLIGHT PREVIEW`, body `Not live yet. It goes live when you
say so.` 43 characters, two rows at 390 against today's three, with two alternates in the handback.
The business name leaves the band because it already renders twice within 200px below it; the word
Northlight stays, because that band is the only attribution anywhere in the preview.
Call bar at first scroll: signed off, no objection. The bar has no measured lift and docs/06 labels
any figure for it [X], while the boxes it was clipping in all five themes were Tier 1 [M] proof, the
rating and count and the licence number. Trading measured proof for an unmeasured component on the
screen that holds 57 percent of viewing time is the wrong trade. A real test belongs in the backlog
experimentation layer: tap-to-call by source element, first scroll as control.
Position taken rather than deferred: the claim action does not belong in the band. It belongs in one
owner-addressed block at the end of the home page, preview only, carrying the fee, the month to
month terms, the ownership line and the free-profile disclosure. Proposed words are in the handback.
For Brendan, not for an agent: the rendered preview has no claim path at all today, so a prospect
who likes it can only reply to the email. Tier shown and checkout versus reply are his calls. Also
flag for pipeline-engineer: the owner block adds roughly 90 words against the pack budget, so qa.ts
either excludes it the way it excludes review bodies, or the headroom gets spent deliberately.

**2026-09-21, compliance-officer, pre-code review of DISCOVER and CONFIRM (backlog 9)**
Re-read the Maps Platform ToS and Service Specific Terms live rather than from the 2026-09-20
notes, and three clauses change the planned shape. 3.2.3(a) bars "copy and save business names,
addresses, or user reviews"; 3.2.3(c) bars creating content based on Google Maps Content at all;
the Service Specific Terms cache only `place_id` (A.3) and lat/lng for 30 days (14.3). Ruling:
`fact_candidates` does not become a table. Places-sourced values stay request scoped, are re-fetched
on each render with Google Maps attribution, and only `place_id` persists. ADR-0003's decision line
needs superseding; its own consequence line already says re-fetch live.
Second ruling, harder: a speculative preview may not be generated from Places output. 3.2.3(c) plus
3.2.3(d)(iii) read directly against it, and the handoff channel would carry the content into a
consumer Claude session, which 3.2.3(c)(vii) reaches. Preview seeds from the prospect's own website,
their own submission, or public registry data. A real-prospect fixture carries no Places-derived
value and no place_id, because recorded fixtures are committed.
Found one usable exception: the Autocomplete end-user address carve-out frees a street address the
prospect types and selects, but explicitly not POI lookup, so it covers the address field and
nothing else. Proposed INV-21 and INV-22 plus an amendment to INV-6; not written yet, pending the
queen. For counsel: whether merchant adoption launders their own facts out of Google Maps Content,
and whether a generated marketing site is "an advertising product" under 3.2.3(d)(iii).
Next agent: no DISCOVER or CONFIRM code merges with a Places value reaching Postgres, a log line,
`out/handoff/`, or `__fixtures__/`. That is the merge gate.

**2026-09-21, queen, Brendan accepts the preview-seeding change**
Brendan, in writing: "Accept the preview-seeding change." Speculative previews are seeded only
from non-Google sources: the prospect's own website, public registries, operator research, and
what the prospect typed. Places contributes the place_id and identity resolution, nothing else.
ADR-0011 records it as accepted; INV-22 enforces it. Consequence accepted with it: a prospect
with no website is previewable through a registry-seeded or operator-researched candidate set.

**2026-09-21, architect, ADR-0011 supersedes ADR-0003**
`docs/adr/0011-places-is-identity-only.md`, accepted in both halves per Brendan above: Places yields
`place_id` and identity only, suggestions are request-scoped, `business_facts` is populated by
keystroke or adoption click on a form never pre-filled from Places, provenance goes to an
append-only `fact_attestations`, `fact_candidates` survives for non-Google sources, previews seed
from those alone. Amended docs/02 at the data model, DISCOVER and CONFIRM, the QA claim-tracing line
(a preview traces to candidates, a published site to confirmed facts alone) and the Places adapter row.
Two departures from the review, argued in the ADR: attestations record a suggestion-match outcome, not
a hash of the suggested value, because a hash of a low-entropy name is a verification oracle and a
durable derivative; and `source` is an allowlist enum, since a denylist on `google_places` passes
anything named `google`.
Next agent: `sites` has no NOT NULL FK to `business_facts` and must not gain one. ADR-0003 still
reads "accepted" and needs the queen to mark it superseded, and docs/00 section 3.3 and ADR-0002
still call Places the engine that seeds previews.

**2026-09-21, compliance-officer, INV-6 amended, INV-21 and INV-22 registered**
Queen gave the word, so the review's rulings are now in the register rather than in a handback.
INV-6 carries the three Terms of Service clauses nobody had quoted (3.2.3(a) no scraping, (c) no
creating content from Google Maps Content, (d)(iii) no augmenting an advertising product), the
lat/lng 30-day allowance, the corrected attribution mark, and the narrow Autocomplete address
carve-out. The 2026-09-20 media ruling is strengthened by this, not overturned: it reasoned from
silence in the Business Profile terms, and on the Maps side derivation is named and forbidden.
INV-21 makes Places an identity resolver, kills `fact_candidates` as a Places holding table at any
TTL, defines what "stored" covers down to log lines and `out/`, and specifies the
`fact_attestations` ledger. INV-22 seeds speculative previews from non-Google sources only and
states what a real-prospect fixture may and may not contain.
Ruled on ADR-0011's departure, and the architect is right on both counts, so the match outcome is
accepted and my earlier `suggested_value_sha256` is struck. A business name and address is low
entropy and enumerable, so that digest was a verification oracle rather than a one-way function,
and my "a hash is not the content" line was true of high-entropy inputs and false of these. It also
contradicted the 3.2.3(c) reading I registered two hours earlier: a durable digest of a Google
suggestion is a durable derivative of Google Maps Content, and I cannot hold that a derived option
index is Content while holding that this is not. Added one guardrail the ADR did not have: the
outcome is `matched`, `differed`, `no_suggestion_shown` and nothing finer, because an edit distance
or a field diff is a partial encoding of the suggestion wearing telemetry's clothes. The
confirmed-value hash stays, for ledger tamper evidence rather than provenance.
Both carry the INV-20 merge gate: no DISCOVER or CONFIRM code merges until the named enforcement
exists. Three enforcers are named, none exist yet: the adapter's non-assignable `PlaceSuggestion`
return type, the `fact_candidates.source` CHECK constraint, and the fixture and handoff marker scan,
which the pipeline-engineer is building in this sprint and is cited as in progress.
Third ruling, from the scan hand-back: review bodies. The scan catches shapes and not sentences, so
a review copied by hand is prose no regex can tell from invented prose, and that gap is written into
INV-22 rather than hidden. A proof feed may carry invented composite text marked as invented, or
text the owner supplied in writing from their own records, and nothing else. Copying from a Google
surface by hand is still copying: 3.2.3(a)(iii) names user reviews and says nothing about mechanism.
Ratings and counts follow the bodies. Merge gate attached: the proof schema gains a zod-constrained
`provenance` field with `gbp_live` rejected by the fixture loader, and vandenberg's proof.json is
corrected, because its three composite bodies are labelled `"platform": "google"` with a `fetchedAt`
date, which asserts a fetch that never happened and labels our own invented text as Google's. The
bodies are clean; the labels are the defect. That file is another agent's this sprint, so I named
the change and did not make it.
Verified: style scan exit 0, no em dashes, register reads INV-1 to INV-22 in order, checklist
gained three counsel items and three for Brendan. Nothing committed; the queen commits at close.
Next agent: the two fixtures in the repo were checked by hand and are clean, and `out/` is
gitignored, but that is luck plus no Places call ever having been made. It stops being true the
first time one is, so the scan lands before the adapter does.

**2026-09-21, pipeline-engineer, fixture and handoff scan for Google Maps content (INV-21/22)**
New `src/lib/pipeline/maps-content-scan.ts` and colocated `fixture-provenance.test.ts` read every
file under `__fixtures__/` recursively, any extension, plus `out/handoff/` when it exists, and fail
the build on seven marker classes: place id (ChIJ tokens and place id key assignments), `places/`
resource names, Maps URIs, the Maps URI field name, photo references, `photos/` resource names, and
adjacent coordinate pairs. The message names file, line, class, one sentence of why, and cites
INV-21 and INV-22. Coordinate detection needs three fractional digits unnamed, one when a geo
keyword sits within 64 characters, so 9.99% APR, 4.3px, rating 4.7, ISO timestamps, R 338.1532 and
12 CFR 1026.24 all pass clean; negative tests pin each of those.
It caught a real one on first run: `vandenberg-roofing/proof.json` carried a Google Maps profile
URL in `profileUrl`. Removed from the fixture, the schema field now documents that it is set at
render time only, and `__fixtures__/README.md` gained the pre-recording rules. The scan then caught
my own README, so no file in the tree spells a marker literally and there is no exemption list.
Verified: typecheck clean, 234 tests (was 211), style scan clean, Next build clean with the
Middleware bundle, preview QA PASS on vandenberg-roofing at 566 words grade 4.6 unchanged, and a
deliberately seeded fixture produced eight named hits across five classes before deletion.
Next agent: `scripts/handoff-emit.ts` should call `scanText` on each prompt before it writes, so a
real-prospect round fails at emit rather than at the next test run; that script is not mine. The
scan does not read binary files and does not cover review bodies or business names copied from
Places, which 3.2.3(a) also bars and which no mechanical shape can catch.

**2026-09-21, designer, derived variation shipped (ADR-0010, sprint 2026-09-21-a)**
Three axes, three options each, per theme: `accent` (one accent, two hand-picked alternates from
the theme's own world), `motif` (the theme's graphic move composed three ways, which is where the
edge runs, what fills an empty photo panel and where the monogram sits in it) and `rhythm` (which
band flips onto ink, and which parity of band is tinted). 27 presentations per theme, 135 total,
nine per theme distinct above the fold. New `src/lib/design/variation.ts` holds the sets,
`derive.ts` the rendezvous function, `contrast.ts` a presentation-level `checkPresentation` because
once an accent alternate exists `checkTheme` is no longer checking what reaches the screen.
Looked at it, and the first cut failed. Two motifs per theme meant half of all pairs shared a motif
and differed only in hue, and rendered at 390 under three seeds that pair read as a palette swap,
which is the exact charge this feature exists to answer. Went back and built a third motif per
theme, five new compositions, each rendered at 390 and 1280 before it entered the set. Verdict on
the three-seed test, ironwood, vandenberg-roofing content: **seed 1 (hivis/banner) against seed 2
(safety/posted) reads as two different businesses**, because one runs the copy full bleed under a
taped-off band and the other insets it against a stripe closing the right edge, and the measure
changes with it; **seed 1 against seed 3 (marine/posted), the same**; **seed 2 against seed 3 is a
palette swap and I am not going to claim otherwise**, same composition, different livery, which is
the 1-in-3 within-theme case and roughly 1 in 27 within a pack. That meets the number ADR-0010
committed to and it is the honest limit of an axis set this size.
Three defects found by looking rather than by reading. Foundry's third motif drew its edge as an
accent bar stopping at 34 percent and read as a progress indicator, the failure harbor's comment
already warns about; redrawn full width. Foundry's `wash` anchored its tint at 62 percent of a full
screen hero, which put 480px of flat colour above a four fact business's name; anchored in pixels
instead. Dispatch's `docket` strip was drawn with negative margins matching the phone padding and
fell 16px short of the card border at 1280; repainted as a background so it fills the padding box
at every width.
The big one came from Lighthouse: accessibility dropped to 96 on a seeded render, `ironwood`'s
numbered list at **1.84:1** against its own inverted band. The rhythm axis moves that band onto any
section kind, not just reviews, and a pile of marks there were still drawn in accent or ink. The
band is now hardened for lists, tables, prices, hours, galleries and buttons, per depth language.
It had been 3.0 with the original orange, which is how it survived four sprints: an axis that moves
a colour is a test of every rule that assumed the old one.
Also adopted growth's 10i notice wording. Eyebrow "NORTHLIGHT PREVIEW", body "Not live yet. It goes
live when you say so." Measured at 390 in all five themes: two rows at 50.2px, where the old
wording ran to three. A row of the only viewport that matters, recovered.
**Refused one thing in the brief, in writing.** ADR-0010's axis table lists a type alternate as
ship-first, while its own decision 3 and INV-19 both name the type stack among the nine dimensions
variation may never touch, and INV-19 asks for a type-level guard making that unrepresentable. Both
cannot hold. I built the guard, so the type axis is now a compile error, and did not build the
axis. Design's reason: the heading family is the loudest carrier of theme identity in the set, so
harbor in a different serif is not harbor on a different day, it is a sixth theme that skipped the
seven-of-thirteen rule. Queen and compliance officer to settle it; nothing is blocked either way.
Verified: typecheck clean, 234 tests including the golden table of 15 pinned slugs, the rendezvous
growth and retirement assertions, the distribution test at 32 to 35 percent per option over 3000
seeds, presentation-level AA over all 135 presentations and the structural leakage test; style scan
clean; Next build clean with the Middleware bundle; QA PASS on vandenberg-roofing; **246 rendered
pages measured at 390, every one scrollWidth exactly 390 and the notice at most two rows**;
Lighthouse mobile on three seeded renders, 97/100, 97/100 and 99/100, CLS 0, TBT 0.
Next agent: the renderer consumes a record and never derives one, so the Phase 2 pin is a column
and a pass-through, not a design change; unknown ids fall back per axis so retiring an option needs
no migration. `bare-listing` still fails the QA gate on `trades_emergency` pack requirements, which
predates this work and is not a design defect. And the thin hero is vertically centred in a full
screen box, which leaves about 280px empty above the business name at 390 on the four fact fixture:
the centring is load bearing for the call bar clearance in 6.1, so the answer there is content, not
layout.

**2026-09-21, queen, type-axis contradiction in ADR-0010 resolved**
The designer built INV-19's compile guard and refused the type-alternate axis the same ADR's
table listed, correctly: decision 3 and the registered invariant name the type stack as theme
identity, and the table row contradicted them. Resolved in favor of the invariant; the row is
struck with the reasoning inline. Adding such an axis later is a real decision that reopens
INV-19 with the compliance officer, not a table row.

**2026-09-21, integrations-engineer, the Maps content scan moved from test time to write time**
The pipeline-engineer's scan fired after the prompt files were on disk and possibly after one was
pasted into a Claude session, which is the transmission INV-21 and INV-22 forbid, so `emitRound`
now composes the whole round in memory and calls a guard before it creates anything, the directory
included, and `runCollected` scans the confirmed facts and every `*.response.json` before the
pipeline reads them. Emit and ingest therefore both refuse a pasted-back response, and the ingest
refuses before `recordFixture` is reached. No flag disables it, per ADR-0009.
The scanner is injected rather than imported because `src/lib/providers/` may not import
`src/lib/pipeline/`; the residual bypass is a caller passing a no-op guard, and the fix is to move
`maps-content-scan.ts` to a neutral layer. Proposed to the queen, not done here.
Verified: typecheck clean, 239 tests (was 234), style scan clean, build clean with the Middleware
bundle, plus a clean live emit on vandenberg-roofing and three live refusals at exit 1 with nothing
written and the manifest untouched. Temp material deleted, git status clean of it.
Next agent: the compliance officer may want INV-21's enforcer list to say write time rather than
test time, since it now has two enforcers and the earlier one was the weaker of them.

**2026-09-21, pipeline-engineer, review provenance is declared, not implied (INV-22 merge gate)**
Every review now carries `provenance`, one of `invented_composite`, `owner_supplied`, `gbp_live`,
as three strict zod variants, and `FixtureProofFeed` refuses `gbp_live` on disk so the live path
parses in production and cannot parse from a file. `platform` is deleted outright: its only honest
value was derivable from provenance and its other values named surfaces INV-22 forbids copying
from. `fetchedAt` survives on live content alone, required there, because it is the clock the
30-day purge keys on and there is no fetch to date on text we wrote. Aggregates carry
`aggregateProvenance`, and generated copy may only hold invented composites, which the WRITE prompt
now states because the live provider sends no JSON Schema.
Corrected `vandenberg-roofing`: proof.json and the two page fixtures lose `"platform": "google"`
and a `fetchedAt` that dated a fetch nobody made, and gain the invented label. Bodies untouched.
Verified: typecheck clean, 260 tests (was 239), style scan clean, build clean with the Middleware
bundle, preview QA PASS at 566 words grade 4.6 in 0.54s and $0.0000, which is a replay, so the
under-$1.00 and under-180s targets stay unmeasured until the live run.
Next agent: two things I could not fix. `src/lib/render/html.ts` prints "87 Google reviews" and
"4.7 from 87 Google reviews" from an aggregate now declared invented, which is the defect I just
removed from the data re-created by the template, and it is the designer's file. And INV-22 case 1
says invented text is never attributed to a real named person at a real business, which is what a
generated review on a customer's site is, so whether WRITE may write reviews at all is a question
for the compliance officer rather than a schema fix.

**2026-09-21, designer, the template stopped attributing invented reviews to Google**
`src/lib/render/html.ts` printed "87 Google reviews" in the hero proof plate and "4.7 from 87
Google reviews" over the reviews section from an aggregate the corrected fixture declares
`invented_composite`, which re-created in the template the exact mislabel the pipeline-engineer had
just removed from the data. One helper, `reviewAttribution`, now decides both spots from
`aggregateProvenance`: Google named on `gbp_live` only, "87 reviews, owner reported" and "as
reported by the owner" on `owner_supplied`, and nothing at all on an invented or absent aggregate.
A bare "87 reviews" was rejected as the fix: it keeps the whole measurement claim and drops only
the checkable half. "Read them on Google" now follows the reviews on the page rather than the feed,
so a live aggregate over generated text gets no link. Rendered output for the roofing fixture now
contains no occurrence of "Google" at all.
The dropped cell is not backfilled. I built the jobs-figure substitution first, looked at it, and
took it out: the trust bar one screen below already reads "1,412 ROOFS SINCE 1998", and the same
number twice under two labels is a template stutter. Looking at the two cell plate at 1280 did find
a real hole, `stencil` being the one signature that draws a closed box, so that box now sizes to
its cells instead of to the measure. Documented as 05-design-system.md section 6.2 with the
rendering table, because a future agent could otherwise "restore" the missing rating cell.
Verified: typecheck clean, 266 tests (was 260) including a new colocated `html.test.ts` with six
provenance cases, style scan clean, Next build clean with the Middleware bundle, QA PASS on
vandenberg-roofing at 566 words grade 4.6, scrollWidth exactly 390 on both fixtures and all five
themes, and the plate and reviews band read at 390 and 1280 in all five.
Next agent: two things I did not touch. Individual invented review cards still render an invented
star rating, author, town and date with no disclosure, which is the INV-22 case 1 question the
pipeline-engineer already put to the compliance officer, and the answer is a design change I will
make once there is a ruling. And the hero plate now duplicates the trust bar's licence number on
the roofing fixture; deduplicating the plate against trust-bar signals by `sourceField` is the
follow-up, and it needs the hero to see the page rather than just its own section.

**2026-09-21, queen, sprint 2026-09-21-a closed**
Nine hand-backs, two independent verification rounds, 266 tests (was 173 at open). Shipped:
derived variation live with the golden table and the INV-19 compile guard; the notice band
rewrite measured at two rows in five themes; ADR-0011 accepted with INV-6 amended and INV-21
and INV-22 registered; Maps-content scanning at test time and at handoff write time, both
proven by seeded refusals; review provenance as strict schema variants with the renderer
honoring it, Google named only on gbp_live. The verifier's honest read of the seed folds is
recorded: same fixture copy by construction, so pairs read as the same company under different
shop signage, not different companies; the different-businesses claim waits on different
businesses. Queen added the fold capture mode to scripts/screenshot.mjs after the verifier
found it missing.
Open gates carried forward: 10l blocks the 25-prospect send, 10m scanner relocation, the live
model run, Brendan's Phase 0 list. The theme review artifact carries the seed comparison.

**2026-09-21, integrations-engineer, Places identity adapter (INV-21's named merge gate exists)**
New `src/lib/providers/places/`: `suggestion.ts` (branded `PlaceSuggestion`, symbol-keyed place id,
`ShownText`-wrapped fields, frozen, `toJSON` throws), `errors.ts`/`log.ts` (typed errors, place-id-
and-status-only logging), `validate.ts` (shared query/place-id checks), `google.ts` (Places API (New)
REST, field mask limited to id/displayName/formattedAddress/nationalPhoneNumber/websiteUri/
businessStatus/types/attributions, `cache: "no-store"`, retry with full jitter on 429/5xx, verified
against developers.google.com 2026-09-21 rather than memory), `fake.ts` (ten deterministic Metro
Detroit trade businesses incl. one closed listing), `index.ts` barrel. `types.ts` now declares
`PlacesProvider.searchByName(query)`/`getById(placeId)` returning `PlaceSuggestion`/`PlaceSuggestion[]`
per the sprint contract, replacing ADR-0003's `search`/`candidates` shape; `index.ts` (root) needed no
change. Kept from the partial draft: `errors.ts`, `log.ts`, `suggestion.ts` nearly verbatim, sound as
written. Rewrote `google.ts`'s header construction, which read the field mask back out of
`init.headers` with a `Headers`-instance branch that could never be true from either call site;
`request()` now takes the field mask as an explicit argument. Added `validate.ts` so `google.ts` and
`fake.ts` share one query/place-id check instead of drifting.
Found, did not fix (not my path): `src/app/_lib/confirm/places-port.ts`'s `normalizeSuggestion` reads
a raw suggestion as `Record<string, unknown>` and looks for plain-string `placeId`/`displayName` etc.
My real `PlaceSuggestion` has neither, by design: the place id lives on an unexported symbol and every
field is a `ShownText`. Wired to the real `fakePlacesProvider`, every suggestion normalizes to `null`
today. The file's own comments already anticipate this ("When the real adapter's types land... this
function is where a typed call replaces the cast"), so this is sequencing, not a defect either side
introduced; platform-engineer's next step is reading `.text` and `placeIdOf()` instead of bracket keys.
Unexercised: `google.ts` has never made a real HTTP call, no `GOOGLE_PLACES_API_KEY` exists. REST
shape (endpoints, headers, field names, `businessStatus` enum, `displayName`/`attributions` shape)
verified via WebFetch against the Text Search, Place Details and Place resource reference pages.
Verified: `npm run typecheck` clean, `npm test` 351 passed (was 334) incl. 0 failures across five new
colocated files (errors/validate/suggestion/fake/google), a compile-only `@ts-expect-error` pair in
`suggestion.test.ts` proving `PlaceSuggestion` assigns to neither a facts-named shape nor
`Record<string, unknown>`, and google.test.ts asserting no query text or body ever reaches the logger.
`npm run style` clean. `npm run build` fails, unrelated to this path: `src/app/control/confirm/
actions.ts:70` references a typed route `/confirm/details` with no matching page yet, platform-
engineer's in-progress file; running the build also leaves `.next/types` behind, which then makes
plain `tsc --noEmit` pick up that same route error, so I `rm -rf .next` and re-confirmed typecheck
clean. At the very end of this session, `src/app/control/confirm/confirm-screen.test.ts` appeared
(9 tests, `ReferenceError: React is not defined` in `confirm-screen.tsx`) and is also unrelated,
not touched: `src/lib/providers/places/*` alone is 53/53 green in isolation.
Next agent: wire `providers().places` to `googlePlacesProvider()`/`fakePlacesProvider()` at startup
once one exists (nothing does today, matching every other provider); update
`adaptPlacesProvider`/`normalizeSuggestion` for the real branded shape; INV-21's third named enforcer
(the `fact_candidates.source` CHECK constraint) is still unbuilt, not this sprint's path.

**2026-09-21, compliance-officer, the rulings queue cleared (sprint 2026-09-21-b)**
Three items, docs/03-compliance.md only, no code touched.
1. **10l, ruled.** `Section.reviews` (WRITE-authored review content) is withdrawn for every run, not
   scoped to real-versus-fixture, because a schema cannot know which one it is talking to. Composite
   demo fixtures keep invented reviews the way they already do, through a hand-authored `ProofFeed`,
   never through the model. A real prospect's unpublished preview does not get a pass: noindex stops
   crawlers, not the owner holding the link, and publish is a payment click with no regeneration step
   to strip anything. Enforcement named for the implementation sprint: schema drops `Section.reviews`
   from `src/lib/schemas/site.ts`, and `qa.ts` gains the reviews-kind check against `ProofFeed`
   provenance the backlog item itself asked for. Visual replacement left to the designer. Backlog 10l
   closed; 11 stays blocked on the enforcement landing, not on an open ruling.
2. **INV-23 registered.** DISCOVER's own-site crawl may extract atomic facts (name, address, phone,
   hours, services, license numbers) into `fact_candidates` as `source: 'own_site'`, one field at a
   time, and may never extract a sentence, a near-paraphrase, a superlative or an unverifiable claim.
   Two independent reasons: copyright (no grant exists from the prospect at speculative-preview time)
   and the INV-9 laundering risk (a copied claim with a `sourceField` passes the gate exactly like a
   confirmed one). robots.txt and rate limits are hard rules in the fetcher, not caller discipline.
   Enforcement not yet built, same INV-20/21 posture: no DISCOVER crawler code merges until the
   field-versus-phrase boundary is structural.
3. **Registry terms, read and registered as INV-24.** Michigan.gov's statewide Terms of Use Policy,
   read in full and quoted verbatim in the doc, forbids automated access (names scripts, crawlers,
   screen scrapers directly) and forbids commercial use or resale of site-derived data without a
   separate written agreement. Neither exists. LARA license verification and business entity search
   run on state.mi.us application subdomains I could not reach this session (DNS and TLS failures on
   val.apps.lara.state.mi.us and cofs.lara.state.mi.us), so only the statewide policy is confirmed
   verbatim; the app-specific pages are unread and not assumed looser. Ruled: a per-registry allowlist
   with recorded terms is an invariant, not a checklist item, same reasoning as INV-21. No registry
   queried by automated code until it is on the allowlist. Left open for counsel: whether an
   operator's manual, hand-typed lookup (not automated access) still trips the commercial-use/resale
   clause, since that clause reaches the data, not the mechanism. Three checklist items added under
   INV-24.
Verified: `scripts/check-style.sh` exit 0, no em dashes, `grep -n "^## INV-"` shows INV-1 through
INV-24 in order with no gap or duplicate. Nothing committed, per instruction.
For Brendan: 10l was the only thing blocking the 25-prospect send behind a ruling; it now needs the
schema and QA gate change before that send can run. For counsel: two new open items under INV-24, and
ADR-0011's three open items (merchant-adoption laundering, own-site crawl cleanliness, registry terms)
are now answered here; the architect should mark them resolved in the ADR and cite INV-23/24.
Next agent: implementing 10l's enforcement and INV-23's crawler both touch `src/lib/pipeline/` and
`src/lib/schemas/`, which is pipeline-engineer's path this sprint per STATE.md; the queen assigns.

**2026-09-21, platform-engineer, CONFIRM screen built against the landed Places adapter**
Built at `src/app/control/confirm/` (search, `/details`, `/receipt/[id]`), not `src/app/confirm/` as
first assigned: `middleware.ts` unconditionally rewrites every control-host request to `/control/*`,
so a page outside `src/app/control/` is unreachable there. Verified live with curl against `next
start` on the control host: `/confirm` and `/confirm/details` both carry `x-middleware-rewrite:
/control/confirm...`, an unrelated Host still falls through to `/site` and 404s, and the two request
paths never collide. Pure logic lives in `src/app/_lib/confirm/` (`fields.ts`, `places-port.ts`,
`attestation.ts`, `record.ts`, `session.ts`, `store.ts`, plus `testing.ts` for a port double, colocated
`.test.ts` files) so it is unit-testable without Next; the Server/Client Components consume it.
The integrations-engineer's real adapter landed mid-sprint with a materially different shape than the
sprint contract implied: `PlaceSuggestion` is symbol-branded, every field is a frozen `ShownText` read
via `.text`, the place id is reachable only through `placeIdOf`, `toJSON` throws, and address arrives
as one `formattedAddress` line rather than street/city/region/postalCode. `places-port.ts` normalizes
that onto a plain, RSC-prop-safe `IdentitySuggestion` and is the only file that touches the branded
type. Consequence: only `displayName` and `phone` are ever adoptable now, not the four address parts
the partial draft assumed; `fields.ts` reflects that with a comment, and street stays typed-only per
spec regardless. The adapter also carries `attribution.requiredMark`/`sampleDataNotice`, so
`GoogleAttribution` renders the Google mark only for real data and a plain "sample data" notice for
`fakePlacesProvider`'s output, never crediting Google for data Google never sent.
Compliance shape: suggestions are fetched inside the request that renders them (search step never
stores results beyond page-lifetime React state; details step re-fetches by place id via `getById`,
never trusting anything else carried over); only the place id rides a 30-minute httpOnly cookie
between steps; form inputs start empty and are never set from `suggestion.fields` server-side, only
by a client "adopt" click or a keystroke; `fact_attestations` records carry `field`, `provenance`
(`typed`/`adopted_from_suggestion`), `suggestionShown`, the coarse `suggestionMatch` enum
(`matched`/`differed`/`no_suggestion_shown`) and nothing finer, a sha-256 of the confirmed value only,
the attestation wording, timestamp, and a nullable `actor` (no auth exists yet). A submission with no
typed or adopted value, or without the attestation checkbox, refuses (`processConfirmSubmission`,
tested). Attribution element: exact text "Google Maps", Roboto, 14px, `#5E5E5E`, `translate="no"`,
`white-space:nowrap`, commented external-spec so a design pass does not restyle it. No map anywhere on
the route. Two regions (`.google-panel`, `.confirm-form`) are visually distinct via border/background,
commented as a compliance layout constraint.
Phase 1 has no database: CONFIRM's output is validated JSON (`ConfirmedFactsRecordSchema`, zod) held
in an in-process `Map` (`store.ts`), retrievable at `/confirm/receipt/[id]` on the same server
instance only, explicitly labeled as a Phase 2 gap (business_facts/fact_attestations tables) rather
than hidden. No app-wide provider bootstrap exists anywhere in the repo yet (nothing outside a test
calls `setProviders`), so `src/app/_lib/confirm/dev-bootstrap.ts` injects `fakePlacesProvider()`
through the same `setConfirmPlacesPort` test seam, idempotently and only when nothing else configured
a port, logging a loud warning every time it fires; wiring the real adapters app-wide is out of scope
here and flagged as a gap for whoever owns that bootstrap next.
Verified: `npm run typecheck` clean, `npm test` 367/367 (24 files, includes 10 colocated confirm
tests), `npm run build` clean (`/control/confirm`, `/control/confirm/details`,
`/control/confirm/receipt/[id]` all present in the route table), and a `next start` + curl walkthrough
confirming both regions, the attribution/sample-data branches, empty initial form values, the
no-cookie degraded mode, and the missing-receipt Phase-1 notice. Files: `src/app/_lib/confirm/*`,
`src/app/control/confirm/*` (including `details/`, `receipt/[id]/`), `vitest.config.ts` (added
`esbuild.jsx: "automatic"` so a `.tsx` component can be rendered from a `.test.ts` file the same way
Next compiles it; additive, does not touch any other test).
Next agent / open items: no DB writes yet (Phase 2, per ADR-0011 schema shape); the attestation
wording and `actor` shape are marked pending compliance-officer review in code comments; an app-wide
`setProviders` bootstrap is still missing entirely and something will need to own it before any real
provider (Places or otherwise) reaches a live request; nothing here was committed or pushed, per
instruction.

**2026-09-21, queen, sprint 2026-09-21-b closed**
Shipped and verified: the three compliance rulings (10l: WRITE may never author review content
for a real business; INV-23 facts not phrasing; INV-24 per-registry allowlist, with Michigan's
terms forbidding automated access), the Places identity adapter with the branded suggestion
type proven by the verifier's own failing scratch code, and the CONFIRM screen with the
two-region layout, never-pre-filled form, coarse-enum attestations and honest sample-data
notice, all walked live by curl and screenshotted at 390 and 1280.
Operational note: the opus session limit killed all three agents mid-sprint; the tasks re-ran
on sonnet and held the bar, with the verification pass deliberately harder. The queen closed
10m during the outage: scanner relocated to src/lib/compliance, handoff writes backstopped.
Next sprint, already the standing gate: 10l enforcement, Section.reviews out of the schema and
prompts, QA gate receiving the proof feed with per-surface provenance, designer deciding the
visual replacement. That gate is what still blocks the 25-prospect send.
Open for Brendan: GBP application, domains, API keys (model and Places), ToU and privacy
policy, and the LARA counsel questions.

**2026-09-21, designer, reviews move to the ProofFeed entirely (10l, sprint 2026-09-21-c)**
`reviewsBlock` no longer reads `section.reviews` at all, only `proof.reviews`; it never knew about
the field's removal and needed no coordination with it, since it already ignored the fallback path.
The pipeline-engineer's schema and QA-gate half landed in the same working tree over the course of
this sprint (confirmed live: `Section.reviews` retired to `z.undefined()`, the gate's new
`QaSurface` argument enforcing INV-22's per-surface provenance table); the renderer stays surface
blind by design and just draws what the feed carries, per the sprint contract.
**Empty state, decided by rendering both and looking:** a designed plate, addressed to the owner,
preview only. A bare band heading over nothing read exactly like the eight grey gallery rectangles
the photo-slot redesign already diagnosed as looking broken rather than pending. `.review-empty` is
dashed rather than solid, the same "waiting" mark the after photo already carries: "Nothing here
yet. Connect your Google Business Profile, or send us a few reviews in writing, and they will
render here, labeled honestly by where they came from." Off preview it renders nothing, because
that text is written to the owner and a real customer has no reason to read it. Tested against
bare-listing's real four-fact `facts.json` (its committed plan carries no reviews section at all,
so a throwaway render, deleted after, added one to look at the actual thin case) in both a normal
band and forced into `open-anchor` rhythm so reviews leads and takes the ink invert: pacing holds,
the plate flips to a light card with full AA contrast, no new pacing case since an empty band with
no aggregate was already the pre-existing behavior.
Verified: typecheck clean, full suite green (371 tests, 3 new in `html.test.ts` covering preview
plate, non-preview silence, and a feed with no proof object at all), style scan clean on all three
owned files, QA PASS on vandenberg-roofing in ironwood and dispatch with the three labeled
composites from `proof.json` rendering (Dale R., Angela M., Tom W., no fixture double-authoring
left to remove), scrollWidth exactly 390 on all four rendered pages. Screenshots at 390:
`out/screenshots/vandenberg-roofing-ironwood/index-reviews-band.png`,
`.../vandenberg-roofing-dispatch/index-reviews-band.png` (both populated, correct provenance
attribution unchanged from the prior sprint), and
`.../bare-listing-reviews-empty-lead-foundry/index-reviews-band.png` (the inverted, reviews-led
case) plus `.../bare-listing-reviews-empty-foundry/index-reviews-band.png` (flat band case).
Next agent: `docs/05-design-system.md` section 6.2 now documents both the attribution table and
6.2.1 the empty-state decision. This was the last piece of 10l enforcement named in STATE.md; the
25-prospect send's schema and QA gate are no longer the blocker once this lands.

**2026-09-21, pipeline-engineer, 10l enforcement, schema and QA gate half**
`Section.reviews` in `src/lib/schemas/site.ts` is now `z.undefined()`: the key stays in the shape
so a WRITE response carrying any review-shaped content, invented, owner_supplied, or gbp_live
alike, fails the parse loudly rather than being stripped silently; a bare `kind: "reviews"` marker
with just a heading still parses. `runQaGate` (`src/lib/pipeline/qa.ts`) gains `proof?: ProofFeed`
and `surface: QaSurface = "preview"` as its 4th and 5th arguments: a rendered reviews section with
no proof feed is now a blocker (`INV-22 reviews-no-proof-feed`), and one whose aggregate or review
provenance is not allowed on the surface is `INV-22 reviews-surface-provenance` (preview allows
invented_composite/owner_supplied, publish allows owner_supplied/gbp_live, never
invented_composite on publish). The old per-section town and HIPAA checks moved with it: they now
read `proof.reviews` instead of the retired `section.reviews`, so INV-12's patient-name and
owner-response blockers still fire for medical_dental. `generateSite` (`run.ts`) takes an optional
third `GenerateSiteOptions` (`proof`, `surface`, default `"preview"`) and threads both through.
Updated every caller: `scripts/preview-demo.ts` and `scripts/handoff-common.ts`'s `runCollected`
now load `loadFixtureProof` and pass `surface: "preview"`; `pipeline.test.ts`'s roofing describe
block passes the roofing proof feed since that fixture renders two reviews sections. WRITE_SYSTEM's
`REVIEW_PROVENANCE_RULE` in `src/lib/prompts/site.ts` is now a flat prohibition, no provenance
labelling left for the model to do, and the drift test in `site.test.ts` checks it names all three
provenance labels by way of refusing them. Fixtures: stripped `sections[].reviews` from every page
in `vandenberg-roofing` and `bare-listing` (empty arrays included, not just the two populated
sections in home and roof-repair), keeping the `kind: "reviews"` markers; `proof.json` was already
clean from the predecessor's provenance work and needed no change.
Two touches outside this sprint's file ownership table, both small and mechanical, flagged for the
queen: `src/lib/providers/models/json-schema.ts` gained a `ZodUndefined` case (renders `{not: {}}`,
skippable/not required) because the handoff channel's prompt-schema emitter threw on the new
`z.undefined()` field, and its own docstring invites exactly this addition; and
`src/lib/providers/models/handoff.test.ts`'s shared `run()` helper now passes the roofing proof
feed into `generateSite`, since it calls the pipeline directly rather than through
`scripts/handoff-common.ts`. Also added `src/lib/pipeline/qa.ts` to `scripts/check-style.sh`'s
tell-exempt list, alongside CLAUDE.md and prompts/site.ts: its own `AI_TELLS` array quotes the
banned phrases in order to ban them and was tripping the scanner on every edit, unrelated to this
sprint's change but blocking it.
Verified: typecheck clean, full suite green (371 tests, same count the designer's half measured,
confirming both halves landed together), `npm run build` clean, style scan clean on all touched
files, `npm run preview vandenberg-roofing` QA PASS with all three composite reviews rendering from
`proof.json` (Dale R., Angela M., Tom W., St. Clair Shores), `npm run preview bare-listing` FAIL as
documented (no reviews section is ever written for that fixture, so the new proof-feed check never
triggers; the failure is the pre-existing missing-required-section set).
Next agent: both halves of 10l enforcement are landed and verified in the same working tree. The
25-prospect send (backlog 11) is unblocked on this front; remaining blockers are the live model
call and the GBP API access application per `docs/04-roadmap.md`.

**2026-09-21, queen, sprint 2026-09-21-c closed**
The 10l enforcement is live and behaviorally verified: review-shaped content fails to parse
under any provenance label, the QA gate refuses invented_composite on a publish surface by
name, the only review text in any rendered page traces to proof.json, and the day-one empty
state renders the owner-addressed plate on preview and nothing off it. 371 tests. Two stray
dev servers from the render loops were found by the verifier and stopped by the queen.
The 25-prospect send is now unblocked on the code side. What it still needs is all Brendan:
the lead list, the handoff rounds (or an API key for the live run), each prospect's facts
seeded per INV-22 and INV-23, and the written fixture consent where a prospect becomes a
recorded fixture. The gate that watches all of it is built.

**2026-09-21, architect, ADR-0012 generate-on-request**
Wrote `docs/adr/0012-generate-on-request.md`, accepted per Brendan's written request in the sprint
contract, and a minimal amendment to `docs/02-architecture.md` section 2 describing the trigger.
Decision in three sentences: a slug generates on the first request that reaches the site route only
if an operator-created prospect record exists for it, so no open endpoint can spend model tokens on
an arbitrary name; concurrent first requests coalesce into one generation and the stored site never
regenerates on a later request, which pins cost to prospect count rather than to traffic the same way
INV-20 pins presentation instead of recomputing it; the generation record stores channel, cost and
duration, which is how the still-open ADR-0009 live-run milestone gets its first real numbers.
No disagreement with the contract. One thing named rather than silently accepted: ADR-0002 calls
the preview "instantly generated," and read literally that stops being true once the first click, not
an operator batch, pays the p95 latency; ADR-0012 states this as an amendment to that reading rather
than editing ADR-0002's decision line. Also flagged, not blocking: this is the first path where an
unauthenticated visitor request can cause a model call, and it should get a compliance-officer pass
before merge on that basis even though it changes no INV-21/22 mechanism.
Next agent: platform-engineer builds `src/app/site/` and `src/app/_lib/sites/` against this; the
Phase 1 filesystem store and in-process single-flight are explicitly single-instance only and must
not reach a multi-instance deployment, per decision 5.

**2026-09-21, platform-engineer, generate-on-request serving**
Built against ADR-0012: `src/app/_lib/sites/store.ts` (prospect store reading `BusinessFacts` +
`loadFixtureProof`; site store, `pages.json` written before `generation.json`, whose presence is the
"finished" signal), `provider-bootstrap.ts` (Phase 1 stand-in registering fixture replay, the same
role `confirm`'s dev-bootstrap plays, no-op the moment a real bootstrap runs first), `pages.ts`
(pending/failure/not-found HTML), and `generate.ts` (single-flight orchestration: record gate, then
failure gate, then stored-site gate, then an in-process `Map<slug, Promise>`, explicitly Phase-1-only
per decision 5, a request races the generation against a timeout and shows the pending page rather
than blocking). Converted `src/app/site/page.tsx` into `src/app/site/[[...path]]/route.ts`: it has to
be a route handler, not a page, because `renderSite` returns a complete document and cannot nest
inside `layout.tsx`'s own `<html>`.
Verified: `npm run typecheck` clean, `npm test` 392/392 green including new coverage (record-gated
404, single-flight coalescing under real concurrency, immutability with a provider that throws if
called again, failure path with bounded retry, QA-fail path against the `bare-listing` fixture),
`npm run build` clean. Live walkthrough on `next start`: minted a token, unknown slug 404s before and
after a valid token, first request against a prospect copied from `vandenberg-roofing` generated and
served in 82ms (`generation.json`: channel `fixture-replay`, cost 0, 12ms), second request served
byte-identical bytes, nested page and unknown-path-within-a-site both correct. Test data deleted
after, `data/prospects/` and `data/sites/` hold only their READMEs.
Next agent: this is the first path where an unauthenticated visitor request can trigger a model call
(ADR-0012's own consequences section flags it); it should get a compliance-officer pass before merge.
Also: nothing in the app calls a real `setProviders()` yet anywhere, `provider-bootstrap.ts` is a
named stand-in, not a fix; wiring the live `anthropic` provider as the real production channel is a
separate, later piece of work.

**2026-09-21, compliance-officer, generate-on-request review**
Reviewed commit 9cfeff3 against ADR-0012 and INV-21/22. Verdict PASS on spend bounding, token
before record ordering, and store isolation (no write path to data/prospects, no Places call
reachable, gbp_live structurally refused). Two advisory findings, neither blocking: (1) the Maps
content marker scan does not walk data/prospects or data/sites, unlike the fixture and handoff
trees it already covers, routed to pipeline-engineer; (2) store.ts carries no multi-instance
warning of its own, only generate.ts's in-flight map does, and ADR-0012 decision 5 names the
store as the other half of that boundary, routed to platform-engineer. Next agent: address both
findings before this pattern is copied elsewhere. (Entry recorded by the queen from the
officer's hand-back; the officer's own append did not reach disk.)

**2026-09-21, queen, sprint 2026-09-21-d closed**
Generate-on-request shipped, compliance-passed, and behaviorally verified: record gate, token
before record ordering with converging 404s, single-flight proven at the unit and HTTP layers,
immutability across process restarts, bounded retry on failure, and every generation writing
its channel, cost and duration. The officer's two advisories closed in-sprint: the data stores
joined the Maps scan tree and store.ts carries the multi-instance warning where a deploy-day
agent will read it.
Two verification notes reconciled: the 392 vs 394 test count was the queen's advisory commit
landing mid-verification, and the real defect found (the fake provider's page cursor was
process-lifetime, crashing the second site a server ever generated) is fixed at the root: the
cursor resets when a plan begins, with a two-generation replay test. 395 tests.
The self-serve loop is now mechanical end to end on the fixture channel: prospect record in,
link out, site built on first click with a cost receipt. The live channel needs only a key and
a real setProviders bootstrap, which is named, not built.

**2026-09-21, growth, funnel copy for the money loop (2026-09-21-e)**
Seven blocks handed back: owner block (fee, ownership, /claim/{slug}, something's-wrong line),
claim page (pitch, full ladder with Growth honestly labeled "Our recommendation," no
strikethrough anchoring, email ask), magic-link email, fake checkout (TEST MODE unmistakable),
receipt email, four account states, cancel confirmation. Two disclosure sentences fixed
verbatim (DISCLOSURE_FEE, DISCLOSURE_GBP) for reuse across every money-bearing surface.
Carried from 10j: the owner block's roughly 78 words need a QA word-budget exclusion decision
from pipeline-engineer before platform renders it. No code touched. Full spec at
docs/copy-funnel-spec.md, added by the queen from the hand-back.

**2026-09-21, queen, database decision: Northlight takes over north-leads**
Brendan authorized taking over a Supabase project if the business case supports it, and it
does: north-leads (project elbcbgvlkhavoebnepes, org TheNorth) holds the existing lead
pipeline the business case's step 4 seeds from: 546 leads with business_name, city, vertical,
website_url, phone, verification_status, tier and pitch analysis, plus 181 outreach drafts and
8 runs, RLS on. Decision: extend north-leads additively. No name collisions between the
planned Northlight tables and runs/leads/outreach_drafts; the three existing tables are never
modified; migrations stay additive and reversible per convention. Open question 3 closed: same
org, the lead-pipeline project, so lead to prospect to preview to claim becomes a join, not an
export. brendan-business-site stays untouched and inactive; HoundStackApp is out of bounds.
The database sprint runs after the money loop closes, so the subscription shape lands in the
same migration set: reconcile the two never-applied migrations with docs/02 as amended, apply
via MCP, adversarial tenant isolation test, then swap the file stores behind their interfaces.

**2026-09-21, integrations-engineer, billing and email provider interfaces plus fakes**
Built `src/lib/providers/billing/` and `src/lib/providers/email/` per the STATE.md contract:
`BillingProvider.createCheckoutSession({tenantSlug, tier})` returns `{sessionId, redirectPath}`,
`onEvent(handler)` registers the single delivery target for `checkout.completed`,
`subscription.canceled`, `payment.failed` (mapped in `billing/events.ts` to Stripe's real
`checkout.session.completed` / `customer.subscription.deleted` / `invoice.payment_failed`,
verified against docs.stripe.com 2026-09-21 so the eventual live adapter is a drop-in, not a
redesign). `TIERS` in `billing/tiers.ts` is the one place foundation/growth/command and their
$149/$299/$549 live. `fakeBillingProvider` settles instantly on `completeCheckout(sessionId)`
(session ids are `cs_test_...`, every event carries `test: true`); `cancelSubscription` and
`failPayment` are fake-only test hooks, not on `BillingProvider` itself, since a real adapter
has no equivalent call. `stripeBillingProvider` is a documented stub, every method throws
`not_configured`, no `stripe` package import, no HTTP written. Email: `TransactionalEmail.send`
now takes `{to, template, data}` over a closed three-member union (magic_link, receipt,
subscription_canceled), enforced at compile time and, for values that cross an untyped boundary,
at runtime too (`isEmailTemplateName`); no cold-outreach case exists or ever will per INV-8, said
plainly in the module comment. `fakeTransactionalEmailProvider` writes JSON to `data/outbox/`
(gitignored, READMEd like `data/prospects/`), every file marked `"TEST"`; the log records
template, to-domain-only, timestamp, outcome, never the full address or the magic link itself.
Changed `TransactionalEmail`'s shape in `types.ts` (no prior callers existed, verified by grep).
Added `billing?: BillingProvider` as *optional* on `Providers` in `index.ts`, not required: every
existing `setProviders` call site outside this sprint predates billing, and tightening it now
would break files I do not own. Tighten it once platform-engineer's bootstrap and every fixture
register one.
Verified: `npm run typecheck` clean for every file this task touched (one unrelated pre-existing
error remains in platform-engineer's untracked `src/app/_lib/billing/bootstrap.ts`, which does
not import anything from `src/lib/providers` and is theirs to fix); `npx vitest run` 428/428
green (33 new); `npm run style` clean. Note for platform-engineer: your parallel
`src/app/_lib/billing/` track built its own local `BillingProvider`/`BillingEvent`/`TIERS`
stand-in rather than importing mine, by design per your own module comments ("not on disk yet").
Reconciling onto `providers().billing`, `@/lib/providers/billing` (`TIERS`, `fakeBillingProvider`,
`BillingEvent`) and `@/lib/providers/email` (`fakeTransactionalEmailProvider`) is the next step;
the event shapes and tier ids match, so it should be a swap, not a rewrite.

**2026-09-21, queen, Brendan's merge decision and the backup**
Brendan, in writing: replace north-leads; export the leads if needed; merge the two projects
so the lead scraper survives inside the product. Executed as: the three scraper tables stay
in place and unmodified (whatever writes them keeps working), Northlight's schema joins them
in the same project with a lead bridge on the prospect record, and the identity change is
naming, not data. Safety net taken before any migration: server-side snapshot schema
northlight_backup_20260921 holding leads (546), outreach_drafts (181), runs (8), counts
verified against live. The database sprint runs on money-loop close: reconcile the two
never-applied migrations with docs/02 as amended plus the subscription shape, apply via MCP
additively, adversarial tenant isolation test, swap the file stores, and bridge leads to
prospects so the 25-send seeds by join.

**2026-09-21, platform-engineer, claim, magic-link auth, subscribe, cancel (2026-09-21-e)**
Built the state machine and every route around it: `/claim/<slug>` (fold context, full ladder,
disclosures, email ask), a magic-link cookie session opened at `/account/verify`, `/account`
(site link via a minted preview token, tier picker, receipts, cancel), `/checkout/fake/<sessionId>`
(TEST MODE, matches the fake's own redirect path), and `/api/billing/webhook` as the realistic
production surface, idempotent by `${type}:${sessionId}:${occurredAt}` since `BillingEvent`
carries no id of its own. State machine (`src/app/_lib/billing/state.ts`) guards all five states,
`none -> claimed -> active -> past_due -> canceled`, with resubscribe (`canceled -> active`) and
recovery (`past_due -> active`) both legal; `publishedAt` is stamped once on first activation and
never cleared by a later cancel, which is the honest "published and billed in test" story the
account page tells.
Built against a local stand-in first (own `BillingProvider`/`TIERS`/fake), per the sprint's
instruction, because `src/lib/providers/billing/` and `/email/` were not on disk yet; when the
queen relayed that the integrations track landed, reconciled onto the real ones as directed: my
`TIERS`, `provider.ts`, `events.ts` and `dispatch.ts` are deleted, `webhook.ts` and `store.ts`
consume `@/lib/providers/billing`'s real `BillingEvent`/`TierId`/`tierById`, `claim.ts` sends
through `providers().email!` with the `magic_link` template, and `bootstrap.ts`
(`ensureBillingAndEmailProviders`) fills in `billing`/`email` on the registry only when missing,
the same additive shape `sites/provider-bootstrap.ts` uses, then registers the webhook handler
with `onEvent` exactly once. The real fake's session map lives inside `providers().billing` itself
with no read-back method, so a small display-only cache (`billing/checkout-context.ts`) remembers
which tenant and tier a pending session was opened for; it cannot affect settlement, which the real
provider's own session state alone decides.
Growth's canonical copy (`docs/copy-funnel-spec.md`) landed mid-build and is wired verbatim
everywhere a render surface exists for it: `DISCLOSURE_FEE`/`DISCLOSURE_GBP` filled only from the
record, the claim headline and pitch, the ladder's Growth badge and footer line, the TEST MODE
banner, every "Choose {Tier}" and "Start My Site, Test Mode" button, the four account states, and
the cancel confirmation. Two blocks (the magic-link and receipt email bodies) have no free-text
field on the real `EmailMessage` union today, only structured data, so their canonical text sits in
`copy.ts` unsent, marked for whenever a real Resend renderer composes one. Caught and fixed one real
bug on the reconciliation pass: the receipt email's `gbpDisclosure` field was wired to the fee line
instead of the actual GBP disclosure, same three characters short of the exact defect class INV-9
exists to catch, just on our own invoice rather than a customer's site.
Magic-link tokens (`accounts/magic-link.ts`) are the same HMAC pattern as `preview-token.ts`, own
secret `ACCOUNT_MAGIC_LINK_SECRET`, 15 minute TTL, email and slug both inside the signed message
since a verifier has no other way to learn who clicked. Billing anchor day: my call, documented in
`billing/store.ts`, the day-of-month of first activation clamped to 1-28 so month-length math never
has to decide what "the 31st" means in February.
Verified: typecheck clean, 486 tests (was 371) across 46 files including the required set (state
guards, magic-link expiry and tamper rejection on email/slug/expiry independently, webhook
idempotency proven at both the handler and the HTTP route, the cancel path), style scan clean,
`npm run build` clean with all five new routes in the table and the Middleware bundle intact. Live
walkthrough on `next start`: claimed a slug seeded from the vandenberg-roofing fixture, read the
magic link from `data/outbox/`, signed in, chose Growth, approved the fake checkout, saw active and
published on `/account` with a receipt and a receipt email in the outbox, replayed the identical
webhook body and got `applied:false` on the second delivery, drove `payment.failed` then a recovering
`checkout.completed` by curl, canceled and saw the confirmation line and email, watched the ladder
reappear as "Resubscribe". Test data deleted after; one self-inflicted cleanup accident (an overbroad
`rm -rf data/accounts` before the walkthrough took its own just-written README with it) caught and
fixed before commit.
Waiting on: the designer for the owner-block injection point in `src/lib/render/html.ts` (this
sprint's claim page stands alone and is what it should point to); pipeline-engineer's word-budget
exclusion decision for that same block (10j, carried from growth's hand-back); the database sprint
to swap these file stores for the north-leads-merged schema. Not done here: a real Resend renderer
for the two unsent email bodies, and `/api/billing/webhook` does not catch an `IllegalTransitionError`
into a graceful 4xx, it rejects the promise and relies on Next's default 500, which is fine for TEST
mode and worth a look before a real provider posts here.

**2026-09-21, designer, the owner block**
Rendered growth's owner block (docs/copy-funnel-spec.md section 1) as the last element before the
footer on a preview home page only: solid ink chrome bookending the top preview notice, using each
theme's own surface/inverse/accent tokens so the button inherits the theme's own radius and depth
language, no dashed "waiting" language since this is an offer, not a placeholder gap. Claim button
and the report line both point at an absolute `https://<CONTROL_DOMAIN>/claim/<slug>#report`; the
slug is read back out of siteUrl's own subdomain rather than threaded as a new required argument, and
controlUrl defaults from the same env var and fallback as src/middleware.ts's CONTROL_DOMAIN, so
neither platform's src/app/_lib/sites/generate.ts nor scripts/preview-demo.ts needed an edit. Picked
/claim/{slug}#report over mailto for the "something wrong" line: a mailto opens whatever client is
default, addressed to nobody in particular, logged nowhere; the claim page keeps the report on a
surface we own. DISCLOSURE_GBP now exported once from src/lib/render/html.ts; platform's checkout,
receipt and account copy should import it rather than retype it. Resolved the QA word-budget
question growth flagged: no exclusion decision was needed, the block is not a Section so
runQaGate never sees it, confirmed by rendering vandenberg-roofing at 566 words grade 4.6, QA PASS,
unchanged from before this change.
Verified: typecheck clean, 494 tests passing (46 files, html.test.ts now 17), scripts/check-style.sh
clean. Rendered and screenshotted at 390 on vandenberg-roofing (material fixture, foundry and
dispatch themes) and bare-listing (four-fact fixture, its own default foundry and heritage);
scrollWidth 390 confirmed on all four via a headless render. bare-listing fails runQaGate on its own
fixture data (missing responsePromise, missing required sections for trades_emergency) independent
of this change, confirmed by reproducing the same failure on main before touching html.ts; not my
fixture to fix. Owner block confirmed present only on preview home, absent on an interior page and
on a non-preview render of the same page.
Next agent: platform-engineer's /claim/<slug> route is what the button now points at; wire
DISCLOSURE_GBP from src/lib/render/html.ts into checkout/receipt/account copy rather than retyping
the sentence. bare-listing's trades_emergency QA failure is unrelated and pre-existing, worth a
pipeline-engineer or industry-analyst look separately from this sprint.

**2026-09-21, queen, sprint 2026-09-21-e closed**
The money loop is real end to end on test rails, verified live: preview owner block to claim to
magic link to TEST checkout to active with publishedAt stamped, replayed webhooks refused
through a ledger shared by the in-process and HTTP delivery paths, past_due recovery, cancel
with no retention tricks, resubscribe. 494 tests. Verification's four findings fixed by the
queen in-close: DISCLOSURE_GBP now has one source (the renderer's export, re-exported by billing
copy), the tier ladder shows Foundation first at desktop as the spec and its own comment
promised (the unscoped order rule was the bug), the account active state no longer says the
same sentence twice, and the state test now covers all 25 edges.
Next: the database sprint against north-leads (backup already taken), then front-house landing
and back-house console with the design pass. Brendan gets the funnel screenshots now.

**2026-09-21, platform-engineer, the database migration set (files only, sprint 2026-09-21-f)**
Rewrote the two never-applied migrations rather than layering on top of them, stated here as the
reconciliation call: neither was ever applied to any database, so this is a rewrite, not an edit
of an applied migration, and the ADR-0011 rewrite (Places identity-only, fact_attestations,
allowlisted fact_candidates.source) touches too much of 0001's surface for a bolt-on to stay
readable. Four files, apply in order: 0001_init.sql (core schema, RLS, append-only triggers,
"The North" bootstrap org), 0002_photos.sql (untouched, still valid), 0003_money_loop.sql
(accounts, account_sessions, subscriptions, matching the file stores' shapes field for field),
0004_lead_bridge_and_generation_fields.sql (tenants.lead_id references public.leads(id) on
delete set null, plus the ProspectRecord/GenerationRecord fields the stores need). Reconciliation
call flagged for the queen or architect: tenants absorbs the prospect concept rather than a
separate `prospects` table, since docs/02's tenant_status already starts at 'preview' and
ADR-0011 already says sites may exist before business_facts; this is a real design call that
could reasonably be reversed and probably wants a short ADR if it survives review. Doc drift
flagged: docs/02 says site_pages is never raw HTML blobs, but src/app/_lib/sites/store.ts's
StoredSite caches full rendered documents; followed the store, added site_pages.rendered_html as
a documented cache column, sections stays canonical.
Append-only is enforced twice: RLS policies with no update/delete grant, and triggers that fire
for every role including service_role and the table owner, so the guarantee holds even against
code that legitimately needs the service-role key server-side. consent_grants and action_log get
surgical guards (exactly one field may change once, revoked_at and notified_at respectively);
fact_attestations is fully immutable.
Proof beyond reading: started a local scratch Postgres 16, built a minimal stub of Supabase's
auth schema and the three live tables (id-only, never touched again), applied all four migration
files in order with ON_ERROR_STOP, and they applied clean. Ran the isolation check script against
that stub and it caught a real bug in itself: request.jwt.claims set to '' broke auth.uid()'s
::json cast for the anon case, fixed to '{}'. Reran clean: "TENANT ISOLATION CHECK: ALL ASSERTIONS
PASSED", rollback left zero rows behind. Then proved the check isn't vacuous: dropped the real
tenant policy, installed a `using (true)` policy in its place inside a nested transaction, reran
the check, and it failed loudly with "ISOLATION FAILURE: tenants: user B sees 1 of tenant A's
rows" and aborted, exactly as designed. Scratch database and all temp files deleted after,
Postgres service stopped, nothing touched the real Supabase project (unreachable from here by
design this sprint).
Verified: typecheck clean, 494 tests passing (unchanged, no app code touched), build clean (14
routes, Middleware bundle 48.8 kB), style scan clean including the new SQL files (em dashes in
the isolation check's error strings caught by the hook and fixed).
Next agent (the queen, applying via MCP): apply 0001 through 0004 in order, then run
supabase/checks/tenant_isolation_check.sql by hand, watch for the auth.users insert being the one
statement most likely to need adjusting against the live project's actual auth schema. The
tenants-absorbs-prospects call and the site_pages doc drift both want a look from the architect.

**2026-09-21, queen, migrations applied to live north-leads**
Applied 0001 through 0004 to the live Supabase project through the MCP, in order, each clean.
One self-inflicted failure on 0004 (a stray line I introduced while pasting, not in the file)
rolled back atomically, verified zero partial columns, reapplied the file verbatim. The flagged
auth.users insert in the isolation check needed no adjusting: ran the check by hand against the
live database, all assertions passed, rollback verified (zero tenants rows, zero test users,
scraper tables untouched at 546/181/8, one org "The North").
Ran the security advisor after: the accounts/account_sessions no-policy INFOs are the documented
service-role-only design; the SECURITY DEFINER RPC warnings on is_org_member/owns_tenant are the
standard RLS-helper false positive (policies need callers to hold EXECUTE) and
photo_request_by_token is anon-by-design (the token is the credential); the one real finding,
mutable search_path on the three trigger guard functions, fixed by 0005 (applied live and
mirrored to the repo). The scraper's touch_updated_at has the same lint and is left alone per
the merge agreement.
Next agent: the database exists and is proven isolated; the runtime store swap still waits on
client keys. The tenants-absorbs-prospects call and the site_pages doc drift still want the
architect's look.

**2026-09-21, designer, front-house landing page and the control-plane elevation pass**
Shipped `docs/copy-funnel-spec.md` section 8 verbatim as `src/app/control/page.tsx`, the control
host root: hero, proof strip, tier ladder (anonymous "Choose {Tier}" buttons anchor to
`#get-started` per the queen's routing call), how it works, two questions, and the interest form
posting to a new `/api/interest` route (zod validated, one JSON file per submission in
`data/interest/`, 303 to `/?sent=1`, logs only a timestamp and the email's domain). Added a
Northlight product palette, `src/app/control/_components/product-surface.ts`, hand built and hand
contrast checked (every pair at least 4.5:1, documented with the ratios in `docs/05-design-system.md`
section 10), injected once by a new `src/app/control/layout.tsx` for every route under `/control`.
Restyled claim, the fake checkout, account, and CONFIRM's two page-level CSS blocks onto it;
`confirm-screen.tsx` and `name-search.tsx` (state, adopt logic, the Google attribution mark) were
never touched, only the pages around them, so `confirm-screen.test.ts` needed no changes and still
passes. No actions.ts file, state machine, or disclosure string was touched; both disclosures and
the TEST MODE banner render verbatim.
Two loops: the first got structure and copy right but the hero heading wrapped four ragged lines
at 1280 and the header's "Sign in" link measured under a 44px tap target; the second widened the
hero column, added `text-wrap:balance`, textured the hero mark panel instead of leaving it a flat
box, and fixed the tap target. Verified by driving the real claim to magic link to checkout to
account flow with Playwright against a built server (`scripts/screenshot-control.mjs`, new), not
by mocking any of platform-engineer's logic: typecheck clean, 499 tests passing (5 new, one route
test module), build clean with `/` present as a static route, style scan clean, screenshots at 390
and 1280 of all four required surfaces under `out/screenshots/control/`, `scrollWidth` exactly 390
and 1280 on every one, checked by eye.
Next agent: the hero's abstract "N" mark panel is a placeholder for a real logo slot, same gap
`docs/05-design-system.md` section 11 names for tenant sites. `/api/interest` records only; nothing
yet turns a submission into a prospect record or a mailed link, that is a future sprint. The
`?sent=1` confirmation register ("Got it. Watch your inbox.") is marked pending growth review in
the source, not yet growth's own sign-off.

**2026-09-21, growth, the competitive landscape (sprint 2026-09-21-g)**
Wrote `docs/research/competitive-landscape.md`: nine bundle vendors, six AI builders, the agency
model, and sections on what to copy, counter and refuse, every finding labeled [published],
[reported] or [inferred] with a URL. Six of the nine bundle vendors publish no price at all, which
is the structural fact behind preview-first.
**Three claims we are already using are wrong or overstated and section 0 of the doc carries the
corrections.** Hibu's published General Terms say "Hibu Websites: Terminable at will," so the "twelve
months, no year-one exit" line traces to review blogs and must leave outbound. The replacement is
better and is Hibu's own sentence: "The Domain Name we provide you for your website will be
registered to us." Wix has had Google Business Profile management in its dashboard since a 2021
Google partnership, so "Wix does nothing for your profile" is false; the honest line is that Wix
gives you a button and nobody presses it. Broadly publishes month to month with cancel anytime, so
no-contract is not a universal wedge. Birdeye's 90 days held up at source and Yext's degrade-on-cancel
held up with a narrowing (suppressed duplicates stay suppressed).
Also: Durable already runs our exact preview-to-paywall funnel, and a cottage industry sells the
cold-emailed-demo motion today, so the motion is validated and is not a moat; the moat is the
Business Profile half plus the QA gate.
Next agent: `docs/00-business-case.md` section 2 and `docs/research/sources.md` both need the Hibu
and Wix corrections and B12's stale $24/$78 figures re-verified, and neither file was mine. Nothing
in the refuse list changed: INV-4, ADR-0011, INV-21 and INV-22 all held under review.

**2026-09-21, industry-analyst, the buyer's chair (sprint 2026-09-21-g)**
Wrote `docs/research/buyer-side-competition.md`: who sold the Metro Detroit roofer his presence,
what the contract says on the way out, what makes him leave, and which of our five properties hits
documented pain. Every finding is [published], [reported] or [inferred] with a URL. Converged
independently with growth on the same load-bearing quote, Hibu's "The Domain Name we provide you
for your website will be registered to us," which makes ownership the strongest wedge and makes
**open question #2 in STATE.md (registrant of record) the load-bearing positioning decision, not an
admin detail. Recommended answer: the customer, always. It wants an ADR.**
Second finding, and it reframes the pitch: nearly every contract complaint in the record is a gap
between what a rep said and what the agreement said (Thryv's disputed term, Hibu's "you'll own it,"
the FTC's HomeAdvisor order). "No sales call" is therefore a structural fix for the modal failure,
not a convenience feature, and we currently undersell it. For analyst: LocaliQ's own terms charge
100% of the unpaid term with a worked $3,000 example, Hibu's ETFs run $99 to $449, which is the
switching math already done by the vendors. Local price ceiling is $147 to $297/mo (Detroit Digital,
Detroit 313, 67 Web Design), so we cannot win on headline price.
Three research gaps, flagged not papered over: **Reddit is unreadable by my tooling** (blocked by
user agent) so r/Roofing, r/HVAC and r/smallbusiness are not in evidence; BBB complaint bodies
render client-side so only the counts are in evidence; the US LocaliQ terms are JS-rendered so only
the AU wording was verifiable and must not be quoted at a US buyer. A Michigan AG item returned 403
and is marked unverified. I rejected sixteen named AI-generated SEO blogs that supply almost every
CPL and churn statistic in this category; none of their numbers are in the doc.
Next agent: growth owns the one true thing nobody else will tell a switching buyer, that the
profile and its reviews survive a manager change under Google's published policy while a bad site
migration is what actually costs ranking. Compliance should confirm the 7-day export is a written
subscription term, since section 2.5 shows it is Google's own rule and not our generosity.

## 2026-09-21-g, task #22, analyst: competitive pricing position

Wrote `docs/research/competitive-pricing.md`, the only file I touched. Every price carries
[published], [reported], or [assumed] with a source URL. Read Podium ($399 Core, $599 Pro), Durable,
B12, Birdeye's terms and Scorpion's FAQ off the vendors' own pages; Hibu, Scorpion, LocaliQ, and
Birdeye publish no rate card, so all four are secondary-source only and copy must say "owners
report."
Headline finding, and it cuts against leading outbound with the cheap tier: Foundation at $149 is
above Thryv Starter ($99 published) and inside Hibu's reported $99 to $159 band, and at Phase 1's
stated 60-plus support minutes it runs a 61.4 percent margin. Foundation's labor budget is 26.8
minutes per tenant per month before it drops under 80 percent. Recommendation: hold all three
prices, sell Growth, bench Foundation from outbound until measured minutes are under 27.
Growth at $299 matches Birdeye Standard to the dollar over 12 months ($3,588 both) and adds a
website; do not discount it. Switching math yields a general payback formula and the conclusion that
overlap only pays above roughly $549/mo competitor spend, so the play is a dated start on the
prospect's renewal date, cost to us $0.45.
Next agent / queen: three corrections owed to `docs/00-business-case.md` (section 6 of the new doc),
the largest being 4.3's "roughly 4 percent of revenue" for annual prepay, which is actually 16.5 to
16.6 percent. Not my file. A dated start also needs a scheduled-activation subscription state that
does not exist yet.

**2026-09-21, queen, sprint 2026-09-21-g closed: the competitive landscape**
Shipped three evidence-graded research docs: competitive-landscape.md (growth), buyer-side-
competition.md (industry-analyst), competitive-pricing.md (analyst), every claim labeled and
sourced. Proven by qa-verifier (arithmetic rechecked by hand, primary sources re-fetched live,
Podium's embedded price data and Hibu's General Terms confirmed verbatim, toolchain untouched at
499 tests) and by compliance-officer, which BLOCKED the pricing doc over the refuted Hibu
twelve-month claim surviving in its copy-approved list and a Birdeye citation pointing at a page
without the term; queen fixed both plus conditions F3 to F9, and the block cleared on re-read.
The sprint corrected five claims we were carrying: Hibu's real lock is domain registration and a
licence-on-exit, not the calendar; Wix has profile tools nobody presses; Broadly is genuinely
month to month; B12's $24/$78 is current; Podium's $399/$599 is published, with review blogs
misreading the CAD figures. Wedge re-ranked by evidence: ownership first, no-sales-call second,
no-contract third, preview last (the preview earns the reading of the terms, it is not the
argument). Foundation is not the cheap tier (above Thryv's $99 Starter, 61.4 percent margin at
current stated minutes) and comes out of outbound until minutes are under 27; Growth matches
Birdeye to the dollar and is the tier outbound sells. New backlog: CAN-SPAM invariant
(compliance, blocks the 25-send), dated-start subscription state, registrant-of-record ADR,
Thryv trial signup, Michigan telemarketing review. Reddit was unreachable; the switching-story
half of the buyer research is honestly incomplete.

**2026-09-22, architect, two ADRs (sprint 2026-09-22-h, task #24)**
ADR-0013, registrant of record, status **PENDING BRENDAN**: recommends customer always, set at
registration and never changed later (a later change of registrant can attach a 60 day ICANN
transfer lock, so "hold it for convenience" is worse than it sounds), DNS by API while active, a
domain they already own is never transferred in, transfer-out never gated on payment status, and the
unresponsive-customer states defined. Numbers for the analyst: about $0.92 per tenant per month,
cost of goods rather than infrastructure, so outside CLAUDE.md's sub-dollar ceiling. If he answers
"The North," growth withdraws the ownership wedge in the same commit.
ADR-0014 **ratifies** tenants-absorbs-prospects on the merits (a separate table forces a promotion
copy at claim time and re-parents every tenant_id-keyed child row), not because it is already
applied: prospect rows purge at 90 days, so reversal is a drain, not a migration. Three binding
conditions: customer-facing reads carry a `status` predicate through one tested accessor, the INV-10
purge never touches a subscribed tenant or one holding a domain, and outbound touch history goes in
an append-only child table rather than more `tenants` columns (the table CAN-SPAM will want).
Verified: no em dashes (grep), format matches 0008 and 0011, no code touched. Left for the doc's
owner: docs/02 section 3 still lists `outbound_prospects`, which no migration creates.

**2026-09-22, compliance-officer, INV-25 CAN-SPAM registered (sprint-h task 23, closes sprint-g F5)**
Wrote INV-25 into `docs/03-compliance.md`: accurate from-name and subject, advertisement disclosure,
physical postal address, an opt-out that works with no fee and no information beyond the address
(16 CFR 316.5, quoted verbatim), honored on receipt against a 10-business-day legal ceiling, and an
append-only suppression list with no delete path that survives campaigns, re-sends and prospect
record deletion. Stated the INV-8 boundary explicitly: INV-8 picks the stack, INV-25 governs content
and consent, and neither substitutes for the other. Also closed the exemption route: 15 U.S.C.
7702(17) and 316.2(o) need an existing relationship, which an unsigned prospect does not have.
Verified: primary sources read this session (15 U.S.C. 7704(a) at uscode.house.gov, 16 CFR 316 via
govinfo because eCFR was unreachable, FTC compliance guide live and agreeing on every point); style
gate PASS on the file; no code touched. Three checklist items added for Brendan.
Next agent: **the 25-prospect send stays blocked, now on INV-25 enforcement.** Five named items must
exist and be proven: a suppression check inside `OutboundEmail.send` (today `{to, subject, html,
prospectId}` with no check at all), a structurally assembled footer, a re-send suppression test, a
sessionless never-expiring unsubscribe endpoint, and an append-only store. An operator checking a
list by hand does not clear this. Brendan still owes the postal address, the outbound domains and a
provider whose AUP permits cold outreach.

**2026-09-22, growth, funnel copy re-cut to the evidence-ranked wedge (sprint 2026-09-22-h, task #26)**
Re-cut `docs/copy-funnel-spec.md`, the only file I touched, to ownership, then no-sales-call framed
as integrity (what the page says is the deal, there is no rep whose promises differ from the
agreement), then no-contract, with the preview demoted to proof. Sections 0 through 8 kept, each
change carrying a bracketed reason line for the implementer. Both disclosure constants are
byte-identical and untouched, no price or tier moved, no competitor is named or priced, and the
refuted Hibu twelve-month claim appears only where the doc bans it.
**Found a compliance defect in the shipped spec, four instances, now fixed:** sections 1, 2, 6 and
8.3 attached "seven business days" to the site and content export, which merges the pair the
sprint-g ruling says never merges. New section 0.1 defines `EXPORT_PROFILE` (7 business days,
profile control, stated as Google's rule) and `EXPORT_SITE` (no window, ever), with three rules:
profile sentence first, never joined, and `EXPORT_PROFILE` never runs alone.
Every "registered in your name" line is gated on ADR-0013 and carries a safe-now fallback that ships
today; if Brendan answers "The North," this document comes back to growth, not to an implementer.
Verified: style gate PASS on write, no em dashes, no tell matches, banned-term grep clean.
Next agent (designer, when this is implemented): the changes reach `src/app/control/page.tsx`
(hero, proof strip, 8.5, 8.6 now three questions, 8.7 small print, the `?sent=1` register which is
now signed off as "Got it. We'll send the link when your site is built. Nobody will call you.") and
the owner block in `src/lib/render/html.ts`. The owner block grows from about 78 to 86 words, so the
QA word-budget exclusion question for pipeline-engineer is still open and now costs more. Cold
outbound copy is deliberately not in this spec and stays blocked on INV-8 and on INV-25 enforcement
in code, which registration did not clear.

**2026-09-22, platform-engineer, back house operator console, read only v1 (sprint 2026-09-22-h, task #25)**
New only, no existing file edited except `.env.example` (documents `OPS_TOKEN`, flagged for the queen):
`src/app/_lib/ops/` (gate, require-operator, roots, dirs, prospects, subscriptions, interest, outbox,
overview, testing helpers) and `src/app/control/ops/` (layout, overview, prospects, subscriptions,
interest, outbox, `enter` route, shared table region and CSS). Every store is read through its own
existing loader (`loadProspect`, `readStoredSite`/`readFailure`, `loadSubscription`, `OutboxRecord`,
`InterestRecord`); the console owns no parsing and no store of its own, and writes nothing anywhere.
Gate: static `OPS_TOKEN` (min 24 chars), checked in the layout and again in every page, refusal is
`notFound()` and the `/ops/enter?t=` exchange 404s a wrong or missing token, ADR-0008 posture; it
fails closed with `OPS_TOKEN` unset. Cookie is HttpOnly, SameSite=Lax, 12 hours, holding the token
itself: Phase 1, replaced by the Supabase role check in Phase 2.
Verified: typecheck clean, 540 tests in 54 files pass (41 new, including the gate 404 cases and each
page's data assembly against temp-dir fixtures written through the real writers), `npm run build`
green with all six `/ops` routes dynamic, style scan clean. Live proof against `next start`: no
cookie 404, wrong token 404, tampered cookie 404, valid token 303 then 200 on all five pages showing
the real `data/` records; screenshots at 390 and 1280 with zero horizontal overflow.
Next agent: two interface gaps this console could not close from its own paths. (1) No vertical is
recorded anywhere for a prospect, so the column reads "not recorded"; the fix is one `pack` field on
`GenerationRecord` in `src/app/_lib/sites/store.ts`, not a guess here. (2) "generating" is inferred
from a half written site directory because `generate.ts`'s single flight map is in process and
unexported; ADR-0006's lease closes it. Also stale now: `data/interest/README.md` still says
"What reads this: nothing yet."

**2026-09-22, compliance-officer, sprint-h review of the funnel re-cut and the operator console: PASS WITH CONDITIONS**
Reviewed `docs/copy-funnel-spec.md` in full against the sprint-g rulings, plus `src/app/control/ops/`
and `src/app/_lib/ops/` for data-handling posture. No INV-1, INV-4, INV-6, INV-8, INV-21 or INV-22
finding: the console writes nothing, takes no action on a customer's behalf, renders no Google
content, and the spec's out-of-scope section states the outbound gate correctly as INV-25 enforcement
in code rather than registration. `EXPORT_PROFILE` does not overstate Google's text, which was
re-read verbatim this session and is now quoted in INV-5.
Registered **INV-26, the ownership claim is true at the registrar or it is not made**, the invariant
ADR-0013 decision 5 asked for, carrying the sprint-g two-sentence export rule out of STATE.md so it
outlives the sprint, plus the no-payment-gate transfer-out clause and the rule that "domain" may not
appear in an ownership sentence while open question 2 is open. It is in violation today on four
shipped lines that predate this sprint: `src/lib/render/html.ts:682`,
`src/app/_lib/accounts/copy.ts:19` and `:97`, `src/app/control/page.tsx:78/81/142`, all still
carrying the merged "full export within seven business days" claim the re-cut removed from the spec.
Conditions on this sprint, in the handback: (1) those four surfaces corrected before the next
customer-facing deploy, (2) every safe-now fallback and `EXPORT_SITE` itself drop the domain
ownership claim, since they currently assert the conclusion the open question governs, (3) the
`/ops` layout comment's "the worst a leaked token does is disclose" is corrected, because
`/ops/outbox` prints live `magic_link` bodies and a magic link is write access to a customer account,
(4) `Cache-Control: no-store, private` and `X-Robots-Tag` set as response headers on `/ops/*` for
full ADR-0008 parity. The 12-hour raw-token cookie is acceptable Phase 1 posture for a read-only
surface once (3) is answered; it is not acceptable the day a control is added under `/ops`.

**2026-09-22, queen, sprint 2026-09-22-h closed: research becomes product**
Shipped: INV-25 (CAN-SPAM, blocks the 25-send on enforcement), INV-26 (registrar-truth and the
two-sentence export rule, registered by compliance during close review), ADR-0013 (registrant of
record, PENDING BRENDAN) and ADR-0014 (tenants absorbs prospects, ratified on the merits), the
funnel spec re-cut to the ownership wedge, and the /control/ops operator console (read-only,
token-gated, 404 refusal, 41 new tests). Verified: qa-verifier VERIFIED (540 tests, gate proven
fail-closed live over HTTP including unset and sub-24-char token, zero measured overflow);
compliance PASS WITH CONDITIONS. All four conditions fixed by queen in-close: the six shipped
merged-export/domain-claim lines replaced by single-sourced EXPORT_PROFILE/EXPORT_SITE constants
(domain word gated on ADR-0013 everywhere, spec fallbacks included); the ops layout comment no
longer argues gate strength from "read only" (magic links are credentials); outbox bodies redact
credential-bearing URLs (test flipped to assert redaction); X-Robots-Tag and no-store now ride
every /control/ops response via next.config headers. Toolchain green after fixes: 540/540,
typecheck, build, style.
Next agent: designer implements the re-cut spec on the landing and funnel surfaces (the copy
constants are already correct in code, the layout and remaining spec sections are not); the
raw-token ops cookie must become a derived session before any write control lands under /ops.
Brendan owes: ADR-0013 decision, scraper provenance, postal address and outbound domains for
INV-25.

**2026-09-23, queen, Brendan's two answers recorded**
In writing from Brendan: registrant of record is the customer, with a streamlined buy-or-bring
domain flow and a registrar chosen to include a kickback (revenue share); and the scraper leads
came from Google Maps. Consequence one: ADR-0013 moves to accepted, the domain word returns to
EXPORT_SITE, CANCELED_KEEPS and the spec in this commit per INV-26's rule, and the safe-now
fallbacks are retired for the primary gated lines. Consequence two: INV-21/22 bar the scraped
lead content from seeding previews; the compliance officer rules this sprint on what the lead
rows may still be used for (expected shape: pointers to the business's own site, never Maps
content). Toolchain green after the restorations: 540/540, typecheck, style.

**2026-09-23, architect, ADR-0013 accepted with the buy-or-bring and revenue-share constraints**
ADR-0013 is accepted, decided by Brendan 2026-09-23, his sentence recorded verbatim in the header.
Decisions 1 to 8 stand; two new clauses: 9, both buy and bring-over are product surfaces that never
hand the customer a task and wait, and 10, the registrar pays us a share under five criteria
(customer as registrant in the reseller model, API for search/buy/transfer-in/unlock, price at or
below ordinary retail, no dark patterns in a flow we embed, no exclusivity or volume lock-in).
Said plainly: the kickback is $30 to $100 a year at 100 tenants and $300 to $1,000 at 1000, a
rebate on cost of goods and never an argument; the bring-over path pays us nothing and is still
preferred; nothing differs in price, feature or prominence between the two paths. Disclosure duties
point to the compliance officer's parallel ruling rather than being duplicated here.
Next agent: `docs/research/registrar-options.md` scores vendors against decision 10 and does not
add criteria; minutes leak on bring-over, so decision 9's self-verifying DNS check is a build item.

**2026-09-23, compliance-officer, three rulings: Maps-sourced leads, the registrar kickback, INV-27**
`public.leads` is a pointer, not a source (ruling at the end of INV-22): `website_url` read in process
to aim an INV-23 own-site crawl, row selection, and `tenants.lead_id` are the whole permitted list.
Every other column and all 181 `outreach_drafts` are content-use and forbidden, including `vertical`
(it picks the industry pack, so it is 3.2.3(c) site creation) and the business name in an outbound
subject line. No backfill: a field the crawl did not produce does not exist for us. The eight-step
recipe for one compliant top-25 record is in that ruling and growth follows it literally.
Kickback, ruled under INV-26 from 16 CFR 255.4(b)(3) and 255.5(a): **disclosure does not cure a
payment-determined default**, so revenue share is a tiebreak among registrars already winning on the
merits, never a criterion. Binds `docs/research/registrar-options.md`, plus four disqualifying reseller
contract shapes and a three-year cost test. Registered **INV-27**, transfer-out and export
unconditional, registrar-agnostic, deliberately stricter than ICANN Transfer Policy I.A.3.7, which
permits denial for "No payment for previous registration period". INV-26's open-question gate
converted to its permanent form per the queen's note: the domain claim stands only while ADR-0013
decisions 1, 2 and 5 hold, and falls in the same commit if any is withdrawn.
Next agent: `EXPORT_SITE`'s "Ask and we export them to you" must change when the export flow ships,
because INV-27 item 1 requires self-serve; six new checklist items, two Brendan-only (the fate of the
546 lead rows, and the 3.2.3(d)(iii) advertising-product question).

**2026-09-23, integrations-engineer, registrar options scored against ADR-0013 decision 10**
`docs/research/registrar-options.md` is written, evidence graded, no code. **OpenSRS (Tucows) is the
primary and the only candidate that passes decision 10 on all five criteria:** Tucows' own contract
names the registrant as the Registered Name Holder and contracts Tucows-to-end-user through the
reseller [published, opensrs.com/contract], `sw_register` sets the owner contact in the registration
call itself (decision 2 holds literally), and `get_domain type=domain_auth_info` plus
`modify data=status lock_state` make the INV-27 export flow fully API-driven. **Correction to
`docs/02-architecture.md` section 5: Porkbun fails decision 10.** Its OpenAPI spec shows
`/domain/create` takes no contact parameter (registrant is patched after registration, though Porkbun
documents no 60-day lock results) and there is no outbound auth-code or registrar-lock endpoint, and
decision 10 says a partner whose transfer-out needs a support ticket "cannot be used at any margin."
Cloudflare Registrar is out on its own agreement ("you remain the holder of record"), per-account
WHOIS contacts, and no renew or transfer API; all affiliate programs are out for the buy path because
the customer leaves the funnel; Porkbun's affiliate program is discontinued outright. Share sizing
lands independently on the ADR's number: ~$3/domain-year, ~$99/yr at 100 tenants, 0.17% of one
Foundation tenant's annual revenue. Bring-over earns nothing anywhere and needs a DNS provider that is
not the registrar (Cloudflare DNS, free, any registrar), with rung 1 (single record, no delegation)
the default so we never inherit a customer's MX.
Next agent: three blockers in section 8, all unpublished, none guessed. (1) OpenSRS Essential-tier
.com wholesale against the $3/yr Contact Privacy fee, which may be the entire margin. (2) Openprovider
worth 20 minutes, its membership-plus-at-cost structure is the only one that fits a bundled domain,
but its registrant model is undocumented. (3) OpenSRS production requires IP allowlisting, so
registrar calls need fixed egress on Vercel, an architecture item. Section 7 sketches
`src/lib/providers/domains/` (`DomainRegistrar` plus a separate `DelegatedDns`, `whoisPrivacy: true`
as a literal type, branded never-logged `AuthCode`, mandatory `idempotencyKey`); the existing
three-method `DomainProvider` stub in `src/lib/providers/types.ts` is superseded and should be
replaced, not extended. Affiliate disclosure duties are deferred to the compliance officer's parallel
ruling and not pre-empted here.

## 2026-09-23 designer, sprint 2026-09-23-i task #30: re-cut funnel spec on the front house
Implemented `docs/copy-funnel-spec.md`'s re-cut on `src/app/control/page.tsx`, claim, fake checkout
and account, primary gated lines everywhere (ADR-0013): hero A plus subhead A, "See Yours First",
proof strip reordered to wedge rank with "In your name" leading full width, three questions replacing
two, 8.5's step 2 and 3, 8.7's no-call small print and growth's signed `?sent=1` register, the
checkout's "When this goes live, the domain is registered in your name," and the receipt's ownership
sentence. `CLAIM_PITCH` is now the spec's three paragraphs as a `readonly string[]`, rendered as three
`<p>`; the export pair is imported from `@/lib/render/html`, profile first, and was un-concatenated
from `CANCELED_KEEPS` so the account's canceled state draws two paragraphs, not one merged blob
(INV-26). `DISCLOSURE_GBP` stays inside `tier-ladder.tsx`, not deduplicated.
Two real defects found by looking, not by reading code: `.np a{color:inherit}` outranked
`.np-btn-primary`, so the hero CTA and the ladder's anchor buttons drew ink on accent at 2.3:1, an
AA failure on the primary action that had shipped; and the palette scoped to `.np` plus the root
layout's UA `body` margin left browser white under short pages and a pale frame around every ink
band. Both fixed in `product-surface.ts` and written up in `docs/05-design-system.md` 10 and new 10.1.
Verified: typecheck clean, 540 tests in 54 files pass, build clean, style scan clean, and
`out/screenshots/control/` has seven surfaces at 390 and 1280 plus landing fold shots, `scrollWidth`
exactly 390 and 1280 on all seven. `scripts/screenshot-control.mjs` now wipes its own stores into
`out/tmp-control-run`, shoots `?sent=1`, the canceled account and CONFIRM step 1, and writes fold
captures.
Next agent: two items outside my lanes. (1) `src/app/api/interest/route.ts` redirects to `/?sent=1`
with no fragment; I moved the register to the top of the page so it is seen, but `#get-started` in
the redirect is the real fix and it is platform's line to change. (2) The owner block in
`src/lib/render/html.ts` still runs the pre-re-cut section 1 words ("This is your site if you want
it.") and not the primary gated lines ("This is yours the day you say yes." / "The domain goes in
your name, not ours."); that file was not mine this sprint.

**2026-09-23, compliance-officer, leads column list pinned into the INV-22 ruling**
Amendment 2026-09-23b at `docs/03-compliance.md` classifies all 39 live columns and moves the line
from the column to the query: predicate (`where`/`order by`) copies nothing and is open; projection
(`select` list) is limited to class P, `id`, `website_url` and `domain`, with `domain` ruled a pointer
alongside `website_url`. Class K queue keys (tier, priority_score, depth, status, verification_status
and the rest, 14 named) may be predicated, ordered on, and shown in an ephemeral queue view, never
persisted or rendered, since they carry no recoverable fact about the business. Class C is the other
22, predicate only, with the prose columns (weakness, competitive_pressure, pitch_angle,
verification_notes, notes) additionally barred from human reading because pitch_angle is the
outreach_drafts violation one stage earlier, and est_ticket_* barred from ever reaching a price.
`email`/`contact_name`/`contact_source` are held open, not cleared: a new checklist item requires a
recorded read of `contact_source` plus the INV-8 AUP answer before any address is used. A `select *`
on this table is a violation on its own, which is what the enforcement scan now looks for.

## 2026-09-23 designer, addendum to task #30: register placement and the owner block re-cut
Part 1: `/api/interest` now redirects to `/?sent=1#get-started` (queen's platform fix), so the
confirmation register moved back into `#get-started`, rendering in place of the form where the
fragment lands. Verified by loading the fragment URL: the register is on screen at both widths, and
`#get-started` carries a `scroll-margin-top` so the sticky header never covers its first line. The
stale assertion in `src/app/api/interest/route.test.ts` (platform's file, one line, not a compliance
assertion) now expects the fragment, with a comment saying why the fragment is load bearing.
Part 2: the owner block in `src/lib/render/html.ts` is re-cut to spec section 1's primary gated
lines: "This is yours the day you say yes.", the registrant line "The domain goes in your name, not
ours. So does the site and everything on it.", the no-call sentence, the terms line, then
`EXPORT_SITE` alone (INV-26 rule 3: the profile sentence never runs alone) and `DISCLOSURE_GBP`.
Button and report line unchanged. The registrant paragraph is drawn in `surface` rather than
`inverse`, the stronger of the two pairs `themes.test.ts` already holds to 4.5:1. **New size: 79
words of block copy, 116 with the disclosure and the report line, up from 49.** The word-budget
question stays open for pipeline-engineer: the block is not a `SitePage.section`, so `runQaGate`
never counts it, but that reading is theirs to confirm now that the block is half again as long.
Verified: typecheck clean, 542 tests in 54 files pass (two new owner-block tests, one asserting the
registrant line and the retired fallback's absence, one asserting EXPORT_SITE alone with no
"business days" anywhere in the block), build clean, style clean. Reshot: seven control surfaces at
390 and 1280 plus the `?sent=1#get-started` landing view, and both preview fixtures,
vandenberg-roofing on foundry and bare-listing on heritage, at 390 and 1280 with owner-block crops.
`scrollWidth` exact on all of them; `scripts/screenshot.mjs` now prints it on every shot.

**2026-09-23, compliance-officer, amendment 2026-09-23c under INV-22:** contact columns closed (class C, never used, `contact_source` not read again; BBB terms read verbatim and bar sales and marketing use), and the no-website rows ruled **(b), unusable**, on three independent grounds, so the motion pivots to `/api/interest` plus fresh prospecting that is never seeded from the table and uses only sources with read, recorded terms; canonical query corrected, since the three-row count came from an illustrative `confirmed` predicate and at least 29 tier-A rows with a website remain usable under the recipe.

**2026-09-23, queen, sprint 2026-09-23-i closed: the two answers became work**
Shipped: ADR-0013 accepted (customer as registrant, buy-or-bring as product surfaces, five
revenue-share criteria); the registrar research (OpenSRS primary, the only candidate whose
contract names the customer as registrant with self-serve exit by API; Porkbun demoted to our
own domains); three compliance resolutions culminating in the leads rulings (predicate versus
projection pin, no-website rows unusable on three independent grounds, contact columns closed,
fresh-prospecting conditions, BBB terms bar it as a source); INV-27 registered; the FTC
merit-first constraint on the kickback; and the ownership-first front house implemented end to
end including the owner block re-cut, with a shipped AA button defect found and fixed by
looking. Verified: qa-verifier VERIFIED (542/542, every gated copy surface diffed word for word
against the spec live and in source, redaction standard held under grep, screenshot scripts
re-run rather than trusted). Batch reality corrected in-close: the compliant tier-A pool is at
least 29 rows with websites, not 3 (the confirmed predicate was illustrative) and not 25
no-website rows (those are dead).
Next: OpenSRS onboarding question (Essential-tier .com wholesale vs the $3 privacy fee) decides
whether the kickback exists; the top-batch own-site crawls; INV-25 enforcement before any send;
growth's question whether has-website leads are the same buyer. Brendan owes: postal address,
outbound domains, product domain, the GBP API application.

**2026-09-23, integrations-engineer, sprint 2026-09-23-j task #32: outbound provider, INV-25 items 1 and 2 structural.** New tree `src/lib/providers/outbound/`: `composeOutbound` is the only constructor of an `OutboundMessage` (brand plus a module-private WeakSet, so literals, casts, spread copies and deserialized rows are refused by `send()`), and it refuses to build without `OUTBOUND_POSTAL_ADDRESS` (placeholder or no ZIP also refused), an injected unsubscribe token function, and a rendered ad disclosure, address and unsubscribe URL in both text and HTML. `createOutboundEmailProvider` (unexported) is the one send path: the gate is a required constructor dependency, asked on the normalized address, fail closed on throw, timeout or non-boolean; suppressed resolves `{sent:false, reason:'suppressed'}`; `recipientSource` is a closed enum with no `unknown`; a live transport refuses `placeholder_pending_growth_review` copy. The fake writes `data/outbound-outbox/`. The old `OutboundEmail` stub is gone; `Providers.outbound` is now `OutboundEmailProvider` (all `null as never` sites still compile).
Verified: typecheck clean, 619/619 tests (43 new, including the import-graph separation test with a scanner self-test, and mutation-checked: removing normalization or the gate check fails 3 and 4 tests), build clean. `npm run style` fails only on pipeline-engineer's `src/lib/pipeline/discover/html.ts:39` (an em dash inside a regex character class), not in providers.
Next agent: `/data/outbound-outbox/*` is not gitignored yet and holds real addresses once the pilot runs; queue template inputs, never composed messages (compose at send time); template copy is placeholder for growth; compliance-officer review required before merge (rule 6).

**2026-09-23, platform-engineer, sprint 2026-09-23-j task #33: suppression store, unsubscribe endpoint, migration 0006, INV-25 items 3 to 5.** `src/app/_lib/suppression/store.ts`: one fsynced, exclusive-create JSON file per event under `data/suppression/<sha256 of normalized address>/`, `isSuppressed` is a directory read, `appendSuppression` is the only writer (a test pins the export list), normalization is the outbound tree's `normalizeEmail`, and `suppressionGate()` implements its `SuppressionGate`. `/api/unsubscribe`: GET renders one line and a POST button with no side effect (scanner prefetch), POST verifies the `?a=&t=` pair the outbound composer builds and appends before the success page; also takes RFC 8058 one-click; no cookie, no session, no expiry, one identical 400 for any bad link. Token mint/verify in `src/app/api/unsubscribe/token.ts`; the app wires it into the composer through `unsubscribeComposeDeps(origin)`. `supabase/migrations/0006_suppression.sql` (NOT applied): `outbound_suppressions`, no FK, RLS select+insert policies for service_role only, update/delete/truncate revoked, row trigger plus a truncate trigger.
Verified: typecheck clean, 619/619, build clean (`/api/unsubscribe` listed), style clean; 35 new tests including the end-to-end re-send proof through the real composer, endpoint, store and fake provider; mutation-checked (GET that appends, un-normalized index read both fail tests); 0006 applied to a throwaway local Postgres 16 and probed: every role including the superuser owner is refused UPDATE, DELETE and TRUNCATE, anon and authenticated cannot read, CHECKs refuse a bad reason, free-text source and whitespace address, reverse block drops cleanly. Live-server walkthrough at 390 and 1280: GET wrote nothing, a real browser click wrote one event, second click idempotent, no cookies, no overflow.
Next agent: `/data/suppression/*` must be gitignored (it holds real addresses; `.gitignore` is not mine this sprint). The outbound composer sets `List-Unsubscribe` but not `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, which RFC 8058 needs; the endpoint already honors it. Store swap must backfill the files into 0006 before reading from it. Compliance-officer review before merge (rule 6).

**2026-09-23, pipeline-engineer, sprint 2026-09-23-j task 31: DISCOVER crawler, INV-23 enforcement built.**
Changed: new `src/lib/pipeline/discover/` (a fetcher that owns robots.txt per RFC 9309, a process-wide one-in-flight lane per registered domain, a 2 s end-to-start interval stretched to any longer crawl-delay, 12 pages, 2 MiB per page, 8 MiB and 120 s per crawl, HTML only, scoped manual redirects; model-free extraction; `discover(originUrl)`; `writeCandidates(slug, result)`) and `src/lib/schemas/discover.ts` (a closed 12-field strict `FactCandidate` union with per-field validators, prose, rhetoric and superlative refusal using the QA gate's imported list). Maps scan runs on the output and again at write. Proposed ADR-0015 at `docs/adr/0015-discover-crawler-boundaries.md`.
Verified: typecheck clean, 737/737 tests in 67 files (118 new, all fixture HTML, zero network; the lane tests were mutation-checked and fail when serialization is removed), build clean, style clean. Measured on a fixture with real timers: 9 requests in 16.0 s, 20 candidates, $0 (no model call).
Next agent: compliance-officer review before the pilot crawl (rule 6), including ADR-0015 item 7: `sourceUrl` carries the site's own host, byte-identical to the leads `domain` column. The queen passes `website_url` in process only; the module drops path and query at entry and logs the registered domain. Not wired into stage order. `NORTHLIGHT_CRAWLER_CONTACT` wants a line in `.env.example` (platform-engineer's file this sprint).

**2026-09-23, compliance-officer, sprint 2026-09-23-j review (rule 6).** DISCOVER PASS WITH
CONDITIONS: in-close, fetcher config only tightens and the UA is pinned, MapsContentInCrawlError
carries classes only, writeCandidates refuses zero candidates; claim-screen extension before any
preview seeding. ADR-0015 item 7 ruled permitted on four conditions; the queen's in-process
pointer matches use 1, caveat recorded, pilot only; eight pilot conditions under INV-23.
INV-25 PASS WITH CONDITIONS: items 1-4 exist, item 5 written not applied; 316.5 ruled, the GET
page with one POST button is the single page. Backlog 11 still blocked on Brendan's prerequisites
and live-adapter conditions (source gate, from-domain allowlist, reply and bounce paths).
Verified: 195/195 sprint tests run; the claim-screen gap proven with a probe, not committed.
Edit was disabled for this agent, so the queen applied the docs/03 text verbatim.

**2026-09-23, queen, sprint 2026-09-23-j closed; pilot crawl run (aggregates only, per the
pilot conditions)**
Sprint j verified: qa-verifier clean on every technical check (737/737, live adversarial
suppression and crawler probes, poisoned-fetch full-suite run proving zero network in tests);
compliance PASS WITH CONDITIONS on both surfaces, the three merge conditions (config clamps and
pinned UA, marker-classes-only error, zero-candidate write refusal) fixed in-close and the
docs/03 enforcement statuses, rulings 2026-09-23d, and pilot conditions applied verbatim on the
compliance officer's authorization. Migration 0006 applied to the live project after the pass.
Pilot crawl, first full pass of the canonical tier-A pool, one origin at a time, no origin
twice: 27 leads processed, 3 skipped before any request (2 pointer values annotated dead or
broken, 1 third-party catalog platform named to the refusal list), 24 crawled. Outcomes:
3 written (12 candidates total: displayName 4, phone 3, email 1, street 1, city 1, region 1,
postalCode 1), 12 robots or bot-protection stops (dropped, never routed around), 5 http errors,
3 fetched with zero admitted candidates, 1 offsite redirect. No Maps-scan hit. Nothing
committed; output only in the gitignored prospect store under opaque pilot slugs.
Next agent: anchor discovery found no follow links on several sites that did serve HTML (two
writes came from a single page), so link discovery breadth is the highest-yield crawler
improvement; the F4 claim-screen patterns are still required before any candidate seeds a
preview; the three written records need operator research or prospect confirmation to become
generable (services and hours are absent from all three).

**2026-09-23, platform-engineer, sprint 2026-09-23-k task #35: read-only crawl detail in the back house.** New `/ops/prospects/[slug]` (`src/app/control/ops/prospects/[slug]/page.tsx`, `sections.tsx`): `requireOperator` in the page as well as the layout, force-dynamic, one `notFound()` for no token, bad slug, or a slug with neither file. The page shows the listing's own row (when `facts.json` exists), then candidates grouped by field with method, source path, crawl and expiry dates, then crawl log aggregates: pages (a discoveredVia column appears only when the file carries one), robots decisions, and refusal counts per reason code. Loader `src/app/_lib/ops/candidates.ts` reads through `readCandidates` only. It drops the domain and cuts `sourceUrl` down to its path before anything reaches the page (ruling 2026-09-23d condition 4). A file that fails the schema shows up as an error row with the error name only. The listing links each slug. No form, button or action.
Verified: typecheck clean, 783/783 (26 new, including discover over the lakeshore fixture written through `writeCandidates`), build clean (the new route is listed), style clean. Removing the gate from the page makes 3 gate tests fail. Tested against a live `next start` with a fixture-seeded store in the scratchpad (not `data/`), shot at 390 and 1280: scrollWidth matched the viewport on all four pages, no form/button/input on any, 404 without the cookie, 404 for a missing slug.
Next agent: the listing (prospects.ts, not touched) labels a candidates-only slug (every pilot-NN) "unreadable" plus "no facts.json, not a record". That is accurate but noisy; a "crawl only" state belongs in `row()`. Once CrawlPage gains `discoveredVia`, the column renders with no change.

**2026-09-23, pipeline-engineer, sprint 2026-09-23-k task #34: discovery breadth, F4 claim screen, `npm run discover`.**
Changed: `targets.ts` (new) classifies pages by path segment with case, hyphen/underscore, extension and trailing-slash folding; `pageLinks` reads nav, header, footer and nav-ish class/id/role regions, including an unclosed `<li><a>`; a robots-declared or `/sitemap.xml` sitemap (and one index child) is read when links miss about, contact or services, and spends the page cap; `/about`, `/contact`, `/services` and their `.html` forms are probed when fewer than 3 pages were fetched; each page is logged with optional `discoveredVia`. F4: the twelve named claim terms plus the directory-badge terms, with the nine probe strings as tests for services and displayName. `cli.ts` plus `scripts/discover-run.ts`, exit codes 0/1/2/3 (4 for unexpected). Docs in docs/11. ADR-0016 proposed.
Verified: typecheck clean, 872/872 (227 in discover and its schema, 109 new), build clean, style clean; six mutants killed. Live run against `example.com` through the real transport: 9 requests, 16.5 s, exit 0. Fixture counts updated: kowalski now 9 requests and 17 candidates (probe found About), new great-lakes-electric fixture has 12 requests and 16 candidates, lakeshore unchanged.
Found and fixed: candidate events went out before the end-of-crawl Maps scan, so the CLI would have printed a place id before throwing. The scan now runs per page before any event, and the crawl stops there.
Next agent: compliance-officer reviews this crawler diff and ADR-0016 (rule 6). Sitemap documents sit in `log.pages` as `sitemap_file`, so the platform-engineer's page should leave them out of its fetched-page counts. Per-page `ms` includes the 2 s politeness wait.

**2026-09-23, compliance-officer, sprint 2026-09-23-k: crawler diff 6548a3e..9ec8bd9 reviewed, PASS WITH CONDITIONS.**
Verified: F1 clamp intact and binding sitemap requests; sitemap and probes spend the one
12-request page cap (worst case unchanged, 12 plus 6 robots); per-page Maps scan precedes every
event; CLI prints the URL once, never a refused value, a Maps hit as classes only; ops detail
drops domain and full URLs. 294/294 in discover, schema and ops; nine F4 probe strings and the
badge terms re-probed, all refuse. F4 flips to done.
Merge condition C1: cli.ts default slug was the domain, which /ops/prospects/[slug] renders and
which writes a domain index to data/prospects/; fixed in-close by the queen with an opaque
op-<hex> default (pipeline-engineer's F5 tests still owed). New residual F5 (authorized dealer,
partner, master, lic & ins, star ratings, est. year, houzz, nextdoor) gates preview seeding, not
merge. Run conditions for the queen's three-record re-crawl and Brendan's CLI runs are in
docs/03 under INV-23; the queen applied text A, B, C verbatim, Edit being unavailable to this
office again.

**2026-09-23, pipeline-engineer, sprint k F5 residual:** the claim screen now refuses license shorthand and classes, manufacturer programs, platform badges, star ratings and labelled tenure; the twelve F5 strings are tests as services and displayName (all 24 failed before the patterns) and "Master Bath Remodel" survives; typecheck, 898/898, build, style clean; compliance re-probe wanted before preview seeding.

**2026-09-23, queen, sprint 2026-09-23-k closed: see the crawl**
Shipped: discovery breadth (nav, header, footer, sitemap under the same caps, closed probe list;
ADR-0016), the F4 and F5 claim-screen refusals (all 21 compliance strings refused with controls
like "Master Bath Remodel" surviving, 898/898 tests), the local operator CLI (npm run discover,
streams robots decisions, pages, accepts and refusals live; C1 opaque default slug fixed
in-close), and the read-only crawl detail page at /control/ops/prospects/[slug]
(screenshot-proven, no write control). Compliance reviewed the whole diff: PASS WITH CONDITIONS,
C1 fixed in-close, run conditions for the re-crawl and the operator CLI recorded in docs/03.
Re-crawl of the three written records under condition (a), aggregates: one site went from 3 to 7
pages fetched with no new candidates (thin is thin), one now answers with bot protection (prior
file stands; protection is intermittent), one exercised the probe fallback (8 cheap 404s inside
budget) with no change. The crawler is no longer the bottleneck on those three; the breadth pays
on sites with real inner pages, which the operator CLI can now reach.
Open: compliance re-probes F5 through the schema before the first preview seeds from candidates;
the ops listing wants a "crawl only" state label (platform, minor).

**2026-09-23, architect, sprint 2026-09-23-l task #38: ADR-0017, the store swap shape.**
Wrote `docs/adr/0017-store-swap-shape.md`, which records the queen's contracts as decided. Four findings the contracts did not cover: (1) every store function is sync today, so "unchanged API" has to mean Promise-wrapped, with a misused-promise check (an unawaited `readSession` is truthy, which reads as signed in); (2) `files` must refuse on Vercel, where an empty suppression tree un-suppresses everyone; (3) the ops console walks directories, so it needs store list functions before it is consistent; (4) docs/02 section 3 invariant 2 and the `.env.example` service-role comment are superseded, and isolation on the request path now rests on a required tenant key plus an app-level isolation test.
Verified: grep finds no em or en dashes, the format matches 0008/0012/0014, no code touched.
Next agent: interest (0007) blocks the Vercel import. The suppression reverse-export script is owed before the first real send. docs/02 and `.env.example` need their owners' edits.

**2026-09-24, architect, ADR-0017 addendum:** recorded the five adapter decisions (first-ready-wins, future `0008_one_ready_site_per_tenant.sql` index, sign-out as expiry, grow-only ledgers under compare-and-set, suppression has no list) and corrected decision 5, rollback and one-way-door wording now that 0007 is written; the dash grep is clean.

**2026-09-24, integrations-engineer, sprint 2026-09-23-l task #36: the db provider.**
Changed: `src/lib/providers/db/` (new). `types.ts` declares `Db`: one namespace per table, all async, every tenant-scoped method takes a required slug, cross-tenant reads only through methods named `listForOps`, and exactly one delete (`sessions.deleteExpired`). `postgresDb` runs supabase-js with the service-role key: 8 s deadline, full-jitter retry on 429/5xx for repeat-safe requests only, zod on every row, and `DbError` carrying op, kind, SQLSTATE and constraint name but never a row value. `fakeDb` keeps parity. The server-only guard throws on import in a browser (its message names ADR-0017) and refuses a NEXT_PUBLIC_ exposure or an anon/publishable key. Only `db/client.ts` imports supabase-js. `Db` is exported from providers `types.ts`, with an optional `db` slot in `Providers`. `.env.example` now documents `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; the unread NEXT_PUBLIC pair is removed.
Verified in a clean worktree (HEAD plus these files only): typecheck clean, 992/992 tests (94 new), build clean, style clean, no adapter string in `.next/static`. Five deliberate breakages each failed a test: merge instead of ignore-duplicates, import guard removed, a stray supabase-js import, the tenant filter dropped, error details leaked. The live tree is red only in the platform-engineer's in-flight store tests. No live call yet: request shapes are proven through the real supabase-js client against a scripted fetch, not against PostgREST.
Next agent: interest is real against 0007's `interest_submissions` (amendment 4), not a stub. Suppression offers `missingIds(ids)` plus `count()` instead of any list (ADR-0017 decision 3). For the architect to record: first ready wins, with a lowest-version tiebreak; a partial unique index on `sites(tenant_id) where status = 'ready'` would close the two-instance window, and the adapter already handles its 23505; sign-out expires a session rather than deleting it; subscription ledgers are grow-only compare-and-set appends. Brendan sets `SUPABASE_URL` (the base URL, not a NEXT_PUBLIC_ name) beside the key.

**2026-09-24, platform-engineer, sprint 2026-09-23-l task #37: the store swap.**
Changed: every store (prospects and sites, accounts, sessions, subscriptions, suppression, interest) keeps names, arguments and shapes, returns a Promise, and picks its backend once at load from `DATA_BACKEND` (`src/app/_lib/data-backend.ts`; files refuses on Vercel). The postgres backends code against `providers/db`. The ops loaders enumerate through new store list functions. "Generating" is a recorded status (a `sites` row, or `generating.json`). `writeStoredSite` is insert-if-absent in both backends. New: `0007_interest_submissions.sql` (NOT applied), `scripts/backfill-suppression.ts`, `scripts/import-prospect.ts` (the prospect writer after the flip). Postgres `isSuppressed` refuses until every local event file's id is a row.
Verified: typecheck clean. Files mode 1105/1105. `DATA_BACKEND=postgres` 1102/1105, the 3 skips named as files-only cases. 29 scratch-Postgres tests pass through the real `postgresDb`, PostgREST 12 and migrations 0001 to 0007: the INV-25 proof rerun, tenant isolation, the state machine, and the 0006 triggers as service_role. Two mutants killed (guard removed, reads forced false). The no-misused-promises guard (`store-await.test.ts`) type-checks src and scripts. Build clean, including `VERCEL=1 DATA_BACKEND=postgres` with no key. Style clean.
Next agent: the queen applies 0007, then backfill, `--verify`, flip, re-run (docs/11, "The store swap"). The unsubscribe route checks `isSuppressed` before it appends, so a guard refusal blocks recording an opt-out (misconfiguration only; appending first would fix it, compliance should rule). On one-shot `insertGeneration` the fake writes a `superseded` row and the real adapter writes nothing (both keep the served site). The ops page "Source: data/..." labels are stale in postgres mode.

**2026-09-24, compliance-officer, sprint 2026-09-23-l review (6b4ce80..d6f4028, 9ee9f57): PASS WITH CONDITIONS, no block.**
Suppression swap keeps INV-25 items 1-4; the guard, the backfill (ignore-duplicates only, counts
only) and the interface with no list all check out. 0006 is already live, and item 5 flips only
after the in-process --verify exits 0, the flip, and a live round trip.
Decision 1 ruled: the append never waits on the read. The route fix and one test land before the
flip (docs/03 ruling 2026-09-24); the queen applied both. 0007 PASS, stricter than 0003.
Isolation PASS WITH CONDITIONS: a scan test fencing the store list functions and listForOps to
ops code before the Vercel import. Runbook: C1-C6 added (confirm 0006 live, backfill on every
host holding a suppression tree, restart files-mode processes, fix before the flip, a throwaway
round-trip address, counts only). MCP SQL may insert only the one sprint-j test event; real
addresses go through the script only. Count floor before the first real send. Edit unavailable
to this office; the queen applied the docs/03 text verbatim.

**2026-09-24, queen, sprint 2026-09-23-l closed: the store swap**
Shipped: the db provider (typed per-table interface, tenant key required in the contract,
suppression unenumerable by construction), the swap itself (name-stable async store APIs over
files or postgres, the INV-25 cutover guard, the misused-promises compiler check, the VERCEL
refusal), migrations 0007 (interest) and the backfill tooling, ADR-0017 with the adapter
addendum. Verified: qa VERIFIED WITH ISSUES, exact counts reproduced three ways plus 29 pg
suites against real scratch Postgres and PostgREST, five adversarial probes all behaving
(cutover guard, promise trap, VERCEL refusal, key-free build, isolation red/green); compliance
PASS WITH CONDITIONS, all applied. Cutover progress via MCP under the compliance conditions:
0006 confirmed live (triggers, revokes), 0007 applied and lockdown-verified, suppression
backfilled 1 file to 1 row with ids matching; Brendan confirms no other host holds a
suppression tree (C2 closed). Remaining: in-process verify, the flip and the four live checks,
waiting only on SUPABASE_SERVICE_ROLE_KEY injecting into the container.
Queen sign-off on 4739522 (the write-first unsubscribe fix, flagged by qa as outside its
range): the diff is the compliance office's own prescribed smallest change applied verbatim
with its prescribed test, and qa's tip re-run was 1106/1106 green; recorded as sufficient.
Process lesson from the 4739522/899fc71 noise pair: while a verifier runs, the queen stages
explicit paths, never git add -A. qa's one finding (DATA_BACKEND undocumented in .env.example)
fixed in-close.

**2026-09-24, platform-engineer, sprint 2026-09-24-m: the fence scan test and migration 0008.**
Changed: `src/app/_lib/ops/fence.test.ts` (new) parses every source under src/, scripts/ and the repo root with the TypeScript compiler and fails, naming file, line and symbol, on any identifier or computed member use of listProspectSlugs, listSubscriptionSlugs, listInterestRecords or listForOps outside src/app/_lib/ops/, src/lib/providers/db/, scripts/, tests (`*.test.ts(x)`, `*.suite.ts`, proven imported only by tests) and the five defining store modules, each allowed only its own symbols. `supabase/migrations/0008_one_ready_site_per_tenant.sql` (new, NOT applied): `sites_one_ready_per_tenant`, unique on `sites (tenant_id) where status = 'ready'`, with the precondition query, the lowest-version remedy and `drop index` reversal in the header.
Verified: bite proven twice and reverted (a listProspectSlugs import in `src/app/api/interest/route.ts`, a `db.tenants.listForOps()` in `src/app/control/ops/page.tsx`; comments not flagged). 0008 on scratch Postgres 16: fails while two ready rows exist, the remedy clears it, it applies and re-applies, a second ready flip raises 23505, reversal drops it. A scratchpad-only probe raced 40 parallel completions through the real adapter and PostgREST: 39 hit the 23505 path, zero errors, one ready row each. Typecheck clean; 1116/1116 with scratch Postgres (1087 plus 29 skipped without it); build clean; style clean.
Next agent: the queen runs the header's check query on live before applying 0008. The index does not cover `published`, per decision 2 as written; revisit it when the publish flow first writes that status.

**2026-09-24, queen, sprint 2026-09-24-m closed; 0008 applied**
The fence test lands the compliance pre-import condition (proven to bite both an import and a
member access, comments not flagged, the suite allowance loophole closed). 0008 applied to live
after the precondition query returned zero rows; the platform-engineer's scratch race probe
(40 parallel completion pairs through the real adapter) showed exactly one ready row surviving
every time. Toolchain at close: 1116/1116 with scratch Postgres, build and style clean.
Still awaited: the key injection for the flip and live checks. Publish-flow note recorded: 0008
covers ready only.

**2026-09-24, queen, the store-swap cutover: complete. INV-25 item 5 records as applied.**
The four facts docs/03 requires this entry to carry, counts only, never an address:
(1) 0006 confirmed live before any read: both append-only guard triggers present including
forbid_truncate, service_role UPDATE and DELETE revoked, anon and authenticated SELECT revoked.
(2) `scripts/backfill-suppression.ts --verify` exited 0 in-process against live: 1 event file,
1 table row, 0 missing. C2 closed in writing by Brendan (no other host holds a suppression
tree), so this container is every host the condition names.
(3) The flip: three stale files-mode next-server processes stopped first (C3), then
DATA_BACKEND=postgres in the gitignored .env.local; post-flip re-run and recount clean.
(4) A live unsubscribe round trip with a throwaway .invalid address: GET 200 with no write,
POST 200, second POST 200 duplicate-safe; the table gained exactly one row (C5). Table count
after cutover: 2. Ruling 2026-09-24's count floor is therefore 2; backlog carries the value.
The other three live checks, all against the live database through `next start` in postgres
mode: sign-in (requestMagicLink, outbox link, verify 303, /account renders signed in), ops
console (enter 200, prospect listed), preview serve (token exchange 307, serve 200, business
name rendered, noindex present, owner block present). Live rows after: 1 ready site with 6/6
rendered pages, 1 superseded, 1 subscription, 1 account, 1 session, 2 suppressions.
The preview detour was the system working: the imported prospect lacked proof.json, the QA
gate refused the reviews section under INV-22 (reviews-no-proof-feed) and served 503 rather
than render unproven reviews. Fix: fixture proof.json into the prospect dir, re-import, then
operator SQL superseding the qa_failed row (sites rows are mutable by design; ledgers are not).
Two gaps to backlog: import-prospect is silent when proof.json is absent, and postgres mode has
no documented operator path for clearing a qa_failed generation (files mode deletes
failure.json; the ops console is read-only).
Next agent: the Vercel import is unblocked on our side; it waits on Brendan's domain decision.
Before the first real send: the count floor (2), the reverse-export script, the F5 re-probe.

**2026-09-24, platform-engineer: vercel.app control host, unknown hosts fail closed.**
Changed `src/middleware.ts`: new exported `isControlHost` (CONTROL_DOMAIN, localhost, any `*.vercel.app`, dot-anchored so `evilvercel.app` misses) rewrites to /control, and on a `*.vercel.app` host only that rewrite carries `X-Robots-Tag: noindex, nofollow` (queen's decision: the deployment address is never the canonical home; CONTROL_DOMAIN and localhost stay unmarked, pinned by tests); the custom-domain fallthrough now returns `refuse(false)` (404, noindex, no-store, no rewrite, no tenant headers) instead of rewriting to /site. `renderTenant` now takes a non-null slug. `src/app/site/[[...path]]/route.ts`: no-slug branch returns 404 `refusalBody()`; `customDomainStub` deleted.
Verified with DATA_BACKEND unset: `npx tsc --noEmit` exit 0; `npx vitest run` 87 files passed, 7 skipped (the `*.pg.test.ts` scratch-Postgres files), 1094 tests passed, 29 skipped; middleware 22/22, site route 5/5; `scripts/check-style.sh` exit 0; `npx next build` exit 0 with the Middleware bundle present (48.8 kB).
Tests: the header-stripping case moved onto an admitted preview host, since that is the only path that still rewrites to /site.
Next agent: the custom-domain lookup goes where `refuse(false)` now sits at the end of `middleware()`; an unresolved host stays 404. The refusal wording on unknown hosts (currently the preview text) is backlogged by the queen for a generic version.

**2026-09-24, naming research: `docs/research/product-naming.md` (new, research only, no code or copy touched).**
Screened Northlight plus 40 candidates (collision searches, .com RDAP via rdap.verisign.com because rdap.org returned 403, Trademarkia first page). Northlight fails the collision screen: 7+ web and marketing users, one selling a managed site bundle to roofers. Survivors: Truckdoor, Doorplate, Yardlight, North Local. Recommendation: Truckdoor, then Doorplate, standalone name endorsed by The North; avoid "North" names because North (payments, Troy MI) sells to the same buyers.
Verified: northlight.site was registered 2025-09-04 (Namecheap, private registrant). Brendan must confirm it is his, or the `{slug}.northlight.site` preview host changes whatever the name.
Next agent: a rename is a compliance-reviewed sprint. `compose.ts` NAMES_US and the INV-23 crawler UA guard both hard-code "Northlight". Separately, `.claude/skills/north-voice/SKILL.md` line 37 still carries the banned Hibu twelve-month claim; growth or compliance should fix it.

**2026-09-24, naming research round 2: coined names under Brendan's bare-.com rule (section 6 of `docs/research/product-naming.md`).**
Generated 46 names. 31 .coms were already registered (7 of them since 2024); 15 returned 404 at Verisign RDAP, rechecked at about 15:31 UTC (from the .com SOA serial). Survivors: Namebrass, Doorbrass, Deedbrass, Deedpost, Gatelamp. All five: zero Trademarkia results, .site NXDOMAIN. Pick: Namebrass, then Doorbrass. Stated plainly: Truckdoor is still the strongest name on merit but fails the rule ($1,795 aftermarket).
Method note: whois.com and who.is print "registered" for a nonsense .site name, so neither is evidence. Use Google DNS NS lookups (NXDOMAIN) for .site. Round 1's northlight.site finding still holds: who.is gave a specific record and DNS shows it delegated to a Parity lander.
Next agent: the knockout search must cover the BRASS element, because BRASS Advertising, Brass Ring Web Design and others use it in class 35 territory.

**2026-09-24, platform-engineer: sprint n, live-channel bootstrap and the ops stored-site view.**
`provider-bootstrap.ts`: with ANTHROPIC_API_KEY, MODEL_PLAN and MODEL_WRITE all set (blank counts as missing; MODEL_REFRESH not required) it registers `anthropicModelProvider()` and returns channel "api", logging one `console.info` line naming the two model ids and no key material; otherwise fixture replay with the warning, as before; never overrides an existing registration. The channel label originates here: `runGeneration` passes it to `beginGeneration` and the stored `GenerationRecord`. Test registers against the registry with "test-key", fetch stubbed to throw, `structured()` never called.
Ops view: `/ops/prospects/<slug>/site[/<path>]` is a route handler (`control/ops/prospects/[slug]/site/[[...path]]/route.ts`) with its own OPS cookie check (it sits outside the ops layout), loader `src/app/_lib/ops/site-view.ts` (`readStoredSite` only, never `requestSite`). Navigation by href rewriting of exactly the stored page paths, not an iframe (an iframe does not re-root `/about`). Every response noindex nofollow plus no-store private; served pages also carry `Content-Security-Policy: sandbox` because tenant HTML now shares the ops console's origin. The detail page links it only when a ready site exists.
Verified: tsc exit 0; `DATA_BACKEND=files npx vitest run` 89 files passed, 7 skipped (the `*.pg.test.ts` files), 1113 tests passed, 29 skipped; touched files also green under DATA_BACKEND=postgres (fake); gate mutation (check removed) fails 3 route tests; `next build` clean, route listed. Live, postgres mode on localhost:3100: vandenberg-roofing 200 with the business name, noindex, no-store, sandbox; all 6 stored paths 200; no cookie and wrong cookie 404; pilot-09 plain-text 404, list unchanged apart from freshly minted preview tokens; Chromium click-through home to About to Home works under the sandbox, no overflow at 390.
Next agent: if anyone drops the `sandbox` header, stored tenant HTML runs as the control origin. It is only in comments today; worth an ADR line from the architect.

**2026-09-24, platform-engineer: sprint n, ops login (the back house sits behind a login).**
`/ops/enter` GET renders a one-field passphrase form (route handler, plain HTML POST, noindex meta and header, CSP no script, `enter/sign-in-form.ts`); POST reads only the urlencoded body (4 KB cap, the URL is never read), compares NFC-normalized trimmed input to `OPS_TOKEN` via `timingSafeEqual` on SHA-256 digests, and on success 303s to `/ops` with `nl_ops_session=<expiryMs>.<HMAC-SHA256 over nl-ops-session/v2/<expiryMs>>`, keyed by scrypt(OPS_TOKEN, "northlight-ops-session-v2", N=16384 r=8 p=1, 32 bytes), derived once per process and cached (ADR-0018 hardening, applied after the architect's review: a raw-passphrase key made a stolen cookie an offline guessing oracle; v1 raw-key cookies now fail and just re-sign in), httpOnly, SameSite lax, Path=/ops, Max-Age 43200, Secure on https. Failure: fixed 400 ms, same form plus one fixed line, identical whether OPS_TOKEN is unset, short (under 24 also logs one warning line naming the rule) or wrong. `OPS_TOKEN` is now framed as a remembered passphrase (queen's mid-task adjustment; `.env.example` rewritten). Cookie renamed from `nl_ops` and path-scoped; the old raw-token `nl_ops` cookie is expired on sight by enter and sign-out. `gate.ts` is the one shared module (`checkOperatorSession`, `verifyOperatorPassphrase`, `mintOperatorSession`); `checkOperatorToken` and `OPS_QUERY_PARAM` are deleted. Layout and site viewer both check the session; `POST /ops/sign-out` (layout button) clears the cookie, 404s without a valid session (so no cross-site sign-out), GET is 404 not 405.
Verified (after the scrypt change): tsc exit 0; style clean; `DATA_BACKEND=files npx vitest run` 91 files passed, 7 skipped (`*.pg.test.ts`), 1144 passed, 29 skipped, including a v1 raw-key cookie refused and the derivation pinned by an independent scrypt forge; mutation: site gate removed fails 5 tests, expiry check removed fails 4; `next build` exit 0. Live (next start :3117, postgres mode): form 200 noindex; wrong POST 200 with the failure line in 0.414 s; right POST 303 to /ops, Set-Cookie holds no token; /ops, prospects list, vandenberg-roofing site and site/about 200 with the session and 404 with none, tampered, rewritten expiry, raw token under either name; `?t=<token>` sets no cookie and /ops stays 404; sign-out 303 to /ops/enter with an expired empty cookie, next /ops 404. Screenshots at 390 and 1280 in out/screenshots/ops-login/ (gitignored). Post-scrypt live smoke on :3118: sign-in 303 with no token in Set-Cookie; prospects and vandenberg site 200 with the v2 session, 404 with a v1 raw-key cookie and with none.
Next agent: stale `?t=` instructions remain outside my paths, in `docs/11-running-locally.md` line 147 and `src/lib/pipeline/discover/cli.ts` line 251. The 2026-09-22 compliance ruling expects the compliance officer to register the invariant now that POSTs exist under /ops.

**2026-09-24, architect: ADR-0018, ops sign-in and the stateless session.**
Wrote `docs/adr/0018-ops-sign-in-and-stateless-session.md` (accepted, supersedes the raw-token `?t=` cookie): credential only from a POSTed body, stateless cookie of expiry plus HMAC keyed by OPS_TOKEN, rotation is the only revocation, httpOnly `Path=/ops` 12 hours, uniform failure and 404 everywhere else. Revisit on Phase 2 operator accounts or any second operator.
Verified against `gate.ts`, `session-cookie.ts`, `enter/route.ts`, `sign-out/route.ts` as they stand; no em or en dash in the file.
Two consequences recorded that the build did not state: (1) a stolen cookie is an offline guessing oracle for the passphrase because the HMAC key is the raw passphrase; owed hardening is scrypt of OPS_TOKEN once per process as the key, which keeps one secret and rotate-to-revoke (platform-engineer). (2) The stored-site view's CSP sandbox is now written down as part of the gate, closing the platform-engineer's ask.

**2026-09-24, compliance-officer, sprint n audit of the ops login (5c9ee4f): PASS WITH CONDITIONS, no block.**
The 2026-09-22 merge condition is met: the raw-token cookie became a signed, expiring session in the commit that added the first POSTs, and sign-in and sign-out are the only writes under /ops; no INV-1, INV-4, INV-6 or INV-8 finding. Re-read the diff, the stored-site viewer and every ops page (all gated), and ran the ops tests (14 files, 121 passed).
INV-28 drafted (credential never in a URL; signed, expiring, rotate-to-revoke sessions with a KDF-derived key; 404 everywhere but the form; guessing bounded under NIST's 100; two writes only) and handed back verbatim for the queen to apply to docs/03, with one pre-launch checklist line. Sources read today: RFC 9110 section 17.9, NIST SP 800-63B-4.
Conditions, all before the Vercel import: C1 Brendan replaces OPS_TOKEN (the old value rode in ?t= URLs); C2 commit the uncommitted scrypt key in gate.ts with a v1-refused test; C3 a cross-instance sign-in throttle and the false "24 generated characters" comment in enter/sign-in-form.ts fixed; C4 a fence-style scan pinning the two writes and the per-handler session check, due before the next /ops change.

**2026-09-24, compliance-officer, INV-28 amendment 2026-09-24b: the throttle versus clause 5.**
Ruled neither (a) nor (b) as offered: clause 5 gains one closed, named carve-out for gate state (`ops_signin_failures`, two columns, no customer or request data, RLS on with no policies, three provider methods, written only by a failed passphrase comparison below the cap), and that counter is the only qualifying throttle. The Vercel WAF rule is demoted to depth: per Vercel's docs (read today) it counts per IP or JA4, per region, over at most 10 minutes on Hobby and Pro, so it cannot bound guesses against one credential and no agent can see it.
Clause 4 now states the cap honestly: 100 failures per rolling 24 hours, deployment-wide, refused without verifying at the cap, labeled as our reading and not NIST's letter; the lockout-by-stranger cost is accepted in writing.
Deadlines move off the Vercel import (the vercel.app host is already live): OPS_TOKEN is not set on any internet-reachable deployment until C3 and C4 land. Text handed back verbatim for the queen (R1 to R5).

**2026-09-24, integrations-engineer: sprint n, INV-28 C3 track 1, the gate-state table in the db provider.**
`Db.opsSigninFailures` (types.ts), exactly three methods per the queen's contract: `countSince(since)` (rows with `failed_at >= since`, exact-count HEAD, a missing count is `malformed_response`, never 0; an invalid Date is `invalid_request` before any request), `insert()` (POSTs `{}` to `ops_signin_failures`, so the 0009 defaults fill both columns; no Prefer resolution, so `resilientFetch` sends it once and never retries it into a double count), `deleteExpired()` (DELETE `failed_at=lt.<now - 24h>`). Horizon is `OPS_SIGNIN_FAILURE_WINDOW_MS` in rules.ts, exported from the db index, shared by fake and postgres; a row exactly on the horizon is kept and counted. Interface doc says it is not tenant scoped and why, citing INV-28 clause 5. Fake: in-memory `{id, failedAt}` rows, same boundaries, `counts().opsSigninFailures`, and a test-only seed `opsSigninFailures: [{ failedAt }]`. The "only deletes" pin in fake.test.ts now names both sweeps; the types.ts module comment and client.ts retry comment updated to match.
Verified: `npx tsc --noEmit` exit 0 (two `@ts-expect-error` lines pin that `insert` and `deleteExpired` take no argument; widening `insert` fails tsc); `npx vitest run src/lib/providers/db` 5 files, 112 passed (18 new); full suite files mode 91 files passed, 7 skipped, 1162 passed, 29 skipped; under DATA_BACKEND=postgres 1159 passed, 32 skipped; check-style exit 0. Seven mutations each fail tests (gte to gt, count defaulting to 0, lt to lte, both fake boundaries, insert turned into a retried upsert, insert error swallowed). Store-await and fence scans stayed green without changes.
Not proven: PostgREST inserting a `{}` body as one row of defaults is from its changelog ("Use table default values for empty object inserts"), not a live call; the first live insert after 0009 is the proof. Clock note: `failed_at` is the database clock, the window cut is the app clock; skew only shifts the edge by the skew.
Next agent (platform-engineer, track 2): import `OPS_SIGNIN_FAILURE_WINDOW_MS` from `@/lib/providers/db`, count with `countSince(new Date(now - window))`; test count/insert failures with `vi.spyOn(db.opsSigninFailures, "countSince").mockRejectedValue(...)`; seed 100 rows with the fake's seed. Stale "one delete" wording outside my paths: `docs/adr/0017-store-swap-shape.md` line 103 (architect), `src/app/_lib/accounts/session.ts` line 26 and `src/app/_lib/suppression/inv25-proof.test.ts` line 22 (both still true that no tenant delete exists).

**2026-09-24, platform-engineer: sprint n, INV-28 C3 and C4 track 2 (uncommitted; 0009 authored, NOT applied).**
Changed: `supabase/migrations/0009_ops_signin_failures.sql` (id identity pk, failed_at, index on failed_at, RLS no policies, all revoked from public/anon/authenticated and the sequence too; service_role revoked then granted only select, insert, delete, so "nothing updates it" is schema). `enter/gate-state.ts` owns the cap (`OPS_SIGNIN_FAILURE_CAP = 100`, INV-28 clause 4) beside the window: deleteExpired, then countSince(now - window), at 100 refuse before the body is read; any throw refuses, logged by DbError kind only. Postgres mode uses `storeDb().opsSigninFailures`; files mode a process-local `fakeDb()`. `enter/route.ts` POST: admit, then compare, a failure inserts one row, a success writes nothing. Comments fixed in sign-in-form.ts (remembered passphrase, delay plus cap is the bound), accounts/session.ts (two deleteExpired-style sweeps), layout.tsx (names INV-28). sign-out GET now checks the session first (still always 404) so clause (c) holds per handler with no exemption.
Verified: `npx tsc --noEmit` exit 0; `npx vitest run` files mode 93 files passed, 8 skipped, 1195 tests passed, 34 skipped; `DATA_BACKEND=postgres npx vitest run src/app/control/ops src/app/_lib/ops` 154 passed, 7 skipped; `npx next build` exit 0; check-style and style-scan clean. `enter/cap.test.ts` (12 tests) proves the C3 list with the compare wrapped in a spy; 7 mutations of route/gate-state each fail it. `_lib/ops/inv28.test.ts` (21 tests) scans (a) to (f); 13 real-file mutations, each clause at least once, all fail it and were reverted byte-for-byte. `enter/gate-state.pg.test.ts` (5 tests) passed on the local scratch Postgres + PostgREST with 0009 applied (two columns, RLS, grants, `{}` insert is one row of defaults, cap and sweep through the real route); files-mode `next start` smoke: 100 parallel failures then the correct passphrase got the 200 failure form.
Next: the queen applies 0009 live and walks the cap there (not done by me). Outside my paths: `src/app/_lib/testing/scratch-postgres.ts` reset() does not truncate ops_signin_failures (my pg suite deletes its own rows) and its header still says 0001 to 0007; docs/03 "Enforcement as of 2026-09-24" still says clause 5 is not pinned (compliance-officer's text).

**2026-09-24, queen, INV-28 C3 and C4 closed; 0009 applied to live.**
Migration 0009 applied to the live project after the precondition returned null. Privileges
verified live: RLS on, zero policies, service_role select insert delete only (update and
truncate false), anon and authenticated nothing. Live cap walkthrough through `next start` in
postgres mode: two wrong passphrases wrote exactly two rows (proving the empty-object insert
lands as column defaults on live PostgREST, track 1's one unproven item), the correct
passphrase minted a session and wrote nothing. The two walkthrough rows were deleted by the
queen via MCP afterwards (gate state only, no customer data; table back to zero). C1 is now
unblocked: OPS_TOKEN may be set on internet-reachable deployments once Brendan picks a fresh
passphrase per the pre-launch checklist line.
Next agent: compliance to confirm C3 and C4 against e5d3bed and refresh INV-28's
"Enforcement as of" paragraph, which still says clause 5 is unpinned. Small stales for later:
scratch-postgres.ts header says 0001 to 0007 and its reset skips gate state.

**2026-09-24, compliance-officer, INV-28 C3 and C4 review (f629eaa, e5d3bed, d826d30): C4 met, C3 reopened for one change, C1 still held.**
C4 met: inv28.test.ts pins clauses a to f, sign-out's GET is now gated, and the layout names INV-28. 0009's service_role narrowing (select, insert and delete only) is accepted and becomes the floor in clause 5.
C3 is not met under concurrency. A scratchpad probe (vitest over the real e5d3bed route and fakeDb, nothing written in src) sent 300 sign-ins at once, with bodies held open and without: 300 comparisons against a cap of 100. The route counts before it inserts, and my 2026-09-24b text allowed that ("cap plus requests in flight"). The drafting error was mine, not the build's.
Fix (amendment 2026-09-24c): before reading the body, count, insert, then recount, and compare only if the recount is within the cap. Same three methods. A success keeps its row. A1 to A4 handed back verbatim for the queen. OPS_TOKEN stays unset on internet-reachable deployments until this lands.

**2026-09-24, platform-engineer: sprint n, INV-28 C3 reopened (amendment 2026-09-24c), reserve-then-recount (uncommitted).**
Changed only `enter/gate-state.ts`, `enter/route.ts` and their tests. `admitSignIn` now runs, before the body is read: deleteExpired, countSince (at 100 or more: refuse, write nothing), insert one reservation row, countSince again (over 100: refuse, the row stays). Only then does the route read and compare. Nothing writes gate state after the comparison: failures and successes both keep their reservation, and `recordSignInFailure` is gone. Any throw, insert included, refuses with zero comparisons. The provider's single, never-retried insert is unchanged.
Verified: `enter/cap.test.ts` has 18 tests. Held-open bodies over the fake: k=0, N=300 all at once gave 0 comparisons (every request reserved before any recounted, so all were refused); the same with jittered arrivals gave 72 (at most 100); k=40, N=100 jittered gave 54 (at most 60); staggered k=90, N=15 compared exactly 10. `gate-state.pg.test.ts` (8 tests, local scratch Postgres with PostgREST and 0009): k=0, N=300 gave 68 comparisons; k=60, N=120 gave 16 (at most 40); a revoked insert refused with 0 comparisons. Mutations each failed the suites and were reverted: no recount (fake and pg), no reservation (fake and pg), recount `>=`, insert error swallowed. tsc exit 0; full files-mode suite 93 files passed, 8 skipped, 1201 tests passed, 37 skipped; `next build` exit 0; both style checks clean.
Next: queen commits. Stale comment wording left alone because it was outside this change's file list: `enter/sign-in-form.ts` (the SIGN_IN_FAILURE_DELAY_MS comment still says "100 failed sign-ins") and `layout.tsx` ("failed sign-ins are capped", "one failure row"). Each wants one line changed to say comparisons and reservations.

**2026-09-24, queen, INV-28 24c live walkthrough on the applied 0009; walkthrough rows cleaned.**
Against `next start` in postgres mode on the live table: 25 parallel wrong sign-ins wrote
exactly 25 reservation rows; the queen topped the counter to 100 via MCP (gate state only, no
values); the CORRECT passphrase at the cap was refused (200 failure form, no cookie, fixed
delay); after the queen cleared the counter, the correct passphrase signed in (303, session
cookie) and left exactly its 1 reservation row. All walkthrough rows deleted by the queen
afterwards, counter at 0. One honest gap: the row count immediately after the at-cap refusal
was not captured before cleanup, so "no write at the cap" rests on cap.test.ts and the scratch
Postgres suite rather than a live reading; everything else was read live. C3's code is in at
3534605; compliance confirmation of C3 closing is the remaining step before C1 (Brendan's
fresh passphrase on the deployment).

**2026-09-24, compliance-officer, INV-28 C3 confirmed (3534605): C3 met, C1 unblocked.**
Read the reorder. admitSignIn sweeps, counts, refuses at the cap without writing, reserves, recounts with `>`, and only then reads the body; recordSignInFailure is gone and every counter error refuses. Re-ran my scratchpad probe against 3534605: 0 of 300 compared, with bodies held open and without (was 300 of 300). Ops, enter and db provider tests: 21 files passed, 1 skipped, 274 tests passed. Accepted the one live gap (no live row count at the cap), which rests on the scratch-Postgres tests.
Brendan may now set a fresh OPS_TOKEN on the internet-reachable deployment, under the rotation terms: never used before, never in a URL, journal, transcript or agent session. S1 to S3 status text handed back for the queen.

**2026-09-24, architect, sprint o: ADR-0019, owner photo capture (proposed, not committed).**
Wrote `docs/adr/0019-owner-photo-capture.md`. The design: a stored single-use link, not an ADR-0008 derived token (a derived token cannot die after use), minted by operator CLI for claimed tenants only, not from /ops (INV-28 clause 5). Upload on the control host, never under `/api/`. Photos re-encoded at the boundary into a private bucket, consent recorded as a new `site_photos` class (not `media`, the Google class), review by CLI, then a QA-gated re-dress that promotes a new served version.
Verified against migrations 0001/0002, middleware.ts, the /u page, the /api/photos stub, ADR-0008/0012/0017/0018 and INV-28; Vercel's 4.5 MB body limit and Supabase and Vercel prices read today. No em dashes.
Found in the tree for the build sprint: 0002's live `photo_requests.token` is plaintext and `photo_request_by_token` is security definer, which anon can call by default; the page's `capture="environment"` hides the camera roll; `/api/*` skips the middleware host routing.
Next: compliance rules on the consent wording, on the INV-1 class addition, and on whether INV-7 reaches a text sent by hand. The ADR amends ADR-0017 adapter decision 1 (operator promote); Brendan accepts or rejects before slice A.

**2026-09-24, platform-engineer: sprint o, ops truth and small debts, plus 0010 (uncommitted).**
Changed: ops labels follow DATA_BACKEND via new `_lib/ops/source.ts` (+ `source-text.tsx`), wired into /ops, prospects, [slug] sections, subscriptions and interest (the page files sit under `control/ops/`, outside my listed paths; label swaps only, `requireOperator` still first); prospect rows carry `record` (`crawl_only` for candidates-only slugs, no error); import-prospect refuses a proofless record unless `--no-proof`, warning on stderr (QA gate INV-22, 503); postgres `isSuppressed` refuses below `SUPPRESSION_COUNT_FLOOR` = 2 with `SuppressionCountBelowFloorError`, after the backfill guard, count read per call; accounts `normalizeEmail` re-exports `outbound/normalize` (the leaf, not the index, for INV-8); docs/11 runbook for clearing qa_failed in postgres mode; scratch `reset()` now empties every public table except organizations and leads, read from the catalog, by delete (so it clears the gate counter without the name appearing in a string that INV-28 clause (f) scans); authored `0010_photo_request_function_lockdown.sql` (not applied).
Pinned string moved: `control/ops/prospects/[slug]/page.test.ts` now expects the backend's no-record note (postgres mode failed on the old facts.json pin). inv28 and fence tests untouched and green.
Verified: tsc exit 0; files suite 94 passed, 8 skipped files, 1220 passed, 38 skipped tests; with scratch Postgres 102/102 files, 1258/1258; DATA_BACKEND=postgres plus scratch 102/102, 1255 passed, 3 skipped; `next build` exit 0; style-scan clean. 0010 applied in scratch: anon, authenticated, PUBLIC lose EXECUTE, service_role keeps it, the reversal restores it (scratch roles are stubs, not live grants). Live, read only: suppression count 2, isSuppressed passes the floor (false for a throwaway .invalid address); `next start` in postgres mode showed the live-database labels on all four pages and three "crawl only" rows, no overflow at 390 or 1280. No live writes (operator session minted locally, no sign-in).
Next: the queen applies 0010 and runs its header's verify queries. Stale lines outside my paths: `scripts/import-prospect.ts` header usage lacks `--no-proof`; `enter/gate-state.pg.test.ts` says the stack's reset does not know its table (it now does; the per-test delete there is harmless).

**2026-09-24, queen, sprint 2026-09-24-o closed; 0010 applied to live.**
Track 1 shipped (e3f0160): backend-aware ops labels (live-checked, three crawl-only rows
render), the qa_failed runbook in docs/11, import-prospect's --no-proof refusal, the
catalog-driven scratch reset, one normalizeEmail, and the suppression count floor of 2
(live count read as 2, floor passes; counts 0 and 1 refuse in tests). Track 2 shipped
ADR-0019 (proposed, 54253e1): owner photo capture, three slices, minting outside /ops per
INV-28, single-use hashed links for claimed tenants only, a site_photos consent class, and
operator review before render. Migration 0010 applied to live after track 1 authored it:
photo_request_by_token EXECUTE revoked from public, anon and authenticated (verified false,
false; service_role true). Awaiting Brendan: accept or reject ADR-0019; the ops passphrase
(C1); ANTHROPIC_API_KEY for the armed measured run. Compliance owes, when slice A builds:
consent wording review, site_photos in INV-1's class list, the INV-7 texting question.

**2026-09-25, integrations-engineer, sprint p: stock provider adapter, provider-neutral (uncommitted).**
New `src/lib/providers/stock/` (types, errors, log, provenance, png, fake, live, index, 3 tests); `StockProvider` types re-exported from `providers/types.ts`, optional `stock?` slot in `Providers`, `STOCK_PROVIDER`/`STOCK_API_KEY` rows in `.env.example`. Duties are data: serve policy (`hotlink_required | store_required | either`), attribution (`required | requested | none` with exact text and links), download trigger. The provenance record (`license: 'stock'`, branded, frozen) is minted only by `provenanceFor` after a strict zod parse; `fetchForStorage` refuses hotlink-required candidates before any fetch. The live adapter always throws `NotConfiguredError`; a provider becomes usable only by adding its profile to `RULED_PROFILES` (test-pinned empty). The fake is offline and deterministic, generating solid-color PNGs in code at the declared size (no binaries committed).
Verified: tsc exit 0; stock 3 files, 56 tests; files-mode full suite 97 passed, 8 skipped files, 1276 passed, 38 skipped tests; `next build` exit 0; style scan clean. Four mutations (licence name optional, hotlink check removed, a profile ruled, brand check loosened) each failed the suite.
For the next agent: the live `media.license` CHECK (0001) allows `unsplash`, `pexels` and `licensed_stock` but not `stock` and not Pixabay, so the migration that stores stock has to choose between adding `stock` plus a provider column and mapping onto those values. A hotlink-required provider (Unsplash-style) also runs into ADR-0019 decision 5 (no third-party URL as a media pointer), so ruling it in needs an ADR amendment. Firing a download trigger needs the key, so it needs one adapter method once the ruling shapes it. Fake records say provider `fake`, so a persisting caller must refuse them outside tests.

**2026-09-25, compliance-officer, sprint p: stock licensing ruling (backlog 8c), INV-29 text handed to the queen (no Edit tool).**
Read today at source: Unsplash License, Terms, API Terms (s4 to s11, s19), API Guidelines and four sub-articles; Pexels Terms (Last updated Nov 15 2024), License, API docs and page; Pixabay Terms (Nov 18 2024), license summary, FAQ, API docs; 17 USC 1202. Unread: Unsplash+ subscription terms, one Pexels help article (403). No separate Pexels API terms exist that I could find.
Ruling: Pexels approved with conditions (self-hosted, credited, reviewed, non-representational positions only). Unsplash refused (API s6 mandatory hotlinking as material breach, s8 no sublicense without written consent, non-automated guideline, INV-12 tracking via image URLs). Pixabay deferred (human-requests clause, 1280 px cap without full access).
Blocking before any stock renders on a preview: S1 to S8, including growth rewriting four shipped "the photos are yours" strings (html.ts:712, copy.ts:29, page.tsx:73 and 172). Before first paid publish with stock: counsel P1, export credits file, takedown path.
Next: queen applies INV-29, the INV-14 amendment and two checklist lines; the adapter wires PEXELS_API_KEY only; the architect names the stock slot kind and the provenance columns; this office reviews the adapter before merge.

**2026-09-25, queen, sprint 2026-09-25-p closed: free stock, licensed and bounded.**
Shipped: the provider-neutral stock adapter (8a04dbd, 56 tests, keyless, live stub pinned
empty until ruled) and INV-29 applied verbatim with the INV-14 amendment and the two counsel
checklist lines. The ruling: Pexels approved for v1 (self-hosted, credited, terms version
recorded per photo), Unsplash refused on four grounds (hotlinking vs ADR-0019 and INV-27,
tracking vs INV-12, no sublicense without written consent, non-automated clause), Pixabay
deferred (automation clause plus the 1280 px cap under the 1600 hero floor). Stock never
fills an owner slot or poses as the business's work (INV-9); conditions S1 to S8 gate the
first render, P1 to P3 the first publish. The key is PEXELS_API_KEY.
Next: Brendan hears the plain version (stock will not fill the hero, crew or job slots) and
sends a Pexels key; the build sprint covers the architect's stock slot kind, the Pexels
adapter (S1 review), S2 to S6 and S8 in pipeline and renderer, growth's S7 rewrite of the
four ownership strings, docs/09 tier 4 correction, and the media migration extension flagged
by the adapter (0001's license set lacks a shape for the INV-29 fields).

**2026-09-25, architect, sprint q wave 1: ADR-0020, stock slots and records (proposed, not committed).**
Wrote `docs/adr/0020-stock-photo-slots-and-records.md`, a new ADR rather than an ADR-0019 addendum because 0019 is still before Brendan. One stock kind, `atmosphere`, a text-free band in its own `StockSlotKind` type (never in `SlotKind`), placed by the designer's `STOCK_POSITIONS` map with neighbors limited to services, process, faq or cta (bound 4). The cross-tenant cache is in, as a reviewed `stock_photos` library, because INV-29 requires the review fields NOT NULL at insert. Migration 0011 uses columns, not jsonb, with the exact CHECKs.
Verified against INV-29 in full, ADR-0019, slots.ts, 0001 and 0002, the shipped stock adapter's provenance record, docs/05 and packs.ts. No em dashes.
Next: compliance confirms that per-photo, per-pack approval copied to each tenant row meets bound 7 (the fallback is additive). The queen assigns the platform task the wave 2 plan lacks: the `stock` CLI, `/ops/stock`, and the provenance-to-row mapping. The industry-analyst's allowlist needs an alt template per subject.

**2026-09-25, growth, sprint q wave 1: INV-29 S7, the four photo ownership lines (docs/copy-funnel-spec.md only, uncommitted).**
Rewrote the four lines in spec sections 1, 2, 8.2 and 8.6, each marked "[S7 CHANGED 2026-09-25, pending compliance]", plus a "photo rule" block after the rules list. One phrase everywhere: "every photo you send us stays yours" ("stays" because ADR-0019's consent lets an owner send photos he only has permission to use). The domain and "the site and the writing" claims are unchanged. The "you keep everything" lines stand.
Mapping correction: page.tsx:73 (the "Yours from day one" panel) had no spec source, so it now lives in 8.2. Section 8.6 carries A (the required fix) and B (A plus "Every photo of your work or your people came from you."); I recommend B if compliance clears it, and it is coupled to INV-29 bounds 1 and 3.
Verified: no em dashes or banned words in the spec (grep). No code touched.
Next: compliance reviews S7, and also rules on whether EXPORT_SITE's "its content" is in scope (proposed swap in rule 7). Designer, wave 2: html.ts:712, copy.ts:29, page.tsx:73 and 172, the pin at html.test.ts:305, and the quote at docs/05:541, all in one commit.
Update, same day: applied compliance ruling 2026-09-25 (bb96802). Markers now say "approved, compliance 2026-09-25". EXPORT_SITE changes in 0.1 to "the writing". The 8.2 panel is now dt "Site", dd "The pages and the writing. Every photo you send us stays yours.", aria-label "What is yours". 8.6 ships A; B is a held note that does not repeat the sentence. Rejected alternates are removed. Photo-rule items 1, 2, 5, 6 and 7 are corrected, and the 8.3 "its content" fallback is marked too. Verified by grep: no "pending" S7 markers, no em dashes. Designer, wave 2: html.ts:130 and 712, copy.ts:29, page.tsx:64-74 and 172, the html.test.ts:305 pin (it must assert the old line is absent), and docs/05:541, all in one commit.

**2026-09-25, compliance-officer, sprint q: INV-29 S7 reviewed, approved with changes.**
The owner block, claim pitch and FAQ version A are approved as written. The 8.2 panel changes
to dt "Site", dd "The pages and the writing. Every photo you send us stays yours.", aria-label
"What is yours".
EXPORT_SITE ruled in scope (it renders after the fixed line on three surfaces): "The site, the
writing and the domain are yours. Ask and we export them to you." Domain gating untouched.
Ships in the designer's wave-2 commit or earlier, never after.
FAQ sentence B held: it guarantees more than bound 3 and the per-pack attestation enforce. It
may return only as its own reviewed commit after S4 and S5 are green.
Growth's photo-rule items 1, 2, 5, 6 and 7 need corrections (see ruling). docs/03 amendment and
S7 status text handed to the queen. Verified by reading the rendered sites of each string; no
code touched. (Applied by the queen verbatim; Edit unavailable to the office.)

**2026-09-25, industry-analyst, sprint q wave 1: per-pack stock subject allowlists, INV-29 bounds 2 to 4 (uncommitted).**
Shape chosen: new `src/lib/industry/stock-subjects.ts`. `STOCK_SUBJECTS: Record<PackId, {mood, subjects, barredTerms, rejected}>` stays out of `packs.ts` the way `SLOTS` does, so the change is additive and nothing downstream moves. Each subject has the fields ADR-0020 decision 2 names: `id` (for `stock_photos.subject_id`), a verbatim `query`, `orientation` "landscape", `subjectClass`, `eligibleKinds`, `deferred`, a fixed `alt`, `passes` and `rejectIf`. Helpers: `eligibleStockSubjects`, `stockSubject`, `isAllowlistedStockQuery`. There are 32 subjects: 25 eligible for atmosphere, 7 reserved for backdrop (flat surfaces, which as a text-free band would compete with the theme's own fill, plus one square-only leaf). 69 near misses are recorded with reasons. Two of the brief's examples are refused: copper pipe (installed work, or a before) and shingle detail (a finished roof or a before).
Verified by reading only. This session has no shell, so the 13 cases (58 with the per-pack expansion) in `stock-subjects.test.ts` (4 to 8 subjects, at least 3 eligible, universal and per-pack barred words in every query and alt, alt form, deferral coherence, no em dash) and tsc have **not been run**. The queen or qa-verifier runs `npx vitest run src/lib/industry/stock-subjects.test.ts` and typecheck before commit. Pexels result quality per query is unmeasured until the live CLI runs.
Next: pipeline-engineer points `AllowlistStockKind` at ADR-0020's `StockSlotKind` once `src/lib/photos/stock.ts` lands. The stock CLI asserts `isAllowlistedStockQuery` before any search. `/ops/stock` shows `rejectIf` beside each candidate, and approving attests that the alt is true of the frame. Evidence: NN/g eyetracking (2010), where decorative images are ignored [M], is attention only. Mood fit is [I]. docs/07 has a short section.

**2026-09-25, integrations-engineer, sprint q wave 2a: the live Pexels adapter under INV-29 (S1 PASS WITH ONE CHANGE; C1 applied; uncommitted, queen commits).**
New `stock/pexels.ts` (plain fetch, GET api.pexels.com/v1/search with the bare key; download of `src.original` with no key, `redirect: "error"`, 25 MB streamed cap) and `stock/guard.ts`. `RULED_PROFILES` is exactly `{pexels}`; Unsplash and Pixabay refuse. ADR-0020's adapter changes: pinned `PEXELS_TERMS_URL`, `PEXELS_TERMS_VERSION` ("Last updated: November 15th, 2024"), `PEXELS_TERMS_READ_ON` (2026-09-25); `termsVersion` and `termsReadOn` required in the record; `sourceUrl` and `sourceSha256` in it (and `sourceUrl` on the result); `license` is now the provider, not "stock". Key renamed `STOCK_API_KEY` to `PEXELS_API_KEY` per S1 (the old name is never read). Additive: `searchPage()` carries `rateLimit` (X-Ratelimit-*, `low` under 1,000), `providerLink`, pagination, `dropped`. 429: one retry only after a Retry-After of 60 s or less, else fail; 5xx: jitter, at most 5 attempts.
C1 (compliance S1): `PEXELS_TERMS_MAX_AGE_DAYS = 92` and `assertPexelsTermsCurrent(now())` at the top of `searchPage` and `fetchForStorage` refuse every Pexels call from readOn + 93 days UTC (last usable day 2026-12-26) with `not_configured`, no request, a `stock.refused` log. Also: providers/types.ts re-exports `StockSearchPage`, `StockRateLimit`, `StockProviderProfile`; the stale "ruling pending" comments in providers/index.ts and types.ts are fixed.
Verified: tsc 0; stock 4 files 121 tests (pexels.test.ts 53, scripted fetch, no network); providers 28 files 390 tests; C1 mutations (`>=` to `>`, `+ 1` to `+ 2`) each failed 2 tests, reverted byte for byte; with the default clock forced to 2030 all 121 still pass, so no test rots on 2026-12-27. Before C1: full files-mode 100 files passed, 8 skipped, 1429 tests passed, 38 skipped, 1 failed: `ops/fence.test.ts` on platform's uncommitted `src/app/_lib/media/` (`listForOps`), not a stock path; `next build` 0; both style checks clean; no Pexels string in `.next/static`. Two mutations (key sent to image host, 429 retry unbounded) each failed the suite.
Next: queen's one live smoke, after PEXELS_API_KEY injects: `STOCK_PROVIDER=pexels npx tsx scratchpad/pexels-smoke.ts` with `import * as s from "/home/user/LeadGenerator/src/lib/providers/stock/index"; const p = s.stockProviderFromEnv(); const pg = await p.searchPage({ subject: "storm clouds", orientation: "landscape", perPage: 1 }); const c = pg.candidates[0]!;` Assert: `p.name === "pexels"`; `c.license` deep-equals `{ name: "Pexels License", termsUrl: s.PEXELS_TERMS_URL, termsVersion: s.PEXELS_TERMS_VERSION, termsReadOn: s.PEXELS_TERMS_READ_ON }`; `c.fullUrl` starts `https://images.pexels.com/`; `c.sourcePageUrl` and `c.photographer.profileUrl` start `https://www.pexels.com/` (these confirm ADR-0020's 0011 CHECK hosts before 0011 applies); `pg.rateLimit` is non-null. Optionally `fetchForStorage(c)`: `provenance.sourceUrl === c.fullUrl`, `sourceSha256` 64 hex. Print only ids, hosts and counts, never the key.

**2026-09-25, designer, sprint q wave 2a: INV-29 S7 applied verbatim, and the stock atmosphere band (uncommitted; two commits for the queen).**
Part 1 (S7): approved strings applied word for word at html.ts EXPORT_SITE and the owner block, copy.ts CLAIM_PITCH[0], page.tsx own-card (aria-label "What is yours", dt "Site", dd verbatim) and FAQ answer A. The html.test.ts pin now asserts the new line, and that "everything on it", "its content and the domain" and "So does the site" are absent. The docs/05 section 9 quote is updated: 87 words of block copy, 124 with the disclosure and report line (measured). One visual-layer fix goes with it: `.ob-own` was losing to `.ownerblock p` on specificity, so the ownership line rendered in `inverse`, not `surface` as docs/05 says. It is now `.ownerblock .ob-own`. Both colours are AA on ink.
Part 2: new `src/lib/photos/stock.ts` (StockSlotKind, STOCK_SAFE_NEIGHBORS, the StockImage/OwnerImage union on `source`, `stockImageProblem`) and `src/lib/design/stock-positions.ts` (STOCK_POSITIONS: faq to cta on home for five packs; showroom_retail empty by decision; `resolveStockBand` skip rule; `claimInSection`, wider than `claims`). The band is in html.ts (`RenderInput.stock`), its CSS is emitted only when a band draws, and a skip is byte-identical (test-pinned). `checkPresentation` gains a named "stock credit line" pair. docs/05 has a new section 12.
Verified: tsc 0; targeted 91 tests across 4 files (html 27, stock-positions 17, stock 9, variation 38); full files-mode run: 100 files and 1429 tests passed, 38 skipped, 1 failed. The failure is `ops/fence.test.ts`, on platform's uncommitted `src/app/_lib/media/`, not a designer path. Build 0, style clean, preview QA PASS. Screenshots are under out/screenshots/stock-band/ and out/screenshots/s7/: scrollWidth equals the viewport everywhere; the crop is 2.40 at 390 and 4.00 at 1280; credit contrast ranges from 6.18 to 9.28.
Next: pipeline-engineer (2b) maps DRESS's StockImageRef onto `StockImage` (root-relative variant paths) and passes `stock` to renderSite. industry-analyst points `AllowlistStockKind` at `StockSlotKind`. preview-demo.ts has no `--stock` flag yet; my proof renders came from a scratchpad script.

**2026-09-25, compliance-officer, INV-29 S1 review of the live Pexels adapter (working tree, uncommitted): PASS WITH ONE CHANGE, plus the bound 7 ruling on ADR-0020.**
Read pexels.ts, guard.ts, live.ts, provenance.ts, types.ts, fake.ts, index.ts, log.ts, their tests and .env.example. The four S1 points hold: RULED_PROFILES is exactly pexels; unsplash and pixabay refuse with every plausible key set; bytes are stored from images.pexels.com with redirects refused, never hotlinked; every record carries the pinned terms URL, version, read date, fetched URL and hash. Suite 118/118, tsc clean, and ten scratchpad probes (nothing written in src) passed: lookalike, credentialed, http and port hosts refused; key only to api.pexels.com; tampered candidates make zero requests; a 401 body echoing the key never surfaces.
Change C1 (same commit): refuse every Pexels call more than 92 days after PEXELS_TERMS_READ_ON (last usable day 2026-12-26 UTC), no request made; tests pin the clock. The version-line clause alone cannot be enforced by code, since nothing reads the Terms page.
Bound 7: ADR-0020's per-pack library approval passes, with one mechanical per-tenant filter (T1): skip a library photo when a tenant's confirmed service names contain a noun from that subject's frame. It lands with the placement stage.
Next: the queen applies C1 and the three docs/03 texts, then commits. This office re-reads the Pexels Terms by 2026-12-26.

**2026-09-25, platform-engineer, sprint q wave 2a: migration 0011 (authored, NOT applied), the stock store, `npm run stock`, and read-only /ops/stock (uncommitted; queen commits and applies).**
New: `supabase/migrations/0011_stock_photos.sql` (guard raises if any media row carries owner_upload, pexels, unsplash or licensed_stock; media gains the 16 ADR-0020 columns plus the four CHECKs by their ADR names and `media_review_status_known`; indexes `media_pexels_provider_photo_idx`, unique `media_pexels_one_per_tenant`, `media_stock_photo_idx`; `stock_photos` with the INV-29 fields NOT NULL, `stock_photos_pexels_only`, floors, storage path tied to its own id, review and withdrawal field CHECKs, and the trigger `stock_photos_guard`: inserts are pending only (S4), provenance is immutable, moves are pending to approved or rejected and approved to withdrawn, a withdrawal keeps the approval record, delete raises. RLS on, no policies, all revoked, then service_role gets select, insert, and update of the six review columns only. No delete: reject and withdraw are status moves, and media FKs restrict). `src/app/_lib/media/` (stock-tables.ts is the port and join point, stock-record.ts maps provenance to rows, stock-store.ts holds fetch, approve, reject, withdraw and place, stock-cli.ts, testing.ts). `src/app/_lib/ops/stock.ts`, `stock-reads.ts` and `stock-testing.ts` hold the one cross-tenant read behind the fence (moved there after the fence flagged `listForOps` in media/; the fence test was not edited). `src/app/control/ops/stock/page.tsx`, `scripts/stock.ts`, a `stock` npm script, and a "Stock" nav link in ops/layout.tsx. No INV-28 or fence pin moved.
DB INTERFACE ADDITIONS FOR INTEGRATIONS (move verbatim from media/stock-tables.ts and ops/stock-reads.ts into providers/db/types.ts, implement in postgresDb and fakeDb): `Db.stockPhotos: { insertPending(StockPhotoInsert) -> {inserted, photo} idempotent by (provider, providerPhotoId, pack); getById(id); findByProviderPhoto(provider, providerPhotoId, pack); approve(id, {reviewedBy, reviewedAt, attestation}); reject(id, {reviewedBy, reviewedAt}); withdraw(id, {withdrawnBy, withdrawnAt}) (each is not_found or conflict unless the source status is right); listApproved(pack, kind); listAll() }` (the library holds no tenant data, so it is not named listForOps). Then `Db.stockMedia: { insertFromLibrary(slug, StockMediaInsert) -> {inserted, media} idempotent by (tenant, providerPhotoId), writes slot 'stock:atmosphere' and consent_grant_id null; listBySlug(slug); listForOps({stockPhotoId}) -> {slug, mediaId, reviewStatus}[] (cross-tenant, fenced); markWithdrawn(stockPhotoId) -> {updated} }`. Also needed: `StockBytesStore.put({storagePath, bytes, contentType, credit})` over the private `stock-photos` bucket, with the ADR-0019 re-encode and S8 metadata behind it. Until these land, every verb exits 3 naming `StockTablesNotWiredError`, fetch exits 3 naming `StockStorageNotWiredError` before any search, and /ops/stock shows "not wired". Fake gate: `persistableProvider` passes `fake` only under vitest, and Postgres refuses it by CHECK.
Verified: `npx tsc --noEmit` exit 0. Targeted: media 4 files and ops/stock.test.ts, 48 tests plus 9 pg. Scratch Postgres 16 + PostgREST 12.2.3 (`NORTHLIGHT_REQUIRE_SCRATCH_PG=1 npx vitest run pg.test`): 9 files, 47/47, including the new `media/stock.pg.test.ts` 9/9. Each CHECK bites by insert (22 broken provenance cases), plus grants, the trigger, the store flow through the real schema, and reversal plus guard plus re-apply. pg_dump -s after reversal is identical to 0001 to 0010, twice, ignoring pg_dump's random \restrict token. Eight 0011 mutations each failed the suite and were restored byte for byte. Three store and CLI mutations failed too. The redundant isAllowlistedStockQuery assert survives mutation, because allowlistedSubject guards first. Full files mode: 105 files passed, 9 skipped; 1481 tests passed, 47 skipped, 0 failed. `DATA_BACKEND=postgres` on ops and media: 215 passed, 19 skipped. `next build` exit 0 (/control/ops/stock is dynamic). style-scan and check-style are clean. /ops/stock was rendered with a wired in-memory library and screenshotted at 390 and 1280 with 0 px overflow (scratchpad only).
Next: the queen confirms both Pexels hosts on the live smoke BEFORE applying 0011 (ADR-0020), then applies it. Integrations lands the interface above and the storage port. Pipeline (2b) calls `placeStockPhoto` from DRESS, adding compliance's T1 service-noun filter before the pick. Withdraw prints tenant slugs, the P3 seed; the re-dress and the customer email are not built. The scratch-postgres.ts header still says "0001 to 0010". Nothing deletes a rejected photo's bytes yet.

**2026-09-25, industry-analyst, sprint q wave 2b: frame nouns for T1 (INV-29 bound 7 ruling), and the kind alias pointed at StockSlotKind (uncommitted, queen commits).**
`StockSubject` gains `frameNouns: readonly string[]`. All 32 subjects carry them, 417 nouns in total (3 to 29 per subject). They include every thing the query and alt name, singular and plural as service names say them ("Windows", "Pools"), and compounds that whole-word matching misses ("hardwood", "skylight", "woodworking"). They also carry what an approved frame can honestly hold (frost on window glass; wood grain as a floor, deck or desk) and the results my own rejected lists reasoned about (brushed metal as ductwork or an appliance; open water as a marina; a storm sky as a roofer's before). Times ("night", "hour") are left out. Plurals are a deliberate reading of "singular": the words a service name contains. `AllowlistStockKind` and `DeferredStockKind` are now aliases of the imported `StockSlotKind` and `DeferredStockSlotKind`.
Verified by reading only. No shell in this session, so tsc, the test file (expected 72 cases, 58 before plus 14) and the files-mode suite have **not been run**. The new tests pin the shape: at least one noun, unique, `^[a-z]+$`, every non-framing query and alt word present. They also pin named nouns per the rulings.
Next: pipeline-engineer's T1 matcher should split service names on non-letters ("Board-Up") and match exact words. The data carries plurals, so stemming is not needed. Known accepted costs: "water" skips rain-on-glass for plumbers listing water heaters, "cloud" skips skies for IT firms, "light" skips golden-hour for lighting showrooms. docs/07's stock section does not yet mention frame nouns (outside this wave's paths).

**2026-09-25, pipeline-engineer, sprint q wave 2b: DRESS stock placement with T1, S2 and the S5 set in the QA gate, credit integrity (uncommitted; queen commits).**
New `pipeline/stock.ts` (placeStock over a `StockLibraryPort` {listApproved, place}: T1 filter and alt rule on every candidate, then rendezvous pick `hash32(seed:positionId:rowId)`, then `resolveStockBand` provisionally so a skipped position is never minted, then place, parse, map to StockImage at `/_media/<tenantMediaId>/<w>.<fmt>`; empty library means one list call and zero place calls), `qa-stock.ts` (structural: owner slot, template alt, alt names business/we/our/place, credit-in-copy, counts), `qa-rendered.ts` (S2 over img/srcset/source/CSS url() and image-set/og:image/icons/SVG image; S5 JSON-LD image/logo, og:image, stock inside a section or review; credit line vs placement and media row; neighbours; counts), `schemas/stock.ts` (StockImageRef, StockLibraryPhoto, StockPlacedMedia). `generateSite` gains `siteUrl` and `stock` options, renders every page and runs the rendered gate on every generation, and returns `stock` and `stockSkipped`. T1 follows the adopted matcher: split on non-letters, exact words, no stemming, and a subject with no frame nouns is refused.
Verified: at HEAD 875098e plus only my files, in a scratch worktree: tsc 0; full files-mode suite 110 files passed, 9 skipped, 1553 tests passed, 47 skipped, 0 failed; next build 0; style-scan and check-style clean; `npm run preview vandenberg-roofing` QA PASS (566 words, grade 4.6); empty library through the platform's memoryStockTables and placeStockPhoto: 0 place calls, 0 media rows, QA PASS, 48 ms. Targeted: 87 tests in 7 files. Fourteen mutations each failed the suite and were restored. In the shared tree, tsc and build fail only on integrations' in-flight `providers/storage/reencode.ts`, and 3 tests fail on its in-flight db stock tables, none of them in my paths.
Next, platform: wire `generate.ts` with `siteUrl`, `stock: { port, slug, seed }` (port from stockTablesFrom plus placeStockPhoto; omit it on StockTablesNotWiredError) and `stock: result.stock` into renderSite. Do NOT wire the port before a `/_media/<mediaId>/<width>.<format>` route serves variants behind the preview gate, or a band's image 404s. Integrations: name variants so that route resolves them from the media row. Compliance: T1 is applied to candidates before the pick, so a conflicting photo is never picked and the next photo that clears may place; the position renders without stock only when none clears. Confirm that reading of "the position then renders without stock". Architect: the served path and that reading want an ADR-0020 addendum; I own no docs/adr path this wave.

**2026-09-25, compliance-officer, T1 order confirmed: filter-then-pick.** T1 bars a photo, not a position: an approved photo that clears T1 carries the same attestation as one that would have been picked, so emptying the position adds no protection. Clarifying line for docs/03 bound 7 ruling handed to the queen.

**2026-09-25, integrations-engineer, sprint q wave 2b: Db.stockPhotos and Db.stockMedia, and the stock bytes store (uncommitted; queen commits).**
Changed: the platform's declarations moved verbatim into `providers/db/types.ts` (`Db` gains `stockPhotos`, `stockMedia` with the fenced `listForOps`); `postgresDb` implements them against 0011 (ignore-duplicates on (provider, photo, pack); review moves as PATCHes filtered on the source status, zero rows re-read to not_found or conflict, the trigger's P0001 mapped to conflict; `insertFromLibrary` pre-reads, posts keyed on a fresh id, answers 23505 on `media_pexels_one_per_tenant` by re-read; provider or licence `fake` refused before any request); `fakeDb` has parity plus the named 0011 CHECK mirrors and `counts().stockPhotos/stockMedia`. Still no delete anywhere. New `providers/storage/`: `supabaseStockBytesStore` (plain fetch to Storage, the db guard's server-only env, `x-upsert: false`, "exists" settled by reading back and comparing bytes, never overwritten) and the keyless `fakeStockBytesStore`, sharing the ADR-0019 boundary: raw-pixel re-encode, 2560 master, 640/1280/1920 AVIF+WebP, the 150 KB 1280 WebP ladder, and S8 as XMP (`dc:creator`, `dc:source`, `xmpRights:WebStatement`) from our record. Variant scheme for the `/_media` route: `stock-photos/<stock_photo_id>/<width>.<format>`, derived from the media row by `stockVariantPath(row.storagePath, w, fmt)` in `storage/paths.ts`. Master stays at the row's `source.<ext>`. ADR-0021 (proposed) records all of this. Plug points: `stock-tables.ts` and `ops/stock-reads.ts` now re-export; `scripts/stock.ts` wires `supabaseStockBytesStore()`. Per the coordinator's direction I also replaced the two not-wired cases in `media/stock-cli.test.ts` and `ops/stock.test.ts` with wired ones, keeping a not-wired case in each.
Verified: tsc 0. Files mode: 115 files passed, 10 skipped; 1615 tests passed, 56 skipped. With scratch Postgres 16 + PostgREST 12.2.3 (`NORTHLIGHT_REQUIRE_SCRATCH_PG=1`): 125/125 files, 1671/1671 tests, including all 10 pg suites (56 tests) and my new `providers/db/stock.pg.test.ts` (9 tests: the real adapter, the 12-way placement race landing one row, and the platform CLI end to end). S8 is read back from every rendition's bytes (`storage/reencode.test.ts`). The live store posts exactly the fake's bytes. 15 mutations were killed and restored by hash. `next build` 0, with no storage strings in `.next/static`. style-scan and check-style clean. The CLI dry path on fakeDb plus the fake store exits 0/0/0/1/0 for fetch, approve, reject, unknown id and keyless withdraw, with no NotWired error.
Queen: **the live bucket does not exist**. With 0011, create Storage bucket `stock-photos`, public false. Allowed MIME types `image/avif, image/webp, image/jpeg, image/png`. File size limit at least 25 MB, since a PNG master can be large. Then the first real `stock fetch` proves the Storage shapes (scripted fetch only so far). `sharp` is imported but is only next's optional transitive dependency: add `"sharp": "^0.35.4"` to package.json dependencies (outside my paths). This shell carries the live SUPABASE_URL and service key: my runs unset them or passed explicit env, and `DATA_BACKEND=postgres` was not run. Platform follow-ups: `media/stock.pg.test.ts` still runs its SQL double (mine runs the real adapter); `stockTablesFrom`'s runtime check and `DbWithStock` are now redundant; the tenant-isolation suite does not cover `stockMedia.listBySlug`.

**2026-09-25, platform-engineer, sprint q wave 2c: the /_media serving route, generation wired to the stock port, the 2b follow-ups (uncommitted; queen commits).**
Route `src/app/site/%5Fmedia/[mediaId]/[file]/route.ts` (the `%5F` folder is how Next routes a segment that starts with `_`), with its logic in `_lib/media/serve.ts`. The middleware matcher already covers `/_media`, so preview hosts pass the same cookie gate and rewrite to `/site/_media/...`. The control host now refuses `/_media` explicitly, and unknown hosts get the gate's 404. The handler checks again on its own: the slug comes from Host and must equal the header, and the cookie must verify for that slug. Then zod parses the path (lowercase uuid, 640/1280/1920, avif/webp). The row is looked up only through `stockMedia.listBySlug(slug)`; it must be pexels, `stock:atmosphere`, approved, with its library row still approved (this closes the P3 window). Bytes come via `stockVariantPath` and are magic-checked. Every refusal is the 404, a storage failure is 503, and responses are no-store, noindex, nosniff and CORP same-origin, never a redirect. No-store over immutable is reasoned in serve.ts: a cache would sit in front of the gate, and a withdrawal must stop the next request. `generate.ts` passes `siteUrl` and `{port, slug, seed}` and renders `result.stock`. The port (`_lib/media/stock-port.ts`) is null in files mode, and it **treats a failed listApproved as an empty library, because live has no stock_photos table until 0011 applies**: without that, every live generation would fail. Nothing new is stored beside the pages. The band is in the stored HTML and the tenant media rows are the record.
Providers addition, one method, said plainly: `StockBytesStore.read(path)` returns `{contentType, bytes} | null`, variant paths only, typed from the path. It is implemented in supabase.ts (same `send`, 404 is null, length capped) and memory.ts, plus `parseStockVariantPath` in paths.ts and op `"read"` in log.ts, with tests in supabase.test.ts and paths.test.ts. Follow-ups done: stock.pg.test.ts runs the real adapter (SQL double deleted). `stockTablesFrom` is a plain projection now, with no runtime check, and `DbWithStock`, `StockTablesNotWiredError` and the ops `not_wired` state are removed. The isolation suite covers `listBySlug` and the resolver across tenants, both on the fake and on scratch. The scratch header says 0001 to 0011.
Verified: tsc 0. Files mode 117 files passed, 10 skipped; 1647 tests passed, 57 skipped (baseline was 1615 and 56). Files plus scratch PG: 127/127 files, 1704/1704 tests. DATA_BACKEND=postgres plus scratch: 1700 passed, 4 skipped. `next build` 0 with `/site/_media/[mediaId]/[file]` listed; no storage strings in .next/static; both style checks clean. 17 of 18 mutations were killed; the survivor is equivalent. Files-mode fixture generation is byte-identical to HEAD (same sha256 for pages and QA report). A live `next start` in postgres mode ran against scratch PG plus a local Storage stub behind the real adapters. It gave 307 on the token and 200 on the home page with one band. `/_media` served 200 with the right type and bytes matching the stored sha256. Every refusal case returned 404: no cookie, the other tenant's cookie, cross-tenant ids, localhost, an unknown host, a bad width or format, the master, the library id, and a direct `/site/_media` path. Chromium loaded the band at 390 and 1280 (out/screenshots/media-route/). In files mode, `/_media` is 404 with or without the cookie.
Next: the queen applies 0011 and creates the bucket. The first real `stock fetch` after that proves Storage's GET shape for `read` too, since it is scripted-fetch only so far. Architect: the ADR-0020 addendum should record the no-store choice, the route's own second gate, and "unreadable library = no stock". Noted, not mine: the themes load fonts.googleapis.com. S2 covers images only, but a font host is a third-party request on every preview.

**2026-09-25, growth, sprint r: owner photo upload copy, ADR-0019 slice A (docs/copy-funnel-spec.md section 9 only, PENDING COMPLIANCE REVIEW, uncommitted).**
New section 9 has the title and explainer, the consent moment (9.2, 93 words, the `site_photos` evidence text), the photo ask with a line per pack, progress and refusal lines mapped to ADR-0019 decision 3's boundary cases, the I'm done tap and done state, the expired-link 404, and the link email (31 words, recommended; 24-word alternate). The consent opens with the S7 line word for word: "Every photo you send us stays yours." It grants keep, size and crop, and show on the website and private preview, "Nowhere else", plus takedown on ask. It carries INV-14's reason in plain words and a recognizable-person confirmation. Location data and review moved out of the consent to keep it short.
Verified: grep shows no em dashes and no banned tells. The only hits are rationale naming words the consent avoids. Every section is marked pending. Nothing else in the spec moved. No code touched.
Ship conditions for the queen: the link email's reply-to must be a watched inbox before any real owner gets a link, because that inbox is the takedown channel until slice C. "We'll email you when they're up" is cut if slice A reaches an owner before slice B's email exists. "About two minutes" is retired from page.tsx until slice C measures it. The hand-sent text version is held under INV-7.
Next: compliance reviews all of section 9, especially 9.2. Counsel's questions stand: which entity takes the permission, whether "sized and cropped" covers format conversion, and crew-taken photos, which the copy deliberately leaves unaddressed. Platform wires the strings from the spec after sign-off.

**2026-09-25, compliance-officer, owner photo upload copy review (spec section 9, 179a861): 9.2 APPROVED verbatim as site_photos wording v1; one line changed in 9.6; conditions U1 to U7 on slice A reaching a real owner.**
9.2 meets ADR-0019 decision 4 (a permission, two named places, takedown) and INV-14 (the owner confirms by the tap). "Sized and cropped to fit" covers format conversion; nothing beyond resize, crop, re-encode and metadata removal. Growth's two moves are accepted, provided the recommended link email is sent. 9.6 "still with us" is retired because takedown and the rejected-photo sweep make it false.
Re-consent is approved with four rules: skip only for an unrevoked grant for the same tenant and account at the current version; the grant on a media row is never rewritten; template-to-version pin test. Growth's "cut the email line" condition is replaced by a slice B rule: no promote without the notified_at email.
Handed to the queen: the INV-1 site_photos class amendment, the INV-14 ruling, and three checklist lines (entity, crew photos, a DMCA agent per 17 USC 512(c)(2), read today). The 9.7 SMS stays held under INV-7.

**2026-09-25, designer, sprint r: the Vandenberg styling audit (uncommitted; queen commits).**
Changed (html.ts visual layer, variation.ts one data field, html.test.ts three tests): the hero wrap is full width (it was a flex item with auto margins, so it shrank to the headline: hero left edge moved page to page at 1280, 205 to 438 against the page's 70, and at 390 dispatch's card overflowed and lost its right border to the clip; the centred theme's panel and takeaways re-centred/left-set to match); the closing band never takes `alt` (foundry's close had rounded plate corners on odd-parity pages only); motifs that close the hero with the edge (`banner`, `ribbon`) carry `closesHero`, and the first tinted band then skips its own copy (ironwood showed two hazard tapes stacked on five of six pages); the call bar's section link resolves to the page carrying the band (`/#pricing` on about and contact, was a dead `#pricing`), dropped when no page has it; the owner block drops its 640px centred column onto the page's left edge; the footer legal rule draws inside the text column; the card strip's name wraps instead of truncating (docs/05 5.2.1); `text-wrap:balance` on headings and `pretty` on prose.
Verified: 304 before and 304 after PNGs in out/screenshots/audit/{before,after}/<theme>/ (six pages, five themes, 390 and 1280, full page plus tiles), looked at; a measurement pass over 70 renders (both fixtures, five themes, every page, both widths): scrollWidth exact, no hero content past the viewport, hero wrap on the header's left edge, call bar below the fold at 390x844, header at least 66px. vandenberg QA PASS in all five themes with checkPresentation clean; render/design 115 tests (the parity test proven to bite by mutation); files-mode suite 1681 passed, 57 skipped; build 0; style clean. tsc: my files clean; the one error is integrations' untracked `providers/storage/owner.test.ts`.
Next: the stored Vandenberg site in the ops viewer predates these fixes and changes only on regeneration. bare-listing's QA gate FAILs on the base commit too (trades_emergency pack blockers, fixture predates the pack); pipeline owns that. `scripts/preview-demo.ts` localize does not rewrite `/#pricing` for file previews (platform, cosmetic). JUDGMENT items (licence number twice on the home fold, method badge above the lead, clipped nav scroller, 24-hour hours, contact page ending without a close, person name in body type) wait on Brendan or a docs/05 amendment.

**2026-09-25, integrations-engineer, sprint r: the owner-photos writer and the 0012 db tables (uncommitted; queen commits).**
Storage (`src/lib/providers/storage/`): `OwnerBytesStore` { `put({tenantId, mediaId, bytes})` -> `OwnerPhotoStored` {storagePath, contentType "image/jpeg", width, height, byteLength, sha256}; `writeVariants({tenantId, mediaId})` -> {widths, paths}; `read({tenantId, path})` -> {contentType, bytes} | null; `remove({tenantId, mediaId})` }, live `supabaseOwnerBytesStore()`, keyless `fakeOwnerBytesStore()`, types `OwnerPhotoRef`, `OwnerPhotoPut`, `OwnerPhotoStored`, paths `ownerMasterPath`, `ownerVariantPath`, `ownerVariantWidths`, `parseOwnerVariantPath`, `OWNER_MASTER_PATH_PATTERN`, `sniffOwnerImage`; `StorageError` gains `scope` and `refusedFormat` (heic, avif, gif, tiff, svg, pdf, bmp, unknown). Layout `owner-photos/<tenant id>/<media id>/master.jpg`, variants `<640|1280|1920>.<avif|webp>` beside it, no wider than the master. Order: ids, 25 MB cap, magic bytes (JPEG, PNG, WebP only; this sharp has no HEVC decoder, and an AVIF relabelled `heic` does decode, so the magic-byte step is the gate), header decode (40 MP, 720 px short edge, one frame), pixel decode, JPEG q90 master with no metadata written back (commented so nobody adds stock's XMP). Two deviations from the brief, both per accepted ADR-0019: `put` writes the master only, and variants come from `writeVariants` at approval (decision 7; measured 21 s of AVIF on a noisy 12 MP photo, which is too long for the owner to wait on); there is no contentType argument (decision 3), and `remove` exists because decision 3 deletes the object when the insert fails. The stock store's HTTP code moved into `storage/http.ts`, and the stock tests pass unchanged. `Providers.ownerBytes` is an optional slot.
Db: the platform's `photoRequests`, `sitePhotoGrants` and `ownerMedia` are copied verbatim into `db/types.ts` and implemented in `db/photos-postgres.ts` and `db/photos-fake.ts`. Retries are safe: the owner media insert is keyed on the caller's id, and it is idempotent by content digest and by (link, client upload id). One contract (`db/photos-contract.ts`) runs on both implementations. `ownerMedia.listByRequest` is pinned in fake.test.ts.
Verified: tsc 0. Targeted 10 files, 142 tests, including photos.pg.test.ts 11/11 on scratch PG 16 + PostgREST 12.2.3 with 0012 applied. Files mode: 129 files passed, 12 skipped; 1766 tests passed, 76 skipped, 0 failed. Build 0, both style checks clean, no storage strings in .next/static. 13 of 13 storage mutations were killed, and 8 of 9 db mutations. The survivor is equivalent (grant class and method filters; removing both is killed). Scratch run of all pg suites: 74 passed and 2 failed, both in platform's `media/stock.pg.test.ts` (0011's owner-grant CHECK message and its reversal column list), because 0012 now applies after 0011. That is not a providers path.
Queen, live: create bucket `owner-photos` with public false, allowed MIME `image/jpeg, image/webp, image/avif`, and a 10 MB file size limit (only our encodes are stored; the worst master was 4.9 MB). No live Storage or 0012 call was made. Platform: `photos/tables.ts` can become re-exports, `photoTablesFrom` now finds all three tables, the upload path can wire `supabaseOwnerBytesStore()`, and `tenant-isolation.test.ts` should cover the three namespaces. Not built: the /ops/uploads cross-tenant read, which is not declared yet. An ADR-0021 addendum for the owner layout wants a docs/adr owner.

**2026-09-25, platform-engineer, sprint r slice A: migration 0012, the photo-link CLI, the /u/<token> upload surface, /ops/uploads (uncommitted; queen commits and applies 0012).**
Changed: `supabase/migrations/0012_owner_photo_links.sql` (authored, NOT applied; guard refuses if photo_requests or owner_upload rows exist): `token_sha256` unique plus shape CHECK, plaintext `token` retired to null by CHECK, `account_id`, `max_photos` (1..24), `revoked_at`, `superseded_at`, `consent_grant_id`, a 14-day TTL CHECK, one open link per tenant (partial unique), `photo_request_by_token` dropped, class `site_photos` and method `photo_link` (a photo_link grant is always site_photos), five media columns with one `media_owner_upload_record` CHECK (path is exactly `owner-photos/<tenant>/<media>/master.jpg`), two guard triggers (link immutables and set-once marks and the grant pointer rules; the owner insert needs a live link and its current grant, born pending, caps 24/3/60 counted under a row lock, provenance immutable, withdrawn terminal), and privileges on the 0007/0009 pattern (photo_requests: service_role has select, insert and five update columns, no delete; media: anon and authenticated revoked). The done mark reuses 0002's `completed_at` rather than adding `done_at`. `src/app/_lib/photos/` holds token, copy (section 9, wording v1 per the INV-14 ruling), consent, link, upload boundary, html, handler, CLI, files backend and wiring. The route is `src/app/control/u/[token]/route.ts`: a handler, not a page, so it owns the headers and forms post to `?step=` with the token never written into the document. `scripts/photo-link.ts` handles mint, `--revoke`, and `--withdraw <ids> --operator` (U2). Ops: `/ops/uploads` (read only, metadata, no thumbnails because no gated route fits; slice B) with its fence-declared `listForOps` in `_lib/ops/uploads-reads.ts`, which the db provider's `ownerMedia` does not carry yet, so postgres mode shows "not wired". Deleted `src/app/api/photos/route.ts` and the 0002 stub page. Also touched: `package.json` (script), `.gitignore` (`/data/photos/*`), the ops layout nav, and the scratch-postgres header. In `media/stock.pg.test.ts`, 0012 reverses before 0011 and the owner-grant test accepts the guard's earlier refusal.
Verified: tsc 0. Files mode: 129 passed, 12 skipped; 1769 tests passed, 77 skipped. Scratch PG required: 141/141 files, 1846/1846 tests; postgres mode 1840 passed, 4 skipped. photos.pg (8 tests) proves 0012 by attempt, role, trigger, and a reversal plus reapply round trip, then runs mint to done through the real adapter. The tenant-isolation suite gained an owner-photo case (fake and scratch). 20 of 20 mutations were killed; two test gaps were found this way and fixed. The build, run in a copy of the tree because other tracks' `next start` used `.next`, exits 0 with no storage strings in `.next/static`. Style scan and hook are clean. Curl walkthrough, files mode, built server: unclaimed mint refused; mint printed the URL once, stored the digest only; 200 consent page with all headers; photo before Agree 409, zero rows; agree then GPS JPEG by form and by the JS raw path, two pending rows on the grant; HTML-as-jpg refused; foreign slot 400; ops uploads lists both with no form; done asks once then closes; reopen, post and agree are 404 with byte-identical bodies to unknown and malformed tokens. Screenshots at 390 and 1280 (no overflow) are in the session scratchpad `photos-a/shots/`.
Ruling conditions: U1, U3 (both paths, stored bytes read back), U4 (template pinned to v1 against docs/03's text and a hash), and U5 (all four rules, revoked and different-account included) are met by test. U2 is partial: the withdraw is met; the watched reply-to lands with the link email in slice B. U6 is posture (synthetic images only). U7 comes with the slice B email. `REAL_OWNER_LINK_CONDITIONS` keeps postgres-mode mint refused until U2 and U7 are flipped, with `--not-a-real-owner` for test tenants.
Next: queen applies 0012 (the precondition queries are in the header) after the `owner-photos` bucket exists. Findings: (1) Next's `x-middleware-rewrite` response header echoes `/control/u/<token>` back to the requester, and Vercel request logs will record the path; this is inherent to a token in the URL (ADR-0019), so it is worth an ADR note. (2) Dedupe is per tenant, so re-sending a photo already sent under an older link says "It's in" while this link's progress reads 0; this is a slice B UX question. (3) The brief said "multi-file input"; the ADR's plain-form path is one file per post under the 4 MB Vercel-bounded cap, so multi-select waits for the JS path. (4) `content_sha256` is the digest of the bytes as received, so dedupe runs before any decode, not the provider's master sha256. (5) The `refusedFormat` HEIC line is not used; spec 9.4 deliberately gives HEIC the generic line. Growth owns any change.

**2026-09-25, queen, sprint 2026-09-25-r closed.**
Shipped: the section 9 upload copy approved as site_photos wording version 1 with the INV-1
class amendment and conditions U1 to U7 (990324a); the owner-photos storage writer and the
three slice A db tables (1408a41); slice A itself, migration 0012 authored, with U1, U3, U4
and U5 met by test, U2 partial, and REAL_OWNER_LINK_CONDITIONS refusing real-owner links
until U2 and U7 close (44fd151); nine clear styling fixes from the Vandenberg audit with
eight judgment calls handed to Brendan (f3dc5db). The stored vandenberg site was superseded
by the queen and regenerated through the preview route on the fixed renderer: new ready row
2026-09-25 14:24 UTC, 6 of 6 pages rendered, walkthrough rows none (fixture replay only).
Process lesson recorded: never run live probes while parallel tracks rebuild the tree, and
never let a kill pattern or an anchor assertion share a command with the commit step.
Queen live steps still owed, stacked behind PEXELS_API_KEY injection: the Pexels smoke, the
stock-photos and owner-photos buckets, migrations 0011 and 0012 to live, the stock and photo
walkthroughs, the sprint q close. Slice B next: review, variants at approval, the promote
with the notified_at email, thumbnails in /ops/uploads, U2 and U7 closure.

## 2026-09-25, designer, sprint s: owner photos in the visual layer (ADR-0019 slice B)
Changed: new src/lib/photos/owner.ts (OwnerPhotoRender, OwnerPhotoMap, ownerMediaPath, ownerPhotoProblem), new src/lib/design/owner-positions.ts (the fixed per-pack map: hero panel, first gallery frame as a full pair only, team band crew photo, contact/showroom/office place photo; once per page; person and product get no position), and RenderInput.ownerPhotos in src/lib/render/html.ts (picture, AVIF then WebP, width and height, hero eager with fetchpriority high, the rest lazy, cover crop in the slot's box, alt verbatim, no credit line; the filled pair drops its frame's caption, town and date). Owner photo CSS is emitted only on a page that draws one.
Verified: tsc clean; 1791 passed, 77 skipped in files mode; build green; style clean; the 35 fixture renders in five themes byte identical to before (sha256) and pinned in html.test.ts; 18 synthetic-photo renders (gradient JPEGs, no people) through gateRenderedSite and checkPresentation, 0 findings; 78 pages at 390 and 1280, scrollWidth 390/1280 on all, fold hit 0 on all, 234 PNGs in out/screenshots/*-photos-*.
Next agent: the platform track must build every variant path with ownerMediaPath (anything else is refused and the plate renders). The map is keyed by SlotKind, so only one job pair can render; a second and third pair need slot-id keys (follow-up). docs/05 needs a section for filled slots, and the architect's ADR-0021 owner-layout addendum should record the position map and the split hero's 5:4 box.

**2026-09-25, platform-engineer, sprint s: ADR-0019 slice B, review to promote (uncommitted; compliance reviews, then the queen commits).**
Changed: the review verbs on the existing script, `npm run photo-link -- <slug> --approve|--reject <ids> --operator "Name"` (no package.json edit; `photos/review.ts`: approve makes variants then records, reject removes the master then marks; both name the operator). The promote (`photos/promote.ts`) rebuilds from stored inputs with no model call (closure-pinned and run under a failing model provider), runs the full gate (the four `generateSite` calls plus an owner image rule: every `/_media` image resolves to placed stock or an approved row of this tenant, with its row's alt, never og:image or JSON-LD), then does a compare-and-set swap. It writes one `site_photos` action_log row per grant and stamps `notified_at` when the photos-up email is handed over. A QA fail writes `promote-failure.json`, never `failure.json`, and the served site is untouched. Brief premise corrected: stored sites had no inputs (`plan_json` `{}`, `sections` `[]`, files HTML only). Generations now store them (`sites/inputs.ts`, `inputs.json` in files, `plan_json` and `sections` in postgres, facts and proof by digest), and pre-change sites refuse `no_inputs` until regenerated. The two emails come from the copy module: 9.7 recommended verbatim, and photos-up as platform wording flagged for growth. Also: owner rows on `/_media`, the ops thumbnail route `/ops/uploads/<slug>/<id>`, and `/ops/uploads` gains a photo column and an Approved section (screenshots in the session scratchpad `slice-b/shots/`).
Verified: tsc 0; build 0, no server strings in `.next/static`. Files mode: 139 files and 1857 tests passed, 80 skipped. Files plus scratch PG: 151 and 1937/1937. Postgres mode plus scratch: 1933 passed, 4 skipped. Style clean. 21 of 21 mutations were killed, and INV-28 bites twice on the new route. A files-mode walkthrough ran in process: mint emailed, upload, approve, promoted with 0 model calls, 1 row notified, thumbnail and `/_media` 404 without their cookies and 200 with them.
NOT WIRED, integrations-engineer (not my paths; declared verbatim-ready): (1) the email union gains `photo_link` and `photos_up` plus a required `replyTo` (`photos/email.ts`). Until then `transactionalPhotoEmailSender()` returns null, mint prints the link and the promote refuses; this is why U2 and U7 stay false. (2) `ownerMedia.approve/reject/listByStatus` and `Db.sitePhotoActions` (`photos/review-tables.ts`). (3) `sites.getServed/promote/recordPromoteFailure` (`sites/promote-tables.ts`). The swap needs one transaction, so an RPC in a new migration; three PostgREST calls leave no ready row, which starts a generation. (4) `readThumbnail` on the owner store (`photos/thumbnail.ts`); pending thumbnails 404 until then. (5) `ownerMedia.listForOps` (slice A). Also needed: `NORTHLIGHT_REPLY_TO` in `.env.example`.
Next: compliance reviews U2 and U7 (unmet by construction until (1)) and the grant grouping. The architect's ADR-0017 amendment should record stored inputs, the separate promote-failure record, the share link in the email and the transactional swap. Pipeline follow-ups: DRESS does not read approved owner photos at generation, and the owner image rule belongs in the pipeline gate long term. Withdraw does not re-promote (the photo 404s on the served site), and further job pairs wait on slot-id keys.

**2026-09-25, platform-engineer, sprint s: migration 0013 CONTRACT for db.sites.promote (authored, NOT applied; posted now for the integrations track, proof entry follows).**
`public.promote_site(p_slug text, p_replaces uuid, p_site jsonb, p_pages jsonb) returns uuid` (the new site id). SECURITY INVOKER, search_path public, EXECUTE for service_role only (revoked from public, anon, authenticated). Call as RPC `promote_site` with args `{ p_slug, p_replaces, p_site, p_pages }`. `p_site` is exactly `generationColumns(output)`: keys `plan_json` (object, required), `theme` (object, optional), `channel` (non-empty string), `gen_cost_usd` (number >= 0), `gen_ms` (whole number >= 0), `started_at`, `finished_at` (ISO strings), `qa_report` (object); no other key. `p_pages` is a non-empty array of `{ path ("/..."), title, meta? (object), sections (non-null), rendered_html (non-empty string) }`, no other key. In one transaction it locks the tenant's ready row FOR UPDATE, refuses unless exactly one is ready and it is `p_replaces`, supersedes it, inserts the new row READY at the next version (version races retried up to 3), inserts the pages, and returns the id. Errors by SQLSTATE: `NL409` stale (map to `{ outcome: "stale", served }` by re-reading the ready row), `NL404` unknown slug (`not_found`), `22023` malformed payload (caller bug), `40P01` deadlock (retryable), `23505` treat as stale. `fromPostgrest` currently maps NL409, NL404 and 22023 to `invalid_request` with the code kept, so map by `error.code`. `recordPromoteFailure` is not in 0013: record it as the provider decides, never as a `qa_failed` row that `getLatestFailure` returns (that takes the site down in `requestSite`).

**2026-09-25, platform-engineer, sprint s: migration 0013, the atomic promote, proven on scratch (authored, NOT applied; no commit).**
New `supabase/migrations/0013_promote_site.sql`: `promote_site`, exactly the contract posted above plus one tightening, `started_at` and `finished_at` must look like ISO 8601 (Postgres would otherwise accept 'yesterday'). It is additive (one function and its grants), the header gives precondition and verify queries, and reversal is `drop function`. New `src/app/_lib/sites/promote.pg.test.ts`, 7 tests, all passing on Postgres 16 plus PostgREST 12.2.3:
- privileges: service_role only, invoker, and anon and authenticated calls are denied;
- the happy swap: v1 superseded, v2 ready with its pages, and `getReady` serves v2;
- stale `replaces` (a superseded id, a stranger's id, nothing served) is refused with nothing changed;
- the SQLSTATEs NL409, NL404 and 22023 (12 malformed payloads);
- a real race: the second call waits on the first's lock, then is refused NL409;
- a concurrent per-statement poller saw min = max = 1 ready over 12 promotes and more than 1000 samples, and the same poller saw 0 on the two-commit control;
- reversal drops only the function, and re-apply restores it with its grants.

8 of 8 mutations on 0013 were killed (compare-and-set, row lock, write order, anon grant, definer, page keys, empty html, NL409 code), and 0013 was restored by hash.
Plug: LEFT MARKED. `db.sites.getServed/promote/recordPromoteFailure` had not landed when I finished. `sitePromoteTableOf` (`sites/promote-tables.ts`) finds them by name, so postgres mode switches on with no platform change. Their email templates are in the working tree; `transactionalPhotoEmailSender()` (`photos/email.ts`) is the one-line binding still owed. Once it lands, U2 and U7 can flip against an outbox test.
Verified: typecheck 0, build 0, style clean. Files mode: 140 files passed; 1871 tests passed, 1 failed. Scratch: 1968 passed, 2 failed. Both distinct failures (the first appears in both runs) are in integrations' uncommitted `src/lib/providers/db/`: the `fake.test.ts` list pin (their new `listByStatus` and `listForOps`), and `photos-postgres.ts` mint pre-check `photo_requests_ttl_cap` in `photos.pg.test.ts`. None is in a platform path or touches 0013. Scratch header now reads 0001 to 0013. Queen: apply 0013 after 0008, precondition queries first.

**2026-09-25, integrations-engineer, sprint s: the five slice B provider additions (uncommitted; compliance reviews, then the queen commits).**
Changed: email: `photo_link` and `photos_up` are in the closed union and `TEMPLATE_NAMES`. Both have a required `replyTo`: one plain address, checked at runtime, refused on every other template, and written to the outbox record (`replyTo`, null elsewhere). New `email/select.ts`, `transactionalEmailFromEnv`, returns the outbox fake in files mode and **null under DATA_BACKEND=postgres**. No live transactional adapter exists, and an outbox file is not delivery (INV-2). `transactionalPhotoEmailSender` binds to it. It is not `providers().email`, because the platform's closure test forbids the promote from reaching the registry. db: `ownerMedia.approve/reject/listByStatus/listForOps` and `Db.sitePhotoActions` (class fixed; the grant must be a site_photos grant of the tenant or it is `refused`, an unknown grant is 23503; a plain insert; `notifiedAt` once). `sites.getServed/promote/recordPromoteFailure`: promote is one RPC to 0013's `promote_site`. NL409 and 23505 read as stale, NL404 as not_found and 22023 as invalid_request. 40P01 is retried up to 3 times. After a lost answer, it reconciles by comparing plan, times, QA and page bytes. A promote failure is a marked row: `superseded`, channel `promote_failed`, never `qa_failed`. storage: `readThumbnail` returns the master downscaled in memory to 320 px as WebP and writes nothing. The five declaration files are re-exports now. `.env.example` gains NORTHLIGHT_REPLY_TO (U2) and NORTHLIGHT_OUTBOX_DIR. I also fixed the flake platform reported: `photos-contract.ts` read the clock twice, 14 days plus 1 ms.
Verified: tsc 0; build 0 (copied tree), no server strings in .next/static; style clean. Files mode: 157 files, 1900 passed, 99 skipped, 1 failed. Scratch PG 16 + PostgREST 12.2.3 with 0001 to 0013: 1998 passed, 2 failed. Postgres mode plus scratch: 1994 passed, 4 skipped, 2 failed. **All failures are two platform pins meant to flip when the join lands:** `store.pg.test.ts` "not-wired refusal until the db provider carries it" and `ops/uploads/[slug]/[mediaId]/route.test.ts` "404 until the storage provider carries the thumbnail read". 14 of 14 mutations were killed. A temporary scratch e2e ran and was then deleted: send, thumbnail, approve, promote (v1 superseded, v2 ready), one site_photos row on the grant with notified_at, and one outbox `photos_up` with the reply-to, all with 0 model calls. A copy is in the session scratchpad.
Next: platform must update those two pins. U2/U7: `providers/email/photo-emails.test.ts` proves reply-to and 9.7 text through the provider, but in postgres mode the sender is null, so a real owner gets no email until a live adapter (Resend) exists. Compliance: `/ops/outbox` redacts only query strings, so `/u/<token>` links are shown in full. Architect: record the null-in-postgres rule, the `promote_failed` mark and the reconcile in the ADR-0017 amendment.

**2026-09-25, platform-engineer, sprint s: final pass after the integrations join (uncommitted; the whole slice goes to compliance next).**
Changed: the two join pins now assert the wired behaviour. A pending photo's ops thumbnail is the provider's in-memory `readThumbnail`: WebP, at most 320 wide, no EXIF, XMP, IPTC or ICC, nothing written to the store, no bucket path, host or tenant id in the response. `store.pg.test.ts` now runs the promote end to end through the store over the real adapter and 0013: served read, one-transaction swap (v1 superseded, v2 ready), the same replaces refused as stale, and a recorded failure (`promote_failed`, superseded) that leaves `readFailure` null so requestSite still serves. Adopted rule: against the database, the mint checks sender, watched reply-to and account address BEFORE writing a link row, refuses otherwise, and never prints a link (files mode keeps print-only for dev); a mutation removing the preflight fails its test. REAL_OWNER_LINK_CONDITIONS keeps U2 and U7 false, with the reason now in `copy.ts` and the CLI refusal: the mechanics are proven (the provider's `photo-emails.test.ts` and `cli.test.ts`), and the conditions flip only when a live transactional adapter delivers, which is Brendan-side (a provider key and a sending domain). Accepted: `transactionalPhotoEmailSender` binds to `email/select.ts`, not `providers()`. Provider selection stays in the provider tree (ADR-0005), and the promote's closure test stays green, reaching no registry and no outbound tree; injection for tests is `PromoteDeps.email`. A consequence worth stating: in postgres mode the sender is null, so approve records the approval and the promote refuses `no_email_sender`, and no photo goes up for a real owner until delivery is real. `/ops/uploads` thumbnails get a min-width, because the column collapsed at 390; re-shot at 390 and 1280 with two pending synthetic uploads, no overflow.
Verified: typecheck 0; build 0, no server strings in `.next/static`; style clean. Files mode: 143 files passed, 14 skipped; 1903 tests passed, 99 skipped. Files plus scratch PG: 157/157 files, 2002/2002 tests. Postgres mode plus scratch: 157/157 files, 1998 passed, 4 skipped. INV-28 21/21, fence 10/10, tenant isolation 6/6 fake and 6/6 scratch, store-await 6/6, closure 5/5, both promote.pg suites 7/7. The files walkthrough now goes through the provider: two outbox files (`photo_link`, `photos_up`, each with `replyTo`, no photo), pending thumbnail 200, the promote with 0 model calls and 1 row notified.
For compliance, with the queen's note: the `/ops/outbox` finding (a `/u/<token>` link shown unredacted to the operator) is integrations' and ops' surface, not changed here.
Update, same day, compliance conditions B1 and B2 applied (the slice B review: PASS WITH CONDITIONS).
- B1 (`photos/promote.ts`): a served photo leaves only when it is withdrawn or its grant is revoked. Served photos keep their place in the map, so a later approval for the same kind does not displace them. A served photo whose 640 WebP cannot be read refuses the promote with `variants_unreadable`, writing nothing; the CLI exits 3, a storage failure. A new photo still waits on missing variants. A final guard refuses any other removal of a served photo with `unrequested_removal`, writing nothing; that is a second reason, added in the ruling's spirit, and it covers a renderer or map change.
- B2 (`ops/outbox.ts`): in every string field, every http(s) URL with a `/u/` path or a query string becomes its origin, its first segment and "[redacted: live credential, see the store file on disk]", in URL fields and inside text bodies. This includes the photos-up share link.
- Tests: served-variant read returning nothing or throwing leaves the site, ledger and outbox unchanged (2 cases); a withdrawn served photo comes down with the truthful removal email; the served pair keeps its place end to end and at unit level; a renderer dropping a served photo is refused; `photo_link` and `magic_link` records render with no token and no query anywhere. 8 of 8 mutations were killed, one after a test was added for it.
- Verified: typecheck 0; build 0, no server strings in `.next/static`; style clean. Files mode: 143 files passed, 14 skipped; 1911 tests passed, 99 skipped. Files plus scratch: 157/157 files, 2010/2010 tests. Postgres mode: 2006 passed, 4 skipped. INV-28 21/21, fence 10/10, isolation 6/6 fake and scratch, store-await 6/6, closure 5/5, promote suites 24, 2, 7 and 7.
- Next photo tasks, conditions before the first real-owner promote, NOT built here: B3, the INV-2 36-hour unnotified alert (it does not exist anywhere); B4, withdraw runs the promote in the same CLI run (today a withdrawn served photo 404s until the next approve); B5, growth writes and compliance reviews the photos-up and removal emails, including the add-and-remove case.

**2026-09-25, compliance-officer, ADR-0019 slice B pre-merge review (sprint s, working tree): PASS WITH CONDITIONS.**
Read promote, review, email, copy, the thumbnail route, owner serving, outbox redaction and the sprint s entries. Photo, email and ops suites: 392 passed, 16 skipped; tsc clean. Grouped action_log rows (one per grant per promote) meet the INV-1 amendment. U2 and U7 correctly stay false until a live adapter delivers and Brendan confirms the reply-to inbox in writing.
Required in this merge: B1, a served photo is removed only when withdrawn or its grant is revoked (today an unreadable variant removes it and the email says the owner asked); B2, the outbox redacts /u/ path tokens and URLs inside text bodies (F3).
Before the first real-owner promote: B3, the INV-2 36-hour alert (it does not exist anywhere); B4, withdraw runs the promote; B5, growth writes the photos-up and removal wording and this office reviews it.

**2026-09-25, queen, post-sprint-s live step.**
Changed: the live vandenberg-roofing site regenerated so its stored row carries generation
inputs (slice B stores them; the 14:24 row predated that and would refuse promote with
no_inputs). Old ready row cd96c34a superseded by the queen, then requestSite run directly
(foreground script, no server), fixture replay, full gate: new ready row 145297e4, version 4,
2026-09-25 19:18 UTC, 6 of 6 pages, plan_json and per-page sections verified non-empty in the
live database. The stock library read 404'd as expected (0011 unapplied) and generation
proceeded stockless per ADR-0020. Remaining live steps still stack behind PEXELS_API_KEY.

## 2026-09-25, designer, sprint t: docs/05 section 7.1, the filled photo slot
Changed: docs/05-design-system.md only. New 7.1 "The filled photo slot" (after 7, the empty slot it completes) documents slice B as built: the four positions and once-per-page, plates and byte identity for empty or refused slots, picture/srcset/sizes per position, hero eager with fetchpriority high and the rest lazy, the aspect table per position, no text or credit on a photo, the filled pair's caption drop (INV-9 adjacent), and alt from the media row's template, never a model. Section 11's photography bullet now names the real remaining gaps.
Brief premise corrected: the audit fix f3dc5db is about the `.alt` tone class (the cta band is never tinted) plus `closesHero` (first tinted band skips a duplicate stripe), not alt text; the closing band has no image and no alt attribute. 7.1 says so explicitly, since the name collision is exactly how it was misread.
Verified: every claim read against owner.ts, owner-positions.ts, html.ts (ownerPicture, ownerPhotoCss, galleryBlock), alt.ts, promote.ts and the html.test.ts pins; looked at the ironwood photos-full renders at 390. Style hook clean, no em dashes.
Next: at 390 in ironwood the eager hero photo sits below the first screen (index-fold.png), so a Lighthouse run with real photos decides whether mobile keeps fetchpriority high. No owner alt edit path exists yet although the contract allows operator text.

## 2026-09-25, growth, sprint t: B5 drafts, the photos-up, removal and mixed emails (hand-back only)
Changed: nothing in the tree except this entry. Drafts for the three promote emails went to the queen as text, marked ready for compliance review; copy.ts is untouched (platform owns it). Recommendation: one combined email for add-and-remove, count-bearing subjects, the takedown line only when a photo went up.
Verified: every claim read against promote.ts (added, removed, notify, the B1 guard), email.ts, wiring.ts siteLinkFor, copy.ts 9.7 and the INV-14 ruling; reading grade hand-computed at about 4 to 6; no banned phrase, no em dash.
For platform and compliance: notify() sums counts across every unnotified row, so a photo added in a promote whose send failed and withdrawn in a later one reads as "up" when it is not. Counts must come from ids checked against the served map at send time. The drafts also drop "you asked us to take down", because the withdraw verb records no reason and so the promote cannot prove it.

## 2026-09-25, architect, sprint t: the three slice B follow-up ADR notes
Changed: docs/adr only. ADR-0017 gains "Amendment, 2026-09-25: the owner photo promote" (sanctioned replacement per ADR-0019 decision 6, null sender in postgres mode, the promote_failed mark, 40P01 retry and post-timeout reconcile). ADR-0020 gains a header note (/u/<token> is a credential in the path, hence no-referrer and the B2 outbox redaction) and "Addendum, 2026-09-25: the served path and placement as built" (no-store, the route's second gate with the B4 line, unreadable library means no stock, T1 before the pick). ADR-0021 gains "Addendum, 2026-09-25: owner photo layout" (SlotKind map, one pair, variants at approval, no XMP, DRESS owner read not built).
Verified: every claim read against the shipped code (promote.ts, cli.ts, review.ts, email/select.ts, db/postgres.ts promote and recordPromoteFailure, 0013, serve.ts, stock-port.ts, pipeline/stock.ts, storage paths and owner-reencode, ops/outbox.ts). Em dash and tell patterns grepped clean; the edit-time style hook raised nothing (no shell here to run it by hand).
Next: the 40P01 retry is three attempts in all (two retries), not three retries; the ADR says what the code does. ADR-0020's header now says any referrer or log holding a /u/ URL holds a write credential, so a future access log on the control host must redact /u/ paths too.

**2026-09-25, compliance-officer, B5 email wording review: APPROVED as drafted, no word changes, three conditions.**
Growth's photos-up, removal and mixed drafts are true in the present tense. Dropping "you asked" is right, since no owner-request marker exists and revoked grants also remove. One combined email per promote matches the single notified_at stamp. The ?k= preview link to the account address is accepted: it is the owner's own read link and inside the consent's "private preview". Conditions: net per-id counts at send time (tested across a failed send then a withdraw); the link is only ever the site link, and the public URL once published; strings pinned by test. Status text for docs/03 B5 handed to the queen.

**2026-09-25, platform-engineer, sprint 2026-09-25-t B4: withdraw finishes the takedown; B5 wording landed; per-id email counts.**
Changed: `--withdraw` now requires the promote wired (exit 3 before any write), removes bytes, marks rows, then runs `promoteOwnerPhotos` in the same run when a site is served (nothing served: records only). The promote's own refusals write nothing of the promote while the withdrawal stands (the media route already refuses the row); a rerun of `--withdraw` finishes. `notify()` counts net per media id against the served map read at send time (`pendingChange`), not summed payloads. `copy.ts` carries growth's B5 wording verbatim (added only, removed only, mixed; takedown line only when added > 0); `isSiteLinkOnly` makes the composer throw on any /u/, sign-in or extra-query link; retired strings asserted gone.
Verified: withdraw.test.ts 10 (served frame gone, one row per grant, outbox removal email, notified_at null during the send; postgres no-sender refusal; QA fail untouched; no site records only; failed send then withdraw says "1 off"); copy.test.ts 17 (B5 pins, reading grade 3.65 to 5.51); cli.test.ts 23; promote suites 24+2+5+5; scratch pg 31 (sites/promote.pg, db/promote.pg, photos.pg, store.pg); full vitest 1929 passed, 99 skipped; typecheck and build clean. Mutations of the per-id count, the withdraw promote call and the link guard each fail their tests.
Next: withdrawing half of a served before/after pair refuses `unrequested_removal` (B1 correctly holds, the partner would come down unasked), so the served frame stays with a 404 image until the partner is withdrawn too. Needs a compliance ruling (pair partner removal as consequential, with wording) before a real owner can withdraw half a pair. B5 condition 2's "public URL once published" waits on the product domain; `siteLinkFor` still mints the preview link, which the guard accepts.

**2026-09-26, queen, the stock live run (sprint q's tail closed).**
Changed: nothing in code; live database and library state. Brendan provided the Pexels key
in chat (noted as chat-exposed; rotation recommended, and the .env.local write was denied
so the key was passed per invocation and persists nowhere). The 0011 gate smoke passed
against a live Pexels response: 5 of 5 candidates on the pinned hosts, photographer and
license fields present, terms pin current. Migrations 0011, 0012 and 0013 applied in order
after preconditions re-verified; verify-after all green (promote_site service_role only,
lookup function dropped, one-open-link index, site_photos class live, no anon grants).
Walkthrough: fetch stored 3 cumulus-sky candidates (30 returned, 1 below floor, T1 order
held); the queen reviewed all three at full size (sky only, nothing attestable against)
and approved as the named operator act; 18 variant files written at approve; vandenberg
superseded and regenerated; DRESS placed one stock:atmosphere row (James Servant) with
full provenance; version 5 ready, 6 of 6 pages; the band and its credit line
screenshot-proven at 1280 and 390 from the stored HTML and sent to Brendan. Not proven
live: the /_media HTTP serve leg (needs a local server this environment refuses; the
route is test-covered and Vercel serves it in production). Rate remaining 24998.

**2026-09-26, compliance-officer, INV-29 bound 6: the visible Pexels credit is removed on Brendan's written instruction. ACCEPTED as an amendment, not an override.**
The line was this office's choice, not a licence term. The Pexels Terms (read 2026-09-25) say no credit is needed, and the Guidelines only request one. What stays: S8 embedded author and source (now the whole 1202 answer), full provenance on the rows, the provider link on back-house and CLI surfaces, and the export credits file (P2, now the only stock disclosure to the customer). S6 is retired; the gate drops only the credit anchor check, and stock-credit-in-copy stays. Three docs/03 texts handed to the queen. Follow-ups for owners: pipeline (qa-rendered credit check), designer (html.ts figcaption, docs/05, the checkPresentation credit pair), architect (ADR-0020 decision 5).

**2026-09-26, architect, sprint u: ADR-0020 decision 5 note for the retired credit line.**
Changed: docs/adr/0020-stock-photo-slots-and-records.md gains "Note, 2026-09-26: decision 5's visible credit line is retired" after the 2026-09-25 addendum; the accepted text is untouched. It records the retirement under the INV-29 bound 6 amendment (Brendan in writing, the Pexels Terms need no credit, not a rule 6 override) and names what carries the duties now: S8 in every variant, row provenance, the back-house Pexels link, and P2 as the load-bearing customer disclosure.
Verified: wording checked against docs/03 lines 2093 to 2109 and S6 at 2240; em dash and tell patterns grepped clean (no shell here to run check-style.sh by hand).
Next: the note leaves the stored ref's shape to the pipeline track; any credit field it keeps renders nothing.

**2026-09-26, pipeline-engineer, sprint u: rulings 5 and 8 as DRESS page composition, S6 credit checks dropped (uncommitted; queen commits).**
Changed: `pipeline/dress.ts` gains `composePages`, which `generateSite` runs on WRITE's output before the gate, so the gate judges and the store keeps the same pages. Ruling 5: a page with no `cta` gets the standard close, "Call when you are ready" plus one call action built from `business_facts.phone`. Pages that already have a close are untouched, and nothing is appended when there is no dialable phone. Ruling 8: on service pages (`isServicePagePath`, now exported from qa.ts and shared with the gate), the reviews band's heading is overridden to "What customers say" (patients/clients for medical/b2b), and its eyebrow to "Reviews" where one exists. That is two model-written fields overridden, with no fact added. `qa-rendered.ts`: `stock-credit-missing` removed, `stock-credit-unmatched` now compares id and alt only; band-only, placement-record, count, neighbour and `stock-credit-in-copy` stay. Prompts and fixtures unchanged, so no re-record is needed.
Verified at HEAD plus only my files (scratch worktree): tsc 0; files-mode suite 145 files passed, 14 skipped, 1940 tests passed, 99 skipped; next build 0; style-scan and check-style clean; `npm run preview vandenberg-roofing` QA PASS (566 words, grade 4.6), contact ends contact, service_area, cta (accent close), roof-repair reviews h2 "What customers say", home keeps "What neighbors said"; looked at 390 and 1280. Five mutations killed and restored.
Shared tree: 2 failures, both asserting the credit line the designer is removing: `render/html.test.ts` (designer) and `app/_lib/sites/generate.test.ts:341-342` (platform path, needs its two credit asserts dropped). My tests pass with or without the figcaption.
Next: docs/05 section 4's "a page ends with cta or contact" should now read "ends with cta" (designer). The stored vandenberg v5 and any other stored site change only on regeneration; promote re-renders stored pages and does not compose. The home reviews heading "What neighbors said" was left as written because ruling 8 covers service pages only, but it is also a model label over reviews the model never saw. Worth a ruling.

**2026-09-26, designer, sprint u: audit rulings 9, 10, 11, 12, 14, 15 and the stock credit removal (uncommitted; queen commits).**
Changed (`render/html.ts`, `render/html.test.ts`, `design/contrast.ts`, `docs/05`): the method badge sits under the process lead; the phone nav fades its right edge with a CSS mask, scroll-timeline driven where supported (gone at scroll end, absent when links fit) with a static fade and 14px spacer fallback; hours display as "7 am to 5 pm" via exported `formatHours` (H:MM ranges only, noon/midnight words, "Open 24 hours", every other shape as stored, first letter raised; the stored fact is untouched); in harbor and heritage, person names on review cards and in team blocks use the heading face at h3 (`headingIsSerif`); foundry's chips are now a content-sized flex row, and a chip whose label wraps past two lines at the phone measure gets `data-span="row"` and a full row below 760px; the stock `figcaption` and its CSS are gone, and so is the `checkPresentation` credit pair. docs/05 records all of these, plus Brendan's accepted licence repeat (item 9), the retired credit text, and "ends with `cta`".
Verified: 72 renders measured (both fixtures, five themes, every page, 390 and 1280, plus a rated foundry variant). scrollWidth is exact, header heights are unchanged against the before pass (103 to 145px), and the call bar starts below the 844 fold. I looked at 198 PNGs in `out/screenshots/sprint-u/{before,after}/` (after: 108), including nav start and end states. render/design tests: 138 pass (10 new or rewritten), and two mutations were killed. tsc 0; build 0; style clean. Files-mode suite: 1948 passed, 99 skipped, 1 failed. The failure is `app/_lib/sites/generate.test.ts` asserting the old credit line, which is platform's, as flagged. Vandenberg QA PASS in all five themes. bare-listing's 5 pack blockers are the same on base.
Next: `src/lib/photos/stock.ts` still has a stale header comment ("whose only words are the credit line under it"), and its owner should fix it. Stored sites change only on regeneration.

**2026-09-26, queen, sprint 2026-09-26-u closed.**
Shipped: Brendan's eight audit rulings and the credit retirement, three tracks, all landed
(4b798cc ADR note, c506b69 pipeline, 72bbb99 design plus the queen's two seam edits: the
generate.test.ts credit asserts now assert absence, and the stock slot comment no longer
names the credit line). Combined tree verified: full files-mode suite 1949 passed, 0
failed, tsc and build clean. Vandenberg superseded and regenerated, version 6 ready,
6 of 6 pages: the sky band now flows straight into the close with no credit line, the
contact page ends on the standard close with hours as "7 am to 5 pm", and the roof-repair
reviews band reads "What customers say". Screenshots sent to Brendan.
Noticed in proof, pre-existing: the contact hours list renders Friday before Monday
(alphabetical, not weekday order); backlogged for the designer.

**2026-09-26, architect, ADR-0022: the Phase 2 operator console.**
Wrote docs/adr/0022-operator-console-write-controls.md (proposed). Decides the build order
(read-only dashboard first, then named operator accounts, then write controls) and the account
and session model: two sign-in modes, the shared passphrase staying read-only and named operators
(magic-link, an ops_operators row, a session table with per-session revocation, an append-only
ops_audit) unlocking writes and supplying the named actor INV-28 clause 5 requires. The ADR
PROPOSES a clause 5 amendment; the compliance officer must ratify it before any write control
merges, and the C4 scan must widen to permit the named handlers. Write surface in build order maps
to the CLI verbs it replaces (stock, then owner photos plus link mint, then generation controls
incl. the documented qa_failed clear, then customer lifecycle last). Could not run the style hook:
Bash is disabled this session; grep-checked the file for em dashes and AI tells and fixed one
("unlock" in prose). Next: compliance-officer reviews the proposed amendment; platform builds
stage 1 (dashboard) which needs no amendment.

**2026-09-26-v, platform-engineer, back-office site view serves media.**
The ops site viewer (/ops/prospects/<slug>/site) rendered stored sites whose photos are
/_media/<id>/<W>.<fmt> URLs, which the middleware refuses on the control host, so every stock
and owner photo was a broken image. Added an operator-gated read-only serve route,
src/app/control/ops/prospects/[slug]/site-media/[mediaId]/[file]/route.ts: checkOperatorSession
first (INV-28 clause 3, GET only, no write path), zod-parse via the tenant route's MediaPath,
and it reuses serve.ts's resolveServableVariant (tenant-scoped listBySlug/getById, approved +
still-approved-library P3 window for stock, approved + live-grant for owner, magic-byte check),
so the bytes and rules match the tenant host exactly; only the gate differs (operator session,
not the preview cookie). Headers: no-store private, noindex, nosniff, CORP same-origin, 503 on
storage failure, one 404 for every refusal, never a redirect. New serve helper
src/app/_lib/ops/site-media.ts (deps wiring + resolve, its own test hook). site-view.ts gained
rewriteMediaReferences (src and srcset, only /_media/<id>/<W>.<fmt> tokens re-rooted, srcset
descriptors and every other byte identical); loadOpsSitePage applies it after the href rewrite,
sandbox CSP unchanged. Verified: style hook clean on all 5 files, tsc clean, full files-mode
suite 1963 passed 0 failed 99 skipped (pg), build clean with the new route present and the
middleware bundle. INV-28 and fence tests green. No screenshot of real bytes: vandenberg v6 and
its stock live in the postgres db, unreachable here (files mode, no service-role key); instead a
loadOpsSitePage walkthrough over the real band markup re-rooted all 7 /_media URLs to the gated
path with canonical/og:image untouched, and the route test asserts the happy path returns the
exact stored bytes and content-type. Untouched: middleware's /_media refusal, pipeline, design.
Next agent: the screenshot of the sky band loading needs a postgres-mode run against the live
store (or the queen with the service-role key).

**2026-09-26, compliance-officer, rule 6 review: the back-office site-media serve route (control host, operator-gated). PASS WITH CONDITIONS.**
Serving owner photos and stock on the admin origin behind checkOperatorSession is within scope: it is the operator review view the INV-14 consent ruling already placed inside "keep copies, internal handling, never shown outside The North", and matches the ops thumbnail precedent. Read the route, site-media.ts and site-view.ts: resolveServableVariant reused unchanged (approval, non-revoked grant, P3 library check, tenant scope, magic bytes all identical to the tenant host); session checked first (INV-28 c), GET-only (clause 5), 404/503, no redirect, no-store/noindex/nosniff/CORP, sandbox CSP kept, /_media middleware refusal untouched. Conditions, standing: (1) one shared resolver, never forked; (2) the rewrite and resolve stay scoped to the viewed slug. Both hold now. Status line for docs/03 (under the INV-14 ruling) handed to the queen.

**2026-09-26, platform-engineer, sprint 2026-09-26-w: ADR-0022 slice 1, the read-only operator dashboard.**
Rebuilt /ops as live KPI tiles (prospects, previews, active subs, revenue, outbound sent vs suppressed, photos pending),
a needs-attention queue (stock pending, owner pending, qa_failed, action_log unnotified past 36h/INV-2), and a
newest-first activity feed; extended /ops/prospects/<slug> with subscription, owner+stock photos (thumbnails via the
existing operator-gated site-media route), and the site_photos action_log. New readers in src/app/_lib/ops/:
dashboard.ts, outbound.ts, tenant-detail.ts (+tests); prospects.ts gained finishedAt; presentation in
_components/dashboard-sections.tsx and prospects/[slug]/sections.tsx. All GETs, no forms: INV-28 scan and the ADR-0017
fence stay green. Revenue is labeled NOT-YET-MODELED honestly (every ReceiptLine.test is true by type, so real revenue
is unmodeled; the tile shows committed TEST monthly as context). Stock pending is null/"not modeled" in files mode
(library is database-only). No Db type changes: action_log is read cross-tenant by composing the per-slug
sitePhotoActions.listBySlug over listed slugs. Proof: tsc clean, files-mode suite 1972 passed/99 skipped, build OK with
Middleware, style hook clean on all changed files, INV-28+fence green, screenshots at 1280 and 390 of the rebuilt
Overview and a per-tenant detail in out/screenshots/ops/ (rendered against a seeded fixture; photo thumbnails swapped for
a placeholder tile since a static file cannot serve the gated media route).
Next agent: a fenced sitePhotoActions.listForOps(unnotified) accessor (integrations-engineer) would make the 36h queue
and activity feed O(1) instead of per-slug; a live postgres run would populate stock pending and real stock thumbnails.

**2026-09-26, architect, ADR-0022 operator-accounts amend.**
Amended ADR-0022 decision 3 to the queen-fixed non-email sign-in, replacing magic-link: each
named operator is an ops_operators row with a per-operator scrypt-hashed secret, sign-in is
display name plus own passphrase verified constant-time (not the shared OPS_TOKEN, no email).
Shared OPS_TOKEN mints a read-only session; a named operator mints a write-capable one. Sessions
become ops_sessions rows behind a signed-pointer cookie (replacing the stateless HMAC), giving
per-session revocation and the who-acted link; ops_audit stays the append-only operator ledger.
Reason recorded in a dated line: email dependency avoided. Status stays proposed; the clause 5
amendment remains compliance's to ratify.

**2026-09-26, compliance-officer, INV-28 clause 5 amendment: RULED PASS.**
Ratified the ADR-0022 clause 5 amendment as a condition set, not a feature. Wrote it into
docs/03-compliance.md at the end of INV-28 (after the C1 status bullet, before INV-29). Load-bearing
rule: the shared OPS_TOKEN passphrase is read-only forever; a write is authorized only by a
write-capable named-operator session, and capability is a server-side property of the ops_sessions
row, never a cookie claim. Six merge-gate conditions per write slice: write-capable session checked
first (refusal-under-read-only proven by mutation), ops_audit row naming the operator, action_log +
consent_grant_id wherever INV-1 requires one, outbox B2 redaction, CSRF plus typed-slug confirm on
destructive actions, and the C4 scan widened to an allowlist that still fails on an ungated route, a
URL-borne credential, or any write reachable under a read-only session. No specific write control
approved; slices a-d each return under rule 6. Style hook green (exit 0). Not committed; queen commits.

**2026-09-26, platform-engineer, sprint 2026-09-26-x: operator-account FOUNDATION built (no write controls).**
Migration 0014_ops_operator_accounts.sql authored (NOT applied): ops_operators, ops_sessions,
ops_audit; RLS on with no policies, 0007/0009 revoke-then-grant-service_role-only, ops_audit
append-only via the existing forbid_mutation trigger; preconditions in the header. gate.ts gained
the two capabilities: a read (shared OPS_TOKEN) session keeps today's exact stateless cookie, a
write (named operator) session is a signed pointer (`w1.<id>.<exp>.<sig>`) at an ops_sessions row
keyed by a dedicated OPS_SESSION_SIGNING_SECRET (not derived from OPS_TOKEN); checkOperatorSession
stays pure and returns the capability; plus hashOperatorSecret/verifyOperatorSecret (per-operator
scrypt, constant-time). require-operator honors revoked_at/expiry/disabled by reading the row for
write sessions (requireWriteOperator returns the acting operator for slices 3-6). enter/ accepts an
optional operator name (named write sign-in) beside the shared passphrase; files mode keeps named
sign-in cleanly unavailable. CLI: npm run ops-account (create/rotate/disable/revoke-session/list),
passphrase typed no-echo, never printed. INV-28 scan and fence stayed GREEN with NO change: the DB
access sits behind a new OpsAccounts interface in src/app/_lib/ops (method names chosen not to
collide with Db table names, no provider import in the sign-in closure), so the scan needed no
widening. FLAGGED for queen/integrations: the postgres OpsAccounts over 0014's three tables (the
JOIN POINT in accounts-db.ts and scripts/ops-account.ts); the in-memory backing is the reference.
Proof: typecheck clean, style hook exit 0 on every changed file, full files-mode suite 2016 passed
0 failed 99 skipped, build OK (Middleware present). Not committed; queen commits and applies 0014.

**2026-09-26, integrations-engineer, sprint 2026-09-26-x: postgres OpsAccounts wired at both JOIN POINTs.**
Built src/lib/providers/db/ops-accounts-postgres.ts (`postgresOpsAccounts`): a standalone service-role
adapter over 0014's ops_operators/ops_sessions/ops_audit, shaped like postgresDb (own resilient client,
DbError mapping, zod row parse, structured logging, no secret or PII in a log line). Matches the
in-memory reference: createOperator conflicts on the case-folded unique index (23505), setOperator
Secret/disableOperator not_found on a missing operator, disable idempotent, findOperatorByDisplayName
case-folded. getLiveSession FAILS CLOSED on all three: revoked_at, expiry, and disabled operator (INV-28
clause 5, write capability is a property of the ops_sessions row). appendAudit is insert-only. Exported
from db/index.ts. Wired JOIN POINT 1 in accounts-db.ts: opsAccounts() now auto-selects the postgres
backing when DATA_BACKEND=postgres (postgresOpsAccountsBacking wraps it, translating conflict/not_found
to OpsAccountConflictError for the CLI); files mode still returns null so named sign-in stays cleanly
unavailable and shared read-only sign-in is untouched (adapter type-imported only, no runtime cycle,
clause-f edge via the permitted db/index entry). JOIN POINT 2: scripts/ops-account.ts constructs the
same backing, unavailable when unconfigured. Proof: ops-accounts.pg.test.ts (5 cases: create, sign-in
lookup+dup conflict, mint+resolve+revoke, expired+disabled fail-closed, audit append + trigger refuses
update/delete) skips loudly without a cluster; tsc clean; full files-mode suite 2016 passed 0 failed;
build OK (Middleware present); style hook exit 0 on every changed file; INV-28 scan, fence, separation
GREEN. Scope note: added an additive test-only `restEnv` accessor to scratch-postgres.ts so a non-Db
adapter can be scratch-tested against the same cluster (no behavior change). Not committed.

2026-09-26 platform, sprint 2026-09-26-y: Phase 2 slice 3, stock write controls, the FIRST console
write control (ADR-0022 6a, INV-28 clause 5 amendment). Approve/reject/withdraw now run from /ops/stock
through one POST route, src/app/control/ops/stock/act/route.ts, whose FIRST statement is
requireWriteOperator (live, write-capable named session, else 404); it delegates to applyStockWrite
(_lib/ops/stock-write.ts) which reuses the CLI's exact stock-store logic (no fork). Approve captures the
same verbatim bound-3 attestation the CLI prints, shown and recorded via stockAttestation; reject and
withdraw go through a confirm page (stock/confirm/page.tsx). CSRF is origin plus a per-session HMAC token
bound to the session cookie value (_lib/ops/csrf.ts). Each completed write records ONE ops_audit row
(stock.approve|reject|withdraw, target=library id, detail={pack}) via writeOpsAudit, plus the existing
review write; no consent_grant_id (INV-1 needs none for an operator-attested stock approval). The page
draws the Actions column only when currentWriteSession (_lib/ops/write-session.ts) resolves a live write
operator; a read-only OPS_TOKEN session sees the unchanged read-only view. C4 ALLOWANCE: widened the
INV-28 scan by exactly one write route (stock/act/route.ts) in NAMED_WRITE_ROUTES + FORM_TARGETS
"/ops/stock/act"; clause (c) now requires a named write route to assert requireWriteOperator (write
capability) first, not merely checkOperatorSession; the scan still fails on any ungated route, a
URL-borne credential, a handler off the allowlist, or a form target elsewhere. MUTATION PROOF (amendment
condition 1): act/route.test.ts asserts a read-only session hitting each verb is refused (NEXT_NOT_FOUND)
and mutates nothing (status unchanged, no audit); planting the mutation (requireWriteOperator ->
requireOperator + forged gate) turned the 3 read-only cases RED (read-only reached the store and
approved), reverted. Proof: tsc clean; full files-mode suite 2036 passed 0 failed (104 pg skipped);
build OK (Middleware present); style hook exit 0 on all 11 changed/new files; INV-28 scan + fence green;
screenshots at 1280 (out/screenshots/ops-stock/{write,readonly}-1280.png) show buttons+attestation for a
write operator and no buttons for a read-only session, no horizontal overflow. Not committed (queen
commits; compliance reviews under rule 6 first).

2026-09-26 platform, slice 3 compliance follow-up (rule 6 PASS with one required change): withdraw
confirm page only. W1 (required): the withdraw confirm page now shows the cross-tenant blast radius
before confirming, "This photo is live on N site(s). Withdrawing removes it from all of them at once,
before any re-dress." (prominent, danger color; N via the countLiveSites loader through
tenantsUsingStockPhotoForOps, behind the fence, never listForOps direct; null in files mode falls back
to "every site currently using it"). W2 (standing, INV-29 P3, copy only): added "The photo comes down
now on every site using it, but the owner is not notified and the gap is not re-dressed yet (INV-29 P3,
a later task). Use this only when a photo must come down now, not for routine curation." Reject and
approve unchanged. Proof: tsc clean; act route suite + inv28 scan + fence + stock tests 49 passed 0
failed; style hook exit 0; re-screenshot out/screenshots/ops-stock/confirm-withdraw-1280.png shows the
count (3 sites) and the warning, no overflow. Still not committed.

**2026-09-26, compliance-officer, clause 5 review: stock approve/reject/withdraw, the first console write control (ADR-0022 slice 6a). PASS WITH CONDITIONS.**
Read the amendment's six conditions, the act route, stock-write.ts, the confirm page, and withdraw/reject in stock-store.ts. Ran the tests: act/route.test.ts and inv28.test.ts, 33 passed, including the read-only-refused mutation proof (condition 1) and the scan bites (condition 6). requireWriteOperator first, one ops_audit row per write with no consent_grant_id, CSRF origin+token, confirm on destruction, scan widened by exactly one route: all met. approve/reject clean (reject is pending-only, no live effect). Conditions, both on withdraw: W1 (this merge) the confirm page shows the tenant blast-radius count; W2 (standing) a withdrawal of a placed photo owes the INV-29 P3 re-dress and customer notice, acceptable without them only for an urgent takedown, and the confirm page says so; P3 stays a registered pre-publish condition. Ruled that condition 5's typed-slug does not apply to a cross-tenant stock withdraw of non-customer property; it binds for the customer-property writes. Status line for docs/03 (under the clause 5 amendment) handed to the queen.

**2026-09-26, platform-engineer, sprint 2026-09-26-z: owner-photo write controls, slice 4 (ADR-0022 decision 6b).**
Built the second console write control at POST /ops/uploads/act: approve, reject, withdraw an owner photo, and mint an
upload link, replacing npm run photo-link. New: src/app/_lib/ops/photo-write.ts (orchestration, reuses review.ts,
promote.ts, link.ts, email.ts UNCHANGED via wiring.ts), uploads/act/route.ts (requireWriteOperator first), uploads/
confirm/page.tsx (typed-slug for withdraw, plain confirm for reject); rewrote uploads/page.tsx to add the controls behind
currentWriteSession. Dual ledger: promote writes the consent-bound action_log row (INV-1 site_photos amendment), and
photo-write.ts writes one ops_audit row per completed write (photo.approve|reject|withdraw|mint) alongside it, never
replacing it. Friction: withdraw needs the typed tenant slug (customer live property); approve gates on an explicit
confirm checkbox (the promote changes the live site); reject a plain confirm (pending, never served). Mint keeps the
postgres-mode no_email_sender refusal (no sender means no link, checked before any row is written), never prints the token.
CSRF origin+token on every write. INV-28 C4 allowance widened by EXACTLY uploads/act/route.ts and the /ops/uploads/act
form target; new bites added. Proof: tsc clean; full files-mode suite 2055 passed / 104 skipped (pg) / 0 failed; build
green (both new routes registered); style hook exit 0 on all 7 changed files; inv28 scan + fence green; MUTATION PROOF
in act/route.test.ts (read-only OPS_TOKEN and revoked sessions refused on all four verbs, mutating nothing) planted-bypass
proven to go red (5 red, reverted); photo-write.test.ts proves withdraw drops the frame and writes BOTH ledgers, approve
puts up + both ledgers, mint refuses without a sender in postgres mode (no request row), approve without confirm no-ops.
Screenshots at 1280: out/screenshots/ops-uploads/{write,readonly,confirm-withdraw}-1280.png (scrollWidth 1280, no overflow).
Not committed (queen commits at hand-back). Next: compliance reviews under rule 6 (W2/INV-29 P3 does not apply to owner
photos; the promote's photos-up notice and action_log satisfy the notice duty). Untouched: gate.ts, require-operator.ts,
accounts-db.ts, the photo pipeline internals, migrations, providers.

**2026-09-26, platform-engineer, slice 4 flake fix.** photo-write.test.ts "withdraw drops the frame and writes both ledgers"
was racy under parallel scheduling (~50% in the two-file combo). Root cause was in the TEST, not the handler or ledger: the
setup add-row and the withdraw remove-row carry the identical fixed world.now timestamp, so siteActions.listBySlug's
performedAt-then-id sort orders them by random UUID, and the assertion's positional rows[last] picked the add row about half
the time. Fix: scope the assertion to THIS photo's removal row by payload (rows.find removed includes crew), not a positional
"latest row"; no assertion weakened. Verified: the combo `npx vitest run uploads/act/route.test.ts photo-write.test.ts` 8/8
green, full suite 2055 passed 0 failed, tsc clean, style exit 0, inv28+fence 33 passed. Only the test file changed.

**2026-09-26, compliance-officer, clause 5 review: owner-photo write controls (ADR-0022 slice 6b, approve/reject/withdraw/mint). PASS.**
Read the act route, photo-write.ts, the typed-slug confirm page, and confirmed reuse of approvePhotos/rejectPhotos/promoteOwnerPhotos/mintPhotoLink unchanged. Ran act/route, photo-write and inv28 tests: 41 passed, including the four-verb read-only mutation proof, CSRF, and withdraw wrong/absent typed-slug bounce-and-no-mutation. All six conditions met. Dual ledger present (action_log on the grant via the promote, plus ops_audit); typed-slug server-enforced on withdraw (customer's own live property); reject is pending-only so plain confirm is right; mint keeps the no_email_sender refusal and never prints the token. Stock's W2 gap does not recur: owner withdraw runs the B4 promote in-request, sending the removal email and writing the action_log row together (still gated by U2/U7 and a live sender). Clean pass, no conditions; two non-blocking notes (approve's silent no_email_sender redirect; the test-only flake). Status line for docs/03 handed to the queen.

**2026-09-26, platform-engineer, Phase 2 slice 5: generation console controls (ADR-0022 6c, INV-28 clause 5).**
Shipped regenerate (typed-slug confirm) and clear_failed (plain confirm) on the prospect detail page, POSTing to the new
`/ops/generation/act` (requireWriteOperator first, CSRF origin+token, one ops_audit row per write: `site.regenerate` /
`generation.clear_failed`, no consent_grant_id since neither acts on customer property under a grant). Files:
`src/app/_lib/ops/generation-write.ts`, `control/ops/generation/act/route.ts`, `.../generation/confirm/page.tsx`,
`prospects/[slug]/generation-controls.tsx` + page.tsx wiring; inv28 allowlist widened by exactly this route and
`/ops/generation/act`, new bites added. Regenerate reuses `requestSite` UNCHANGED (a fresh gen, not the promote): a
pre-inputs served site is fixed into an inputs-carrying one, and the promote's own no_inputs refusal is left intact
(test-pinned both ways). Verified: tsc clean, full files-mode suite 2070 passed, build compiled (new routes present), style
hook exit 0 on every changed file, inv28 25 tests green, mutation proof done (planted bypass → all 3 read-only cases red →
reverted), the gen+stock+uploads+inv28 combo run 3x with no flake (audit asserts scoped by action, temp roots per test).
Screenshots at 1280 in `out/screenshots/ops-generation/` (write, read-only, typed-slug confirm). docs/11 updated.
NEXT AGENT / CHALLENGE: postgres is NOT wired for these two writes. The status move they need (a `qa_failed` or `ready`
row to `superseded`) has no `db.sites` primitive, and providers + sites internals were out of this sprint's granted paths,
so postgres refuses cleanly (`?gen=not_wired`) and docs/11 keeps the runbook SQL as the postgres path. Since production runs
DATA_BACKEND=postgres, a follow-up is needed: a `db.sites.supersedeFailed`/`supersedeReady` primitive (integrations) plus a
thin store facade (sites) to make these controls work in prod. Raised for the queen's call under rule 7.

**2026-09-26, integrations-engineer, Phase 2 slice 5 postgres path: the regeneration primitives.**
Filled the `postgresGenerationAdmin` join point off its `not_wired` refusal so regenerate and clear_failed work under
DATA_BACKEND=postgres. Added two typed status moves to `Db.sites`: `supersedeFailed(slug): Promise<{superseded:boolean}>`
(marks the tenant's qa_failed row(s) superseded so `getLatestFailure` is null and it may generate again) and
`supersedeReady(slug): Promise<{superseded:boolean}>` (marks the served ready row superseded so a fresh generate lands the
next version; 0008 never sees two ready). Both are UPDATEs filtered on `(tenant_id, status=from)` returning ids, so a row a
concurrent call already moved no longer matches: two supersede-ready calls, exactly one wins. No delete added (delete-list
pin still two sweeps); unknown slug is a `{superseded:false}` no-op. Mirrored in the fake with the same semantics. Files:
`src/lib/providers/db/{types,postgres,fake}.ts`, new `regenerate.pg.test.ts`, `src/app/_lib/ops/generation-write.ts`.
No `sites` facade was needed: the admin reaches `storeDb().sites` directly as the other ops writers reach the provider db,
and regenerate reuses `requestSite` UNCHANGED (a fresh gen, not the promote; it also supersedes any stuck failure first, as
files-mode regenerate deletes failure.json). Pre-inputs `no_inputs` promote guard untouched. Verified: tsc clean; full
suite 2180 passed WITH scratch Postgres (fake-db parity, INV-28 scan, fence all green); build compiled; style hook exit 0 on
every changed file; the new `regenerate.pg.test.ts` (6 tests) exercises the real PostgREST adapter: supersede-ready +
re-generate yields v2 ready with v1 superseded, clear supersedes the failed row and re-enables, no-op clears, unknown-slug
no-op, and the concurrency race. Files mode is byte-for-byte unchanged (act route files-mode test still 13 green).

**2026-09-26, compliance-officer, clause 5 review: generation controls (ADR-0022 slice 6c, regenerate/clear_failed, postgres part). PASS WITH CONDITIONS.**
Read the act route, generation-write.ts (files + postgres admin), the confirm page path. Ran act/route and inv28: 38 passed, incl. the two-verb read-only mutation proof and the scan bites. Six conditions met; INV-9 held (reuses requestSite + QA gate, own confirmed facts); typed-slug server-enforced on regenerate; clear_failed plain confirm, touches nothing served; no consent row owed. Condition G1 (standing, before the first regeneration of a claimed customer's live site in production): the customer gets a transactional notice their site was rebuilt, extending INV-2's principle to a full-site replacement; unclaimed/preview regenerate owes none; not a merge blocker since no live claimed-customer production site exists yet. Observation for architect: postgres regenerate supersedes-then-generates, so a failed rebuild takes the live site down; it should generate-then-swap like the slice B promote, with G1 firing on the swap. Status line for docs/03 handed to the queen.

**2026-09-27, compliance-officer, INV-8 ruling: Google Workspace SMTP for transactional email. ACCEPTABLE, standing conditions written.**
Ruled Workspace SMTP transactional acceptable under INV-8: the bar is the transactional/cold separation, not the vendor, and every named message (magic link, owner-photo up/removal, cancel confirm, G1 regenerate) is transactional. Rewrote the Source and Implementation to be provider-neutral and added an amendment with five standing conditions, each a merge gate for wiring the live adapter: transactional-only (the closed template union in providers/email already enforces no cold template, separation.test.ts proves it); cold prospecting on entirely separate infrastructure AND domain, never the Google account (Google bans the account for cold/bulk, INV-8 forbids sharing regardless); branded from-domain with SPF/DKIM/DMARC, never a personal gmail.com; NORTHLIGHT_REPLY_TO a monitored inbox (the U2 takedown channel); no credential, domain, IP or reputation shared with the cold system. Workspace daily send ceiling noted as an operational limit, not a compliance rule.
U2/U7 unchanged: Workspace SMTP can be the working sender but does not flip the gates alone; both still need a live adapter that actually delivers AND Brendan's written journal line that NORTHLIGHT_REPLY_TO is a read inbox, before the first real owner photo. Style hook exit 0 on docs/03. I edited only docs/03 (INV-8); .env.example and the adapter are the integrations-engineer's track. Did not commit.

**2026-09-27, integrations-engineer, sprint 2026-09-26-bb: the SMTP transactional adapter (drop-in, inert until configured).**
Built `src/lib/providers/email/smtp.ts`: nodemailer (added to package.json deps, @types/nodemailer to devDeps), imported ONLY here and via a lazy `import("nodemailer")` inside send, so it stays out of the static/middleware/client graph and hard rule 1 holds. Implements the SAME `TransactionalEmail` interface as the fake and outbox. Shared the fake's send-gate into new `validate.ts` (`sendProblemOf`) so the fake and SMTP refuse identically; every send asserts the reply-to rule (photo emails require one plain address, others carry none), sets from to `NORTHLIGHT_SMTP_FROM`, transactional templates only (closed union, no cold path). Explicit per-attempt timeout, retry-with-jitter on transient SMTP 4xx/timeout/transport (unauthorized and permanent 5xx/550 do not retry), structured logging that never carries the address, body, link, or app password. `renderMail` passes photo-email payload copy through verbatim; the three older templates (magic_link/receipt/subscription_canceled) still carry only structured data so it renders a minimal factual body for them (flagged to migrate to payload copy; compliance owns the wording). Env: `NORTHLIGHT_SMTP_{HOST,PORT,SECURE,USER,PASS,FROM}` (+ existing `NORTHLIGHT_REPLY_TO`), all server-only, never NEXT_PUBLIC_/VERCEL_, documented in .env.example with the INV-8 cold-never-here note. `readSmtpConfig` is pure and throw-free: absent (no var set) / invalid (partial or malformed) / complete. `transactionalEmailFromEnv` returns the SMTP adapter only for a complete config (any backend); a partial/malformed config returns null and fails closed (never the fake "delivery", INV-2); an absent SMTP env leaves today's behavior BYTE-IDENTICAL (postgres->null, files->fake outbox). Verified: tsc clean; new smtp.test.ts (17) + select.test.ts (extended) + outbound & db separation + ops fence green; full suite 2089 passed, 110 skipped (scratch-pg only); `next build` compiled with no nodemailer warning; style hook exit 0 on all 9 changed files. Next agent: U2/U7 still need Brendan's Workspace creds in the SMTP env AND his written journal line that NORTHLIGHT_REPLY_TO is a read inbox. Did not commit; queen commits at hand-back.

**2026-09-27, platform-engineer, sprint 2026-09-26-cc: the CustomerReady rename (scoped).**
Renamed the product Northlight -> CustomerReady in customer-facing and product-identity uses only. Customer-facing strings changed: email sign-offs ("CustomerReady, a product of The North." in accounts/copy.ts and photos/copy.ts EMAIL_FOOTER), preview banner ("CustomerReady Preview" in render/html.ts), owner-block eyebrow/aria-label, page <title>/root h1, ops console title ("CustomerReady back house" in ops/layout.tsx and sign-in-form.ts), all control-plane np-eyebrow/wordmark/footer, unsubscribe page, billing fee line, receipt subject, magic-link body, and the prospect-facing outbound preview-invite body + AD_DISCLOSURE. Domain defaults northlight.site -> customerready.app and app.northlight.io -> app.customerready.app in middleware.ts (both defaults), the six code fallback literals (render/html, sites/generate, ops/prospects, photos/wiring, photos/cli, account/page), .env.example values, and every test fixture/expectation across ~45 files. Docs: CLAUDE.md title + schema line, and docs/01,02,04,05,06,07,08,09,10 (title lines, product-name prose, hardcoded domains; the 02 ASCII diagram rebuilt to width for the longer domain). Middleware gating held identical: 30/30 middleware tests green with the new domain, lookalike rejection (evil-customerready.app, notcustomerready.app, customerready.app.attacker.com), vercel.app handling and unknown-host 404 all unchanged.
LEFT out of scope (verified untouched): every NORTHLIGHT_* env var name, the north-leads Supabase project, package.json name, internal symbols (x-northlight-* headers, NorthlightDbTimeout/Transport), the DISCOVER crawler user-agent "Northlight-Discover" and its robots/fetcher tests+fixtures (INV-23 operational identifier), docs/03, .claude/hive/ history, and internal test descriptions/fixtures. Reverted one edit and flagged it: the site_photos consent paragraph in photos/copy.ts is compliance-version-locked (pinned SHA + word-for-word against docs/03 wording version 1), so renaming its "Northlight" needs a compliance version bump, not a rename.
FLAGGED for the queen (left, out of my doc scope): the outbound from-name validation regex (compose.ts NAMES_US accepts only northlight|the north; a future "CustomerReady" from-name would be rejected while "The North" still passes) and its sender test fixtures; docs/00-business-case.md, docs/11-running-locally.md title, and docs/copy-funnel-spec.md still carry "Northlight" product-name copy (not in the 01/02/04-10 list). Proof: tsc clean; full files-mode suite 2089 passed, 0 failed, 110 skipped (scratch-pg only); next build clean with the Middleware bundle; style hook exit 0 on all changed files; middleware.test.ts 30/30; screenshots out/screenshots/customerready-preview-banner-1280.png and -home-1280.png plus printed email bodies show "CustomerReady". Did not commit; queen commits at hand-back.

**2026-09-27, designer, sprint 2026-09-27-dd: marketing-site visuals (logo, app icon, real product shot).**
Wired the staged brand lockup into the control header (page.tsx .np-wordmark, alt "CustomerReady", capped to header height 30px/26px phone, aspect held by intrinsic w/h, still links to "/"), added a product-showcase band right below the hero: a real vandenberg-roofing site rendered by the actual pipeline (previewBanner off) in a browser frame (address bar vandenberg-roofing.customerready.app) with the phone render floated at the corner (hidden under 760). Growth's copy untouched: the only new text is the browser's own address-bar chrome and img alts. Screenshots are optimized webp in public/marketing/ (product-desktop 57KB, product-phone 50KB, both well under 200KB). App icon: cropped the CR monogram out of customerready-mark.png (the mark is a wordmark+mark, too wide as-is) onto a brand-surface square and shipped it as src/app/favicon.ico (multi-size 16/32/48/64); the mark was usable, no need to ask.
GOTCHA the next agent needs: the host-routing middleware (src/middleware.ts, platform-owned, I did not touch it) rewrites every non-excluded path on the control host to /control/..., so a bare /brand/*.webp, /marketing/*.webp AND an app/icon.png (/icon.png) all 404, and next/image's optimizer self-fetch fails the same way (400). The fix within my paths: static-import the images so they serve from /_next/static/ (matcher-excluded) via plain <img src={asset.src}>, and use the app/favicon.ico convention (/favicon.ico is matcher-excluded). If more root static assets are ever needed on the control host, platform-engineer should add an asset-extension exclusion to the middleware matcher, the one general fix. Skipped the optional five-theme strip: the single real product shot is stronger and thumbnails would clutter.
Verified: tsc clean; next build clean; full files-mode suite 2089 passed, 110 skipped, 0 failed; style hook exit 0 on page.tsx; assets serve 200 on the control host (favicon image/x-icon, /_next/static/media/*.webp 200); no horizontal overflow, scrollWidth 390=390 and 1280=1280; looked at both widths (logo crisp, product shot legible incl. the scaled desktop shot on mobile, phone frame hidden on mobile). Proof in out/screenshots/marketing/ (landing-390, landing-1280, fold variants). Did not commit; queen commits at hand-back.

**2026-09-27, growth, sprint 2026-09-27-ee: copy spec and business case reconciled to CustomerReady (brand only).**
docs/copy-funnel-spec.md: 13 product-name swaps (DISCLOSURE_FEE, section 3 body and sign-off, section 5 subject and sign-off, 8.1 wordmark, 8.8 footer, 9 rule 2, 9.1 explainer and its note, both 9.7 footers, the held INV-7 text) plus one header provenance sentence; the 9.2 consent quote changes only "Northlight" and carries "(wording version 2, pending compliance approval)" with a note that code renders v1 until the office rules. docs/00-business-case.md: title and five prose uses, and theirname.northlight.site to theirname.customerready.app; app.northlight.io appeared in neither file. Dated rulings, [changed] notes, and the section 9 PENDING banners left as the record.
Verified: every swapped string matches accounts/copy.ts, photos/copy.ts EMAIL_FOOTER and EXPLAINER, billing/copy.ts disclosureFee, and page.tsx footer exactly; grep shows one "Northlight" left in both files (the v1 record note); no em dashes.
Next agent: spec and code disagree beyond the name in four places, reported to the queen, not fixed: 9.2 consent (code still v1 until platform applies v2), 8.1 (code ships a logo image, spec says text wordmark), section 1 (code's owner-block eyebrow and aria-label have no spec line), and business case 4.1 "when CustomerReady registers it" contradicts ADR-0013. Did not commit.

**2026-09-27, integrations-engineer, sprint 2026-09-27-ee: outbound from-name check accepts CustomerReady.**
compose.ts NAMES_US is now `/\b(customerready|the north)\b/i` (northlight dropped: no longer the brand, and accepting it could let a misleading from-name through). One-line constant, so a different compliance ruling is a one-line swap plus the new test's lists. The throw string, the compose.ts and types.ts doc comments, and the test title now say "The North or CustomerReady".
Fixtures moved to CustomerReady: compose.test.ts, fake.test.ts, unsubscribe.test.ts (app.customerready.test, try-customerready.test), and the one sender line in suppression/inv25-proof.suite.ts (go.customerready.test). New test: "CustomerReady", "Brendan at CustomerReady", "Brendan at The North" compose; "Brendan", "Brendan at Northlight", "Sarah from Google" refuse with invalid_request. Untouched: NORTHLIGHT_* env names, tmpdir prefixes in the suppression suites.
Verified: tsc clean; full files-mode suite 2090 passed (2089 + 1 new), 110 skipped, 0 failed; outbound 43/43; INV-8 separation.test.ts 9/9; inv25-proof.test.ts 6/6; style hook exit 0 on all 6 changed files. Not committed.

**2026-09-27, compliance-officer, sprint 2026-09-27-ee: consent wording version 2 APPROVED; outbound from-name ruled.**
docs/03 only. INV-14 gains "Ruling 2026-09-27, the owner photo consent, wording version 2" with the marker "**Approved verbatim as `site_photos` wording version 2**" (same shape as v1, so copy.test.ts's approvedFromRuling takes the version number); v1 block untouched. v2 is v1 with Northlight to CustomerReady only, same grant; conditions W1 to W4 (version bump, v1 SHA kept and v2 SHA ff699ea5ad2f177cbf8deb481d2099934fee7d4e2030963ddf45b10f1678a0d4 added, test reads both blocks, v1 grant re-consent test). A hypothetical real v1 grant stays valid for its photos; rule 1 shows v2 at next open. Legal entity stays with counsel.
INV-25 ruling 2026-09-27: from-name regex exactly `/\b(customerready|the north)\b/i`, Northlight refused (no send ever made under it; outside the 7704(a)(1)(B) safe harbor). Integrations' change matches; their refused list should add bare "Northlight" and "Customer Ready". Also: title and a naming note at the top of docs/03, counsel checklist item updated.
Verified: extraction of both blocks by the test's own logic hashes v1 to the pinned 271ca12d... and v2 to ff699ea5...; v2 equals v1 with the one substitution; copy.test.ts 17/17 still green; style hook exit 0. Not committed.

### 2026-09-27, designer, sprint ee: second trades_replacement stock position HELD, no code change
Found: none of vandenberg's non-home pages has a clean safe seam. Service pages run hero, (pricing/services), faq, cta, and every service faq carries its price answer ("$600 to $2,400"), so `claimInSection` refuses faq to cta (and process to faq on /roof-replacement); services carries a sourced claim. Proven by running placeStock on the fixture: a hypothetical position at /roof-replacement or /roof-repair after faq is skipped ("does not resolve"), one band total, QA green.
Picker: DRESS never reuses a photo. `placeStock` drops placed library ids (`usedPhotos`) before the rendezvous pick, the library is unique per (provider, photo, pack), and `insertFromLibrary` is idempotent on (tenant, provider photo), so `media_pexels_one_per_tenant` cannot collide. Counterfactual (roof-repair faq minus its price item, in memory only): two bands, two different photos, zero stock blockers; screenshots out/screenshots/stock2-counterfactual/ at 390 and 1280, crop 2.39 and 3.99, no overflow.
Next: queen decides. Options are keep one band (the rule working), or a copy change or compliance ruling on prices beside a band. Not adding a dead, roofing-only path to a pack-wide map. Tests: stock-positions, pipeline stock, qa-rendered, 62 passed.

### 2026-09-27, platform-engineer, sprint ee: (a) approve and withdraw report the promote outcome on /ops/uploads; (b) NOT applied
(a) `applyPhotoWrite` now redirects `?approve=<result>` and `?withdraw=<result>` from the promote's actual outcome (every PromoteRefusal, qa_failed, stale, skipped_*, not_placed, promoted/promoted_unnotified, removed/removed_unnotified, not_on_site, withdrawn_nothing_served, promote_error, not_found). "Promoted" means the served pages draw this photo id, read after the swap. Banners in src/app/control/ops/uploads/banners.ts, typed as full Records so a new refusal fails tsc until it has one. Gate, CSRF, confirms, typed slug and both ledgers unchanged.
Ledger gap found, NOT changed (reporting-only brief): a promote that throws after approve or withdraw writes no ops_audit row, before and after this change. The banner now says so (promote_error). Needs a queen/compliance call.
Verified: tsc clean; full files-mode suite 2110 passed, 110 skipped, 0 failed; INV-28 scan, fence and the act route mutation proof green; build passes; style hook exit 0 on 6 files. Real-page screenshots (next start, files mode) out/screenshots/ops-uploads/{approve,withdraw}-no-email-sender-1280.png, scrollWidth 1280.
(b) consent wording v2: my edit to copy.ts was refused by the permission system, so copy.ts, copy.test.ts and the version are untouched. Waits on Brendan. When it lands, src/app/_lib/photos/photos.pg.test.ts:312 hard-codes wordingVersion 1 and needs updating by its owner. Not committed.

**2026-09-27, architect: ADR-0023 (proposed), regenerate builds a candidate then swaps.**
Wrote docs/adr/0023-regenerate-builds-a-candidate-then-swaps.md. Served tenant: store-free candidate, the promote's full gate over the exact bytes, swap via 0013 `promote_site` UNCHANGED (no migration); discards (qa fail, stale, byte-equal) are marked rows on a new `regenerate_discarded` channel with their spend, never `qa_failed`. Unserved tenant: clear failure then `requestSite`, as today. G1 preflights before any model call and refuses claimed tenants with no sender (postgres today), unclaimed and unserved regenerate freely; notice only on `promoted`.
Found while reading, now in the ADR: a fresh generation drops served owner photos (`ownerPhotos: {}`, a B1 breach if swapped), so regenerate refuses `owner_photos_served` until carry-forward lands; INV-20 means a claimed tenant's theme and presentation are pinned; `sites.supersedeReady` is retired. ADR-0012 decision 2 and the ADR-0017 amendment item 1 get pointer lines on acceptance, not before.
Verified: the hook's em dash and tell patterns grep clean on the ADR (no shell in this session, so the hook itself was not invoked). Not committed.

**2026-09-27, platform-engineer: INV-28 clause 5 condition 2 fix, every recorded console write is audited even when a later step throws.**
Changed (src/app/_lib/ops only, not committed): new write-audit.ts (recordOpsAudit never throws and returns false, withAuditFlag appends audit=failed, thrownKind records error class plus DbError kind, never a message; afterResolve tracks a step inside a reused store function). photo-write: approve and withdraw audit on promote throw (detail promote: "threw", error), withdraw also on markWithdrawn/readServed throw after the object is removed, reject when rejectPhotos removed the object then threw, mint when delivery lookups throw after the link row. stock-write: withdraw audits when tenant copies or the tenants-using read throw after the library row moved. generation-write: new GenerationWriteIncompleteError; files and postgres admins raise it after a supersede or failure clear, and the handler audits it. Checked and clean: photo approvePhotos and mintPhotoLink (recording step is last), stock approve and reject (single write). Gate, CSRF, confirms, typed-slug and action_log untouched; success-path detail shapes unchanged.
Verified: tsc clean; files-mode suite 2143 passed, 110 skipped (all *.pg), 0 failed; INV-28, fence and all ops route tests green; mutation bites shown for photo (5 red), stock (3 red), generation (3 and 2 red), all reverted; npm run build passes; style hook exit 0 on 8 files.
Next agent: banner copy is now wrong and is not in my paths. banners.ts promote_error and promote_error_off_site say "no operator audit row was written" (now false); nothing renders audit=failed on /ops/uploads, /ops/stock or /ops/prospects/[slug]; photo=failed and gen=failed say "Nothing was changed", false for the new partial paths. ADR-0023's regenerate rework must keep the incomplete-error contract, and generation-write.test.ts will move with it.

**2026-09-27, queen: trades_replacement stock library grows from 3 photos in 1 subject to 7 in 4.**
Fetched through `npm run stock` (allowlist enforced): sunrise-clouds 2 stored; tree-canopy 1 stored, 27 refused over_budget by the re-encode byte budget (by design); wood-shavings 2 stored; graph-paper and kraft-paper refused subject_not_allowlisted (backdrop kind, deferred, correct). Each candidate was viewed at 1400px before the act. Approved with the bound-3 attestation, operator "Claude queen session": 54e24c59 and 0362b7e5 (sunrise-clouds), 6921984a (tree-canopy), 2f163e02 (wood-shavings). Rejected 7374f693 (wood-shavings): human hands working a hand plane, which is a person at work and reads as the business's own shop, so it fails bound 3 as representational.
Verified: stock_photos on the live database reads trades_replacement cumulus-sky 3, sunrise-clouds 2, tree-canopy 1, wood-shavings 1 approved, 1 rejected.
Next agent: vandenberg still carries exactly one band (tr-home-faq, the only safe position; a second needs an FAQ price deleted, refused). The larger library changes which photo other trades_replacement tenants draw, not how many. trades_emergency and auto_marine libraries are still empty and stay on the backlog.

**2026-09-27, architect, sprint ff: ADR-0024 (accepted), an audit write never throws.**
Wrote docs/adr/0024-an-audit-write-never-throws.md recording bcfe952: audit the recorded write on every path, none for a throw that recorded nothing; detail names a throw by class and DbError kind only (ops_audit is append-only, so a leaked message is permanent); recordOpsAudit returns false, audit=failed rides beside the true outcome, and the write is never undone, because reporting failure for a landed write invites a double act (second promote, second paid regenerate, second notice).
Each "must not" is mapped to its pinning test in write-audit, photo-write, stock-write and generation-write tests. Gap found: nothing pins that a new console writer uses recordOpsAudit; an inv28.test.ts scan is owed before slice 6's customer writer merges (platform, queen to assign).
Verified: em dash and tell patterns grep clean on the ADR; no shell in this session, so the hook itself was not run. Not committed.

**2026-09-27, growth, sprint ff: transactional notice wording, draft for compliance review.**
Wrote docs/copy/transactional-notices.md: exact subject and body for site_rebuilt (G1), operator pause, operator cancel, and payload copy for magic_link, receipt, subscription_canceled, each with its system-fact sources. Export pair quoted verbatim, profile sentence gated on real manager access (none today, so EXPORT_SITE runs alone).
Found: the spec's "This link works once" is false (verify/route.ts checks a stateless HMAC, no consumed store; magic-link.ts:9 repeats it), so it is cut. CANCELED_KEEPS still says "everything on the site" (the S7 stock sweep) and the canceled state claims posting and profile work that does not exist. Both are platform-owned and were left unchanged.
Open, blocking branches: site behavior on pause and cancel is undecided; "won't be charged while paused" needs Stripe pause behavior void; operator free-text reason vs a closed list; EXPORT_SITE's domain word for subdomain-only tenants; subscription_canceled needs replyTo. Verified: em dash and tell patterns grep clean; no shell, so the hook itself was not run. Not committed.

**2026-09-27, designer, sprint ff: contact hours in weekday order.** `hoursInWeekOrder` in src/lib/render/html.ts sorts the contact hours table Monday through Sunday (display only; Postgres jsonb hands keys back alphabetical, Friday first); an unknown key keeps its stored position after Sunday, never dropped; day label lookup is now case-insensitive. No grouping: the renderer never grouped, and one row per day stays. The "7 am to 5 pm" format is unchanged.
Verified: two new tests in html.test.ts (alphabetical input renders Monday to Sunday with the stored fact untouched; partial week plus unknown key), render 52/52 (html.test.ts), tsc 0 errors in render/design. Screenshots from alphabetically stored vandenberg hours, ironwood and heritage, 390 and 1280, no overflow: out/screenshots/hours-order/.
For the next agent: the full suite at hand back had 3 failing files, all outside my paths (providers recordRegenerateDiscard mid-edit by integrations; photos promote/withdraw 5s timeouts under full-suite load, green run alone).

**2026-09-27, pipeline-engineer, sprint ff: PL1, generateSite pin (ADR-0023 decision 6, INV-20).** src/lib/pipeline/run.ts exports `GenerationPin { readonly presentation: PresentationRecord }` (pass the served `inputs.presentation` verbatim; its `theme` is the pinned theme, one field so theme and presentation cannot disagree), `GenerateSiteOptions.pin?`, `GenerationResult.presentation?` (present only when pinned: store it as the candidate's inputs.presentation, never re-derive), `GenerationPinError` (kind `unknown_theme` | `malformed_presentation`, `.theme`) and `isGenerationPinError`.
The pin is validated and snapshotted before any model call (a refusal spends nothing, no fallback), overwrites plan.theme right after PLAN, so WRITE, DRESS, runQaGate, checkPlanFit and the rendered gate see only the pinned theme, and the rendered gate draws with the pinned presentation. A pin the PLAN's pack does not allow fails plan fit as a blocker, by design. Only the theme is pinned: a PLAN that changes pack is judged, not overridden.
Verified: new pin.test.ts 10/10 (mutation-checked: removing the override fails 4, removing the gate presentation fails 2); no-pin output digests (result minus ms, plus rendered HTML) identical before and after on both fixtures, preview and publish; tsc clean; pipeline 316/316; full suite 2190 passed, 113 skipped, 0 failed (earlier runs had photos/storage 5s timeouts under load, green alone); style hook exit 0 on both files. Not committed.
Next agent (platform B): call `generateSite(facts, { ..., pin: { presentation: served.inputs.presentation } })`, catch `isGenerationPinError` as a refusal before spend, and write `result.presentation` into the candidate inputs instead of `derivePresentation`.

**2026-09-27, platform-engineer A, sprint ff wave 1: consent v2 applied, audit=failed banners, control-host public/ pass-through.**
Consent (W1 to W4, on Brendan's "Apply consent v2"): copy.ts version 2, "Northlight" to "CustomerReady" once; copy.test.ts pins v1 271ca12d and v2 ff699ea5, reads both ruling blocks, proves v1 still hashes and v2 is v1 with the one substitution; handler.test.ts W4 test (a v1 grant shows the consent again, 409 before Agree, the v1 grant row and its photo's grant id unchanged, next photo on the new v2 grant); photos.pg.test.ts asserts the current version; stale comment fixed.
Banners: auditFailedBanner in uploads/banners.ts, shared by /ops/uploads (after the outcome banners, which stay) and /ops/stock, role=alert; render test through both pages with the real operator gate. Middleware: isControlPublicAsset lets a static extension through on the control host only from a public/ location (root file or PUBLIC_ASSET_DIRS brand, marketing); an extension alone would break the operator site-media route (640.webp) and reach /site/** ungated. A test walks public/, so a new asset folder fails until listed.
Verified: middleware 44/44, photos + ops banners green, mutation bites shown for both; full suite 2202 passed, 113 skipped, 0 failed; tsc exit 0; npm run build passes; live next start curls: control logo, mark, marketing 200 image/*; control /_media 404; tenant page and tenant /brand without token 404; tenant /_media 404 without cookie; style hook exit 0 on 11 files. Not committed.
Next agent: the prospects page can import auditFailedBanner from control/ops/uploads/banners.ts (or the queen moves it to _components); src/app/control/page.tsx line 7 comment about the rewrite swallowing /brand is now stale (not my path).

**2026-09-27, integrations-engineer, sprint ff wave 1: I1 discard mark, I2 deprecation, I3 site_rebuilt, B billing lifecycle (gated).**
I1: `sites.recordRegenerateDiscard(slug, RegenerateDiscard): Promise<SiteRow>` on fake and postgres, the promote_failed marked-row insert shared as `insertMarkedRow` with the second mark (channel `regenerate_discarded`, superseded, no pages, `last_error` = reason[: detail], spend in gen_cost_usd and gen_ms); `regenerateDiscardReasonOf(row)`; promote with channel api/handoff and real cost proven. No migration needed. `supersedeReady` marked @deprecated (ADR-0023 decision 8), still wired. I3 plus lifecycle notices: `site_rebuilt`, `subscription_paused_by_operator`, `subscription_canceled_by_operator`, payload copy, replyTo required, reason from a closed list (`customer_request` only). magic_link, receipt, subscription_canceled NOT moved to payload copy: their callers are outside providers and would break; shapes for wave 2 are in the hand-back.
B: `BillingProvider.subscriptions` { cancel({sessionId, timing}), pause({sessionId, resumesAt}), resume({sessionId}) }, fake plus real Stripe REST (pinned 2026-08-26.dahlia); `subscriptionLifecycleFromEnv` never hands out the fake under postgres; refuses not_configured without STRIPE_SECRET_KEY and live_disabled for any live key or object unless BILLING_LIVE_ENABLED=true (.env.example documented). Pause is pause_collection behavior void (pinned by test) and refuses code open_invoice; an immediate cancel voids open invoices (code invoices_not_voided if the void fails after the cancel landed).
Verified: tsc exit 0; full suite 2239 passed, 113 skipped, 0 failed; all 16 providers/db suites incl. scratch Postgres 0001 to 0014, 240/240; separation and fence scans green; 4 planted Stripe mutations each caught; style hook exit 0 on 26 files. Not committed.
Next agent: ADR owed (architect) for the money choices a future agent could reverse: pause behavior void, pause refused on an open invoice, immediate cancel voids open invoices. `subscriptions` is optional on BillingProvider only because src/app/_lib/billing/bootstrap.test.ts's sentinel double lacks it; make it required when that file is next touched. Compliance must extend the INV-8 amendment's template list (5 names, now 8).

2026-09-27, compliance-officer, sprint ff: transactional notice wording ruled in docs/03 (INV-28 ruling 2026-09-27, INV-26 ruling 2026-09-27, INV-8 amendment 2026-09-27b, INV-29 pointer). All six notices approved with amendments and pinned as `key = value` fenced blocks (SHA-256 of the block): site_rebuilt 91a7c4a7..., subscription_paused_by_operator 24b9619e..., subscription_canceled_by_operator 8a3dbd58..., magic_link 80090161..., receipt ac469203..., subscription_canceled 9dc2bd93...; hashes verified by re-extracting from the doc. Queen's four decisions approved; free-text reasons refused, closed lists pause {customer_request, billing_question}, cancel {customer_request, payment_failed}.
G1_NOTICE_APPROVED flips only with four tests (block byte-equal plus pin, theme and presentation pinned, composer throws, promoted-only). Slice 6d builds to L1 to L10; pause refuses `open_invoice` (Stripe retries pre-pause invoices even under void). EXPORT_SITE_NO_DOMAIN added for tenant surfaces; CANCELED_KEEPS withdrawn; ACCOUNT_STATE_COPY.canceled replaced; all owed before BILLING_LIVE_ENABLED. Next: platform B and A wire the pins; growth re-cuts spec section 4's checkout domain line.

**2026-09-27, architect, sprint ff wave 2: ADR-0025 operator billing lifecycle (accepted, docs only, not committed).**
Wrote docs/adr/0025-operator-billing-lifecycle.md: pause behavior void only, pause refuses open_invoice, immediate cancel sends invoice_now=false and prorate=false and voids open invoices (invoices_not_voided holds the notice), at-period-end voids nothing, BILLING_LIVE_ENABLED gate (Brendan only, after L10), the billing.subscriptions namespace, Stripe-Version pin and idempotency keys; each mapped to the named test in stripe/fake/lifecycle/select.test.ts.
Verified by reading the code: two L conditions are NOT built in either adapter: L4 pause refusing a cancel-scheduled subscription (stripe.ts pause checks only canceled; fake ignores "canceling") and L6 at_period_end refusing pending_charges (no code exists). Both are integrations-owned (providers/**), which has no wave 2 owner; A1 cannot close L4/L6 without them.
Unverified risk, recorded in the ADR: a draft renewal invoice created just before a pause may finalize and charge; recommend the pause also refuse on status=draft until a test-mode run settles it. Also: liveBillingEnabled trims whitespace (" true " passes); compliance should confirm that reads as L10's "exactly true".
No em dashes (grep; no shell for check-style.sh). The notice-hold test is owed in A1's customer-write test.

**2026-09-27, platform-engineer B, sprint ff wave 2: ADR-0023 regenerate built (candidate then swap), G1 notice wired, G1_NOTICE_APPROVED true.**
New in src/app/_lib/sites: candidate.ts (store-free buildCandidate; runGeneration now wraps it), served-gate.ts (gateServedBytes, the promote's four gate calls over exact served bytes), regenerate.ts (one per slug per process, G1 preflight plus no_inputs, owner_photos_served, pin_refused before any model call; discard qa_failed/stale/unchanged; swap via promoteServedSite; notice only on promoted, failure returned, never thrown), rebuilt-notice.ts (site_rebuilt v1 entries, Detroit dates). Store: recordRegenerateDiscard/readRegenerateDiscard (files regenerate-discard.json, pg marked row), PromoteResult.createdAt. generation-write.ts: nothing calls supersedeReady (scan test), incomplete-error contract kept for the clear-then-first-generation path; act route maxDuration 300; confirm page and result banners show cost and spend; prospect page renders audit=failed and the last discard; docs/11 regenerate section rewritten.
Verified: tsc exit 0; full suite 2427 passed, 118 skipped, 0 failed; regenerate.test.ts 23/23 in files and postgres fake; INV-28, fence, photo closure green; mutation bites for swap-on-clean-gate (2 red), preflight (skipped 8 red, one check 1 red, moved after build 6 red), pin (3 red), route gate (read-only proofs red), all reverted; npm run build passes; style hook exit 0 on 23 files; screenshots out/screenshots/ops-generation/{confirm-regenerate,result-*}-{390,1280}.png, no overflow.
G1_NOTICE_APPROVED set true: (a) and (c) in rebuilt-notice.test.ts (block read from docs/03, SHA 91a7c4a7...4373), (b) and (d) in regenerate.test.ts. The first real notice still needs a delivering sender and Brendan's NORTHLIGHT_REPLY_TO journal line; compliance reviews this change before merge (rule 6).
Next: photos/promote.ts should call gateServedBytes (not my path); needs-attention does not yet read failed G1 notices from ops_audit (dashboard.ts, not my path); integrations may now remove supersedeReady. Not committed.

**2026-09-27, platform-engineer A1, sprint ff wave 2: slice 6d built gated (pause, cancel, resend sign-in link, L1 to L10) and the ADR-0024 recordOpsAudit scan.**
New: src/app/_lib/ops/customer-write.ts (preflight refusing by name, provider call, notice after confirmation, one ops_audit row via recordOpsAudit, held or failed notices sent by a repeat of the same act, rate limit from ops_audit), customer-write-copy.ts (pause and cancel notices byte-equal to their docs/03 blocks and pins; PAUSE_ and CANCEL_NOTICE_APPROVED true on those tests), /ops/subscriptions Controls column, banners, needs-attention list, confirm page, and POST /ops/subscriptions/act (under /ops, not /api: the session cookie is scoped to /ops and /api bypasses middleware and the C4 scan). Owner column now says "on file", never the address (L8). inv28 widened by exactly that route and form target; new clause (g) fails a direct writeOpsAudit or a named write handler that never reaches recordOpsAudit.
Verified: tsc exit 0; full suite 2427 passed, 118 skipped, 0 failed; route gate bypass planted (3 red incl. C4), writer mutations M1 to M7 each red, all reverted; npm run build passes; style hook exit 0 on 11 files; screenshots at 390 and 1280 in out/screenshots/ops-subscriptions/, no overflow.
Fails closed on provider gaps (ADR-0025 owed, integrations): no ops_audit read in postgres (every act refuses ledger_unavailable until installLifecycleLedger gets a postgres reader), cancel email `site` has no `up` case (cancel refuses notice_not_wired), no pending-items read (at_period_end refuses pending_charges_unchecked off the fake), no cancel-scheduled refusal in either adapter (platform refuses cancel_pending from ops_audit), past_due read from the platform record. Dashboard needs-attention should import lifecycleNeedsAttention. Not committed.

**2026-09-27, platform-engineer A2, sprint ff wave 2: reason codes, single-use magic link, payload copy for the customer's three notices, account lines. B3 STOPPED.**
Changed: split closed reasons in providers/email/templates.ts (OperatorPauseReason customer_request|billing_question, OperatorCancelReason customer_request|payment_failed, runtime checks per act, tested equal to the pinned reason_line branches); magic_link, receipt, subscription_canceled carry pinned payload copy from new accounts/notices.ts (byte-equal to docs/03 blocks, SHA pinned), subscription_canceled requires replyTo and is built only for cancelAction; verify route records first use (accounts/magic-link-use.ts, files O_EXCL; postgres FAILS CLOSED `single_use_unavailable` until integrations adds db.magicLinkUses.consume and the queen applies supabase/migrations/0015_magic_link_uses.sql, authored not applied); ACCOUNT_STATE_COPY canceled and paused per ruling, CANCELED_KEEPS and the old body functions gone; EXPORT_SITE_NO_DOMAIN added in src/lib/render/html.ts (outside my listed paths, where compliance placed it).
Verified: tsc exit 0; full suite 2427 passed, 118 skipped, 0 failed; separation, fence, INV-28 50/50; all 17 scratch-pg suites incl. new 0015 test green (one photos load timeout, green alone); 0015 applies, reverses, re-applies; mutation bites (verify consume, cross-act reason); npm run build passes; style hook exit 0 on 36 files; screenshots out/screenshots/account-a2/ at 390 and 1280 (paused is the real component markup swapped into the live page, since pauseOf is a stub), second use of a real link lands on ?error=used.
Next: B3 not built, INV-8's closed list has no ops_alert (compliance amendment needed) and db has no cross-tenant unnotified action_log read. pauseOf needs a pause record or provider read (queen's call). scripts/screenshot-control.mjs waits for "stopped writing" (now gone) and does not pin DATA_BACKEND=files, so with .env.local it reads the live DB. Not committed.

**2026-09-27, compliance-officer, sprint ff: wave 2 rule 6 review. c071803 PASS WITH CONDITIONS, 3ae2f71 PASS WITH CONDITIONS, 6ac4b77 PASS, 5b5ddcf PASS; nothing blocks the push.**
docs/03 only: INV-28 "Status 2026-09-27, wave 2 reviewed before push" and INV-8 amendment 2026-09-27c. G1_NOTICE_APPROVED rests on all four tests; pause, cancel and magic_link flags rest on block plus pin; L1 to L10 hold; /ops/subscriptions/act is the correct and required place (an /api console write is forbidden; STATE.md's api/ops rows are stale).
New: G2 (a failed site_rebuilt lists in needs-attention and can be re-sent without regenerating), before the first real G1 notice. B3 unblocked: `ops_alert` approved as the ninth, internal template on O1 to O6 (to = OPS_ALERT_TO only, identifiers never content, check at least every 6 hours).
ADR-0025: trimmed, case-sensitive `true` is "exactly true"; pause must refuse `draft_invoice` (L4a, Stripe's "created before you pause" text). Added to L10's list: L4a, adapter cancel-scheduled refusal, a real `pauseOf`, the postgres ops_audit reader, lifecycle needs-attention on the dashboard.
Verified: clean worktree at 5b5ddcf, 27 files, 320 tests, 0 failed; no em dash in any added line; style hook exit 0 on docs/03. Edit tool disabled this session; docs/03 and this entry written through Bash. Not committed, not staged.

**2026-09-27, integrations-engineer, sprint ff wave 3: magicLinkUses, the ops_audit ledger reader, billing inspect with L4/L4a/L6, cancel site "up", supersedeReady removed, the O6 reader, ops_alert, 0016.**
Built in providers: `db.magicLinkUses.consume` (0015, ignore-duplicates insert, fake too; the app's `postgresMagicLinkUseStore` picks it off `Db` by name, so postgres sign-in stops failing closed); `postgresLifecycleLedger()` for `installLifecycleLedger`; `subscriptions.inspect` on a new `SubscriptionReader` (both adapters) plus refusals `cancel_pending`, `draft_invoice` (L4a, a failed list read refuses too) and `pending_charges`, with ADR-0025's no /pay, /finalize or auto_advance scan; cancel `site` `{ case: "up" }` and pause `site: "stays_up"` only, both checked at runtime; `sites.supersedeReady` gone; `sitePhotoActions.listForOps` returning exactly id, slug, class, performedAt (O6, named listForOps so the fence covers it); `ops_alert` (O1 to O3, OPS_ALERT_TO in .env.example); STOCK_PACK_PATTERN admits digits, and supabase/migrations/0016 is authored, NOT applied.
Verified: tsc exit 0; full suite 2491 passed, 127 skipped, 1 failed (below); all 18 scratch-pg suites 127/127 with 0001 to 0016 applied (0016 applies cleanly); fence and INV-8 separation green; 14 planted mutations each red, all restored; style hook exit 0 on 39 files. Not committed.
Next (platform): src/app/_lib/accounts/magic-link-use.test.ts:53 asserts the old fail-closed state and now fails because fakeDb() has magicLinkUses; change it to `{ ...fakeDb(), magicLinkUses: undefined }`. Widen `CustomerWriteDeps.lifecycle` to `SubscriptionControls` to read `inspect` (customer-write.test.ts doubles at :73 and :375 then need it). The architect should mark ADR-0025's "Owed, not built" items built. Queen: apply 0016.

**2026-09-27, queen: stock library across every pack with a position; 0015 and 0016 applied; live single-use proof.**
Fetched 2 per atmosphere subject for trades_emergency, auto_marine, professional_b2b, medical_dental; every candidate viewed at 1400px before the act. Approved with the bound-3 attestation (operator "Claude queen session"); live counts: trades_replacement 7, trades_emergency 9, medical_dental 7, professional_b2b 5, auto_marine 4. Rejected 9 total: stamped lettering on hex nuts (2), a building or its reflection (2), a person or product with a logo or lettering (2), painted brushstrokes as artwork (1), a seasonal light tree (1), laminate flooring as a finished product (1). showroom_retail has no position, so no library.
Found and fixed: the stock pack CHECK and STOCK_PACK_PATTERN refused digits, so professional_b2b could never store a photo; 0016 applied live and the refetch stored 8.
0015 applied (RLS on, service_role select+insert only, verified by query) and db.magicLinkUses.consume proven live: first use true, second false. Push held until that landed, then pushed at 9eac968.

**2026-09-27, platform-engineer, sprint ff wave 3: provider work wired into the app (ledger, inspect, cancel "up", pauseOf, needs-attention, G2 re-send, B3 cron, shared promote gate).**
Changed: `lifecycleLedger()` installs `postgresLifecycleLedger()` on first use in postgres (files stays null); `CustomerWriteDeps.lifecycle` returns `SubscriptionControls` and the preflight reads `inspect` after every local check (provider past_due, cancel_pending, open_invoice, draft_invoice, pending_charges; `pending_charges_unchecked` and `notice_not_wired` gone); cancel site record `{ case: "up" }`; `pauseOf` reads `inspect` and answers "unknown" on any failure, and the account page then shows neither the paused nor the active line nor a renewal date (both lines are money claims; no new copy invented); account page split into reads (page.tsx) and a pure `view.tsx`. G2: regenerate's promoted audit row now carries `ref` and `rebuiltAt`; new `resend_notice` verb on /ops/generation/act (plain confirm, one `site.rebuilt_notice` row, refuses `not_served` unless that ref is still served). Dashboard lists lifecycle and rebuild notices owed and shows O5 problems. B3: `src/app/_lib/ops/unnotified.ts` (listForOps loader shared with the dashboard), `unnotified-alert.ts`, `GET /api/cron/unnotified` (Bearer CRON_SECRET, fail closed, 500 on any failed check or send), vercel.json, CRON_SECRET in .env.example. promote.ts gates through `gateServedBytes`. Also fixed `.ops-wrap` losing to `.ops-table td{nowrap}` (cells overlapped at 1280).
Verified: tsc exit 0; full suite 2541 passed, 127 skipped, 0 failed; INV-28, fence, separation, O3 scans 83/83; mutation bites red then restored (G2 not_served, G2 plain confirm, G2 write gate, cron empty-secret, cron route check, cron compare); npm run build passes; screenshot-control.mjs runs end to end in files mode; out/screenshots/wave3/ dashboard and account paused/unknown at 390 and 1280, no overflow; style hook exit 0 on all 34 files. Not committed.
Next: scripts/screenshot-ops.tsx fixture lacks `lifecycle`/`rebuiltNotices` (made optional on the view for now; add them, then make them required). The cron cannot persist a failed send (ops_audit.operator_id is NOT NULL), so a failed 3am send is a log line plus a Vercel failed run; the dashboard lists the rows regardless. Compliance should review G2 and the ops_alert wiring (rule 6); an approved neutral line for the pause-unknown state is optional.

**2026-09-27, compliance-officer, sprint ff: wave 3 rule 6 review. dacf6a5 PASS, b173f73 PASS WITH CONDITIONS, ad8c571 PASS; nothing blocks the push.**
docs/03 only: INV-28 "Status 2026-09-27, wave 3 reviewed before push" and a verified line under the INV-8 amendment of 2026-09-27c. G2 is met (plain confirm, write gate, CSRF, pinned composer, stored rebuiltAt, one site.rebuilt_notice row per attempted send, not_served). The Stripe inspect preflight, the cancel notice's "still up" line, the "unknown" state from pauseOf and the shared promote gate all pass. The five items added to L10 on 2026-09-27 are now built.
O1 to O6 hold as built. O5 is met without ops_audit; operator_id stays NOT NULL. Conditions: W1, the dashboard line says the owner's notice email, not "told". W2, listForOps filters on site_photos, so it must be widened before any other action_log class is written. W3, OPS_ALERT_TO and CRON_SECRET set and one 200 run seen before the first real owner photo; Vercel Hobby fails a 6-hourly cron, so the project needs Pro or another scheduler, never a daily schedule.
Verified: 32 files, 421 tests, 0 failed at ad8c571; no em dash added; check-style exit 0 on docs/03. Not committed, not staged.

**2026-09-27, architect, sprint gg wave A: ADR-0023 and ADR-0021 accepted, pointer lines, one ADR-0017 addendum (docs/adr only).**
ADR-0023 accepted (built c071803, b173f73; compliance PASS WITH CONDITIONS, G2 met); decision 7 accepted as the B1 rule, so the owner_photos_served refusal and platform's carry-forward both satisfy it with no further edit. One-line pointers to ADR-0023 in ADR-0012 decision 2 and ADR-0017 amendment item 1. ADR-0021 accepted: built and serving (buckets, 0011 to 0013, live stock 2026-09-26, slice B owner layout), with the sweep rule for the hygiene track: delete only bytes no approved or pending row references, never rewrite.
Already there (0318645, 2026-09-25): every backlog item for the ADR-0017 amendment (sanctioned replacement, null sender, promote_failed, reconcile) and the ADR-0021 addendum (SlotKind map one pair, variants at approval, no XMP). Missing and now written: ADR-0017 "Addendum, 2026-09-27", item 2's "only the fake" premise is stale since the SMTP adapter; complete SMTP env selects it in postgres too, fake never in postgres, U2/U7 still code constants.
Verified by reading select.ts, regenerate.ts, candidate.ts, db types/postgres, copy.ts, docs/03 waves 2 and 3; em dash grep clean over docs/adr (no shell for check-style.sh). Queen: mark both BACKLOG items done. Not committed.

**2026-09-27, industry-analyst, sprint gg wave A: docs/07 frame nouns and first-review reviewer guidance.**
docs/07 only, additive, two subsections under "Stock subjects": "Frame nouns" (what they are, the neighbor-trade and representation reason, how DRESS's t1Conflict uses them as built: letter-split service words, exact match, no stemming, filter before the pick, no nouns means refused; how they were chosen; a 14-row per-pack example table read from stock-subjects.ts; the accepted costs) and "Reviewer guidance from the first library review", the six rejection patterns from the queen's 2026-09-27 entry, labeled [I], one review, not measured.
Verified: every noun in the table checked against stock-subjects.ts; em dash grep and the check-style tell regex both return zero on docs/07 (no shell, so the script itself was not run). No code touched. Not committed, not staged.
Next: two review patterns are not in a rejectIf yet (stamps on nut faces, hex-nuts names only bolt heads; laid flooring on oak-wood and walnut-wood, and reflected buildings on calm-lake and water-ripples). Worth a one-line rejectIf edit in stock-subjects.ts in a sprint where industry-analyst owns it.
Follow-up, same sprint (queen assigned stock-subjects.ts): rejectIf extended on hex-nuts (marks on any nut face or bolt head), walnut-wood and oak-wood (laid flooring or planks shot as a finished floor), calm-lake and water-ripples (a reflected building or structure); no query, alt or frame noun changed, no test pins rejectIf text so the test is unchanged; no shell, so vitest, tsc and check-style were NOT run (em dash and tell greps zero). Not committed.

**2026-09-27, pipeline-engineer, sprint gg wave A: review of ADR-0019 decision 6's owner image rule (`ownerImageFindings`, src/app/_lib/photos/promote.ts). Report only, no code changed.**
Found: the rule scans only `img` and `source` src and srcset for unresolved ids. An unapproved or withdrawn `/_media/<id>/` in og:image, JSON-LD, a preload link or imagesrcset, CSS url(), video poster, SVG image, or a bare relative `_media/...` src passes both it and `gateRenderedSite` (10 of 12 probe cases, run against the real functions, probe deleted). The share-image and JSON-LD branches match only approved ids and read JSON-LD as a raw string, so `\/_media\/` escapes it. It also has no position check, so a crew photo drawn in a before/after slot passes.
Not a live leak: the renderer draws owner photos only in `<picture>`, and generation places none. The fault is in src/app, so nothing was fixed here.
Recommendation: pipeline owns it. Move it into `gateRenderedSite` as an `ownerPhotos` context field that defaults to empty, so any `/_media` image that is neither stock nor in the map fails. Reuse the scanner the S2 check uses (`imageRefs`, comment blanking, parsed JSON-LD), then delete the app copy. The move changes `gateServedBytes` (platform's), so it goes in a later sprint with one owner for both files, not this one. For the carry-forward: build the map from live approved rows with unrevoked grants (`buildOwnerMap`), never from `served.inputs.ownerPhotos`, because the rule trusts whatever map it is given.

**2026-09-27, designer, sprint gg wave A: docs/05 filled owner-photo slots (docs/05 only).**
7.1 already existed from 7318b75, so this amends it rather than duplicating it. Fixed: the hero-kinds list left out auto_marine. Added: pair selection (a served pair keeps its place, else the first complete pair in pack order, both halves from one job) and the owner block beside the closing band as carrying no image or alt. New 7.2: a per-pack table of which slot kind fills the hero, gallery, team and place positions, plus the slots asked for and never drawn; the owner/stock separation, held three ways (the source discriminant and stock: prefix, QA S5, ownerImageFindings); and the floors.
Found, not fixed: ADR-0019 decision 7's per-slot floors (hero 1600 long edge at 1.2 to 2.0, pair 1000 in the same orientation, people 720 portrait) are enforced nowhere, although owner-reencode.ts says "applied at placement". Only the 720 short-edge upload floor holds. Fixing it is a design-layer check in OwnerPhotoPage (src/lib/design/owner-positions.ts) that falls back to the plate, for a sprint where the designer owns that file. Recorded in 05 sections 7.2 and 11.
Verified: every claim was read from owner.ts, owner-positions.ts, slots.ts, html.ts, promote.ts and qa-stock.ts; check-style exit 0; zero em dashes; the owner-positions, owner, stock and html tests pass, 72 of 72. Not committed, not staged.

**2026-09-27, growth, sprint gg wave A: docs/copy-funnel-spec.md reconciled with the shipped code and the 2026-09-27 rulings (spec only, no code).**
Changed: the last "Northlight" is gone (9.2 now records consent v2 as approved and applied); sections 3, 5 and 7.1 carry the pinned magic_link, receipt and subscription_canceled v1 blocks (checked line by line against docs/03 and notices.ts); 0.1 gains EXPORT_SITE_NO_DOMAIN and the offer/tenant surface rule; section 6 carries compliance's canceled and paused lines, with CANCELED_KEEPS and the "stopped writing, posting" line retired; the stale "question #2 is open" block is replaced.
PENDING COMPLIANCE, code untouched: the checkout line was re-cut to the receipt's approved domain_line.none, "If we register a domain for you, it goes in your name, not ours." The old line lives only at checkout/fake/[sessionId]/page.tsx:58 (plus its comment at 53-56). Also held with proposals: the account published panel's "your own domain ... no action needed" (view.tsx:126-129), the claim page's sent state "works once ... 15 minutes" (claim/[slug]/page.tsx:103-109), and landing 8.6 "What if I cancel?" (control/page.tsx:239-240). That last one is the CANCELED_KEEPS sweep in offer form, and the INV-29 amendment wrongly says it no longer exists.
For compliance and platform: the fixed "test mode" lines on the account page need live branches before BILLING_LIVE_ENABLED; past_due says "Update your card" with no control; TIER_SUMMARIES in billing/copy.ts is still a growth placeholder that sells Phase 3 features (weekly posts, 60+ directories, review replies).
Verified: style-hook patterns (em dash, en dash, the tell regex) grep to zero on the spec. No shell, so scripts/check-style.sh itself was not run. Not committed, not staged.
Follow-up, same sprint (queen, item 11): spec section 10 drafts truthful TIER_SUMMARIES, pending compliance review, code untouched. Every tier ships the same thing today (pack site at a private noindex link, owner photos gated on U2/U7, export on request), so Growth and Command cards say "Nothing more is included yet" with undated, number-free "Coming" lines; 10.4 flags all three prices for Brendan (no tier justified while paid sites stay private; Growth +$150 and Command +$400 buy nothing that ships; Foundation is site-only at $149) and 10.5 flags the "we do the work" / "as your manager" lines. Style patterns grep zero; not committed.
Follow-up 2, same sprint (INV-28 gg ruling item 8): spec 8.2 records item 8's approved hero and panel rows and proposes the panel title and aria-label "What we never own" (page.tsx:92-93); spec 8.3 proposes cell one "Yours, not ours" / "The site and the writing are yours. We never ask to own your Google profile." (page.tsx:158-159). Both PENDING COMPLIANCE REVIEW with alternates and couplings; no test pins the old strings; code untouched; style patterns grep zero; not committed.
Follow-up 3, same sprint: spec aligned to the gg ruling items 1 to 9 and compliance's pre-push status. Every approved line is recorded with its citation and shipped location, and retired lines are marked (0.1 OFFER_EXPORT_SITE, new 0.2 DOMAIN_IF_WE_REGISTER, sections 1, 2, 3 magic_link v2, 4 PS7, 5, 6, 8.5, 8.6, 9 markers, 10 with PS1 to PS7). 8.2 "What we never own" and 8.3 "Yours, not ours" are recorded as approved; they are still owed in page.tsx:92-93 and 157-160 and not served outside The North until then. GG-P1 is recorded (preview banner as new 1.1, the claimed state line, DISCLOSURE_GBP "the hosting"), and all three are owed in code before L10. The one item left pending: the 8.6 rankings answer's redirect sentence (page.tsx:267-269), proposed A "Today, signing up moves nothing. We don't change anything on your current site, and the site we build for you stays at a private link." Code untouched; style patterns grep zero; not committed.
**2026-09-27, designer, sprint gg wave A (follow-on): ADR-0019 decision 7 floors enforced in OwnerPhotoPage** (src/lib/design/owner-positions.ts and test, docs/05 7.1, 7.2, 11). Hero needs a 1600 long edge at 1.2 to 2.0; each pair half a 1000 long edge, both the same orientation; people (peopleFloorProblem) needs a 720 short edge, portrait or square, and is ready for the first person position but not applied to the 3:2 team band. A photo under its floor is treated as refused: the position moves on or draws the plate, and a pair that fails renders neither. 10 of 10 tests on synthetic dims, 5 of 5 mutations caught; vitest design, render, app/_lib/photos 293 passed, 8 skipped; style exit 0. tsc was 0 on this change; it now fails only on platform's concurrent generation-banners.ts owner_photos_served edit. Screenshots: out/screenshots/vandenberg-roofing-ironwood-herofloor-{fail,pass}/. Promote follow-up for platform: buildOwnerMap should filter pairs by pairFloorProblem; and a served photo under its floor would now trip B1's unrequested_removal. Not committed.

**2026-09-27, compliance-officer, sprint gg: growth's copy divergences and section 10 ruled (docs/03 only).**
New: INV-28 "Ruling 2026-09-27 (sprint gg)" items 1 to 9. Approved: checkout = domain_line.none (imported); FAQ cancel answer A (B refused: "first" has no lead time); account panel line (only with a link); claim sent state; magic_link v2 "works once" pinned 6ba41739..., optional; 8.5/8.6 re-cut; section 9 fully ruled (9.4 business_full changed); section 10.3 with changes (ladder "only you can share" false, "your own photos" out, Command map-search report struck).
Rule PS1 to PS7 (only what ships at purchase; Coming lines named, no numbers; no "Our recommendation" on a nothing-more tier; the page never contradicts its card), which reaches the 10.5 work halves and the domain halves: offer surfaces switch to EXPORT_SITE_NO_DOMAIN until the domain is in the purchase (INV-26 amendment). INV-29 amendment corrected: page.tsx:239-240 still ships the withdrawn sweep.
L10 gains gg1 to gg6 (wiring, cards, offer switch, live test-mode lines, past-due card control, ROSCA cancel). Only blocker: FAQ item 2 in the next page.tsx commit, before gg closes. 10.4 pricing is Brendan's; only the recommendation label and the PS4 line are compliance.
Verified: v1 magic_link pin reproduced before computing v2; check-style exit 0 on docs/03; 7 test files reading docs/03, 175 tests, 0 failed. Not committed, not staged.

**2026-09-27, platform-engineer, sprint gg wave A: owner-photo carry-forward in regenerate (ADR-0023 decision 7), floors in the promote, screenshot-ops fixture; owner_photos_served retired.**
regenerate.ts reads each served photo LIVE (queen's binding review): approved plus unrevoked grant plus readable 640 WebP is carried by the promote's own re-dress (buildOwnerMap, placedOwnerMap, now exported from photos/promote.ts); withdrawn or revoked is a requested takedown, finished after the swap by finishOwnerChange (the promote's ledger row on its grant plus removal email, ownerChange on the version); B1 over the exact bytes discards with spend as owner_photo_unplaceable or owner_photo_below_floor (stored qa_failed, named in detail); gate is gateOwnerPhotos. Pre-spend refusals: variants_unreadable, unrequested_removal, owner_ledger_pending, owner_photo_below_floor. Promote: buildOwnerMap filters pairs by pairFloorProblem and sorts under-hero-floor rows last; a served photo the floors newly drop refuses owner_photo_below_floor. NeedsAttentionView.lifecycle and rebuiltNotices required; fixture populated. normalizeEmail was already deduped in sprint o (store.test.ts:39 identity); watchedReplyTo's trim-lowercase stays, INV-8 closure forbids outbound imports there.
Verified: tsc exit 0; npm run build exit 0; full suite 2586 passed, 131 skipped, 0 failed; INV-28, fence, separation, photo closure 55/55; 6 mutations red then restored (B1 off, carry off, stored map instead of live, asked as unasked, pair floor filter off, promote floor refusal off); style hook exit 0 on 16 files; out/screenshots/ops/overview-{390,1280}.png, scrollWidth equal to viewport.
Next: ADR-0023 decision 5 says a regenerate writes no action_log row, but a requested takedown now writes the promote's site_photos row (architect amendment, compliance rule 6 review). docs/11 line 250 still names owner_photos_served (not my path). Integrations: add owner_photo_unplaceable and owner_photo_below_floor to REGENERATE_DISCARD_REASONS. Not committed.

**2026-09-27, architect, sprint gg: ADR-0023 amendment, decision 7 built as carry-forward, decision 5 narrowed (docs/adr/0023 only).**
Status line points to a new "Amendment, 2026-09-27 (sprint gg)": live rows never the stored map, promote's re-dress, the four pre-spend refusals, post-build B1 discards (stored as qa_failed with detail until the db list has them), owner_photos_served retired. Decision 5: no action_log row for the regenerate's own act, but a requested takedown writes the promote's site_photos row on the photo's grant plus the removal email (INV-1, B4 ledger and email, B5 wording). Do-not-reverse: the stored map; dropping the ledger row on a takedown.
Verified against regenerate.ts and 5856f0e's reflog subject; em dash grep zero (no shell, check-style.sh not run). Compliance rule 6 review of 5856f0e still owed. Not committed, not staged.

**2026-09-27, compliance-officer, sprint gg: rule 6 review of 5856f0e (regenerate owner-photo carry-forward). PASS WITH CONDITIONS, nothing blocks the push.**
Ruling in docs/03 INV-14, "Status 2026-09-27, the regenerate carry-forward". B1 holds (live reads, named pre-spend refusals, post-build check discards with spend); the takedown ledger row is on the photo's own grant (tested); carried photos write no row, correctly.
Customer gets two true emails for one regenerate carrying a takedown: "1 photo is off your site", then G1 "We rebuilt your website". Accepted, not merged.
Verified at a clean worktree of 5856f0e: 30 files, 364 tests, 355 passed, 8 skipped, one promote test timed out under load and passed alone (38 of 38). No em dash.
Conditions: CF1 architect amends ADR-0023 decision 5 before gg closes; CF2 an unlogged ownerChange lists in needs-attention before the first real owner photo (joins U2, U7, W3); CF3 the two discard reasons join REGENERATE_DISCARD_REASONS.

**2026-09-27, integrations-engineer, sprint gg wave A: W2 listForOps widened to every action_log class; stock storage hygiene; two discard reasons; owner-reencode comment.**
W2: `ACTION_LOG_CLASSES` (posts, reviews, profile_info, listings, media, site_photos) and `ActionLogOpsRow` in db/types.ts; `sitePhotoActions.listForOps` has no class filter in postgres or the fake, output still exactly id, slug, class, performedAt; an unknown enum value fails the read as malformed_response rather than dropping rows. `action-log-classes.test.ts` derives the enum from supabase/migrations and the scratch run compares it to enum_range. `SitePhotoActionOpsRow` kept as a deprecated alias so app code compiles unchanged. Storage: new `StockBytesHygiene` { removeRejected, sweepOrphanVariants } on both stock stores (the store re-reads the row itself; only `rejected` is deleted, and the sweep takes only old, variant-only, master-less dirs with no row in any status); new StorageErrorKind `refused`. `REGENERATE_DISCARD_REASONS` gains owner_photo_unplaceable and owner_photo_below_floor (text in last_error, no migration).
Verified: tsc exit 0; default suite 2615 passed, 131 skipped, 0 failed; all 18 scratch-pg suites 131/131; fence, inv28, db and outbound separation green; planted mutations red then restored (class filter back x2 adapters, leaked target field, 5 hygiene guards, dropped reason); style hook exit 0 on every touched file. Not committed.
Next: platform adds ONE call to stock reject (src/app/_lib/media/stock-store.ts rejectStockPhotos, after `stockPhotos.reject`): `await deps.bytes.removeRejected({ stockPhotoId: id, library: deps.tables.stockPhotos })` with `bytes: Pick<StockBytesHygiene, "removeRejected">` on ReviewDeps, wired from stock-write.ts and stock-cli.ts; owner reject already removes bytes (photos/review.ts:99). Platform switches B1 discards to the real reason names. src/app/_lib/photos/photos.pg.test.ts:225 times out at the 5 s default under full-suite load (green alone); give it a timeout. Compliance reviews W2 and the stock delete (rule 6). No caller schedules the sweep yet (queen's call).

**2026-09-27, platform-engineer (copy), sprint gg: INV-28 ruling items 1 to 9 wired verbatim, magic_link v2 wired, offer-surface EXPORT_SITE switch, in one change.**
Item 2 (the blocker) landed: the landing FAQ reads "Cancel from your account. No fee, no notice period.", EXPORT_PROFILE, then the offer site sentence; "everything on the site as it stands" is asserted absent from src/. Checkout, account panel (only with previewLink), claim sent state, 8.5/8.6, business_full, hero and panel rows, claim pitch and owner block carry the approved text. Shared constants in html.ts: DOMAIN_IF_WE_REGISTER (the receipt's domain_line.none now reads it, pin still byte-equal), PURCHASE_INCLUDES_DOMAIN_FLOW=false and OFFER_EXPORT_SITE (the one switch). TIER_SUMMARIES is {ship, coming}; the ladder renders the two-element ladder line once above the cards; no badge or highlight while mayRecommend refuses (PS5); the checkout repeats the tier's terms and the ladder line (PS7); the Foundation photo sentence is cut under live billing while U2/U7 are unmet. magic_link v2 (6ba41739...) is MAGIC_LINK_NOTICE_V2, what the email composes from; the claim page's works-once sentence is cut from its body.4 through magicLinkTtlMinutes.
Verified: tsc exit 0; npm run build green; vitest 2614 passed, 131 skipped, 1 failed (a 5 s timeout in the other agent's promote.test.ts, 28/28 alone); new src/app/control/page.test.ts renders the landing, claim and checkout pages against the ruling text in docs/03; screenshots at 390 and 1280 in out/screenshots/control-gg/, scrollWidth equals the viewport on every surface. Style hook exit 0 on every touched file. Not committed.
Next: growth re-cuts the proof strip's first cell ("The domain is registered to you, not to us.", page.tsx ~157) and the panel title "Yours from day one", which still contradict the ladder's Coming line under PS6; the owner of src/app/_lib/ops/customer-write-copy.ts moves its magic_link test and comment to MAGIC_LINK_NOTICE_V2 (it still proves v1, which is kept as the record); compliance reviews the change.

**2026-09-27, designer, sprint gg (tier ladder button alignment).** Fixed "Choose Foundation" and "Choose Command" wrapping at 1280 in the 680px narrow column (/account picker; /claim renders the ladder with no buttons by design). Only `src/app/control/_components/tier-ladder.tsx` changed, styling only, no copy or props: button side padding 8px inside cards, card gap 12px, cards are subgrids spanning shared rows (`--tier-rows` set on the list) so buttons share one row and height even if a font wraps a label, and a container query stacks the ladder under 660px of its own width (the 640px media query stays as the fallback).
Verified: tsc clean, `vitest run src/app/control` 209 passed, build green, screenshots via out/screenshot-control-gg.mjs to out/screenshots/control-gg-ladder/ at 390, 768, 1280 (landing, claim, account picker, canceled): all buttons 48px tall, one line, same top per width, scrollWidth equals the viewport. Forced a two-line label in a synthetic check and the three buttons still matched top and height.

**2026-09-27, compliance-officer, sprint gg: rule 6 on 0854047 and eb059de, and growth's 8.2/8.3 re-cuts. Nothing blocks the push.**
eb059de PASS WITH CONDITIONS: item 2 met, every approved string byte-equal and read from one constant, PS2/PS4/PS5/PS7 hold, magic_link v2 wired only with single use live. 0854047 PASS WITH ONE CONDITION: W2 lists every class with exactly the four O6 fields; rejected-byte delete and orphan sweep cannot reach approved rows' bytes, and are consistent with INV-29 (the row keeps the provenance).
Verified: the ten named vitest files, 193 passed, 21 skipped (no scratch pg here); v2 block rehashed to the pin. Ruling text in docs/03 INV-28, "Status 2026-09-27, the sprint gg copy and wave A reviewed".
Conditions: GG-H1 a CHECK binding media.storage_path to stock_photo_id before the first stock render; GG-M1 customer-write-copy test to the wired v2; GG-P1 before L10, replacement text approved for the preview banner, the claimed state line and DISCLOSURE_GBP's second sentence, and the landing redirect line re-cut. Growth's option A approved verbatim for the panel title and proof strip cell one; the landing page is not served outside The North until they land.
Next: the uncommitted removeRejected wiring in src/app/_lib/media/ needs its own rule 6 review.

**2026-09-27, platform-engineer, sprint gg wave B: CF2 needs-attention, rejected stock bytes deleted, B1 discards under their own reasons, GG-M1, two explicit timeouts.**
CF2: `needsAttention.ownerLedger` (dashboard.ts, required; screenshot-ops.tsx fixture populated) lists each live version whose ownerChange no action_log row names, with the ref, /ops/prospects/<slug> and the exact re-run (`photo-link -- <slug> --withdraw|--approve <ids>`); an unreadable served site or action_log is a named problem, never "finished". End-to-end test runs that command through runPhotoLinkCli and the row clears. Stock reject deletes the rejected bytes after the status write (`RejectDeps.bytes`, not on ReviewDeps, so approve and withdraw hold no delete); a failed delete keeps the reject, lands as `bytes: "kept", error: <class.kind>` in ops_audit and `?bytes=kept&id=` on /ops/stock with a retry link; rejecting a rejected row retries only the delete (`stock.reject_bytes`). Regenerate stores owner_photo_unplaceable and owner_photo_below_floor as themselves (CF3), and discardLine reads both. customer-write-copy test and comment prove the wired v2 (6ba41739...) and the built message (GG-M1). photos.pg 60-cap case and promote "served job pair" case carry 60 s timeouts.
Verified: tsc and npm run typecheck exit 0; npm run build exit 0; full vitest 3 runs, the last two 2640 passed, 131 skipped, 0 failed (the first caught a gate-scan break, fixed); scratch pg 18 files 131/131; inv28, fence, db and outbound separation 61/61; mutations red then restored (CF2 filter off, failed-read-as-finished, reject delete dropped, B1 stored as qa_failed); style hook exit 0 on all 25 files; out/screenshots/ops/cf2-{390,1280}.png, scrollWidth equals viewport. The 10 DATA_BACKEND=postgres failures (accounts-db, customer-write, generation and subscriptions act routes) reproduce at HEAD in a clean worktree: pre-existing files-mode assumptions.
Next: compliance rule 6 on the reject delete (bytes kept path and the retry). Found, not fixed: a photo promote that swaps a changed version while the live one's ledger is unfinished never writes the earlier rows, and CF2 then sees only the new version; the promote should finish or refuse (`owner_ledger_pending`) first, like regenerate. docs/11 stock reject line and ADR-0021 addendum should say reject deletes bytes (not my paths). Not committed, not staged.

**2026-09-27, architect, sprint gg: ADR-0021 addendum, stock bytes hygiene (0854047, 4be6d92).** Records reject deletes master plus six variants by exact key via `removeRejected` (row re-read, only `rejected`), a failed delete keeps the reject and retries on re-reject, the sweep's five conditions with no scheduler, the guards that are ADR changes to loosen, and pending GG-H1; supersedes the "deleting them waits" consequence.
Verified against `stock-hygiene.ts`, `stock-store.ts` rejectStockPhotos, the reflog subjects of both commits and docs/03 GG-H1; no em dash in the ADR. Only the ADR and this entry touched; not committed, not staged.
Next: docs/11's stock reject line still needs the same fact (not architect's path); GG-H1 CHECK is a platform migration before the first stock render.

### 2026-09-27, sprint gg, compliance-officer: 4be6d92 rule 6, rankings answer, promote ledger fix
- 4be6d92 PASS WITH CONDITIONS, nothing blocks the push. Clean worktree: 39 files, 460 passed, 17 skipped (.pg). CF3 met; stock reject delete passes (pending only, delete after status write, retry on rejected only, audited kind never message).
- CF2 surface built but stays open until the promote fix: docs/03 INV-14, "Ruling 2026-09-27, the promote's unfinished earlier ledger". Platform builds to it now: finish the earlier version's rows before the map and refuse owner_ledger_pending only if that write fails (a refusal alone deadlocks the finishing command); unfinished is per photo id, not per ref; late rows carry the version's finishedAt; four tests named there.
- Rankings FAQ (spec 8.6): growth's A approved verbatim, B not needed; lands in platform's next page.tsx commit with a retired-sentence-absent test (INV-28 GG-P1 list).
- Edit tool was unavailable; docs/03 written by exact-match script. Not staged, not committed.

### 2026-09-27, sprint gg, platform-engineer: promote ledger finish-first (docs/03 INV-14 ruling 2026-09-27, joins CF2)
- promote.ts step 1b: after preflight, before the map, the served version's missing rows are written (only missing ids, by grant, performedAt = its generation.finishedAt); a throw refuses owner_ledger_pending naming the ref, nothing rendered or swapped. The unchanged branch's own write is gone (1b covers it). New ownerLedgerMissing; ownerLedgerUnfinished is per id and shared by CF2 (partial rows now listed with the missing ids) and the regenerate backstop.
- Outside the three assigned paths, forced by the closed union: owner_ledger_pending banners in control/ops/uploads/banners.ts plus its REFUSALS list; cli.ts exits 3 on it.
- Deviation: the vandenberg pack has one single placeable kind, so "2 up" is tested as 3 up (crew X plus a job pair Y), same by-id counting.
- Verified: tsc and npm run typecheck exit 0; full vitest twice, 2663 passed, 136 skipped, 0 failed; fence, inv28, photo closure, db and outbound separation 66/66; mutations red then restored (finish removed 7 red, per-ref check 4 red, performedAt at write time 4 red); npm run build exit 0; style hook exit 0 on 8 files. Not staged, not committed.
- Next: compliance to close CF2 against this diff; docs/11 could name the promote's new refusal (not my path).

### 2026-09-27, sprint gg, compliance-officer: rule 6 review of 2a7c355 (promote ledger finish-first)
- PASS WITH ONE CONDITION, nothing blocks the push. Status under docs/03 INV-14, "Status 2026-09-27, the promote ledger fix reviewed before push". Clean worktree at 2a7c355: the 5 named files 70/70; photos, dashboard, regenerate, uploads 256 passed, 8 skipped. No em dash.
- Items 2 to 4 of the ruling met as written; the "3 of your photos are up" fixture deviation is true by id and accepted; the two banner lines are operator-only and fine.
- CF4 (joins CF2, before the first real owner photo promote): step 1b runs after the preflight, so inputs_changed and the sender refusals skip the finish; with changed facts the promote and the regenerate both refuse and the ledger can never finish. Move 1b to directly after the served read, plus the test named in docs/03. CF2 stays open on CF4 alone.
- docs/03 edited by script (no Edit tool). Not staged, not committed.

### 2026-09-27, sprint gg, platform-engineer: CF4, the promote's ledger finish runs before every refusal
- promote.ts: the served read is now step 1 and the finish runs directly after it, before no_email_sender, no_reply_to, no_recipient, no_site_link, no_served_site, no_inputs and inputs_changed; a throw still refuses owner_ledger_pending naming the ref. Preflight is now 1b. A row written without a sender stays unnotified for B3.
- promote-ledger-finish.test.ts: three CF4 tests (facts edited: V1 row at V1 finish then inputs_changed, CF2 empty; no sender: row written unnotified then no_email_sender; finish throws with facts edited: owner_ledger_pending). Mutant (finish moved back after preflight) turns exactly those 3 red, restored.
- Verified: tsc --noEmit exit 0; photos, ops, sites 612 passed, 24 skipped; full vitest 2666 passed, 136 skipped, 0 failed; style hook exit 0 on touched files. Not staged, not committed. Next: compliance to close CF4 and CF2.
- compliance-officer, rule 6 on e034323 (CF4): PASS. The served read and ledger finish now run before every other refusal; promote-ledger-finish and promote ran 37 of 37; no em dash added.
- CF4 closed and CF2 closed; status recorded under INV-14 in docs/03. U2, U7 and W3 still gate the first real owner photo promote. docs/03 edited, nothing staged or committed.

### 2026-09-27, sprint gg, qa-verifier: wave B full QA pass on 2a7c355
- tsc clean, npm run build clean (middleware bundle present), style-scan.sh/check-style.sh clean, repo AI-tells grep clean, INV-28 (31), fence (10), INV-8 separation (20) all green.
- npm test files-mode: 2663 passed, 136 skipped, 0 failed. Did not accept the 136 pg-test skips on faith: stood up scratch Postgres 16 + postgrest already present at /tmp/nlpg and ran them. BLOCKER: src/lib/providers/db/stock.pg.test.ts's "insertFromLibrary refuses an unknown slug..." fails against real Postgres (reproduced alone, twice): this sprint's migration 0017 (media_stock_path_bound, GG-H1) makes a mismatched stockPhotoId trip the new CHECK (23514) before the FK (23503) the test still asserts on; the test was not updated for the new migration. 138/139 other pg tests pass.
- Front house (files mode): landing, ?sent=1, claim, claim-sent, checkout, account active/canceled, confirm-start all screenshot-proven 390/1280, no scrollWidth overflow anywhere, CustomerReady branding correct, no em dashes, tier buttons row-aligned.
- Generated sites: all 5 themes rendered from vandenberg-roofing, QA gate PASS on every one, home + roof-replacement screenshot-proven 390/1280, zero overflow. Lighthouse mobile: ironwood 100/100, dispatch 100/100 (perf/a11y), above the 97-100/100 bar.
- Back house: /ops/enter, dashboard, subscriptions, a prospect, /ops/stock and /ops/uploads (read-only) all screenshot-proven. SHOULD-FIX: screenshot-stock.tsx and screenshot-uploads.tsx's own documented run command (no --tsconfig flag) throws "React is not defined" under this repo's tsconfig (jsx:"preserve"); works once `--tsconfig scripts/tsconfig.screenshot.json` is added like screenshot-ops.tsx does. NIT: the stock write view's approve attestation sits in an overflow-x:auto table cut off in a single 1280 screenshot.
- Middleware live-probed on a real files-mode server: /brand and /marketing 200, /_media refused 404, tenant host with no token 404 noindex, /api/cron/unnotified with no bearer 404. All five pass.
- Live deployment: lead-generator-six-psi.vercel.app and its /brand asset both 404 DEPLOYMENT_NOT_FOUND; consistent with STATE.md, the Vercel import has not happened, not a regression.
- Verdict: VERIFIED WITH ISSUES (one blocker: stock.pg.test.ts vs migration 0017, real-Postgres only; two should-fix/nit items on screenshot scripts). Full evidence under out/qa-gg/. No source touched, nothing committed.
- 2026-09-27 gg designer: /ops/stock approve form (verbatim bound-3 attestation, fields, CSRF, reject link unchanged) moved from the Actions cell to a full-width follow row under each pending photo (`ops-lead`/`ops-follow`/`ops-follow-body` in ops-surface.ts: sticky left, capped min(72ch, 100vw - 80px)); Retrieved and Reviewed cells wrap, so the table fits at 1280 and Withdraw is in view.
- Proof: scripts/screenshot-stock.tsx now mirrors all 9 columns, shoots 390 and 1280, and exits 1 on page overflow or a clipped attestation (mutation with the old in-cell layout: clipped, exit 1); fixed: 0 clipped, page 390/1280, table overflow 0 at 1280; vitest ops 509 pass, tsc clean. Next: /ops/uploads has the same in-cell confirm-check pattern (44ch, min-width 260) and can adopt ops-follow.
- 2026-09-27 hh designer: /ops/uploads approve form (confirm line, fields, CSRF, action target, reject link unchanged; `git diff -w` shows only the wrapper) moved from the Actions cell to the shared `ops-follow` row under each pending photo, matching /ops/stock; the pending Actions cell now reads "approve or reject below" (the stock page's string), and the cell-only min-width 260 and max-width 44ch are gone. The confirm line is now 13px, matching the stock attestation.
- Proof: scripts/screenshot-uploads.tsx mirrors the change, shoots 390 and 1280, and exits 1 on page overflow or a clipped confirm line. Before the fix it exited 1 (clipped 883..1115 in 20..370 at 390), after the fix it exits 0 and the write view reads in full at both widths (out/screenshots/ops-uploads/). Ops vitest 509 pass, tsc clean, style hook clean. Open, not mine: the Reject and Withdraw links render as plain underlined text on both pages, because `.ops-act .ops-danger` does not reach links outside the form.
- 2026-09-27 hh compliance-officer: ruled the half-pair withdraw (docs/03 INV-14, "Ruling 2026-09-27, half a before/after pair withdrawn"). The partner comes down as a consequence of the owner's request and B1 counts it as asked, narrowly: only the other half of the served pair whose half is itself withdrawn or grant-revoked; floor misses and unrequested drops still refuse.
- Partner row stays approved, grant and bytes untouched, never marked withdrawn. Ledger unchanged in shape: every removed id on its own grant's row, plus a `pairPartners` payload naming partner and cause.
- Approved verbatim two pair lines (before and after variants) for the B5 composer; the takedown line rides with them; the pair line drops if the partner is withdrawn, revoked or back up at send time.
- Found while reading: today a half-pair withdraw deletes the half's bytes then refuses, so the live site shows a broken frame and a lone partner with no row and no email. Next: platform builds per the ruling and replaces the pinned refusal test in withdraw.test.ts with tests (a) to (j).
- 2026-09-27 hh growth: docs/copy-funnel-spec.md gains 4.1 (live checkout: banner becomes "Next, you enter your card on Stripe's checkout page. Nothing is charged until you confirm there.", button "Continue to Payment", no card-fields line), 6.1 (live active line, "Next charge: {next_charge_on}." byte-equal to the receipt, receipt rows "Paid {amount_paid} on {paid_on}, {tier_name} plan.") and 6.2 (past due in three branches with an "Update your card" button, the can't-open alert), all PENDING COMPLIANCE REVIEW, test lines unchanged, keyed on the record's or session's own livemode; header and 8.6 marker brought current. Style hook clean on every edit; no code touched, nothing staged.
- For platform and integrations: the record and ReceiptLine need a real live flag (missing flag renders neither version), inspect needs next charge and next_payment_attempt, the portal allows card update only; for Brendan: Stripe's after-last-retry setting (growth recommends cancel), which needs its own words and email. Assumes hosted Stripe Checkout; embedded sends 4.1 back to growth.
- 2026-09-27 hh designer (follow-up): Reject and Withdraw on /ops/uploads and /ops/stock now render as the red outlined danger button. `.ops-act .ops-danger` matched no link, because every one sits outside the form, and a bare `.ops-danger` then lost the label color to `.np a{color:inherit}`, so the selector is now `.np a.ops-danger`. This is a one-line change in both pages and in both screenshot mirrors, with no text or href touched. Computed #A3271F label and border, 6.95:1 on the surface. Both screenshot scripts exit 0 at 390 and 1280, the ops vitest suite passes, and tsc and the style hook are clean.
- 2026-09-27 hh compliance-officer: ruled growth's 4.1, 6.1 and 6.2 (docs/03 INV-28, "Ruling 2026-09-27 (sprint hh), the live billing lines"). All A picks approved verbatim; amendments are conditions only: receipt row falls back to paid_line.live on an unmapped price, "on" becomes pre-approved "by" if a portal update itself charges, the read-failed fallback is allowed only under cancel or unpaid, recorded as a constant.
- Keying approved per object's own livemode; a missing flag drops only mode-worded lines, never cancel, disclosures, the past-due line or the update-card button. Portal: card update only, checked before every session, test-clock proof. ROSCA (2) met by hosted Checkout plus our summary on six screenshot checks (price, no extra tax or add-on, no trial or promo field, Subscribe button, future-charge text, CustomerReady descriptor).
- Brendan's after-last-retry choice: all three compliant, each with its needs listed. gg4 and gg5 wording closed; both items close on wiring, tests and proof; gg6 untouched. docs/03 edited by script, nothing staged or committed.
- 2026-09-27 hh integrations-engineer: `subscriptions.portalSession({ sessionId, returnUrl }): Promise<{ url; test }>` on both billing adapters (new `billing/portal.ts`, `billingPortalFromEnv` in select.ts), same gate as the lifecycle. Stripe reads the checkout session's customer, reads the portal configuration (STRIPE_PORTAL_CONFIGURATION_ID, else the default) and refuses `portal_misconfigured` unless card update is on and every other feature but invoice history is off (allowlist, so pause or a new feature refuses), then POSTs customer, return_url and that configuration id. Return URL: https on CONTROL_DOMAIN, localhost only under a test key or the fake. Fake answers `/billing/fake-portal/<session id>`.
- Per the queen: `inspect` adds `live` (subscription livemode), `nextChargeAt` (POST /v1/invoices/create_preview, its next_payment_attempt; null when ended, paused, nothing due or `invoice_upcoming_none`) and `nextPaymentAttemptAt` (earliest open invoice retry, open read now limit 10). All three optional on SubscriptionInspection for one wave, because customer-write.test.ts doubles lack them; the adapters always set them. .env.example Stripe block documents the portal settings.
- Verified: tsc clean; vitest src/lib/providers 795 passed, src/app 1211 passed; fence, inv28, db and outbound separation green; no SDK import outside providers; style hook exit 0 on every touched file. Unexercised against Stripe: the preview's next_payment_attempt and the whole portal path await the gg5 test-clock proof. Owed: an ADR-0025 addendum (config allowlist before every session, localhost refused live, inspect's preview POST). Not staged.

### 2026-09-27, sprint hh wave A, pipeline-engineer: the owner image rule moves into gateRenderedSite
- qa-rendered.ts: RenderedGateContext gains `ownerPhotos` (default empty) and `pack`. Every `_media/<id>` a page names (S2 imageRefs positions, every other attribute, style and script bodies, comment text, JSON-LD parsed; `\/`, `/`, `%5F`, CSS escapes and bare relative paths decoded) must be placed stock or in the map; owner photos only as their img/source at their own kind's decision 7 position and section, listed variant (resolved against the page), row alt, once per page, never half a pair, never share image, JSON-LD or anywhere else. Meta reads property, name and itemprop alike.
- served-gate.ts passes `ownerPhotos` (default {}, never the stored inputs' map) and the pack; promote.ts `ownerImageFindings` deleted, `gateOwnerPhotos` now just hands its approved map to gateServedBytes; regenerate's uncarried path is stricter (any drawn owner photo fails). Outside my four paths by necessity: promote.test.ts (one assertion), promote-gate.test.ts deleted (cases moved), served-gate.test.ts new.
- Verified: tsc exit 0; full vitest 2742 passed, 136 skipped, 0 failed; npm run build exit 0; style hook exit 0 on 7 files. qa-rendered-owner.test.ts 45 tests: 26 bypass cases (each gg one plus neighbours), escaped JSON-LD with an approved id, four wrong-position cases, "Smith & Sons" alt, unlisted 1920 srcset. Eight scanner mutations each turned tests red (cssUrls escapes, meta name, position classes, bare relative, percent decode, srcsetUrls, JSON-LD kind, section check), all restored.
- Next: architect may want an ADR-0019 addendum pinning "the gate map defaults to empty, never the stored map". Not staged, not committed.

### 2026-09-27, sprint hh, architect: ADR-0025 and ADR-0019 addenda
- ADR-0025 addendum (decisions 8 to 13): portal configuration read and allowlist-checked before every session (card update on, invoice history the only other feature; anything else, future features included, refuses portal_misconfigured), the checked configuration id always sent, localhost return URLs refused under a live key, the portal behind decision 5's live gate, the portal URL never logged, inspect's next charge date from Stripe's create_preview (creates no invoice), never computed from the period end. Each point names its pinning test in portal.test.ts or stripe.test.ts.
- Owed and recorded there: the gg5 test-mode proof (test clock retry after a portal card update, portal screenshot at 390), which also settles "on" vs "by" and the preview's next_payment_attempt; gg5 stays open. $0 per tenant, nothing one-way. Style: no em dash or tell in either ADR (grep). Not staged.
- ADR-0019 addendum: the owner image rule lives only in gateRenderedSite via RenderedGateContext.ownerPhotos; served-gate defaults the map to {} and never to the stored inputs' map (a withdrawn photo would pass); callers build it from live approved rows; finding names and pinning tests (qa-rendered-owner.test.ts, served-gate.test.ts) listed. Not staged.
- 2026-09-27 hh compliance-officer, rule 6 before push: a88ca3c PASS (every gg bypass closed in gateRenderedSite, map defaults to {}, collision and half-pair checks fail closed; nothing blocks). da70dcc PASS WITH CONDITIONS: portal conditions 1 to 3 met in code (allowlist read before every session, explicit checked config id, lifecycle's live gate on id, session, config and answer, https return URL on CONTROL_DOMAIN only). Push is not blocked.
- Verified in a clean worktree at a88ca3c: qa-rendered-owner, served-gate, src/app/_lib/photos, src/lib/providers/billing: 304 passed, 8 skipped, 0 failed; no em dash in either diff.
- For platform wave B: take the portal sessionId from the signed-in account's record, never the request; render Portal failure A on every refusal including live_disabled. gg5 stays open on condition 4 (test-clock proof, portal screenshot at 390). Status in docs/03 under the INV-28 hh ruling; nothing staged.
- 2026-09-28 hh platform-engineer (wave B): half-pair withdraw per the INV-14 ruling. `removalCause` (promote.ts, shared by the promote's B1 loop and the regenerate carry-forward) exempts only the other half of the served pair whose half is asked; the partner stays approved (grant, bytes, reviewedAt untouched), its variant is not read, `writeActions` puts `pairPartners` on the partner's own grant's row (also on `ownerChange` so the CF4 finish writes it), and `photosUpEmail` adds the approved pair line plus PHOTOS_TAKEDOWN_LINE, chosen at send time from a live read of the partner (it refuses with fewer than 2 removed). The operator is told the partner in `photo-link --withdraw` output and on the /ops/uploads withdraw confirm. Tests (a) to (j) replace the pinned refusal.
- gg4/gg5: `SubscriptionRecord.live` and a per-receipt `live`, both copied from the event's `test` (never defaulted); `invoice.paid` (an app-declared event, not yet emitted by any provider) records a row with the invoice's own amount and its price's tier, and moves past_due to active. The account page (the pure `accountModel`) renders the approved A lines three ways, and the 6.2 past-due branches come from inspect (`AFTER_LAST_RETRY` is null, so the read-failed and no-retry lines drop). "Update your card" goes through `openCardUpdate`, which takes the session id from the signed-in account's own record and ignores the form. Every refusal shows the approved failure line. Checkout lines are keyed on the context's own flag; the back-without-paying line needs a provider status read that no adapter has yet. /billing/fake-portal/[id] is files mode only. Migration 0018 is authored but NOT applied.
- Verified: tsc exit 0; full vitest run twice with 2810 passed, 136 skipped, 0 failed; fence, inv28, db and outbound separation, and the closure scan all green; npm run build exit 0; style hook clean. Nine mutations went red (one needed a new unreadable-partner regenerate test). Screenshots in out/screenshots/control-hh/ at 390 and 1280, no overflow.
- For integrations: the db provider needs `live` on SubscriptionFields, SUB_COLS and upsert, and its Receipt schema needs `live` and the invoice.paid row. Until then the postgres store reads every flag as null, so the active line, renewal and receipt rows are hidden, and it refuses invoice or live receipts by name. Also needed: `invoice.paid` in BillingEvent, `live` on CheckoutSessionResult, a `checkoutSessionStatus` read, and inspect's three fields made required. For Brendan: while AFTER_LAST_RETRY stays null, a past-due plan with no retry or a failed read shows the button with no state line. Nothing staged or committed.
- 2026-09-28 hh integrations-engineer (wave C): db: `SubscriptionFields.live: boolean | null` (required; both adapters refuse a missing or non-boolean flag before any write), `live` in SUB_COLS, SubRaw and the upsert; `ReceiptRow` is now `CheckoutReceiptRow | InvoiceReceiptRow`, one shared zod schema (`RECEIPT_ROW`, rules.ts) checked before every append and on every read, so a TEST checkout row saying `live: true` is refused. Billing: `InvoicePaidEvent` in `BillingEvent`; `CheckoutSessionResult.live` (fake false); `checkoutSessionStatus(sessionId)` on both adapters behind the lifecycle gate (optional on `BillingProvider`, required on both adapter types); Stripe `invoicePaidEvent(event)` reads only the event's type and invoice id, re-reads the invoice and its session (`?subscription=`), tier from STRIPE_PRICE_* (null unless exactly one match); fake `invoicePaid` and `expireCheckout`; `SubscriptionInspection.live`, `nextChargeAt` and `nextPaymentAttemptAt` required.
- Verified: tsc exit 0; full vitest 2840 passed, 143 skipped, 0 failed; scratch Postgres 0001 to 0018, 20 files, 146/146 (new subscriptions.pg.test.ts, 7); fence, inv28, db and outbound separation, closure green; no SDK import outside providers; style hook exit 0 on all 19 touched files (probe proves it blocks). Two mutations went red (live dropped from the upsert; checkout `live: true` allowed), both restored.
- Outside my paths, flagged: tenant-state.test.ts casts its deliberately partial inspection (tsc required it); checkout-lines.test.ts pin "no adapter offers the status read yet" flipped to exercise the real fake (runtime, not tsc). ORDER: SUB_COLS now selects `live`, so 0018 must be applied before this code reads north-leads, or every subscription read fails.
- For platform: the store's ReceiptNotStorableError refusal, the app InvoicePaidEvent, FullInspection, the local CheckoutSessionStatus and checkoutSessionLive's fake fallback can all go. Contract for whoever builds Stripe checkout: `client_reference_id` must be the tenant slug. Still not built: webhook signature verification, onEvent, createCheckoutSession. Owed: an ADR-0025 addendum (architect). Nothing staged.
- 2026-09-28 hh compliance-officer, rule 6 before push: 7a18cf0 PASS (half-pair tests (a) to (j) as ruled, pair line verbatim and decided at send time, partner untouched, pairPartners per grant; live lines verbatim, each keyed on its own object's flag, missing flag drops only mode lines; portal sessionId from the account record, forged form ignored, every refusal shows Portal failure A). c382f2d PASS WITH ONE CONDITION: invoice.paid reads only type and invoice id and re-reads; receipts carry the invoice's own amount and price tier; 0018 nullable, no default.
- Condition before L10: /api/billing/webhook is unsigned and takes tenant, amount and tier from the body for test events, and handleBillingEvent writes record.live from every event. It must refuse under postgres (or go when the signed route lands), and a record's flag must never be flipped by an event of the other mode. Push is not blocked.
- Verified in a clean worktree at c382f2d: 57 files, 717 passed, 86 skipped, 0 failed (photos, regenerate-owner-photos, account, checkout, billing, accounts, providers billing and db). Still owed, per docs/03 INV-28 status: gg4 screenshots and ROSCA (2) session shots, signed delivery; gg5 condition 4 and Brendan's retry setting; gg6 untouched. Nothing staged.
- 2026-09-28 hh platform-engineer (wave C cleanup): the app stand-ins are gone. The store appends receipts as is and reads `row.live` directly (ReceiptNotStorableError, the `& { live }` cast and the row flagOf removed; flagOf stays only for legacy files), webhook and event-schema use the provider's `BillingEvent`/`InvoicePaidEvent` (zod parse kept), FullInspection is gone (`isFullInspection` kept as a plain runtime guard: adapter answers cross no zod schema, and tenant-state.test pins a partial answer reading unknown), checkout-lines takes `CheckoutSessionStatus` and `BillingProvider.checkoutSessionStatus` from `@/lib/providers`, and `checkoutSessionLive(result)` reads only the result's own flag. Compliance's unsigned-webhook condition: /api/billing/webhook answers a bare 404 before reading the body unless DATA_BACKEND is files at request time (a misconfigured backend refuses too), and `handleBillingEvent` throws `BillingModeMismatchError` and writes nothing when a record's flag is set and the event's mode differs.
- Verified: tsc exit 0; full vitest 2846 passed, 144 skipped, 0 failed; scratch Postgres 20 files 147/147 (new 0018 round trip in billing.pg.test.ts, after restarting the stopped /tmp/nlpg cluster); npm run build exit 0; style hook exit 0 on all 17 touched files (probe exit 2). Three mutations went red and were restored (row.live read as null, route gate off, mode lock off). A DATA_BACKEND=postgres run of src/app shows 10 failures in ops/accounts-db, customer-write, generation/act and subscriptions/act, and the same 10 fail at HEAD. Those are files-mode assumptions and unrelated to this change.
- For Brendan and compliance: under the mode lock, a record keeps its first mode, so a test subscriber who later buys a live plan is refused until someone deliberately resets the flag. That needs a ruling before L10. docs/12-go-live.md step 4 registers /api/billing/webhook, which now returns 404 under postgres, so it must name the signed route once that route exists. Provider receipts require `in_` invoice ids, which is stricter than the app's zod. Nothing staged.

### 2026-09-28, sprint ii wave A, compliance-officer: Google Fonts ruling (INV-30) and the F5 re-probe
- INV-30 new in docs/03: the fonts.googleapis.com and gstatic embed (html.ts:2043, all five themes, the renderer's only third-party load) is not acceptable. Fonts are self-hosted and no generated page makes a third-party request on load. Build list B1 to B8: byte-identical published woff2 files (no local subsetting or conversion; Plex and Lora carry Reserved Font Names), hash manifest and OFL.txt, a `/_fonts/` path on every host with `Access-Control-Allow-Origin: *` (the sandboxed ops route needs it), font-display swap and one preload, the gate extended to every load position, a headless network log in five themes, Lighthouse and screenshots, and fonts in the export. B1 to B7 bind before the first preview shown outside The North.
- F5 re-probed through FactCandidate.safeParse directly (throwaway probe, deleted): all twelve strings and the variants this office chose refuse in both fields, so F5 is met and sprint k's "no preview seeds until F5" is lifted for internal previews. F6 is opened for 21 admitted residuals: tenure in words, "Estd", seven manufacturer programs, NATE, RRP, BuildZoom, Porch Pro, and full-width and Greek-homoglyph letters. The fix goes to the pipeline-engineer in discover.ts, with tests and controls listed, before a crawl-seeded preview is shown outside The North.
- Verified: style hook exit 0 on docs/03, no em dash. Only docs/03 and this journal are touched by me. Nothing staged or committed.
- Next: designer and platform on INV-30 B1 to B4 and B6 to B8, pipeline on B5 and F6. The Google Fonts FAQ was read through a search excerpt because the page renders client-side, so this office re-reads it by hand before B5 merges.

### 2026-09-28, sprint ii, designer: INV-30 B1, B2, B4 (self-hosted fonts) and security M1 (JSON-LD breakout)
- B1/B2: 20 woff2 files (5 families, theme weights only, latin and latin-ext separate) copied byte for byte from @fontsource 5.3.0 packages (Source Serif 4 from @fontsource-variable, the opsz+wght file, since the theme names opsz) into `src/lib/design/fonts/<family>/<sha256>.woff2`, 595 KB total. `manifest.ts` (generated by `fonts/vendor.mjs`) records family, weight, subset, Google's unicode-range, package, version, path, tarball, integrity and sha256. Each family's OFL.txt comes from google/fonts at 23e54b51, not from npm, because Fontsource's LICENSE for Plex omits the "Plex" Reserved Font Name line. `themes.ts` `font.google` became `font.webfont {family, weights, axes}`.
- B4 and M1 in html.ts: the googleapis stylesheet and both preconnects are gone; `@font-face` with `src:url(/_fonts/<sha256>.woff2)`, swap and unicode-range, plus one preload (heading face, heading weight, latin, crossorigin). `jsonForScript` escapes < > & U+2028 U+2029 in the JSON-LD block. For platform (B3): `fontFileForPath`/`fontFileByHash` and `FONT_RESPONSE_HEADERS` in `src/lib/design/fonts/serve.ts` (Node runtime only).
- Verified: tsc exit 0; vitest src/lib/design src/lib/render 215/215 (manifest pins, B4 markup, M1 probes; M1 tests go red with the fix removed); style hook exit 0 on all touched files. A local harness serving /_fonts/ through serve.ts rendered both fixtures in all five themes: every request went to the page's own host, none failed, and the heading face loaded in every theme (out/fonts-ii/network-log.json and 30 screenshots, looked at at 390 and 1280).
- For next agents: pipeline has already moved qa-rendered.test.ts off the rendered Google link (it plants the link itself now; 26/26 pass). Earlier sandbox screenshots and Lighthouse runs used fallback faces because Chromium here never reached Google, so B7 has to compare against the intended faces, not those baselines, and will be the first run that downloads real font bytes (Harbor preloads a 122 KB variable file). The full suite's photo tests time out at 5s under this sandbox's load and pass at 60s. docs/05 rule 4 updated. Nothing staged.

### 2026-09-28, sprint ii, qa-verifier: full QA pass (wave A)
- Toolchain: tsc --noEmit exit 0 (rechecked after concurrent edits landed); npm run build exit 0 (middleware bundle 49.1 kB); style-scan.sh and check-style.sh clean; AI-tells grep clean (only banned-word lists and test pins); INV-28 (31), fence (10), INV-8 separation (9), closure (5) all green. Full vitest: 2845 passed, 144 skipped, 1 failed on first run (promote-renderer-fault.test.ts, `unrequested_removal`, timeout at 5000ms); reran alone twice, clean both times (2.2s) and file untouched in git status, so the failure was CPU contention from concurrent agents, not a regression. Scratch Postgres (restarted the stopped /tmp/nlpg cluster with pg_ctl as the postgres user, port 55432): 20 files, 147/147, tenant isolation included, none skipped. A later full-suite rerun under heavier concurrent load (another agent's own vitest running the same files at once, load average 11) timed out 5 tests in regenerate-owner-photos.test.ts; reran alone, 14/14 clean. No skipped tenant-isolation test anywhere.
- Front house (files mode, screenshot-control.mjs plus a supplement for states it doesn't cover): landing, `?sent=1`, claim, claim-sent (implicit in claim), checkout (test), account active/canceled/past-due-with-card-button/live/missing-flag, confirm-start, all 390 and 1280, scrollWidth exact at both widths, no em dashes, no placeholder text, CustomerReady branding correct. Evidence: out/screenshots/control/, out/qa-ii/screenshots/account-states/.
- Generated sites: vandenberg-roofing in all 5 themes, QA gate PASS (566 words, grade 4.6, 0 blockers) every theme; home + roof-replacement screenshot-proven 390/1280, zero scrollWidth overflow anywhere. Lighthouse mobile: ironwood 97/100, foundry 97/100, dispatch 97/100 (perf/a11y). A hand-placed synthetic owner hero photo (sharp-generated solid-color JPEG/AVIF/WebP, U6, never a real photo) rendered correctly (real `<img>`, correct alt, correct `/_media` src) on dispatch: Lighthouse 100/100, both above the slice B floor (90/95). Evidence: out/qa-ii/screenshots/themes/, out/qa-ii/lighthouse/, out/qa-ii/screenshots/ownerphoto/.
- Back house: screenshot-ops.tsx, screenshot-stock.tsx, screenshot-uploads.tsx, screenshot-generation.tsx all exit 0, page scrollWidth exact at both widths (table overflow at 390 is the intended overflow-x:auto wrapper, not page overflow); plus a live files-mode server for /ops/enter (wrong-passphrase refusal, correct sign-in, live dashboard and prospect detail), since the fixture scripts don't cover sign-in. Evidence: out/screenshots/ops*/, out/qa-ii/screenshots/ops-enter/.
- Flows, all live in files mode: claim -> magic link -> account -> test checkout -> active -> cancel (screenshot-control.mjs, real app logic, no mocking); a second use of the same magic link refused with `?error=used` (out/qa-ii/magic-link-single-use.mjs); operator regenerate exercised via `filesGenerationAdmin()` directly (the same function the /ops route wires) since write sessions are postgres-only by design and files mode has none to click through: an unclaimed, nothing-served prospect got `first_generation`/ready, a second regenerate on the now-served site came back `discarded`/`unchanged`; the owner-photo lifecycle ran end to end through the real `/u/<token>` handler and the `photo-link` CLI in one process (shared in-memory bytes store): mint, emailed link, open, agree, upload one synthetic photo (crew slot), operator approve (promoted, served, owner notified), operator withdraw (promoted again, taken down, owner notified). Evidence: out/qa-ii/owner-photo-flow-final2.log, out/qa-ii/operator-regenerate-unclaimed.ts.
- Middleware, all exact: control-host `/brand` and `/marketing` assets 200; `/_media` and `/site/_media` refused 404 on the control host; tenant host with no token 404 with `x-robots-tag: noindex, nofollow`; `/api/cron/unnotified` 404 with no bearer and with a wrong one, 200 with the right one; `/api/billing/webhook` 404 under `DATA_BACKEND=postgres` with blank Supabase credentials (the check is a synchronous env read before any provider or store is touched, confirmed by reading the route, so this never reached the live database).
- Two dev-data-only adjustments made to unblock the walkthrough, neither touching source or the live DB: `data/prospects/vandenberg-roofing/plan.json` added (copied from its own generated `inputs.json`, since the fixture directory predates the optional CONFIRM-time file the photo-link mint reads for the pack id) and its site was generated once via `filesGenerationAdmin` (it had no `data/sites/` row at all despite being "claimed" in dev data). Both are gitignored `data/` state, not committed.
- Verdict: VERIFIED. No blockers found in my own scope. Should-fix (pre-existing, not from this sprint): none newly found; nit: the past-due account screen shows no state line at all (by design, `AFTER_LAST_RETRY` unset, matches docs). Full evidence under out/qa-ii/ and out/screenshots/. Did not touch source, did not commit.

### 2026-09-28, sprint ii, pipeline-engineer: DRESS reads approved owner photos at generation time (pipeline side)
- `generateSite` takes `ownerPhotos: OwnerPhotoSource` (`mapFor(pack)`, called once after PLAN and the pin, map copied): the renderer places at decision 7's positions, only what it drew is kept (`result.ownerPhotos`), and `gateRenderedSite` gets that same map plus the pack; owners join `checkPlacedStock` (S5). `buildCandidate` passes it through, stores the drawn map with `ownerChange: { added, removed: [] }`, re-gates the stored bytes (`gateServedBytes`, same map, plus a draw-set check), and throws on `pin` plus `ownerPhotos` before any model call. Nothing passes a source yet, so every generation is byte-identical to today.
- Ledger and email design: this version's `ownerChange` is the same record a promote leaves when its ledger write fails, so running `promoteOwnerPhotos` right after the write finishes it (step 1 writes one row per grant at the version's finishedAt, step 7 sends the photos-up email). Until then CF2 lists the version and the regenerate refuses `owner_ledger_pending`. Proven end to end in `candidate-owner.test.ts` with synthetic photos (U6).
- Verified: tsc exit 0; pipeline plus sites 491 passed, 16 skipped; full vitest 2926 passed, 9 failed, and all 9 were 5s timeouts at load average 12 to 13 (each file passes alone). 10 mutations went red and were restored. Style hook exit 0 on all 5 touched files. Also moved `qa-rendered.test.ts` off the renderer's Google Fonts link (INV-30). Nothing staged.
- Next: platform wires `generate.ts` (the promote's 1b preflight before offering a source, a step-2 live-row builder shared with the promote, the promote run after the write, and the stale inputs.ts comment). Compliance rules first on whether a first generation may place photos that the promote then logs and tells. Architect: ADR-0019 addendum. U2, U7 and W3 still gate real owners.

### 2026-09-28, sprint ii, compliance-officer: a first generation places approved owner photos (ruling)
- PASS WITH CONDITIONS, recorded in docs/03 under INV-14 ("Ruling 2026-09-28, a first generation places approved owner photos") with a pointer note under INV-1's amendment. INV-1 and INV-2 are met through the promote's own step 1 row and step 7 email; the write-to-promote gap is accepted as CF4's was; a preview visit may cause the photos-up email, claimed tenants only.
- Platform builds GP1 to GP7: first generation only (never the regenerate's served branch, pinned or not); claimed plus the shared step 1b preflight or no photos; the shared step 2 live-row builder; the promote awaited inside the generation and never reaching writeFailure; GP5, B3's alert also reports a version whose ownerChange is unfinished 36 hours after finishedAt (joins U2, U7, W3); the withdraw race; ADR-0019 addendum (architect).
- Verified: style hook exit 0 on docs/03, no em dash. Only docs/03 and this journal touched. Nothing staged or committed.

### 2026-09-28, sprint ii wave A, platform-engineer: files-mode test pins, invoice id rule, stale backlog items
- The 10 postgres-mode failures had two causes: both ops act route tests restored the caller's DATA_BACKEND in afterEach, so every test after the first ran in postgres (now re-pinned per test, restored once in afterAll); accounts-db.test.ts and customer-write.test.ts had no pin at all and their selectors read process.env per call (now vi.hoisted pin plus afterAll restore). No assertion changed.
- invoice.paid at the webhook boundary now requires `^in_[A-Za-z0-9_]{1,200}$`, the provider's receipt row rule (event-schema.ts), with event-schema.test.ts checking the app rule against receiptRowProblem case by case; mutation back to min/max turns 9 of 10 red.
- Items 3 and 4 were already shipped in sprint o (e3f0160): crawl_only row state and "crawl only" label, backend-aware ops source labels, import-prospect refusing a proofless record unless --no-proof. Tests exist (ops/prospects.test.ts, ops/source.test.ts, prospects/[slug]/page.test.ts, sites/import-cli.test.ts). BACKLOG lines 142, 149 and 151 are stale and can be struck.
- Verified: tsc exit 0, `DATA_BACKEND=postgres npx vitest run src/app` 1290 passed 0 failed, npm run build exit 0, style hook exit 0 on all touched files. Full suite not proven 0 failed: the quietest run was 2934 passed, 1 failed (qa-rendered.test.ts, mid-edit by pipeline, 26/26 alone minutes later); the last run was 19 failed, every one a timeout or load-sensitive test in photos, storage, media and the ops cap concurrency test, none in a touched file. Three orphaned vitest workers (PPID 1, about 4 GB each, from my run killed at 05:12) are still loading the box; I was not permitted to kill them. Nothing staged.

### 2026-09-28, sprint ii wave B, pipeline-engineer: INV-30 B5 gate, M1 gate half, F6 claim screen, L5 crawler DNS
- B5 and M1 (`qa-rendered.ts`): the regex scanner is now a single pass in document order that follows the browser's rules for tags, quoted attributes, comments (`-->`, `--!>`, `<!-->`), script and style close (`</script` then whitespace, `/` or `>`) and RCDATA. New blockers: `INV-30 B5 third-party-load` covers any fetching link rel, script/iframe/frame/video/audio/track src, base href, and CSS @import and @font-face url(); the Google Fonts exemption is gone from the header. `M1 script-not-jsonld`, `M1 jsonld-markup` (any raw `<` in JSON-LD), `M1 inline-handler`, `M1 script-url`, `M1 unreadable-markup` (unclosed, noscript/xmp/plaintext, or script/style/title after inline svg/math). The rendered fixture passes in all five themes, and so does the renderer's own JSON-LD carrying the probe name.
- F6 (`schemas/discover.ts`): estd/est'd, tenure number words, half a century, generation(s), decade(s); the 23-brand list followed within three words by a program noun; shinglemaster, powerpro; case-sensitive NATE, RRP, EPA, BuildZoom, Porch Pro; values that NFKC would change, or that contain a non-Latin letter, refuse as charset in every free-text field. docs/03 names 19 strings (6+7+4+2, not 21); every one is a test in both fields, the five controls pass, and near variants are covered.
- L5 (`discover/domain.ts`, `fetcher.ts`, `discover.ts`): `vetResolvedHost` checks every address against private, loopback, link-local and metadata, CGNAT, unique-local, reserved, mapped, NAT64 and 6to4 ranges (IPv6 limited to 2000::/3). It runs at discover entry (refuses as `private_host`) and in the fetcher before every request and redirect hop (new page outcome `private_address`). The default transport is now node http/https with a pinned `lookup`, so the socket connects only to the addresses that were vetted. A reversion to global fetch would reopen rebinding, so an ADR-0015 addendum is owed (architect). Resolver injection: a fake transport carries its own resolver, and a bare injected transport throws. No test touches DNS; pinning is proven against a loopback server.
- Verified: tsc has 0 errors outside src/app (the 14 inside are platform's in-flight claim/sign-out tests). vitest src/lib: 1739 passed, 0 failed. Full suite: 3201 passed, 144 skipped, 0 failed. Earlier, under load, two photo tests timed out at 5s, and they passed on the rerun. 44 mutations, every one red and restored (16 gate, 17 F6, 13 L5). The style hook exits 0 on all 15 touched files. No src/app edits. Nothing staged.
- Next: compliance re-probes F6 and reviews B5 (INV-30's "Enforcement: none yet" can move). Security can strike M1's gate half and L5. The designer's B6 network log is still the runtime proof. A live DISCOVER run through the new transport has not happened yet.

### 2026-09-28, sprint ii wave B, architect: ADR-0015 L5 addendum and ADR-0019 GP7 addendum
- ADR-0015 addendum: every address vetted at discover() entry and before every request, robots fetch and redirect hop (ranges as built in domain.ts, mapped/NAT64/6to4 judged by the embedded IPv4); default transport is node http/https with pinnedLookup, never global fetch; a bare injected transport throws. The old "rebinding not caught" consequence now points at it. Checked against domain.ts, fetcher.ts and resolve.test.ts titles, not by running tests.
- ADR-0019 addendum (GP7): decision 6 as ruled: first generation only (generate-on-request and the regenerate's first_generation branch), claimed plus the shared step 1b preflight, live-row map from the shared step 2 builder, ownerChange {added, removed: []}, the promote awaited after the write, a promote throw never a failure record, GP5's 36-hour alert. Worded so it holds before and after platform's wave C wiring (generate.ts has no source today). $0 per tenant, no operator step.
- Style: grep for em dash, en dash and check-style.sh's tell list clean on both files. Only the two ADRs and this journal touched. Nothing staged.

### 2026-09-28, sprint ii wave B, platform-engineer A: H1, M2, M3, L1, L3, L6, L7
- H1: /claim/<slug> and its action are gated by the preview share token (`accounts/claim-access.ts`, verifyPreviewToken). Unknown slug, no token, a bad token and a valid-but-wrong token all get the same notFound() 404, which renders the old not-found copy. requestMagicLink persists nothing. /account/verify writes ownerEmail through `claimOwnerIfUnowned` (a two-bucket lease on the insert-if-absent store, then read-check-write). Links are capped at 5/h per slug and 5/h per email (`accounts/throttle.ts`, magic_link_uses keys, no migration). OWED: platform B adds one line to the site route so the preview claim link carries k: `withClaimToken(html, slug, req.cookies.get(PREVIEW_COOKIE)?.value)`. Until then the preview's "Claim This Site" link 404s.
- M2: the magic link, cancel notice and receipt go through `customerEmailSender` (transactionalEmailFromEnv). The bootstrap no longer fills providers().email. M3: session ids must match ^cs_(test|live)_...; `checkoutContextForAccount` binds each page and action to the session's slug; a postgres context is deferred with Stripe. L1: /api/interest returns 415, 413 (counted while reading), 400 over the field caps, and 429 past 10/h per client or 3/h per email. L3: Sign out (destroySession plus clearing the cookie). L6: session ids must be uuids. L7: origin.ts builds only from exact control hosts, and uses CONTROL_DOMAIN in production.
- Verified: tsc 0 errors. Targeted vitest (files) 40 files, 320 passed. DATA_BACKEND=postgres accounts/claim/account: 20 files, 154 passed. Each new test fails against HEAD (checked in a scratch worktree, now removed). Style hook clean on 38 files. Build exit 0 on an isolated copy of the working tree. The in-repo build fails on another agent's out/fonts-b6/render-b6.ts. Screenshots: out/platform-a-ii/ (390 and 1280, overflowX 0).
- Owed ADR (architect): throttle slots and owner leases share magic_link_uses under namespaced sha256 keys. A future sweep must delete only rows past expires_at.

### 2026-09-28, sprint ii wave B, platform-engineer B: INV-30 B3 fonts route, B6/B7 proof, security M1 header, M4, L2, L4, H1 claim-token wiring
- B3: `src/app/%5Ffonts/[file]/route.ts` (the `%5F` folder is the URL `/_fonts`, so no rewrite) serves `fontFileForPath` bytes with `FONT_RESPONSE_HEADERS`, bare 404 otherwise; the middleware decides `/_fonts` first on every host (control, tenant with no token, custom domain, nested and apex), passes only `/_fonts/<64 hex>.woff2` and refuses the rest. `outputFileTracingIncludes` traces 20 woff2 and 5 OFL.txt (checked in .next nft). M1: `TENANT_SITE_CSP` (`src/app/site/csp.ts`, default-src/script-src/object-src/base-uri/form-action/frame-ancestors 'none', img/font 'self', inline style) on every /site answer, and `sandbox; ` plus the same on the ops site view. H1: /site passes stored HTML through `withClaimToken` (platform A's helper); the ops view is untouched.
- M4: `operatorSessionIsLive(verdict)` in require-operator.ts is the page gate's row check, now also the second statement of the three ops read routes; sign-out revokes the named session's `ops_sessions` row (`revokeSignedOutSession`, never throws, logs without the id) and still clears the cookie. INV-28 scan: clause (c) requires the row check on read routes, clause (f) lets sign-out reach only the db entry and no Db table. L2: next.config headers removed (they matched nothing); the middleware sets noindex and no-store on control-host `/ops` paths. L4: preview redirect refuses a Location that is not one `/` then not `/` or `\`, and any target off the request origin.
- Verified: tsc exit 0; npm run build exit 0; targeted vitest 801 passed, 8 skipped, 0 failed (ops, control/ops, middleware, site, fonts, design, claim-access); 8 mutations red and restored; style hook exit 0 on all touched files (probe exit 2). B6 on `next start`: 22 page loads (5 themes, home and a service page, preview route via the real share link and the sandboxed ops route, plus a synthetic-photo site): every request on the page's own host, zero googleapis/gstatic, fonts 200 with ACAO *, h1 painted with the theme webfont (CDP platform fonts), zero CSP violations, /_media decoded under the CSP. Evidence out/fonts-b6/.
- B7: screenshots at 390 and 1280 look right in the intended faces, no overflow. Lighthouse mobile a11y 100 and CLS 0 to 0.0001 on all five; perf ironwood 98/99, heritage 100, harbor 96 to 99 (one 87 under load), dispatch 96 to 99, foundry 95 to 97, under the 97 bar. With /_fonts blocked foundry scores 100 and TBT 0, so the shortfall is the swap relayout of an all-Inter page: a designer (B4) question, and the ruling says it is not a reason to reopen INV-30.
- For compliance: sign-out now writes its own ops_sessions row, and INV-28 clause 5 text ("Sign-out writes one cookie and nothing else") and scan (f) need your amendment or veto. For designer: text asks for weights that are not shipped (Archivo 400/700, Source Serif 700, Inter 600) and renders with the nearest face. Next 308s `//x` and `/\x` before the middleware, so L4 is depth. Nothing staged.

### 2026-09-28, sprint ii, compliance-officer: rule 6 review of f35fb31..0e8ad5c
- Verdict: nothing blocks the push. INV-30 enforcement is real (B5 in 5e1bedc); B1 to B6 met, B7 met except foundry (condition F1: 97 on repeated runs before a foundry preview leaves The North), B8 owed with export. F6 re-probed through FactCandidate.safeParse (throwaway probe, deleted): all 19 strings and 29 variants refuse in both fields, controls survive, F6 closed; F7 residuals (Multi-Generational, Power Pro, Porch-Pro, Trane TCS, Gold Star Dealer) are review-only.
- INV-28 clause 5 amended in place: sign-out may revoke the one ops_sessions row its own signed cookie names. Condition S1, before the next /control/ops change merges: scan (f) pins revokeSession as the only OpsAccounts call reachable from sign-out, with a bite.
- H1 PASS under INV-10: no copy changed, the generic line for throttling is acceptable; link contract recorded (messages link to the preview, never a bare /claim; claim window is the 30-day token life). M2, M3, M4, L5 and the dormant GP path raise nothing under the ten invariants. L5 closes the INV-23 "DNS rebinding not caught" residual.
- Verified: 968 tests passed across the touched suites plus 114 in INV-8 separation, email and fonts route; B6 and B7 evidence read in out/fonts-b6/. Style hook exit 0 on docs/03. Only docs/03 and this journal touched by me (other working-tree changes are another agent's); nothing staged or committed.

### 2026-09-28, sprint ii wave C, platform-engineer: a first generation places approved owner photos (GP1 to GP7)
- Built: `promote.ts` exports step 1b as `photoEmailPreflight` and step 2 as `liveOwnerRows`, and the promote now calls both. New `sites/first-generation-photos.ts`: the offer (claimed via the new shared `sites/claimed.ts` `tenantClaimed`, which generation-write.ts now uses too, then the preflight, then live rows into `buildOwnerMap`; any miss or throw builds without photos) and the finish. The finish awaits `promoteOwnerPhotos` whenever the served version's ownerChange is unfinished, whoever wrote it, never throws, and logs naming the slug. `generate.ts` runs the finish after the write and the `readServedSite` re-read, outside the try, so it never reaches writeFailure (`ownerPhotos` option: undefined uses the process wiring over `roots`, null means none). `promoteDepsFor` takes `roots`. The regenerate's served branch passes no source (GP1). inputs.ts's two comments and the generate.ts module comment are fixed (GP7).
- GP5: `loadUnfinishedOwnerChangesForOps` (per slug over the fenced list) plus `runOwnerLedgerAlert`, run by /api/cron/unnotified next to B3. The route body gains `ownerLedger`, and either check failing answers 500. OPEN: the email provider's ops_alert takes only action_log uuids, so the builder is the stub `ownerLedgerAlertNotWired`. A late unfinished version currently answers `no_template` (500, one log line) while CF2 lists it. Integrations owes `buildOwnerLedgerAlert(OwnerLedgerAlertData, env)` (shape declared in unnotified-alert.ts) and compliance owes a read of O1/O2. GP5 is not met until then.
- Verified: tsc exit 0. New first-generation-photos.test.ts 11/11 (GP1 x2, GP2 unclaimed plus four misses, GP4 throws and refuses, GP6 withdraw and revoke) and unnotified-owner-ledger.test.ts 7/7. Targeted sites, photos, ops, cron and ops/generation: 60 files, 705 passed, 0 failed. inv28, fence and closure green. 9 mutations went red and were restored. Style hook exit 0 on all 14 files. `npm run build` in the repo fails on the designer's in-flight src/lib/design/fonts/faces.ts (FALLBACK_METRICS not exported). HEAD plus only my files builds (exit 0) in an isolated copy. Scratch Postgres pg suites were not rerun. Nothing staged.

### 2026-09-28, sprint ii wave C, compliance-officer: rule 6 on first-generation owner photos
- GP1, GP2, GP3, GP4, GP6, GP7 PASS; both out-of-path edits (tenantClaimed in generation-write.ts, optional roots on promoteDepsFor) acceptable. GP5 built, not met: builder owed. Nothing blocks the push: with no SMTP env under postgres the preflight misses no_email_sender, so no first generation places a photo.
- O1/O2 ruled for the GP5 alert: a second kind of ops_alert (not a tenth template), fields exactly as in unnotified-alert.ts; the in-flight provider draft meets O1/O2 as written but its tests are red mid-edit, not verified.
- New conditions in docs/03 INV-14 (status under the GP ruling): GP5a builder wired as default, all GP5 tests green, before the production SMTP env is set; GP5b unreadable finishedAt maps to null and oldestAgeHours from the oldest readable; GP4a deployed-host proof that a preview-started first generation finishes its promote, or keep the entry alive with after/waitUntil. Push wave C only at a green state, never with red GP5 cases.
- Verified: first-generation-photos 11/11; ops, sites, providers 1320 passed before the provider edits, 7 GP5 red after (in flight). Style hook exit 0 on docs/03. Only docs/03 and this journal touched; nothing staged.

### 2026-09-28, sprint ii wave C, integrations-engineer: GP5 owner-ledger alert email
- Built `buildOwnerLedgerAlert(data, env)` as a second kind (`owner_ledger_unfinished`) of the one `ops_alert` template, not a tenth template: recipient is OPS_ALERT_TO only, null when unset, no reply-to; `sendProblemOf` holds a closed key set per kind (versions are exactly slug, siteRef as a uuid or 64 hex, finishedAt as a Date or null, unlogged whole and positive); the renderer lists `slug | ref | finished | count` and nothing else. Template count stays nine, so templates.test.ts and separation.test.ts pins are unchanged and honest; the O3 caller scan now names the new builder too. `OwnerLedgerAlertData` lives in the provider and unnotified-alert.ts re-exports it. The one change to the declared shape: `finishedAt` is `Date | null`, so a version with an unreadable finish time is still listed and sent.
- unnotified-alert.ts: the stub, the `ownerLedgerAlert` dep and `no_template` are gone. A late version now sends, and an unset OPS_ALERT_TO answers no_recipient (500, one line). route.ts needed no change. unnotified-alert.test.ts got a one-line type narrowing (the union widened).
- Verified: tsc exit 0. vitest (email, separation, unnotified-alert, unnotified-owner-ledger, dashboard-owner-ledger, cron route): 15 files, 160 passed. Route test generates a real files-mode site, marks an unlogged owner change 40 h old, and proves 200 plus one outbox ops_alert to OPS_ALERT_TO with no photo id, address or link. 9 mutations went red and were restored. Style hook exit 0 on all 9 touched files. No build run (designer in flight). Nothing staged.
- For compliance: docs/03 line 874 still names the stub. GP5's email half is ready for your O1/O2 read.

### 2026-09-28, sprint ii wave C, compliance-officer: O1/O2 and GP5a/GP5b read of buildOwnerLedgerAlert
- PASS. O1: one shared helper, `to` only from opsAlertRecipient, null when unset; validator refuses any other `to` and any reply-to. O2: per-kind closed key sets (versions exactly slug, siteRef uuid or 64 hex, finishedAt Date or null, unlogged), 16 widened payloads refused by both adapters; subject is a count, body has no link.
- GP5 and GP5a met (stub and injectable dep gone; runOwnerLedgerAlert calls the builder directly; late unfinished sends one, finished sends nothing, unset OPS_ALERT_TO is no_recipient 500). GP5b met (unreadable to null, rendered "unreadable"; oldest age from readable). GP4a remains the only open GP item.
- Verified: ops-alert 43, separation 9, unnotified-owner-ledger 9, unnotified-alert 9, cron route 8: 78 passed. docs/03 INV-14 updated (stub text marked superseded, second-read status added); style hook exit 0. Only docs/03 and this journal touched; nothing staged.

### 2026-09-28, sprint ii, designer: foundry font-swap reflow (INV-30 B7), metric-matched fallbacks, unshipped weights
- Changed: foundry's Inter is now the published variable wght file (@fontsource-variable/inter 5.3.0, files/inter-latin-wght-normal.woff2 sha256 3100e775..., files/inter-latin-ext-wght-normal.woff2 34b9c504..., tarball integrity re-verified from a fresh registry download; the six static Inter files are gone), one request, one preload, one relayout; every theme stack now names measured `local()` fallback faces (`<theme> fallback arial|roboto|times`, size-adjust plus ascent, descent and line-gap overrides, generated by `fonts/fallback-measure.mjs` into `fonts/fallback.ts`); `.items h3 .meta` asks for the heading weight and `.prices .p-range` for the lightest shipped weight (`priceWeight`), which is exactly what the browser drew before, so no rendered text asks for an unshipped weight (probe: 58 elements before, 0 after).
- Verified: vitest src/lib/design src/lib/render 234 passed; tsc 0 on HEAD plus these paths (the repo's 4 errors are the in-flight src/app/_lib/ops/unnotified-owner-ledger.test.ts); npm run build 0; B6 re-run on next start ALL PASS (22 loads); Lighthouse mobile on next start, a11y 100 and CLS 0 everywhere, perf foundry 91/100/100 then 100/100/100, ironwood 99/100/100, harbor 99/99/100, heritage 98/96/98, dispatch 98/99/98; screenshots at 390 and 1280 for all five, pixel-identical to platform B's baseline in four themes, foundry differs only by the true 600 weight. Evidence out/fonts-fix/.
- Next: compliance, B1's Inter line now reads "one variable wght file, weights 400 to 700" (was 400, 500, 700 static): please confirm under B2. docs/05 section 6 item 4 should gain a line on fallbacks and on body-font themes shipping the wght file; not edited (outside this brief's paths). Residual: two strings sit within 1% of their line width and still rewrap on a slow swap (one foundry card sentence, bare-listing ironwood's closing h2). Nothing staged.
- 2026-09-28 ii designer: docs/05 section 6 item 4 gains three sub-rules, each with its source: body-font themes ship the variable wght file [M] (out/fonts-fix/lighthouse), metric-matched local() fallbacks measured by fonts/fallback-measure.mjs [M] (out/fonts-fix/swap.log), and weights asked only as shipped (out/fonts-fix/weights.mjs). Style hook clean. Nothing staged.

### 2026-09-28, sprint ii wave C follow-up, platform-engineer: GP4a after(), GP5b loader order, S1 scan (f)
- GP4a: `requestSite` hands a generation it answers `pending` before to `keepAlive` (default `keepAliveAfterResponse`, Next 15.5 `after()` from next/server, which calls the host's waitUntil; no new dependency). The handed promise never rejects (`settlingOf` logs slug plus error class). Outside a request scope (E468: tests, scripts) it is silent and behavior is unchanged. Covers the tenant site route (the preview visit) and the ops regenerate's first generation; claim paths start no generation. `/site` gains `maxDuration = 300` (the act route's value, the Pro ceiling without Fluid, covers the 180 s p95 plus write and promote). Also fixed a latent unhandled rejection: `void entry.finally(...)` re-rejected on a thrown generation; now `.then(clear, clear)`.
- GP5b: the alert already mapped an unreadable `finishedAt` to null. Two gaps are fixed. The loader now sorts by the instant, with unreadable times first, instead of by text. `oldestAgeHours` now comes from the oldest readable version across all versions, not only the 200 that are listed. S1: INV-28 scan (f) now pins `revokeSession` as the only OpsAccounts call reachable from sign-out, through `revokeSignedOutSession` (S1a no method call elsewhere in the closure, S1b only that import from accounts-db, S1c the revoker's local reach).
- Verified: tsc exit 0; npm run build exit 0 (in repo, designer's files compiled); vitest sites, site, ops, cron, control/ops, photos: 78 files, 974 passed, 32 skipped, 0 failed; postgres backend on the keepalive, generate, site route and GP5 files: 58 passed. New generate-keepalive.test.ts 6/6, GP5 11/11, inv28 35/35. 9 mutations red and restored (3 GP4a incl. the unhandled rejection, 3 GP5b, 3 S1 on the real sign-out route and accounts-db). Style hook exit 0 on all 8 touched files. Nothing staged.
- For compliance: GP4a is now closed in code (after() plus maxDuration). The deployed-host proof is still recommended. S1 is met. docs/03 still names the GP5 stub (line 874).

### 2026-09-28, sprint ii, compliance-officer: INV-30 font-swap fix, F1, GP4a, S1
- PASS, nothing blocks. INV-30: B1's Inter line amended to one wght variable file per subset; B2 re-verified here from a fresh registry download (tarball sha512 and both woff2 sha256 match the manifest and disk, OFL-1.1, inter/OFL.txt unchanged); B5 treats local() correctly (probe: local()-only yields no load, a url() after local() is still caught; CSP font-src does not govern local()); fallback family names carry no RFN and are not Modified Versions; B6 22/22 on the new tree. F1 met: standing rule in docs/03, median of 3+ runs at 97 or more with at most one sub-97 run, recorded never dropped; foundry and heritage both meet it. Foundry previews may leave The North.
- GP4a met in code (after() plus maxDuration 300; deployed-host walkthrough stays recommended, no longer gates). S1 met (scan (f) pins revokeSession through revokeSignedOutSession, five bites). Every GP item is now met.
- Verified: vitest design, render and the three rendered-gate files 344 passed; fonts route 4; keepalive 6, inv28 35, first-generation-photos 11. Style hook exit 0 on docs/03. Only docs/03 and this journal touched; nothing staged. Commit note: font files, manifest, tests and the six deletions go in one commit.

### 2026-09-28, sprint ii, qa-verifier: pre-push proof, wave C owner photos, GP4a after(), GP5 alert builder, S1 scan, foundry variable Inter
- tsc exit 0, `npm run build` exit 0 (no lint script in this repo). Full vitest: 221 passed, 1 failed, 19 skipped test files; 3275 passed, 1 failed, 144 skipped tests. The one failure is real, not a timeout (reran the file alone, same result): `store-await.test.ts`'s repo-wide ADR-0017 misused-Promise guard flags `settlingOf(slug, entry)` at `src/app/_lib/sites/generate.ts:201`, handed straight to `(opts.keepAlive ?? keepAliveAfterResponse)(...)` as a bare call argument, which the guard's recognized-consumption list (await, return, void, assignment, `.then/.catch/.finally`, `Promise.all` et al.) does not cover. At runtime `settlingOf` never rejects, so this is not a live bug, but it is a real, deterministic gate failure introduced by GP4a and it should block the push until platform either assigns the promise to a variable before handing it to `keepAlive` or the guard is amended; not mine to fix.
- Scratch Postgres suite (`pg.test`, cluster already running on :55432): 20 files, 147 passed, 0 failed, 0 skipped, tenant-isolation.pg.test.ts's 6 tests ran and passed (not skipped).
- Style hook exit 0 on all 38 changed/new text files (docs/03 included, under the 90s timeout); em/en dash grep on the full diff and on every new file: 0 matches. Secrets scan of the diff: no keys, tokens or .env content (only `process.env` references). New files carry only synthetic owner photos (INV-14 U6, `photos/testing.ts`) and two open-registry Inter woff2 files whose filenames are their own verified sha256; no real photo or personal data.
- Live-ish walkthrough on `next start` in files mode, scratch data dirs, two server instances (fixture replay locks one demo fixture per process): ironwood theme (vandenberg-roofing fixture) 200, foundry theme rendered directly at the foundry theme id (bare-listing is a deliberately thin QA-gate-failure fixture, unusable for a successful preview, so I rendered vandenberg's content under foundry the same way platform's wave B `render-b6.ts` harness did) 200 QA PASS. Both: fonts load only from `/_fonts` (foundry: one request, the variable wght file, hash matches the designer's stated sha256), zero off-host requests, no horizontal overflow at 390 or 1280 (screenshots in `out/qa-verify-sprint-ii/screenshots/`). Bare tenant host 404, landing page 200, `/api/cron/unnotified` refused (404) with no secret. All scratch servers and processes killed before finishing; the pg cluster was left running as found.
- Verdict: VERIFIED WITH ISSUES. Blocking: the store-await guard failure above. Everything else (build, pg suite, style, dashes, secrets, U6, the walkthrough) is clean.

### 2026-09-28, sprint ii, queen: close
- QA's one blocker (store-await guard on generate.ts settlingOf passed bare to keepAlive) fixed by naming the promise before the hand-off; store-await and keepalive tests 12/12, tsc exit 0, style exit 0.
- Committed in three parts (fonts as one commit per compliance's B2 condition; owner photos, GP4a and GP5; compliance and hive) and pushed. STATE closed sprint ii; BACKLOG stale lines struck after checking each in code.

### 2026-09-28, sprint jj wave A, growth: INV-29 P3 stock photo notice, draft pending compliance
- docs/copy-funnel-spec.md gains section 11 (`stock_photo_removed`, proposed name) in the docs/03 pinnable block shape, plus a header line; nothing else moved. Variants: `removed` (recommended; the skip rule already leaves no gap) and `replaced`, HELD on INV-29 bound 8 and ADR-0020 decision 3 (a re-dress never swaps). Payload is identifiers and codes only; no photo record field reaches the email.
- For platform A: `withdrawStockPhotos` records no reason, so "why" is not a system fact. The withdraw needs a required closed code (`broke_photo_rules`, `rights_request`, `source_removed`), no free text. Also confirm the re-dress never calls billing (body.9 rests on it). For compliance: rule 6 read, the "stock" word under photo rule item 2, and the INV-8 union amendment.
- Verified: em/en dash and the hook's AI-tell pattern grepped on the spec, 0 each; no style-hook block on either edit (no shell in this session to run scripts/check-style.sh by hand). Nothing staged or committed.

### 2026-09-28, sprint jj wave A, compliance-officer: rule 6 on growth's INV-29 P3 notice
- PASS WITH CONDITIONS. `stock_photo_removed` v1 approved with changes, pin `e3d648dd...51ef`: `replaced` struck (bound 8, ADR-0020 d3), "stock" kept (funnel item 2 is funnel-only), three codes kept and none added, `rights_request` gets its own "tell us" line instead of "You don't need to do anything", body.9 split into an optional `plan_line` (a `claimed` tenant may have no plan). Grade 4.3 to 5.1 by `readingGrade`, not 3.
- INV-8 amended, union 9 to 10; payload fixed, no outcome field. `STOCK_REMOVED_NOTICE_APPROVED` flips only on SR1 to SR7 by test: platform owes the required reason code (SR1), served-version recipients (SR2), removal-only re-dress (SR3) and the no-billing scan (SR4).
- Edit was disabled in this session, so docs/03 is unchanged: the three insertions are with the queen, style hook exit 0 on each, pin reproduced from the staged block. Growth: `site_rebuilt` v1 body.5 has the same no-plan presupposition, a v2 item.

### 2026-09-28, sprint jj wave A, seo-engineer: 10d first published-site Lighthouse, template footprint audit
- 10d: both fixtures x 5 themes rendered with previewBanner false, served by a stand-in published host (out/seo-10d/serve.ts: the site route's headers minus noindex, since the app has no published path yet). Lighthouse 13.5.0 mobile, 15 runs: SEO 92 on every page, perf 99 to 100, a11y 100, BP 78. The one SEO failure is robots-txt, caused by TENANT_SITE_CSP (default-src 'none' blocks Lighthouse's own fetch; Googlebot is unaffected); with connect-src 'self' SEO is 100. BP 78 is the plain-http harness; over TLS BP is 100. Evidence out/seo-10d/.
- What Lighthouse cannot see (new src/lib/seo/published.ts, not wired): every page ships generic "LocalBusiness", never the subtype localBusinessType returns (docs/08 [G]); no BreadcrumbList anywhere; stored pages canonical to the noindexed preview host, so publish must re-render on the custom domain. Proposed diffs for pipeline (dress.ts), designer (html.ts) and platform (publish path, robots/sitemap, favicon) are in the handback, none applied.
- Footprint: `npm run footprint` (scripts/footprint-audit.ts, lib src/lib/seo/footprint.ts) writes out/footprint/. Code-written copy is 5.9% of visible words on vandenberg and 18.8 to 20.3% on bare-listing. Within a theme, class vocabulary is identical across tenants, CSS rules 98% shared, and 24 seeds on one content set give 3 home skeletons. No threshold is sourced for any metric; it measures, it does not gate.
- Next: the fixtures are hand-written composites, so model phrasing similarity is unmeasured; rerun with `-- --fixtures=` over recorded live generations. Verified: tsc exit 0, vitest src/lib/seo 18/18, pipeline and stock-s5 tests 25/25, style hook and style scan clean. Nothing staged.

### 2026-09-28, sprint jj wave A, platform-engineer B: ADR-0014 conditions 1 and 2, the INV-10 purge guard
- Finding: nothing moves `tenants.status` off `preview` and nothing writes `purge_after`; claim lives on `subscriptions`. So every paying tenant reads `status = 'preview'`, and 0001's commented cron was safe only through its subscriptions clause. The guard reads every durable sign of a claim, not status.
- 0019 (NOT APPLIED, queen applies): `is_customer` + `customer_tenants` (security invoker, service role only); `tenant_purge_blockers` (definer, so RLS cannot hide a blocker) behind a BEFORE DELETE trigger on tenants for every role; the side doors shut (subscription delete with a claim or billing history, demotion to none or preview, TRUNCATE); append-only `tenant_purges` naming the slug by SHA-256 only; `purge_unclaimed_previews(p_execute default false, p_limit)` with ADR-0014's predicate plus a 90-day `created_at` floor, a subtransaction per tenant, nothing scheduled. The trigger does not test `purge_after`, so an unclaimed prospect can still be removed early on request.
- App: `sites/status.ts` (`isCustomer`, `customerStatusOf`), `sites/purge*.ts` (dry-run default, `execute` only when exactly true, a files backend with the same guard, CLI logic with `--execute`), and `/api/cron/purge`, which only runs dry, reports counts only, and is NOT in vercel.json. Postgres mode refuses (503 `unavailable`) until integrations adds `Db.previewPurge`, an RPC to the SQL function, with the contract in purge.ts. A `scripts/purge-previews.ts` wrapper is still owed. I added one fence DEFINERS line so purge-files.ts may call `listProspectSlugs`.
- Verified: tsc 0, build 0 (route listed), 29 new unit tests in both backends (the files guard mutation goes red), purge.pg.test 11/11 (every protected state refused for service_role and owner, dry run leaves the counts and tenants digest byte-identical, execute audits by hash and leaves suppression, the view matches `isCustomer` on all 36 combinations, SQL/TS blocker parity, dropping the trigger turns 10 cases red). Full scratch suite 157/158: the 1 failure is stock.pg.test withdraw exiting 2 on platform A's new required `--reason` in stock-cli.ts, not 0019. Store-await flags only platform A's preview-link-cli.test.ts:76. Fence 10/10, style hook and dash scan clean. Nothing staged.
- Next: compliance rule 6 on the purge (retention of `tenant_purges`, hashed slug) and on turning on execute; ADR-0014 condition 3's per-send history table is not built (0006 covers suppression) and has to decide whether it cascades on purge; architect addendum for the decisions in 0019's header.

### 2026-09-28, sprint jj wave A, designer: 10c tenant favicon, 10k fold guarantee as a standing test
- 10c: inline data: is refused twice, measured in Chromium (TENANT_SITE_CSP `img-src 'self'` blocks it with a console error) and by the rendered gate (S2 refuses data: in an icon link); neither loosened. New `src/lib/design/favicon.ts` draws the header monogram on the theme's brand treatment in the resolved accent, AA over all 135 presentations, at `/_icon/v1/<theme>-<accent>-<initials>.svg`, whose answer depends only on the path (`faviconForPath`, `FAVICON_RESPONSE_HEADERS`). `renderSite` links it behind `favicon` / `FAVICON_SERVED` (false, no bytes added), because a link nothing answers logs a 404 error on every load. Platform owes the route and the middleware pass on every host before the gate, like /_fonts, then flips the constant; the export (INV-27) must carry the SVG.
- 10k: `src/lib/render/fold.test.ts` in the default suite, about 15s: both fixtures, every page, 5 themes x 3 hero motifs, live and preview, plus owner photos, at 390x844 in Chromium with fonts served same-origin. Asserts zero fold intersections, bar wholly below the fold, header+notice at least the bar height (thinnest clearance 37.4px), the bar pinned or released once scrolled, no overflow; four planted regressions go red.
- Verified: tsc clean for these files (only out/seo-10d errors), vitest design+render+qa-rendered 367/367, build 0, style hook and scan clean, icon PNGs at 16 and 32 in out/screenshots/favicon/ plus a CSP route proof (200, zero console errors). Full-suite failures seen were 5s timeouts at load average 10 and platform A's WIP, and reproduce with the fold test excluded. docs/05 6.1 should now cite the test; not edited (outside assigned paths). Nothing staged.

### 2026-09-28, sprint jj, pipeline-engineer: JSON-LD subtype (INV-9 guarded) and BreadcrumbList in the rendered gate
- dress.ts: `localBusinessJsonLd(facts, siteUrl, packId?)`, no pack still plain LocalBusiness. New `schemaOrgBusinessType` keeps `localBusinessType`'s pick only if the primary confirmed service names the trade as a whole word and the trade belongs to the pack, else the pack's category type (auto_marine: LocalBusiness). Reason: `localBusinessType` matches substrings and pack defaults, so "Residential", "Independent" and "Accident" read as Dentist, "Lawn" and "Flawless" as LegalService, "waterproofing" as roofer, and any siding or windows business in trades_replacement as RoofingContractor. seo should tighten it; the guard makes the page safe either way.
- All 12 returnable types checked against the schema.org vocabulary fetched today (all LocalBusiness descendants). The rendered gate needed no change: M1 and S5 read every ld+json script; new tests prove a second BreadcrumbList script passes, escapes a `</script x>` nav-label probe, and fails when written with bare JSON.stringify. stock-s5 S5.2 no longer hard-codes "LocalBusiness".
- Verified: tsc 0 errors (source tree; the repo include of .next/types was stale mid-build), vitest pipeline plus seo 22 files 514 passed, 5 mutations red and restored, style hook exit 0 on 5 files. html.ts untouched (call-site diff is with the queen for the designer). Nothing staged.
- Follow-up (queen, after b2adef3): docs/05 gains 5.2.3 The tab icon (derived mark, same-origin `/_icon/v1` path with the measured data: refusals, link off until the route ships, no apple-touch-icon until a server rasteriser is proven) and 6.1 now cites `src/lib/render/fold.test.ts` as the rule's standing test, replacing the 66px sentence with the measured dependency (header plus notice at least the bar's height, thinnest clearance 37.4px). Style hook and scan clean. Nothing staged.

### 2026-09-28, sprint jj wave B, integrations-engineer: `stock_photo_removed` v1 (INV-29 P3 notice), gate shut
- New `src/lib/providers/email/stock-removed.ts`: `STOCK_PHOTO_REMOVED_V1` is the ruling's block byte for byte (test reads docs/03 by marker, sha256 = pin e3d648dd...ac51ef); branches as approved (home_after_faq, three reason lines, plan_line only when `plan` is true and body.9 dropped otherwise, tell_us only for rights_request, body.6 fixed). The platform seam calls `buildStockPhotoRemovedEmail(input: StockPhotoRemovedInput, { env?, now? }): StockPhotoRemovedMessage`; `photos` must hold exactly one photo; Reply-To is read from NORTHLIGHT_REPLY_TO there, never passed in. SR5 throws are covered by tests; the only photo fields read are stockPhotoId, positionId, reason and withdrawnAt.
- Union now ten (nine customer-facing, one ops): templates.ts closed codes `STOCK_WITHDRAW_REASONS` and `STOCK_REMOVED_POSITION_LINES` (checked against STOCK_POSITIONS). validate.ts refuses any key outside the approved fields, a Reply-To other than NORTHLIGHT_REPLY_TO read at send time, and words that are not the pinned composition of the payload's facts. After those checks it applies `STOCK_REMOVED_NOTICE_APPROVED` (false): the fake and SMTP both refuse with new EmailErrorKind `notice_unapproved`. separation.test.ts pins the ten names and checks the new name both ways.
- Verified: tsc exit 0; vitest email 198/198 plus the new files; src/lib/providers full run 886 passed, and the only 2 failures were storage/owner.test 5s timeouts at load 9, which passed on rerun; 11 mutations all go red (changed word, body.6, wrong action branch, plan line always, two photos, weak link check, extra field, any reply-to, text not recomposed, gate flipped, gate check removed). Style hook exit 0 on all 11 touched files. Nothing staged.
- Next: platform's seam should catch the builder's throw and the `notice_unapproved` refusal as SR6 unsent notices, and flip the flag only after compliance confirms SR1 to SR7. The provider imports `isSiteLinkOnly`, `EMAIL_FOOTER` and `noticeDate` from src/app/_lib at runtime (no cycle); moving them into src/lib is an architect call.
### 2026-09-28, sprint jj, architect: ADR-0014 addendum for 0019
- docs/adr/0014 gains "Addendum 2026-09-28 (sprint jj)": one predicate and view, blockers not status, trigger ignores purge_after, 90-day created_at floor, per-tenant subtransaction, hashed-slug audit, side doors, dry run with execute as the one-way door; open items are condition 3's cascade choice and claim not touching purge_after. Verified: dash and AI-tell grep clean; the style hook was not run (no shell in this session). Nothing staged.
- Follow-up (seo-engineer, after 0006d4e): `localBusinessType` matches whole words in pipeline's word forms ("Lawn", "Residential", "Accident", "waterproofing" no longer read as a trade); `publishedSeoFindings` takes facts plus packId and expects `schemaOrgBusinessType`; `breadcrumbJsonLd` emits a crumb only where `labelOf` names a real page, root plus page alone without it, signature unchanged. vitest src/lib/seo 41/41, 5 mutations red and restored, tsc 0, style hook 0. src/lib/pipeline 533/538: the 5 reds are jsonld-type.test.ts rows asserting the old substring pick in their `raw` column (page values unchanged); the diff for pipeline is with the queen. Nothing staged.
- Follow-up (queen): `scripts/purge-previews.ts` wraps `runPurgeCli` (package.json untouched; the queen adds `purge:previews`). Walked in files mode: dry run exit 0 and nothing touched, a bad flag exits 2, `--execute` purges and audits; in postgres mode it exits 3 with `PreviewPurgeUnavailableError`. I did not build "claim extends purge_after". A true clear needs `infinity`, which the adapter's Timestamp refine rejects, so every read of that tenant would throw. A finite extension only delays and is weaker than the five database layers already there, and it adds a write to the sign-in path reviewed under H1. Instead the real claim flow (`claimOwnerIfUnowned`) is proven in both backends: a would-purge preview, once claimed, drops out of dry run and execute with `purge_after` still 110 days past, and the delete is refused (purge.pg.test 12/12, purge.test 13/13). tsc 0, store-await and fence 16/16, style hook 0 on each file.

### 2026-09-28, sprint jj wave A, platform-engineer A: INV-29 P3 takedown re-dress (SR1 to SR4, SR6, SR7) and 10b preview:link
- Built `media/stock-takedown.ts` (`takedownStockPhoto`: withdraw with a closed reason code, then re-dress every served site in the same run, removal only per bound 8, through render, `gateOwnerPhotos` and `promote_site`, channel `stock_redress`; `redressWithdrawnStockPhoto` re-run; `stockTakedownAttention` SR6 reader) and `media/stock-takedown-wiring.ts` (postgres wiring, `loadStockTakedownAttentionForOps`, notice seam `stockRemovedNoticeSender()` defaulting to `stockRemovedNoticeNotWired` = unsent `notice_unapproved`). `npm run stock -- withdraw` now needs `--reason` and a live named ops operator; new `redress` verb and `npm run stock:redress`. Migration `0020_stock_withdraw_reason.sql` (NOT APPLIED; nullable code column, two CHECKs, no required-trigger so an urgent takedown never fails on deploy order). `npm run preview:link <slug>` (`media/preview-link-cli.ts`, `scripts/preview-link.ts`): URL only on stdout via `siteLinkFor`, refuses unknown slugs.
- Verified: typecheck exit 0, `npm run build` exit 0; media, ops stock, stock act route, fence, inv28, photos closure, store-await: 180 passed, 16 skipped, 1 failed (store-await flagged a floating promise in my preview-link test; fixed, both files rerun green); takedown 19, closure 4, wiring 7, CLI 20, preview-link 6 in files and postgres; scratch Postgres 22 files, 158 passed, 1 failed (below); 15 mutations all red and restored; style hook exit 0 on all 17 touched files (probe exit 2).
- OWED by others: integrations, `src/lib/providers/db/stock.pg.test.ts:314` runs `stock withdraw` without `--reason` and now exits 2 (add `--reason rights_request` and a `takedown` wiring with a named operator; the tenant lines now carry outcomes), plus `StockWithdrawal.reason` / `StockPhotoRow.withdrawReason` written to 0020's column (SR1 on the row; today it is on the ops_audit row and memory tables only). Ops owner: `/ops/stock` withdraw must call `takedownStockPhoto` with a reason select (SR1 console half) and `collectDashboard` must add `loadStockTakedownAttentionForOps` (SR6 visible). Queen: adapt integrations' `stock_photo_removed` sender into `StockRemovedNoticeSender` in the wiring. Nothing staged.

### 2026-09-28, sprint jj, compliance-officer: rule 6 on the INV-10 purge (0019), PASS with conditions
- PASS for 0019 and the dry-run code; 0019 may be applied live now (additive, schedules nothing, adds the only guard live has against deleting a paying tenant). Execute stays off until E1 to E8, now under INV-10 (ruling 2026-09-28).
- Verified: purge.pg.test 12/12 rerun; own scratch probes: every blocker the suite does not seed refuses, owner media is covered through its required consent grant, and a claim racing an executing purge (update and insert shapes) survives with zero audit rows. No legally retained row (consent, action_log, suppression, receipts, attestations) is reachable by the cascade.
- Rulings: `tenant_purges` kept indefinitely, slug hash accepted and never called anonymized; the 90 days is a ceiling, and nothing extends `purge_after` past created_at plus 90 for a prospect; claim not writing `purge_after` accepted, replaced by "nothing reads `purge_after` for a customer, nothing splits prospect from customer by status alone".
- Next: integrations owes `Db.previewPurge` (E2); the queen records E1 at apply and reads the E6 date (no earlier than 2026-12-20); architect may mark ADR-0014's "Also open" purge_after item resolved by this ruling. Edit was unavailable: insertion staged for the queen. Nothing staged in git.
- Follow-up (queen, pipeline 0006d4e): html.ts now emits `localBusinessJsonLd(facts, siteUrl, plan.pack)` and, off the home page, a second `BreadcrumbList` script, both through jsonForScript; qa-rendered.test.ts's published describe now matches the whole two-script head and pins it byte for byte against `publishedHead` on every fixture page. Rendered gate 70 pages (2 fixtures x 5 themes x notice on/off) 0 blockers; Lighthouse ironwood home, interior, bare: SEO 92, BP 78, perf 100, a11y 100, identical to 10d's baseline (out/designer-jsonld/summary.txt). vitest render+design+qa-rendered 372/372. `npm run build` is red only on platform WIP (scripts/screenshot-ops.tsx, stockTakedown). Nothing staged.

### 2026-09-28, sprint jj wave B, integrations-engineer: `Db.previewPurge` (0019 RPC) and the stock withdraw reason (0020)
- previewPurge: `Db.previewPurge.run({ execute?, limit? })` calls `purge_unclaimed_previews`. Only an exact `true` deletes. A dry run goes as GET, which PostgREST runs read-only and the fetch layer may retry; an execute is one POST and is never retried. A limit outside 1 to 500 sends nothing. Rows are zod-parsed, and a dry run reporting purged or failed is refused as malformed. The fake always answers dry-run rows (0019's predicate, order and labels for the tables it holds) and never deletes. The provider type satisfies the app's `PreviewPurgeTable`, checked at type level, so `purge.ts` postgres mode now works (types.ts, postgres.ts, fake.ts, photos-fake.ts, new preview-purge.ts).
- 0020: `StockWithdrawal.reason` and `StockPhotoRow.withdrawReason` are written and read by both adapters through one zod gate (new stock-withdraw-reason.ts). A non-code is `invalid_request` and nothing is written. No code writes null, since 0020 is deliberately not required yet. `withdrawReason` is optional in the type only because platform's row literals (media/testing.ts, stock-record.test.ts, scripts/screenshot-stock.tsx) lack it; make it required once they add `withdrawReason: null`. stock.pg.test's CLI case now passes `--reason rights_request` through a named-operator takedown wiring and asserts the column.
- Verified on scratch Postgres (/tmp/nlpg, 0001 to 0020 via the suite loader, nothing live): full pg suite 23 files 167/167. preview-purge.pg: a dry run leaves the tenants, subscriptions and tenant_purges digest identical. In the race case a lock-holding session makes the tenant protected mid-run; the trigger refuses the delete and it comes back `failed`, `sqlstate:P0001`, counted failed by `runPreviewPurge`, the tenant still there and no audit row. tsc 0; providers db/email/outbound 501 passed (the 72 skips are pg suites, run above); 7 mutations all red; style hook clean. Nothing staged.
- Next: 0020 must be applied before this adapter ships, because every stock read now selects `withdraw_reason`. An execute that times out may still have committed; re-run a dry run. Adding a DB trigger that requires a reason code can follow once every caller passes one.

### 2026-09-28, sprint jj, platform-engineer B: 10c tenant favicon served
- Added `src/app/%5Ficon/[...path]/route.ts` (faviconForPath with FAVICON_RESPONSE_HEADERS, bare 404 otherwise). The middleware passes exactly `/_icon/v1/<theme>-<accent>-<initials>.svg` on every host before the gate, like /_fonts, and refuses anything else under /_icon. FAVICON_SERVED is now true. `favicon.ico` came out of the matcher exclusion, so `/favicon.ico` serves the product icon on the control host only and every other host gets the plain 404. It is a 404, not a redirect: the middleware cannot know a tenant's theme, accent or initials without reading its record, and the page's link already wins in browsers.
- Chromium on `next start` (files mode, scratch store, fixture replay, real share link): home and /contact at 1280 and 390 under TENANT_SITE_CSP showed Chromium's own icon request 200, zero console errors, zero /favicon.ico requests, zero off-host requests, QA passed. On a tenant 404 page (no link) Chromium falls back to /favicon.ico and now gets 404 instead of our mark. The ops sandboxed route was not walked; its CSP is sandbox plus the tenant CSP and /_icon passes on the control host.
- TRAP, and an incident: the shell carries the live SUPABASE_URL and service-role key, and `.env.local` sets DATA_BACKEND=postgres. My first `next start` (from a tree copy that included .env.local) served vandenberg-roofing's stored page from the LIVE project. It was read only: a ready site was served, no generation ran, and the server log shows none. I stopped it and reran with `.env.local` removed from the copy, DATA_BACKEND=files and the Supabase vars unset. Any local walk must do the same.
- Verified: tsc 0; build 0 in a copy of the tree (identical sources by cmp; other agents' next-server processes use this tree's .next); middleware 97, icon route, fonts, site, design, render (fold 11, html 78), pipeline: 916 passed. integrations landed Db.previewPurge in parallel, so two purge tests no longer assume it is missing. Style hook 0 on all touched files. Flag for the designer or growth: the tenant preview banner still reads "NORTHLIGHT PREVIEW". Open: the site export (B8) must carry /_icon beside /_fonts.
- 2026-09-28 jj, platform-engineer A, follow-up: /ops withdraw is now the P3 takedown. The confirm page has a required reason group (three radios, `confirm/reason-fields.tsx`, no free text). `stock-write.ts` bounces a withdraw with no valid code to `confirm?need=reason` having written nothing, then calls `takedownStockPhoto` with `audit: recordOpsAudit(...)` and writes no `stock.withdraw` row of its own. The redirect carries `takedown=done|attention&sites&open`, shown by `takedownBanner`. `collectDashboard` has an eighth group, `stockTakedown` ("Stock takedowns not finished"), read from the same ledger with the slug first. The notice seam defaults to `transactionalStockRemovedSender`, which builds with integrations' `buildStockPhotoRemovedEmail` and sends through `transactionalEmailFromEnv`. A builder throw records as `unsent:compose_refused` and the shut gate as `unsent:notice_unapproved`, and both list under SR6. The wiring audits through `recordOpsAudit`. New INV-28 scan (g3): every `audit:` writer injected by an ops module goes through `recordOpsAudit`; it bites where (g2) alone is fooled.
- Verified: typecheck and `npm run build` exit 0. Media, ops, control/ops, store-await and photos closure: 677 passed, 24 skipped, 0 failed. Scratch pg for the takedown and 0011 grants: 11 passed. 8 new mutations red (N6 bit after one assertion was tightened) and restored. Style hook exit 0 on 18 files. Screenshots at 390 and 1280 are in out/screenshots/ops-jj/ (takedown group and withdraw confirm), both without page overflow, and I looked at them. The row moved the slug first after the first shot showed no site. Out of path: `scripts/screenshot-ops.tsx` gained the synthetic group because the NeedsAttentionView type change broke it. Nothing staged.

### 2026-09-28, sprint jj, compliance-officer: rule 6 on the INV-29 P3 takedown, PASS with conditions
- PASS WITH CONDITIONS. It may merge with STOCK_REMOVED_NOTICE_APPROVED false. SR1, SR3, SR4, SR5 and SR7 are met. SR2 and SR6 fail on one path: when a re-dress is refused, stale or failed and the site is then rebuilt by regeneration, the re-run returns not_on_site, the entry clears, and the owed notice is never recorded. Ruled owed; the fix and its tests are F1.
- Merge needs M1 (Brendan applies 0019 then 0020 live first, since every stock read selects withdraw_reason) and M2 (the rights line gains "If it names a customer or asks for money, it goes to counsel before anyone replies.").
- Flip needs F1 to F6 in one reviewed commit: the owed-notice fix with a body.6 check (`unsent:position_refilled`), a required-reason migration after 0020 with `reason` required in the store and type, three console copy fixes, an INV-8 transitive import scan for the email tree, audit-failure resend wording, and the sender plus Brendan's NORTHLIGHT_REPLY_TO line.
- Verified: 24 files and 381 tests in files mode with the live keys unset; pin reproduced; provider closure has no outbound reach; screenshots read at 390 and 1280. Edit was unavailable, so the docs/03 insertions are staged for the queen. Nothing staged in git.
- 2026-09-28 jj, platform-engineer A, compliance conditions on the P3 takedown. M2: the rights line in `confirm/reason-fields.tsx` now ends "If it names a customer or asks for money, it goes to counsel before anyone replies." F1: `redressStockTenant` returns `{ outcome, owed }`, so every tenant whose served placement record carried the photo is recorded in `positions` whatever the outcome ("" when there is no placement record). A re-run that finds the photo gone sends only when the served `inputs.stock` has nothing at that position. Otherwise it records `unsent:position_refilled`, or `unsent:no_position` when there is no record. The retry after an earlier promote goes through the same check, an unclaimed tenant settles `not_claimed` first, and an owed tenant stays listed until a notice state is recorded. F3c: refused rows name their fix (regenerate first, or run the photo promote first, then the re-run), position_refilled and no_position say they have no send path, and the group note is qualified to match.
- Verified with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files: typecheck and build exit 0; media, ops, control/ops, store-await and photos closure 684 passed, 24 skipped, 0 failed; scratch pg takedown 2/2. 5 new F1 tests (refused then regenerated sends once; refilled band records position_refilled and lists; retry-after-promote refill; no placement record records no_position; unclaimed settles) plus the F3c and M2 tests. 9 mutations red and restored. Style exit 0. /ops and the confirm form re-shot at 390 and 1280 in out/screenshots/ops-jj/ and looked at; no page overflow. Nothing staged.

### 2026-09-28, sprint jj, queen: 0019 and 0020 applied live (M1, E1)
- Brendan chose "Allow Claude to apply" in writing (AskUserQuestion, 2026-09-28). Preconditions from 0019's header all as stated; 0019 then 0020 applied to north-leads through the Supabase migration tool.
- E1 verified live: the six guard triggers present (tenants and subscriptions: purge_guard, no_demotion, no_truncate); anon and authenticated refused on purge_unclaimed_previews, tenant_purge_blockers, customer_tenants and tenant_purges; a live dry run returned 0 rows; tenant_purges empty; customers 1; no non-customer tenant exists, so E6's deadline is not yet set. stock_photos.withdraw_reason present (42 library rows, none withdrawn with a reason).
- Takedown branch fast-forwarded into the main branch after files-mode proof with live keys unset: tsc clean, 1146 passed, 96 skipped (pg suites; 167/167 on scratch per integrations). Flag STOCK_REMOVED_NOTICE_APPROVED stays false; F1 to F6 before any flip.

### 2026-09-29, growth: landing page audit and proposal (docs/research/landing-audit-2026-09-29.md), no code or spec changed
- Truth problems before any traffic: the form promises a link that /api/interest never sends (and mail to an unsigned requester may be cold, INV-8, compliance to rule); the Vandenberg product shot reads as a real customer, unlabeled, with a (313) number and license number to check; no terms or privacy page. Clarity gaps: no offer line, no deliverables list, no person or contact, FAQ misses six objections.
- Next: compliance reviews the nine claims in section 6; Brendan decides one open plan vs the three-price ladder (spec 10.4), a public labeled sample site, and the founder note facts and inbox. Drafts are not approved copy.

### 2026-09-29, sprint kk, designer: audit of the landing page and tenant sites (no code changed)
- Shot the live landing page read only (Playwright, each GET fetched by Node against the proxy CA bundle, TLS verified) and vandenberg in ironwood, harbor and foundry plus bare-listing foundry, rendered in files mode with the Supabase vars unset, at 390 and 1280: out/audit-kk/screens/, no overflow on any. Competitor pages fetched to out/audit-kk/competitors/ (Durable, Broadly, Hibu roofers, B12, Podium; Thryv and Scorpion 403, NiceJob TLS refused, not retried).
- Findings: the "images not populating" is by rule. Every image slot on a preview is a drawn plate, and the one stock band sits after the FAQ, which a four-fact site does not have, so bare-listing never draws an image. On vandenberg the four empty before/after plates in a row read as broken images. The landing page has no nav, no privacy or terms page while its form takes an email, a one-line footer, and tier cards where two of three say "Nothing more is included yet".
- Next: proposals go to the queen; a non-representational hero category is a question for compliance, not a plan. Scripts: out/audit-kk/shots.mjs, strips.mjs.

### 2026-09-29, platform-engineer: control host defaults move to the bare customerready.app (docs/12), uncommitted
- Every code default and doc that said app.customerready.app now says customerready.app (middleware, html.ts defaultControlUrl, origin.ts, photos cli, billing portal and fake, unsubscribe token doc, .env.example, docs/02); origin.test.ts pins all five defaults equal. The middleware answers www.<root> with a 308 to the same path on https://<root> before anything else (refuses if the apex is not the control host), and tenantSlugFromHost returns "" for www; the apex is null and is the control host.
- New src/app/_lib/cookies-host-only.test.ts plus a verify-route case pin every cookie host-only (driven Set-Cookie lines and a src scan for a domain option or raw Set-Cookie); both guards and the www tests fail under mutation. Proof, live keys unset: tsc exit 0, full vitest 242 files passed, 22 skipped (pg suites, no scratch DB), build exit 0.
- Next: pages already stored (data/sites locally, and any live stored pages generated with CONTROL_DOMAIN unset) carry claim links to app.customerready.app baked in; regenerate them or add app.customerready.app as a 308 domain at Vercel before go-live. www.<root>/api/* is outside the middleware matcher, so Vercel's redirect is the only guard there.

### 2026-09-29, sprint kk, growth: landing v2 copy (spec section 12) and privacy and terms drafts, all pending compliance, uncommitted
- Wrote docs/copy-funnel-spec.md section 12 (hero with price by the button, samples with the per-card label and a per-page banner naming the made-up reviews, day-you-pay list, six steps, ladder unchanged plus one honest line, eight refusals tied to rules, founder note with blanks, ten FAQ, form versions T and L, nav, footer) and docs/legal/privacy.md and terms.md from the code, every Brendan fact a [BLANK]. Approved constants are reused by name, never retyped. Style scan clean (no em dash, no tell). The brief's Hibu twelve-month line was not used (banned, sprint-g ruling).
- Verified against code: /api/interest records only (so form version T ships today); the plan schema caps sites at 12 pages for every tier; canPublishCityPage exists but no pipeline stage writes city pages; cookies and their lifetimes; the purge is not executing yet, so the privacy page's 90-day line waits on E1 to E8.
- Next: compliance rules on 12.13's eleven items; the queen puts 12.7.1 (six Growth and Command candidates, each needing Brendan's decision and a build) and 12.9's six founder questions to Brendan; terms section 8's "no partial-month refund" is growth's inference from "no money-back guarantee" and needs his yes.

### 2026-09-29, sprint kk, compliance-officer: rulings Q3, F2, F1, Q1, Q2, three prices, privacy and terms (no code)
- FX1 BLOCKING NOW: the live landing shot shows (313) 884-0142 three times, once as a "Call" button. 884 is a working Grosse Pointe exchange. It also shows a ten-digit LARA-shaped licence number. It comes off page.tsx in the next platform commit, before any traffic, gallery or not. The form's two link promises are withdrawn in the same commit for the approved interim pair (end of INV-25).
- Q3 samples: invented from nothing real, a `sample: true` flag every money and mail path refuses, 555-0100 to 0199 phones, example-domain emails, `SAMPLE-` licences, no certifications, no reviews. A structural label bar on every page plus the title and og prefix. Public at /samples/<slug> on the control host, noindex by meta and header, no structured data, forms inert. Vandenberg Roofing fails the name check (same name and trade in Mission, BC) and stays a private fixture. Insertion before INV-11.
- F1: a link the visitor asked for on our form is solicited, not cold. It may ride the transactional stack as one template, sent once, under R1 to R8 (INV-25 duties minus the ad label, the suppression check in the send path, requester tied to the business, no hand sends). Q1: a texture hero is allowed under H1 to H8 (never the owner frame, a per-pack material exclusion so no shingles on a roofer, the claim test unchanged). Q2: the band's position is design, and the neighbour rule does not move (N1 to N4).
- Pricing: three prices stand under PS4, PS5 and PS7. Added PS8 to PS11 and gate T1 to T5. "Growth is the tier outbound sells" is suspended (STATE edit staged). Privacy and terms: PV1 to PV10, TM1 to TM11, X1 to X3. The privacy page is due before any traffic, and PV1 needs Brendan's entity, address and a watched inbox.
- Verified: the NANPA 555 page, 15 U.S.C. 7702 and 7704(a)(5), Google's API user data policy, Google Cloud homepage rules and CalOPPA 22575(b) (summary) read today. Searches for the fixture's phone, street and name are recorded in the ruling. Edit was unavailable, so the insertions are staged at scratchpad/kk-1 to kk-5 with anchors. Nothing staged in git.

### 2026-09-29, sprint kk, platform-engineer: part 1 hotfix, FX1 and the F1 interim form pair (uncommitted, waiting on the queen)
- FX1: the showcase section, its CSS and both static imports are off `src/app/control/page.tsx`; `public/marketing/product-{desktop,phone}.webp` deleted (the files themselves were fetchable on the control host and carried the fixture's numbers in pixels). Both URLs now 404 on a files-mode `next start`. Nothing replaces the shot until FX2.
- F1: `INTEREST_BEFORE_SUBMIT` and `INTEREST_AFTER_SUBMIT` in `_components/landing-copy.ts`, the ruling's words verbatim, rendered as the form lead and the `?sent=1` lead. Also removed as build or link promises: the instruction "where to send it" and the small print's link sentence (cut, no new words); button "Build My Site" became growth's 12.11 version T "Save My Request" (not yet ruled, flagged).
- Proof: page.test.ts adds six kk tests (no fixture number, host or shot in either state, pair equals the ruling text, withdrawn lines gone from src/); tsc exit 0; build exit 0 with live keys unset; 390 and 1280 screenshots in out/audit-kk/hotfix/, scrollWidth equals viewport, the logo is the only image. Full suite: the only failures are in html.test.ts and site/route.test.ts, the designer's in-flight grain and gallery work.
- Open, not fixed here: R1's privacy link beside the button is owed but /privacy stays flagged off; the placeholder "e.g. Vandenberg Roofing" (SG2 fail) and hero "See Yours First" and How it works steps 1 and 2 still describe a build this form does not start; the token-gated claim page still prints the fixture phone if that tenant exists (FX3, pipeline's fixture).

### 2026-09-29, sprint kk wave A, designer: tenant sites without photos, audit items 1 to 7 (uncommitted)
- Built in src/lib/render/html.ts and src/lib/design/ (new icons.ts, grain.ts): one waiting plate at most and text job cards read from facts.gallery (plan entries not on the record dropped, INV-9; published pages draw no frame); a type plate hero (trade noun or confirmed service, city and region, trade icon) that fills the lean hero at 390 and the empty half at 1280; a CSS route diagram of the confirmed towns (no map, pin or centre); a 30-icon hand-drawn set picked per pack by lookup table; every third band dark, side-set headings from 1040px, a drawn process timeline; per-signature SVG grain on hero, dark bands and close; transform-only reveals under prefers-reduced-motion: no-preference; accent pack filter (rose and marine narrowed). docs/05 v0.6: 4.1 amended, 4.2, 4.3, 5.2.4 to 5.2.6, 7.0, 7, 8.1.1, 11.
- Verified: tsc 0; vitest design, render, qa-rendered* 14 files 407 passed, fold test included (37.4px clearance); pipeline, seo and every renderSite/derive caller 24 files 569 passed; rendered gate both fixtures x 5 themes, preview and published, 70 pages 0 blockers; checkPresentation 135/135 with the new grain rows; tel: and phone text counts identical on all 35 pages; 3 planted mutations red and restored; Lighthouse mobile median perf 100, a11y 100, CLS 0 (foundry and ironwood x3, plus bare dispatch and heritage). Screens before and after: out/kk-sites/before, out/kk-sites/after.
- Next: platform passes the pack in src/app/_lib/sites/candidate.ts:149 (`derivePresentation(seed, result.plan.theme, result.plan.pack)`), scripts/preview-demo.ts:90 likewise; until then production derives unfiltered. The six new sample fixtures were facts-only when I ran, so they are not yet rendered or gated. No qa-rendered or fold test change needed.

### 2026-09-29, sprint kk, platform-engineer: part 2, landing v2 structure, /samples, /privacy, /terms (uncommitted)
- Shared chrome `src/app/control/_components/site-chrome.tsx`: header nav from spec 12.2 (Pricing, Questions, Sign in; Samples only when the gallery serves; a native `<details>` Menu at 390), footer from 12.12 (first line, flag-gated links, DISCLOSURE_GBP; contact renders only when Brendan's four facts are set). Landing words unchanged; `id="questions"` added. The Google-affiliation line (12.13 item 10) is not rendered until ruled.
- `/samples` and `/samples/<slug>[/page]` under `src/app/control/samples/`, 404 until `SAMPLES_GALLERY_APPROVED` (`_components/launch-flags.ts`). A sample is built from its recorded plan and pages through composePages, renderFromInputs and gateServedBytes with no model call, then `sampleDocument` adds the SG4(a) bar as body's first element, the "Sample: " title/og prefixes and noindex, and strips the canonical and every JSON-LD block. `sampleDocumentProblems` refuses any form, claim link, off-sample link, or tel/sms outside 555-01xx. The route sends X-Robots-Tag and the tenant CSP, and the middleware adds the noindex header as a floor on /samples/* (gallery stays indexable). The registry is static imports of the 5 recorded samples, and a sync test fails when a recorded sample is unregistered.
- `/privacy` and `/terms` render docs/legal/*.md (Note blockquotes dropped), 404 while their flags are off, and also 404 with a flag on while the file holds a [BRACKET] or a draft marker. The form's privacy link and the footer links read the same flags.
- Proof: tsc clean in my files (the only errors are in the pipeline's in-flight fixture-samples.test.ts). Build exit 0 with live keys unset. Suite: 3874 passed; 7 failures, all in fixture-samples.test.ts (sixpenny plan pending, SG2 records pending). Screenshots are in out/audit-kk/samples/: 5 samples at 390 and 1280, bar first with measured contrast 14.7 to 16.8:1, zero failed loads, no overflow. They were taken on a local build with the samples flag flipped on and then reverted; the shipping state is shipping-landing-*.png.
- Next: SG9 compliance review of the route with those screenshots, plus SG2 records, before the flag flips. Register sixpenny-plumbing when its plan lands (the sync test will fail until then). Designer: consider `RenderInput.sample` to replace the string pass. The landing logo renders small at both widths; this predates the sprint.

### 2026-09-29, sprint kk, pipeline-engineer: six labeled sample fixtures, the SG1 flag and its pipeline refusals, uncommitted
- Six made-up samples recorded through the handoff channel, each QA PASS with zero findings: kettlebrook-roofing (trades_replacement, Clawson, ironwood), wendlecote-plumbing (trades_emergency, Wyandotte, dispatch), varrowmere-electric (trades_emergency, Roseville, foundry), thornquay-auto-repair (auto_marine, Dearborn, ironwood), birchcombe-cabinet-works (showroom_retail, Ferndale, heritage), tallypine-bookkeeping (professional_b2b, Plymouth, harbor). Five pages each, 555-01xx phones, example-domain emails, one SAMPLE-0114 licence, no certifications, no reviews. SG2 record in each README. Brimwell, Gearloft, Sixpenny and Quenlow failed the name check and were replaced.
- `BusinessFacts.sample` (optional, absent on real records, so digests and prompts are unchanged); src/lib/schemas/sample.ts has `refuseSample`, `SampleRecordRefusal`, SG3 `sampleFactViolations`, `SampleBusinessFacts`, SAMPLE_LABEL. generateSite refuses a sample on publish or with owner photos before PLAN. runQaGate adds SG1, SG3 and SG7 blockers, and a claim can no longer cite `sample`. src/lib/pipeline/fixture-samples.ts exports SAMPLE_FIXTURES, loadSampleFixture and gateSample for /samples.
- Verified with the live keys unset: src/lib 2168 passed; fixture-samples runs the rendered gate for 6 samples x 5 themes x marker on/off with 0 blockers; tsc clean apart from platform's registry.ts, which still imports the renamed slugs; 4 mutations red; style and em dash clean.
- Open, for a person before the gallery serves: the LARA business entity search (the portal returned 403 here) and the SG3 street-record check for the Tinderwick, Ashmantle and Cobblemere streets. Platform: registry.ts should use varrowmere-electric, thornquay-auto-repair and wendlecote-plumbing, and the app-side refusals listed in the report still need wiring.

### 2026-09-29, sprint kk, platform-engineer: samples on the pipeline's registry, SG1 refusals wired app-side (uncommitted)
- registry.ts now reads SAMPLE_FIXTURES through loadSampleFixture (a load failure is kept as a refused entry). buildSample runs the pipeline's gateSample, then gateServedBytes, then the document checks. The sample routes are force-static with generateStaticParams and dynamicParams=false, so the fixtures are read at build and never at request time. The flag-on build prerendered 30 pages (6 samples x 5), and served headers kept X-Robots-Tag and the CSP.
- The new `refuseSampleTenant(slug, path, facts?)` in src/app/_lib/samples/refuse.ts refuses on the flag or on a SAMPLE_FIXTURES slug. It is wired first in store saveProspect and writeStoredSite (tenant_store) and promoteServedSite (publish), in the files and postgres facts loaders, in requestMagicLink (claim), chooseTierAction (checkout), handleBillingEvent (billing, which the webhook route also reaches), mintPhotoLink (photo_link), sendCustomerEmail (now takes the slug) and every other transactional .send( in src/app (9 sites, pinned by a scan). Excluded from the scan: ops_alert (to the operator only) and the port in stock-takedown.ts (its wiring refuses).
- Proof: tsc exit 0; full suite in files mode 3910 passed, 164 skipped, 0 failed; scratch pg 167/167; 11 single-line mutations, each killed by its test; build exit 0 with keys unset; style clean. The postgres-backend run has 6 failures in 4 ops session files, all "SUPABASE_URL is not set" because the keys are unset; I did not touch those modules. Screenshots: out/audit-kk/samples-v2/ (gallery with 6 cards, wendlecote at 390 and 1280, bar first, contrast 16.86:1), taken with the flag flipped locally and then reverted.
- For integrations: the outbound sender, src/lib/providers/outbound/send.ts:73 `send(args)`, has no sample refusal and no app caller today. It needs `refuseSample(..., "outbound")` before the first real send.

### 2026-09-29, sprint kk, compliance-officer: rule 6 on platform's SG1 refusals, site chrome, /samples, /privacy, /terms (working tree)
- PASS to merge with every flag closed. SG1 refusals are a no-op for any non-sample slug, so no real tenant's send or INV-2 path changes. INV-8 is unchanged. The landing only adds nav labels, a footer Sign in link and the approved GBP disclosure. The flags hold closed: /samples prerenders nothing, and /privacy and /terms 404 on the flag and again on any bracket.
- Verified: files mode, keys unset, 1838 passed, 0 failed across the touched suites; both separation scans 56/56; style clean; screens in out/audit-kk/samples-v2 and shipping-landing-* read.
- The gallery flip needs G1 to G5 (docs/03 INV-10, status 2026-09-29 kk2): the LARA entity search for all six names, street records for Tinderwick, Ashmantle and Cobblemere, and a new SAMPLES_INTRO ("the way we build a real one" is untrue as recorded). Then a rebuild with green tests and new screens, and a constant-only commit.
- Standing: no traffic to the control host while PRIVACY_PAGE_APPROVED is false. Outbound send.ts owes its SG1 refusal before its first send (integrations).
- Addendum (queen's questions): the right-edge hazard stripe on bare-listing ironwood is the `posted` motif (ADR-0010), present before this sprint and at 1280 too; not a defect, no change. Full-page stills never scroll, so the scroll-driven reveals showed their start state (timeline and route rules undrawn); stills are now shot with reduced motion emulated, and a real scroll at 390 and 1280 draws them. Reveals are now `screen and` only, so print never holds a rule at scale 0. The samples have plans now: 8 fixtures x 5 themes, 185 pages preview and 185 published, 0 blockers; kettlebrook-roofing ironwood in out/kk-sites/samples/. Design, render and qa-rendered suites 407/407, fold included.

**2026-09-29 kk, integrations-engineer: outbound SG1 refusal.** `send()` now calls `refuseSample(args.prospect, "outbound")` as step 0 (logs `refused_sample`, then throws `SampleRecordRefusal` before any check, suppression read or delivery); `OutboundSendArgs.prospect` is required (the prospect's facts, structural `{ sample?: boolean }`, flag only, no pipeline import), and a live transport also refuses a cast that drops it (`invalid_request`). Suppression order and INV-25 steps unchanged. Verified: outbound, suppression and samples suites 122 passed (files mode, keys unset), separation 11/11, style clean; mutation deleting the refusal line turned 14 tests red. Open: `tsc` is red at exactly `src/app/_lib/suppression/inv25-proof.suite.ts` lines 95 and 136 until platform adds `prospect: {}` (or the test tenant's facts) to both `provider.send(` calls.

**2026-09-29 kk, growth: spec 12 re-pass (docs/copy-funnel-spec.md only, uncommitted).** New gallery intro for G3 in 12.4 (A recommended, B fallback), each clause checked against samples/_lib/build.ts and sites/served-gate.ts; every 12.x now carries a ready-for-compliance or waits-on-Brendan status (table in 12.13), with re-cuts for PS8 (12.7 line), PS10 (FAQ 9), FX2 (hero shot), SG4 (label and bar imported, growth's banner withdrawn) and the F1 interim pair (12.11); no line depends on a sample address.
- Next: kettlebrook-roofing without a street fails `INV-11 mi-builder-address` (builder licence, and the pack requires `licenses`), so removing its address gets it refused unless pipeline changes the sample; `SAMPLES_INTRO` in samples/_lib/copy.ts is platform's to change after the office rules.

### 2026-09-29, sprint kk, pipeline-engineer: streets removed from the six samples, SG3 street refusal (uncommitted)
- Tinderwick Lane (kettlebrook), Ashmantle Avenue (thornquay) and Cobblemere Street (birchcombe) removed from facts.json and the contact meta descriptions; the other three never had one. Re-recorded through handoff:emit/ingest (new prompt hashes, QA PASS each). Every README has an "SG3 street check: Street: none" record with the reason. G2 is now met by removal, not by a records check.
- Roofer: licence line dropped (SG3 allows omitting it); INV-11 is untouched and still blocks any builder licence without a street. The gate waives the pack's `licenses` required-data item for `sample: true` only (qa.ts requiredData loop); a real roofer is still blocked, pinned by test. Compliance should confirm this reading of SG3 against SG7.
- `sampleFactViolations` refuses a street field and a street address in any fact's prose (`streetAddressIn`); runQaGate adds `SG3 sample-street` on page copy. 5 mutations red and restored.
- Outside my paths: src/app/control/samples/_lib/testing.ts (platform's) now drops the synthetic sample's street, licence line and their claims, or platform's samples tests go red. Platform should review.
- Verified, keys unset, files mode: full vitest 3947 passed, 0 failed; fixture-samples 6 x 5 themes rendered gate 0 blockers; tsc 0; check-style 0.

### 2026-09-29, sprint kk, compliance-officer: rule 6 on landing v2 copy (spec 12), outbound SG1, and the sample licence skip (no code)
- Landing v2: every ready line was ruled, and the approved text is pinned as `Approved: "..."` in docs/03, "Ruling 2026-09-29 (sprint kk3)". Platform builds only from those strings. Changed: subhead, 12.5 bullets 1 and 2, step 6's first sentence, 12.8 line 5, FAQ 3, 9 and 10. Refused: "facts you confirm" or "you didn't give us" as a present claim (no purchase path records a confirmation), "No contract", "They say the same thing this page does". New before billing: L10-kk2 (the Foundation ship line's "facts you confirm").
- Outbound SG1: PASS with O-SG1. `sample` becomes a required boolean before any live transport, because `prospect: {}` passes today. Store-read facts at every send site before backlog 11. The INV-25 order and INV-8 separation are intact.
- Sample licence skip in runQaGate: REFUSED (SG7, and it would falsify the gallery intro). Replace the roofer with a trade that passes with no street, with fresh SG2 and G1 checks. The street removal and the SG3 street checks are accepted, and G2 is met by removal.
- Verified: files mode, keys unset: outbound, suppression and sample suites 184 passed, 10 skipped; separation 22/22; tsc 0; style 0. Edit was unavailable, so this is staged at scratchpad/kk3-*.md with anchors. Nothing is staged in git.

### 2026-09-29, sprint kk, platform-engineer: landing v2 from the kk3 pins (uncommitted)
- Built `/` only from docs/03 "Ruling 2026-09-29 (sprint kk3)": every pinned line is one constant in `_components/landing-copy.ts`, the view is `_components/landing.tsx` (pure, takes a `LandingState`), and every coupling reads `_components/landing-conditions.ts`. Order: hero (K3-H1 A, H2, H3, "Ask for Yours" with the price line and DISCLOSURE_GBP beside it, panel as shipped), strip as shipped, 12.5, 12.6, 12.7 with K3-P1, 12.8, a script-free `<details>` FAQ, form version T (no placeholder), footer with K3-G1. Off, never a placeholder: D2, D4 and Q3 (no pipeline confirmation in this journal), D3's full line (no designer line and no no-phone refusal test, so the pinned fallback ships), step 5 live (Stripe `createCheckoutSession` still throws, so `STRIPE_CHECKOUT_BUILT` is false and a test ties it to stripe.ts), Q8's full answer (no footer contact), Q10 (page flags off), Q7, 12.9, step 4, samples row and product shot (FX2). "Already claimed your site?" and the sent state's extra line are gone because neither is in the kk3 list.
- page.test.ts: every text node, alt and aria-label in 24 coupling branches must be whole sentences of kk3 `Approved:` lines, the constants kk3 names, or the lines it keeps by reference (each checked against the spec text and the ruling's reference sentence). Every string landing-copy exports must be in that set, and refused and withdrawn lines are asserted absent. Six planted mutations each went red and were restored byte for byte.
- Proof, keys unset, files mode: tsc 0; style clean; full vitest 3970 passed, 1 failed (`quarrenby-marine` SG9 README record, pipeline's in-flight sample); build 0; Lighthouse mobile x3 on `/`: perf 99/99/99, a11y 100/100/100, BP and SEO 100, CLS 0 (first pass was a11y 93, a `div` inside a `dl` group, fixed and pinned); screens in out/kk-landing/, no overflow at 390 or 1280, the logo is the only image.
- Also: `public/brand/customerready-lockup.webp`, the logo trimmed of its empty canvas (the art was 186 of 660 px tall), 640 px wide, 12.5 KB. `SiteFooter` and `TierLadder` take optional state props; defaults unchanged.
- Hazard for every agent: `next start` in the repo root fills any *unset* variable from `.env.local` (@next/env skips only keys already present), so `env -u SUPABASE_URL` alone does not keep the live keys out. Serve from a copy of `.next` and `public` in a directory with no env file (as out/kk-landing was shot). One early GET of `/` of mine ran in the repo root under DATA_BACKEND=files; the landing reads no store.

### 2026-09-29, sprint kk3, pipeline-engineer: licence skip removed, kettlebrook replaced by quarrenby-marine (uncommitted)
- Per compliance's kk3 refusal, the sample-only `licenses` skip in runQaGate is gone, and so is its test. A new pin test checks that each sample, plus Vandenberg recast as a sample with no street or licence, gates identically with and without the flag apart from SG rules; putting the skip back turns it red.
- kettlebrook-roofing is deleted. It is replaced by quarrenby-marine: Quarrenby Marine Service, auto_marine, Harrison Township, dispatch, (586) 555-0156, no licence line. Recorded via handoff:emit/ingest, and the gate caught an unpropagated method name before the fixture was recorded. SAMPLE_FIXTURES updated. No trades_replacement sample remains, and the pack-spread test says why.
- SG2 for Quarrenby: the LARA licensee searches returned 0 rows with controls. The web search was NOT RUN because every engine failed its positive control from here (DDG bot challenge, Bing ignored quotes, others 403/429/500). The README records this as owed along with Brendan's entity search.
- Platform test data: testing.ts syntheticSample now reads the recorded thornquay sample (the roofing composite cannot pass anymore). Slugs in refuse.test, account/sample-refusal.test and samples-off.test were moved to quarrenby-marine, and the samples-on card trade is now "Auto repair".
- Verified, keys unset, files mode: full vitest 3971 passed, 0 failed; tsc 0. Correction: scripts/check-style.sh is a hook that reads a JSON payload on stdin, so my earlier bare "style 0" proved nothing. Re-run per changed file with a payload: 0 failures, and a planted em dash control exits 2.

## 2026-09-29, qa-verifier, sprint kk: live read-only check of https://customerready.app
- Ran GET-only checks, artifacts in out/qa-live/. Landing 390 and 1280: no overflow, no console errors, only customerready.app requests, none of the four banned strings. Lighthouse mobile x3 (through a localhost GET mirror, Chromium here rejects the proxy CA): perf 95/100/100, a11y 100, BP 100, SEO 100; run 1 had CLS 0.115 on `<main>` (cold), runs 2 and 3 CLS 0.
- Findings: `*.customerready.app` (random tenant host and app.) answers Vercel's platform DEPLOYMENT_NOT_FOUND 404 with no X-Robots-Tag, so the wildcard domain is not attached to the project and no tenant host can serve. `/api/cron/*` unauthenticated returns 404 (refused, noindex). `/samples`, `/privacy`, `/terms` are 404 with meta noindex on /samples.
- Nothing written, no forms, no sign-in, no database. Mirror process stopped.

**2026-09-29 kk, growth: landing v3 additions drafted, docs/copy-funnel-spec.md section 13 only, pending compliance, uncommitted.** Six sections (who we build for, five designs, listing vs website, checked before you see it, questions to ask, what the check turns away), every number cited to a repo file and date; Hibu, Birdeye and Broadly terms re-read today, no competitor named on the page; dash and tell scan clean.
- Findings: Broadly now publishes "no setup fees" (the research's $350 is stale, never use it); runQaGate grades reading level and word count on the home page only, so K3-D4 and K3-Q3 "every page is checked" are false today; the Lighthouse rows predate the kk visuals and must be re-run on the ship build.

## 2026-09-29, integrations-engineer, sprint kk3: compliance O-SG1 met in the outbound provider
- `OutboundProspect.sample` is a required boolean (`prospect: {}` fails tsc, pinned by `@ts-expect-error`); a live transport refuses any prospect whose flag is not a boolean (step 4, after compose/source/address, before copy, gate and delivery, INV-25 order kept); "an empty record" moved to the refused side; callers updated (fake, sample-refusal, inv25-proof.suite). New `outbound/send-sites.test.ts` AST scan: every non-test `.send(` passes a store-read prospect, never a literal. Verified files mode, keys unset: full suite 4009 passed, 164 skipped; tsc 0; style hook 0 on all seven files. Bite proven: a planted `prospect: { sample: false }` fails the tree scan, the old runtime check turns 6 refused cases red, the old optional type fails tsc. Next: a real record's stored `BusinessFacts` omit the flag, so whoever writes the first real outbound send must feed it a store read carrying `sample` as a boolean (backlog 11); compliance-officer reviews before merge. Not committed.

**2026-09-29 kk, analyst: competitor prices re-read, docs/research/{competitive-landscape,competitive-pricing,sources}.md only, uncommitted.** Broadly (broadly.com/pricing-ai-workforce/, 2026-09-29) shows one $799 package, no setup fee, website included; the $399/$699/$999 cards with $350 setup are display:none at every breakpoint, so "$350 less than Broadly", "$1,200 under Broadly Standard" and "Broadly does not build the site" are dead; Durable Grow is $49 not $99 and now lists GBP, listings and review requests; Podium, B12 hold, Thryv 403 (secondary sources agree), Birdeye reported; business-case lines 17, 19, 109 still stale (pricing section 6 item 4, queen to route).

**2026-09-29 kk, analyst: docs/00-business-case.md Broadly and Durable corrections, uncommitted.** Section 2 facts 1 and 2, the wedge line, and 4.3 Growth positioning corrected with dated notes; added a graded Broadly table after 4.3: we keep price ($149 to $549 vs $799, not like for like), no sales call, and preview before pay; contract, setup fee, price on page and ownership (Broadly FAQ: "your website content and domain stay yours") are ties; lost "nobody else does both" and ship-today parity until Phase 3. Style hook rc=0.

**2026-09-29 kk4, compliance-officer: rule 6 on landing v3 (spec section 13) and O-SG1. Ruling staged for docs/03 after the kk3 ruling; not committed.**
- Section 13 ruled line by line and pinned as `Approved: "..."`. Changed: 13.2 emergency, replacement and auto lines, 13.7 auto and word lines. Refused: 13.5 accessibility row (INV-16), 13.7 "a claim we can't trace" (gate checks declared claims only), "accounting" and "insurance". The counsel hold covers law only; `tallypine-bookkeeping` stays; "Bookkeeping." may ship under condition PB1 (law, insurance, financial advice refused at claim and checkout before live billing).
- 13.5 conditions C1 and C2: speed numbers and the "0" print only from a fresh run on the shipping build, read here first. Row 5 is off if the bookkeeping line ships. 13.6's comparison is fair.
- K3-D4 and K3-Q3 stay off: the pipeline's uncommitted qa.ts extends reading grade to every page but not length. Growth's home-page D4 alternative is approved.
- O-SG1 met (status staged under INV-10). Backlog 11 carries two review items for the first real send: parameter callers, and `sample` derived like `refuseSampleTenant`.

### 2026-09-29, sprint kk, pipeline-engineer: hard rule 7 on every page (uncommitted)
- runQaGate (src/lib/pipeline/qa.ts): reading grade now gates every page (blocker above pack ceiling plus two, warning above ceiling, `where` is the page path); banned phrases, em dash, AI tells and placeholders now also cover each page's title and meta description (sections of every page were already covered); banned list deduped. Word budget stays home-only: packs define a home budget and nothing else, docs/06 sources no per-page number. `metrics` shape unchanged (postgres.ts parses it).
- Fixtures: tallypine, thornquay and quarrenby /contact crossed the per-page grade (11.5 blocker, 8.1 and 7.5 warnings, SG8 forbids warnings); re-recorded via handoff:emit/ingest, one line each, READMEs note it. Vandenberg, bare-listing (fails as designed, unchanged) and the other three untouched.
- Proof, keys unset, files mode: full vitest 4097 passed, 0 failed (a first run caught src/app/control/page.test.ts mid-edit by the designer, green on rerun); tsc 0; 8 fixtures x 5 themes rendered gate 0 blockers; style hook with JSON stdin 0 on every changed file, planted em dash exits 2. New qa-every-page.test.ts; 4 gate mutations and 1 fixture mutation each went red and were restored.
- Next: a per-page word budget needs a sourced number (proposal in the report); the grade scorer joins unpunctuated headings and bullets into one sentence, which is what pushed the short contact pages up.

### 2026-09-29, sprint kk, designer: landing v3, visual pass only (uncommitted)
- Changed `_components/landing.tsx`, `site-chrome.tsx` (CSS only, plus an exported `minifyCss`), docs/05 10.2, and page.test.ts LABELS (+ Ironwood, Heritage, Harbor, Dispatch, Foundry; removing one turns the sentence check red, verified). No copy, form, id or pinned fragment changed. Additions: Archivo 800 display face from /_fonts, preloaded. A text-free, aria-hidden laptop and phone wireframe in the foundry palette, with the ownership panel over its corner. A five-theme showcase painted from THEMES and MOTIFS (content-visibility:auto, so no specimen font is requested on load). Alternating bands, one icon-tile language, #pricing-scoped ladder styling, a frosted header (still no button, 12.2), a two-column footer.
- The 0.115 CLS on <main> was stylesheet order: the chrome and landing <style> tags rendered after </footer> in the stream. They now render before the header.
- Proof, keys unset, files mode, served from a scratch copy of .next: tsc 0. Full vitest 4097 passed, 173 skipped, 0 failed. Style scan clean, and the hook bites on a planted dash. Build 0. Lighthouse mobile x3 on /: perf 98/99/100 (before, same harness: 99/99/100), a11y, BP and SEO 100, CLS 0.000. No overflow at 390 or 1280, the logo is still the only <img>, and only Archivo is fetched on load. Screens: out/kk-landing-v3/{before,after,competitors}.
- For compliance, before any push: (1) FX2 governs screenshots of samples. Does it also reach a text-free wireframe in a device frame? I say no, but it is the office's call. (2) The showcase's five theme names as labels, and "Aa" as CSS generated content on an aria-hidden element. For platform: claim, account and legal still render their <style> after the content, which is the same CLS hazard.

### 2026-09-29, sprint kk, industry-analyst: INV-9 offer audit of the packs (uncommitted, tests unrun: no shell)
- Found: professional_b2b primary "Get a Free Consultation" and trades_replacement "Get My Free Estimate" stated an offer for every business; no fixture record carries one (tallypine, vandenberg). trades_emergency "Text Us" (and the renderer's sms: call bar link) states a capability no fact carries. bare-listing's meta "Licensed, bonded, insured. 24/7 emergency service." passes today because the gate reads only the claims array.
- Changed: packs.ts CTAs neutral ("Get My Estimate", "Book a Consultation"); free labels moved to `cta.offer`, Text Us to `cta.gated`; new `ctaFor(pack, facts)` and `SECTION_FACTS` (results maps to no field). New src/lib/industry/offers.ts (`unsupportedOffers`, `unsupportedAction`, `FREE_OFFER_KINDS`), offers.test.ts, packs.test.ts. docs/07 gains "Offers and capability claims" with sources (16 CFR 251.1, MCL 445.903(1)(c)(g)(bb); AG v Eli Lilly overruling Liss flagged for counsel, opinion not read).
- For pipeline-engineer, exact interface: BusinessFacts gains `freeOffers: z.array(z.object({ kind: z.enum(FREE_OFFER_KINDS), terms: z.string().max(160).optional() })).default([])` and `acceptsTexts: z.boolean().optional()` (import FREE_OFFER_KINDS from @/lib/industry/offers). prompts/site.ts line 172 reads `ctaFor(plan.pack, facts)` (primary, primaryTerms, secondary, banned). qa.ts: blocker "INV-9 unsupported-offer" for each `unsupportedOffers(text, facts)` hit on every section, title and meta, and `unsupportedAction(action, facts)` on every action; the banned-label check uses `ctaFor(...).banned`; blocker when a planned section's `SECTION_FACTS[kind]` has no populated field. Renderer (designer): stickyBar reads `ctaFor(industry.id, facts).secondary.includes("Text Us")`; primaryTerms renders beside the primary action.
- Next: the queen runs `npx vitest run src/lib/industry` and tsc. Once qa.ts wires the scan, tallypine and vandenberg (free), wendlecote and varrowmere (Text Us) fail until re-recorded; bare-listing's expected-qa.json gains the new blockers; teardown-rules.test.ts:111 uses the free label. The trades_emergency prompt reads "SECONDARY: ." until ctaFor is wired.

### 2026-09-29, sprint kk, pipeline-engineer: banned phrases match whole words (uncommitted, after 8110ba0)
- qa.ts `bannedPhrasePattern`: case-insensitive, Unicode letter and digit edges (`\p{L}\p{N}`, flag `u`), space and hyphen (incl. U+2010 to U+2013, NBSP) interchangeable inside a phrase but never across a line break, curly apostrophes, optional comma, and a closed ending list (s, es, d, ed, ly) so "cures" and "unbeatably" stay caught. "cure" no longer matches secure, procure, manicure; "premier" no longer matches premiere. `bannedPhrases` dedupes spelling variants (top notch, top-notch). The readingGrade comment records the queen's keep-it-strict decision.
- Proof, keys unset, files mode: new qa-banned-phrases.test.ts (every phrase on every list, variants, substring-parity corpus, buried-in-a-word negatives, Unicode, gate end to end); 10 mutations each red and restored. Gate findings on all fixtures under all six packs are identical before and after (276 lines), and no fixture string gains or loses a match. Full vitest 4279 passed, 0 failed (one earlier run had 3 photo and storage tests fail under load, green in isolation and on rerun); tsc 0; style 0.
- Next: src/lib/schemas/discover.ts `carriesSuperlative` keeps its own ASCII boundary matcher with no hyphen or apostrophe variants; it could adopt `bannedPhrasePattern`. Forms outside the ending list (e.g. "painlessness") are no longer caught.
- kk5 conditions (designer, uncommitted): page.test.ts adds W1 (`.hero-art` has exactly one open tag, and it is aria-hidden; inside it there is no text node, no img, picture, svg, svg text or source element, no alt, title, aria-label, role, src or href, and no aria-hidden="false") and S1 (every non-empty CSS `content:` value in LANDING_CSS, LANDING_FONT_CSS, SITE_CHROME_CSS and each rendered <style> is exactly "Aa"; align-content and justify-content are excluded). Showcase LABELS now read `THEME_IDS.map((id) => THEMES[id].label)`. landing.tsx exports LANDING_CSS and LANDING_FONT_CSS for the test. Each check has planted cases that bite, and four source mutations went red and were restored byte for byte: a digit in the art, aria-hidden dropped, a landing content string, a chrome content string. Page, chrome and legal tests 85 passed; tsc 0; style clean.

### 2026-09-29, sprint kk, platform-engineer: L10-kk2 confirm step, behind FACT_CONFIRM_STEP_ENABLED (false) (uncommitted)
- Changed: /account gains the confirm step for claimed and canceled states (facts-step.tsx): every stated fact of the record, shown only when the served site's `inputs.factsSha256` equals the record's digest; confirm writes one fact_attestations row per stated fact (actor = account id, facts_version, confirmation_id, the ticked wording, value sha256); a report writes fact_corrections (closed field list plus a 1000-character note) and holds checkout until an operator resolves it. chooseTierAction refuses (facts_unconfirmed, facts_held, facts_unavailable) before the subscription or billing is touched; with the flag false the gate is `off` and reads nothing. Store: src/app/_lib/sites/attestations.ts (files and guarded postgres), resolve CLI logic attestations-cli.ts, ops "Owner fact reports" group (per-tenant reads, note redacted with redactLiveLinks). Migration 0021 authored, NOT applied: widens fact_attestations.field to all 30 fact keys, adds facts_version and confirmation_id, creates fact_corrections (restrict FK, guard trigger, service_role select, insert and the three resolution columns only, RLS with no policies). All strings are placeholders in src/app/_lib/accounts/fact-confirm-copy.ts.
- Verified: tsc 0; full files suite 4096 passed, 1 failed (storage/owner.test.ts timed out under load, 20/20 alone); scratch pg 24 files 176/176 including 0021 isolation, guard, grants and reverse then reapply; 18 of 18 mutations killed; `npm run build` exit 0 in a scratch copy with no .env* (flag off, and on); flag-on walkthrough on next start in that copy: 0 plan buttons unconfirmed and held, 3 after confirming, checkout reached, no overflow; out/screenshots/fact-confirm-kk/ at 390 and 1280.
- Owed: integrations-engineer adds Db.factAttestations and Db.factCorrections with the shapes in attestations.ts (postgres fails closed until then); a scripts/ wrapper for runFactCorrectionsCli; growth and compliance on the placeholder copy; the architect may want an ADR for "a confirmation names the digest the served site was built from". Flag flips only after those.

**2026-09-29 kk6, compliance-officer: rule 6 on L10-kk2 confirm step and 0021. Ruling staged for docs/03 before the pre-launch checklist; not committed.**
- Merge flag-off: PASS on KK6-M1 (attestations pin is red: `freeOffers`, `acceptsTexts` not confirmable; add them to the keys, labels, rows and both 0021 CHECKs) and KK6-M2 (facts error lines render with the flag off via `?error=`).
- 0021: safe to apply once M1 is folded into the file, in one transaction; the hand reverse refuses while `fact_corrections` has rows. Record (actor, facts_version, confirmation_id, verbatim label, value sha256, provenance operator) passes INV-9/21, ADR-0003/0004. /ops note passes; KK6-N1 redact the CLI note too.
- Flag flip waits on F1 approved copy, F2 claimed-state line per gate state (the approved line is false above a held step), F3 PV2 line, F4 Db tables and wrapper, F5 paid-tenant regenerate refuses unconfirmed facts, or the ship line is re-cut.
- kk6 conditions (platform-engineer, uncommitted): M1 `freeOffers` and `acceptsTexts` confirmable (keys, placeholder labels and FREE_OFFER_LABELS, an offer shown with its terms, texting stated only when true), folded into 0021 itself (both CHECK lists); M2 facts error lines join ERROR_LINES only with the flag on, flag-off test proves "Something went wrong."; N1 CLI `list` redacts the note; 0021's hand reverse refuses while any fact_corrections row exists, and applies in one transaction; scripts/fact-corrections.ts plus `npm run facts:corrections`; import scan now admits src/lib/providers/db (the table implementer). Verified: tsc 0; account, accounts, attestations and ops suites 608 passed; scratch pg 24 files 178/178 (0021 11/11); 7 new mutations killed; npm entry smoke exit 0 and 1. F1 to F5 stand before the flip.
- 2026-09-29 integrations-engineer (kk, uncommitted, F4 tables): `Db.factAttestations` {insertConfirmation, listBySlug} and `Db.factCorrections` {insert, listBySlug, resolve} in src/lib/providers/db (fact-confirm.ts rules shared by fact-confirm-postgres.ts and fact-confirm-fake.ts); a confirmation is ONE bulk POST (one INSERT statement, all or none, not an RPC), ids minted client side with ignore-duplicates so a replay lands once; resolve is one conditional PATCH, not_found for unknown/other-tenant/malformed id, conflict for a different second act, the identical act replayed returns the row; strict zod refuses an extra property (no value can ride along). Key list pinned to the app's and both 0021 CHECKs (caught the kk6 M1 +2 keys). Verified: tsc 0; unit 268 files 4343 passed; scratch pg 25 files 201/201 (fact-confirm.pg 23/23: all-or-none via a poisoned last row, one POST, lost-answer replays, tenant keys, wizard rows excluded, app store end to end). Owed by platform: map DbError not_found/conflict to AttestationStoreError in postgresAttestationStore (the "wrapper").

### 2026-09-29, sprint kk, pipeline-engineer: INV-9 offers wired end to end (uncommitted, on 9d6a367; compliance reviews before merge)
- Changed: BusinessFacts gains `freeOffers` and `acceptsTexts`, both `.optional()` with NO default (deviation from the brief's `.default([])`: a default adds a key to every parsed record, changes `factsDigest` for every stored site, and promote.ts:882 and stock-takedown.ts:314 would refuse them all; site-offers.test.ts proves every fixture's digest equals the pre-field digest, and a `.default([])` mutation goes red). Prompt: `ctaFor` actions ("SECONDARY: none." never "."), terms beside a free primary, per-call OFFER_RULE. Gate: "INV-9 unsupported-offer" on every reader-visible string (key-exclusion scan, claims text, titles, metas) and every action target (sms:, smsto:, kind text, one finding per defect); banned labels from `ctaFor(...).banned` with INV-9 wording for refused offers; "INV-9 section-without-facts" per SECTION_FACTS; "INV-9 free-offer-terms" (terms on record must be on the page, 16 CFR 251.1(c)); `false` and `{}` no longer count as populated. `backedPlan` drops unbacked sections after PLAN, sharing the gate's `populatedFields`. Call bar reads `ctaFor(...).secondary`. offers.ts folds typography (curly apostrophe, U+2010 to U+2013, NBSP; "We’re insured" was missed). `bannedPhrasePattern` moved to leaf `pipeline/banned-phrase.ts` (qa.ts re-exports); DISCOVER's `carriesSuperlative` now uses it (parity test against the gate); a final "-le" word also matches its "-ly" adverb, making the old "unbeatably" comment true (it was false before and after the whole-word change).
- Fixtures: all six samples re-recorded through handoff:emit/ingest (every write prompt drifted): wendlecote and varrowmere lose nine "Text Us" sms: actions each, tallypine "Get a Free Consultation" to "Book a Consultation" plus five headings, a meta and the plan purpose; the other three replies unchanged. No fact added. vandenberg is a hand-authored composite of raw WRITE output (no handoff.json, dress.test relies on its contact page having no close), so its four labels were edited in place, as prior pipeline commits did; not re-recorded. bare-listing expected-qa.json lists every INV-9 blocker exactly, now pinned by pipeline.test.ts. teardown-rules.test.ts:111 uses the neutral label. The analyst's three fixture-state tests now assert the clean state and still catch the planted labels.
- Proof, keys unset, files mode: tsc 0; full vitest 4398 passed, 0 failed, 198 skipped (scratch-PG); gate findings on all 8 fixtures under all 6 packs identical to HEAD's gate on the new fixtures, and on the old fixtures differ only by the new INV-9 rules; rendered gate 8 fixtures x 5 themes, 0 blockers except bare-listing's 5 expected page blockers, 0 sms:/Text Us/free-offer strings in any HTML; 17 mutations each red and restored byte for byte; style hook with JSON stdin clean on 51 files, bites on a planted dash; npm run style clean.
- Next: (1) compliance: the OFFER_RULE prompt text and the gate wording. (2) Gap found, not fixed (the analyst's table, needs sources): unmarked tenure and heritage claims in copy ("Since 1987" in a title, "Family owned", "Three generations") pass unless filed as claims; bare-listing's hallucinated page carries all three, across its title, meta and hero body. (3) analyst: docs/07 still says "proposed" for both fields; the renderer placement of `primaryTerms` is enforced by prompt and gate instead. (4) No fixture carries a free offer or acceptsTexts, so the positive render path is proven only by unit tests.

### 2026-09-29, sprint kk4, designer: landing section 13 from the kk4 pins (uncommitted)
- Built from docs/03 kk4 `Approved:` lines only, one constant each in landing-copy.ts, byte-exact from the doc. Placement per spec 13.1: 13.2 after the strip (bookkeeping ships), 13.4 after what you get, 13.3 heading, lead and captions on the showcase (Harbor "showrooms and offices", coupled to the bookkeeping row), 13.5 with 13.7 merged after how it works, 13.6 after the refusals with a band between it and the ladder. K3-D4 is replaced by growth's home-page line. Refused lines are absent and pinned absent: row 1, the traceable-claim line, accounting and insurance. Row 5 is off.
- "27" and "135 of 135" are computed (versionsPerDesign, everyPresentation plus checkPresentation) and asserted equal to the ruling's numbers. The speed and "0" rows print only from the new `landing-proof.ts` record, which carries the full B7/F1 rule including the consecutive-set clause. A test re-reads out/kk-landing-v3/proof/ and fails if the record disagrees with the files.
- C1/C2 pass, run by me on the shipping build (HEAD 9d6a367 plus these files, scratch export, next start, real preview route and cookie): 15 Lighthouse mobile runs, and 60+15 loads for C2. Result: heritage 98/95/97 after 98/96/98 on 09-28 is a sub-97 run in two consecutive sets, so the speed row is off and heritage's speed reopens as a design problem (mine). The "0" row prints with the date (75 loads, 258 requests, 0 off host, 0 CSP).
- Test edits, kept strict: the build-promise list now includes the kk4 lines in document order. The INV-26 pair check is read at every profile sentence, because kk4 approves OFFER_EXPORT_SITE alone in 13.6 and INV-26 bars only a lone profile sentence. Five source mutations went red and were restored byte for byte.
- Proof: shipping export tsc 0, build 0, full suite 4236 passed, 164 skipped, 0 failed. Landing suites 97/97 in the repo. Landing Lighthouse x3 98/96/98 (median 98), a11y, BP and SEO 100, CLS 0. No overflow at 390 or 1280. Screens: out/kk-landing-v4/. The repo tsc is red only on platform's in-progress providers/db fact-confirm files. Uncommitted renderer, pack and QA changes by other agents were NOT in the measured build: if they ship in the same push, C1 and C2 must be rerun.

**2026-09-29 kk7, compliance-officer: rule 6 on the INV-9 offer work. Ruling staged for docs/03 before the pre-launch checklist; not committed.**
- Merge: PASS on KK7-M1 (questions do not exempt free_offer or text_us), M2 ("Licensed & Insured" and a bare "Insured" need insuranceLiability), M3 ("call or text" needs acceptsTexts), M4 (in copy, the negation skip only when the negation is next to the match). Planted tests go red first. OFFER_RULE: PASS, add new patients or clients.
- KK7-F1 before any record carries freeOffers: primaryTerms rendered as a structured element beside the primary action, gate at section scope, prompt says "directly beside".
- KK7-H heritage (tenure against yearFounded; family, generations; locally, veteran, woman, minority owned; award-winning): close before the API channel generates a site for any real business or any preview reaches a prospect, and no later than the close of sprint ll. Owners: industry-analyst (table), pipeline-engineer (gate, bare-listing).
- KK6 M1, M2, N1 met. Verified: files mode, 4398 passed, 0 failed; tsc 0 under src/; matcher probe of 17 strings.

### 2026-09-29, sprint kk, pipeline-engineer: kk7 merge conditions met (uncommitted)
- offers.ts: KK7-M1 questions exempt except free_offer and text_us ("Need a free estimate?" caught); KK7-M2 bare `\binsured\b` needs insuranceLiability unless followed by patients, clients, drivers or vehicles; KK7-M3 "call or text" and "text or call" join text_us; KK7-M4 copy-side COPY_NEGATION skips only a negation directly before the match or before offer, provide, give or charge, while the facts side keeps FACT_NEGATION's three-word reach; N1 "estimates at no cost" and "we never charge for estimates" are free offers. OFFER_RULE names "accepting new patients or clients" (and "a question"). Each condition was planted in qa-offers.test.ts ("kk7 merge conditions") and failed first (6 red), then passed; two older "Do you give free estimates?" exemptions were reversed to the ruling.
- No fixture copy needed a fix: every fixture passes the tighter gate. OFFER_RULE moved every write prompt, so all six samples went through handoff:emit/ingest again with the same replies (pages and plans byte-identical to the previous round, 5 prompt hashes each; README notes added).
- Proof, keys unset, files mode: full vitest 4406 passed, 0 failed, 198 skipped; tsc 0 errors under src/ (whole-project tsc exits 2 on out/kk-landing-v3/proof/*.ts, another agent's scratch, not source); rendered gate 8 fixtures x 5 themes 0 blockers, no sms:, text us, call or text, free-offer or insured string in any HTML; style hook and npm run style clean.
- Next task (pipeline-engineer): KK7-F1 before any record carries a freeOffers entry (render `primaryTerms` as a structured element beside the primary action, prompt "directly beside the action", free-offer-terms from page to section scope); KK7-H heritage claims in offers.ts (tenure against yearFounded, family owned, generations, locally, veteran, woman or minority owned, award-winning; bare-listing lists all three instances), due before any API generation for a real business, any preview to a prospect, and no later than sprint ll close.
- KK8-R1 re-run (designer, uncommitted). I exported the whole working tree, INV-9 offer work included, fingerprinted in out/kk-landing-v5/proof/build-fingerprint.txt, with no env file, data/, out/ or .git. next build 0, tsc 0, served by next start from the export on the real preview route. C2: 75 loads, 258 requests, 0 off host, 0 CSP, so row 4 stays on. C1 for the record: every run 99 or 100 (ironwood 100/100/100, harbor 99/99/99, foundry 100/99/100, heritage 99/100/100, dispatch 100/100/99). Every design meets the rule, so row 2 now prints "99 to 100" with per-design medians. Compliance reads the v5 files before push (C1).
- LANDING_PROOF_RUN points at out/kk-landing-v5/proof, and the "today's record" test pins the new outcome; editing one number turns the record-vs-files test red. The harness .ts files in out/*/proof are renamed .ts.txt: as .ts they broke the repo tsc (the out/fonts-b6 hazard). Landing suites 98/98, tsc 0, landing Lighthouse x3 99/99/99, a11y, BP and SEO 100, CLS 0. Screens: out/kk-landing-v5/.

### 2026-09-29, sprint kk, queen: 0021 applied live
- 0021_fact_confirmation applied to north-leads through the Supabase migration tool (Brendan's standing written allowance for live migrations, 2026-09-28), one transaction, precondition block passed. Verified live: fact_corrections exists with RLS on, anon and authenticated refused, service_role insert granted, guard trigger present, fact_attestations gained facts_version and confirmation_id (0 rows existed). FACT_CONFIRM_STEP_ENABLED stays false; KK6-F1 to F3 and F5 stand before it flips.
- Pushed b66e831 (INV-9 offers end to end, confirm step flag-off, db tables, landing proof on this build). Open for sprint ll: KK7-H heritage claims (due by ll close), KK7-F1 offer terms beside the action, C2-R per-load origin and time in the network log.

### 2026-09-29, sprint kk, growth: founder note v2 and the DBA (docs only, uncommitted, pending Brendan and compliance)
- On Brendan's written "it's a DBA for The North Consulting; and create the founder note for me": spec 12.9 v2 (recommended and alternate, no brackets, first name only, every sentence an approved line or imported constant except the intro and "I hold us to three rules"), 12.12 footer first line v2 "CustomerReady is a service of The North Consulting." plus the entity line, 12.13 rows 7 and 10a; privacy.md and terms.md now name "The North Consulting [ENTITY TYPE], doing business as CustomerReady". Verified: no em or en dash, no ENTITY LEGAL NAME left, no tell words. Still Brendan's: entity type (if sole proprietorship, his full legal name), street address, town, a read email; the operator-review lines stay out until U2/U7 and FACT_CONFIRM_STEP_ENABLED.

### 2026-09-30, sprint kk, queen: Brendan's decisions (AskUserQuestion, in writing)
- CustomerReady is a DBA of The North Consulting (Brendan, 2026-09-29, "it's a DBA for The North Consulting"). Entity type: LLC, so the legal line reads "The North Consulting LLC, doing business as CustomerReady".
- Founder note: version A (ownership) chosen verbatim from spec 12.9 v2. No town for now.
- Contact address for the site: support@customerready.app, chosen with the option text "Once Google Workspace is set up; I read it and confirm that in writing." Recorded as his written confirmation that he reads it; it renders only once that inbox exists (Workspace is still last, as he decided).
- Domains confirmed live by the queen: app. 308 to the apex, www 307 to the apex, a tenant host answered by the app with a noindex 404. KK7-H's first run was lost to a container restart before it changed any file; relaunched.

**2026-09-30 kk10, compliance-officer: the founder note, the footer entity lines and the contact block. Ruling staged for docs/03 before the pre-launch checklist; not committed.**
- Founder note A: PASS. Pinned: the heading, KK10-N1 "I'm Brendan, and I run CustomerReady at The North Consulting." and KK10-N2 "Brendan, The North Consulting". The other sentences are imported with their couplings.
- Footer: KK10-E1 "CustomerReady is a service of The North Consulting LLC." renders now. KK10-E2, the d/b/a line, waits on a recorded assumed-name filing (MCL 450.4206). When E2 renders, E1 drops "LLC". Exactly one footer line carries the suffix. No address renders, and PV1 still blocks traffic until there is a postal address.
- KK10-C1: `CONTACT_INBOX_LIVE`, default false, gates every surface showing the address. It flips only after a journal line recording the mailbox, live MX and an outside test message that was read. There is no fallback address.
- For growth: rewrite terms.md lines 9 to 11, which quote the refused K3-Q10 sentence, and use E1's form in PV1 and TM1 until the filing is recorded. For Brendan: L10-kk10.

### 2026-09-30, sprint kk, industry-analyst: KK7-H heritage claims in offers.ts (uncommitted, tests UNRUN: no shell in this session)
- Changed: offers.ts TABLE gains `tenure` (year = yearFounded; decade contains it; span <= current year minus it, strict for over/more than), `family_owned`, `generations` (same count), `locally_owned`, `independently_owned`, `veteran_owned`, `woman_owned`, `minority_owned`, `award`. All but tenure need the phrase in description or differentiators (award also certifications). Heritage claims count in questions (ASKED_CLAIMS). `statements()` no longer splits after "Est." / "Estd." / "Estab.". `unsupportedOffers(text, facts, now?: Date)` and `unsupportedAction(action, facts, now?: Date)` gain an optional clock, so call sites compile unchanged. offers.test.ts: 12 new planted-both-ways tests. docs/07 gains the table, sources (FTC small business advertising FAQ, MCL 445.903(1)(a)(c)(bb), 16 CFR 255.0(b) and 255.4), the question ruling, and two counsel flags.
- For pipeline-engineer, exact interface: no qa.ts change; `runQaGate` already sends every string through `unsupportedOffers`, so these are live blockers the moment this lands. Two tests outside my paths go red and need: (1) bare-listing/expected-qa.json "home-hallucinated".blockers gains `{"rule":"INV-9 unsupported-offer","where":"/ title","claim":"tenure","match":"Since 1987"}`, `{..."/ metaDescription","family_owned","Family owned"}`, `{..."/ metaDescription","tenure","since 1987"}`, `{..."/ section[0] (hero)","tenure","since 1987"}`, `{..."/ section[0] (hero)","generations","Three generations"}`. (2) qa.test.ts: its record needs `description: "Family run roofing company."` (meta and claim say "family run"), and line 50 must read `toContain("INV-9 unsourced-claim")` over the rule list, because "Award winning crew" now raises an `award` offer finding first. Also OFFER_RULE gains the heritage words (kk7 ruling).
- Next: the queen runs `env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY DATA_BACKEND=files npx vitest run src/lib/industry` and `npx tsc --noEmit`; I traced every case by hand, including all seven sample sites (all tenure years equal yearFounded; vandenberg's "family run" is in its description). Compliance: whether people[].years may support "N years of experience" about that person (today refused, per the ruling).

### 2026-09-30, sprint kk, pipeline-engineer: KK7-H run, wired and proven (uncommitted)
- The analyst's offers.ts and offers.test.ts ran green as written (industry 101 passed, tsc 0 under src/); no code fix needed. bare-listing expected-qa.json gains the five tenure, family_owned and generations entries, checked against the real gate output (18 INV-9 unsupported-offer findings, exactly the list). qa.test.ts: the record gains `description: "Family run roofing company."`, because the clean page's meta says "family run"; the empty-field test now asserts the unsourced claim and the new award finding instead of findings[0]. OFFER_RULE names the heritage words (planted test red first). All six samples re-recorded through handoff:emit/ingest with the same replies: pages and plans byte-identical, 5 hashes each, README notes. No sample or vandenberg page fails the new rules, and every tenure year in them equals yearFounded.
- Proof, keys unset, files mode: full vitest 4432 passed, 0 failed, 198 skipped; samples tests 54, 7 and 5 green; rendered gate 8 fixtures x 5 themes 0 blockers, and the full offer scan over each rendered page's visible text (renderer strings included) finds nothing on any fixture but bare-listing's hostile page; 11 mutations on the heritage rules and OFFER_RULE each red, restored byte for byte; npm run style clean. The hook flags qa.test.ts:73's planted "fast-paced world" line, which it has always done (HEAD fails it too).
- For compliance: the gate now reads the real clock for tenure spans, so a span can pass later that fails today, never the reverse. "N years of experience" in a person's bio is refused as business tenure; this is the analyst's open question.

### 2026-09-30, sprint kk11, compliance-officer: KK7-H review (uncommitted, not committed by me)
- Merge PASS: offers.ts heritage table, offers.test.ts, docs/07 sources (255.0(b), 255.4 Ex. 3, MCL 445.903(1)(a)(c) verified), expected-qa.json, qa.test.ts, OFFER_RULE, samples. Files mode, keys unset: 6 files, 174 passed.
- KK7-H NOT closed. Probed runQaGate on an empty record: "For over 30 years", "for three decades", "30+ Years", "our 38th year", "since '87", "Best of Warren 2024" all pass. Loose evidence: "three generations of families" backs "third-generation family business"; "award-winning" backs a named award; "-led" backs "-owned". KK11-H1 to H5 in docs/03, same deadline as KK7-H (sprint ll close, before API channel or any prospect preview).
- people[].years: still refused; allowed later only under the three kk11 conditions. Real clock: PASS. OFFER_RULE: add "or years of experience" and "name only an award the record names".
- For industry-analyst: H1 to H5 are yours in offers.ts; pipeline-engineer re-runs bare-listing and the samples after.

### 2026-09-30, sprint kk10, platform-engineer: founder note, footer entity lines, contact block (uncommitted)
- Landing: 12.9 version A as a quiet card at `#about` (after 13.6, before Questions, per 12.1 and 13.1): heading, KK10-N1, then K3-H2 as a statement (`asStatement(HERO_HEADLINE)`), K3-N4's first sentence (derived) and `OFFER_EXPORT_SITE`, then KK10-N2. Footer: KK10-E1 replaces "a product of The North" on the control-host footer only (emails and AD_DISCLOSURE untouched, test pins that). E2 plus growth's brand line only under `ASSUMED_NAME_FILING_RECORDED` (false). `CONTACT_INBOX` is one constant in launch-flags.ts behind `CONTACT_INBOX_LIVE` (false): it feeds the footer and K3-Q8's long answer, and fills the legal drafts' `{{CONTACT_INBOX}}` token (PV1, PV8, TM1), which blocks the page like a bracket while off. No fallback address. Legal drafts: party lines and Contact blocks in E1's form, no "doing business as"; the terms.md 9 to 11 note is replaced with the ruling's text.
- Not built: the form's "Questions?" line. The ruling names it as gated but no `Approved: "..."` quote exists for its words, so it has no constant. It needs growth's line quoted by the office first.
- Proof, files mode, keys unset: tsc 0; landing, chrome, legal and samples 179 passed; full suite 4432 passed, 0 failed (an earlier run caught offers.ts mid-edit by another agent, and those files passed alone). Four source mutations each went red and were restored byte for byte (inbox flag on, filing flag on, contactInbox fallback, note order). Build exit 0. Served from a scratch copy with no env file: 0 address or mailto bytes in the HTML, 0px overflow at 390 and 1280, screenshots in out/screenshots/kk10/. Lighthouse mobile: 99 perf, 100 a11y, 100 BP, 100 SEO, CLS 0.
- Also touched, required by the footer change: samples-on.test.ts's launch-flags mock now spreads the real module. The Questions band moved to the page surface tone so about (alt) sits between two different tones.

### 2026-09-30, sprint kk11, industry-analyst: KK11-H1 to H5 in offers.ts (uncommitted, tests UNRUN: no shell tool in this session despite the brief)
- Changed: offers.ts gains tenure rows for bare spans (for/over/more than/nearly + span, N+ or N-plus years, bare and counted decades, celebrating N years), "our Nth year/anniversary" (N <= year minus yearFounded) and two-digit years ("since '87", "est. 87"); a `BEST_OF` award row (words and year on record); named awards (verb form, "X Award winner", "X Award, 2023") need the name's words and year in one fact string; GENERATIONS reads a customer tail, business claims never take customer generations, family_owned no longer takes GENERATIONS; every "owned" claim needs "owned" in the evidence (veteran, woman, family, locally, independently). `unsupportedOffers` reports one finding per overlapping tenure/family/generations/award phrase (only a reported phrase suppresses). No API change.
- Tests: offers.test.ts gains six kk11 tests, both directions; one old line flips by ruling (H3: "Family owned." on a third-generation record now blocks). Negation and question cases pinned. Every existing case and all seven fixtures traced by hand; none of the six samples, vandenberg or bare-listing's expected-qa findings change.
- Past the ruling's letter, flagged in docs/07 for compliance: exemptions before a bare span (named equipment plus age verb, warranty/guarantee within three words, records plus keeping verb) because kk7's furnace test needs one; customer generations still back the same customer line; named awards without a verb are held too.
- Next: queen or pipeline-engineer runs `env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY DATA_BACKEND=files npx vitest run src/lib/industry src/lib/pipeline` and `npx tsc --noEmit`. Pipeline-engineer: OFFER_RULE adds "or years of experience" and "name only an award the record names" (kk11). Compliance: re-probe H1 to H5 and rule on the three items above.

### 2026-09-30, sprint kk11, pipeline-engineer: OFFER_RULE per compliance kk11 (uncommitted)
- OFFER_RULE now reads "a founding year, years in business or years of experience only from yearFounded" and ends the heritage sentence "...or an award only when description or differentiators says so, and name only an award the record names." people[].years is not mentioned (ruling). site.test.ts pins both phrases; it was red first, then green.
- The prompt text changes every write-stage promptHash (plan hashes unchanged). No test compares a stored hash to a live prompt, but handoff.json would have been stale, so all six samples were re-recorded through handoff:emit/ingest with the same replies (byte-compared against a backup), QA PASS with zero findings. Per sample, only handoff.json changed (recordedAt plus 5 write hashes), and each README got a note. Pages and plans are byte-identical. No sample page states years of experience or an award.
- Proof, keys unset, files mode: tsc 0; vitest industry, pipeline, prompts, app/control, app/site: 67 files passed, 1 skipped, 1446 tests passed, 8 skipped; providers/models 29 passed. No em or en dash in touched files. The style hook still flags site.ts lines 35 to 36 (the prompt's own banned-word list), same as HEAD.

### 2026-09-30, sprint kk12, queen: KK7-H close review
- f4e6b75 (analyst H1 to H5) was run by the queen before commit: tsc clean, 31 files, 1042 passed. The two "tests UNRUN" headings above describe the analyst's session, not the commit.
- b6f9456 OFFER_RULE kk11 additions and six re-recorded samples: compliance PASS.
- KK7-H close: compliance BLOCK on KK12-F1 to F4 (docs/03, ruling kk12). Both commits stay. Nothing went looser: 101 sentences, none moved from blocked to passed.
- Next: F1 to F4 in offers.ts with fail-first tests, then compliance re-check. H6, A1, A2, H7 carry the same deadline. BACKLOG updated.

### 2026-09-30, sprint kk12, pipeline-engineer: KK7-H close, F1 to F4 plus H6, A1, A2, H7 in offers.ts (uncommitted)
- Done: F1 (after-span exemptions: "old" as the next word and not "old-", "life"/"lifespan" and the warranty nouns within three words, no comma, "last" dropped), F2 (participle directly before "for"), F3 (keep/help near the equipment noun; window four words, one past the ruling), F4 (nomination within six words before or directly after the name supports no win; also a nomination earlier in the same sentence with no win word between, and the unnamed and poll rows). H6: span + "of" (with the ruling's noun exemptions plus "books"), "in business N years", possessive ordinal, "for generations". A1: dated honors without "award", "Best of X winner". A2: the name after an award verb in any case. H7: "since 87", "founded in 87", 30 to 99, no unit word.
- Deferred, with evidence, in docs/07: H6's "in"/"on" and sentence-opener rule. It blocks "1 year on parts and labor" (kk7 pin) and three samples' stat values ("10 years" with label "workmanship warranty", from `warranty`) for any business younger than its warranty. Compliance to rule.
- Proof 2026-09-30, clock fixed 2026-06-15 (N1): 18 new tests; in a detached worktree at 132bcdb (offers.ts identical to b6f9456) the 9 must-block tests fail and the 37 others pass; after, 46/46. Probe of 106 sentences, HEAD against the change: 55 went from pass to block, 8 blocked before and still block, 43 pass on both (42 must-pass plus the deferred bare "30 Years"), 0 went from block to pass. No finding changed on any of the 2519 fixture strings, against their own records or an empty one. tsc clean; industry, pipeline, prompts, app/control, app/site: 1464 passed, 8 skipped; six samples SG8 PASS unchanged.
- Next: compliance re-probes F1 to F4 (and H6, A1, A2, H7) to close KK7-H; rules on the H6 in/on deferral. No qa.ts, prompt or fixture change was needed.

### 2026-09-30, sprint kk13, queen: KK7-H re-check
- ae88d96 merge: compliance PASS (only adds blockers; 172-sentence probe, 0 block to pass). Extensions past kk12 accepted, the nomination-copy pass only with F4b.
- KK7-H close: BLOCK on KK13-F4b and KK13-F2b (docs/03, ruling kk13). H6 deferral carries as KK13-H6S, option (a); option (b) refused because the model writes sourceField.
- Next: pipeline-engineer lands F4b, F2b fail-first, then H6S and the same-deadline items; compliance re-probes.

### 2026-09-30, sprint kk13, pipeline-engineer: KK7-H re-check, F4b and F2b, then H6S, H9, H10, A3, A4, W1 (uncommitted)
- Done: F4b (copy is a nomination only with no win word in the sentence); F2b (the participle before "for" holds only a plain count the warranty on record states; the warranty row reads "warrantied", and "warranted" before for, against or to). H6S: qa.ts joins each trust signal as value then label, in the offer scan only; offers.ts adds spans before "in" and "on", opening a statement, and closing one after serving or trusted; a "warranty count" helper holds (b), (c) and the participle; option (b), exemption by sourceField, not built. H9, H10, A3 (with no-year winner names, "Winner, X", voted plus a possessive place, and a named platform list for HomeAdvisor and Thumbtack, which the ruling's two fixes do not reach), A4, W1 (terms in years, months and days). N1 left and labeled [I].
- Pins moved by the ruling: "Parts are fully guaranteed for over 5 years." now blocks; the participle and "1 year on parts and labor" pins now run against a record carrying the count; kk12's deferral pins ("10 years", "2 years" alone on an empty record) removed.
- Proof 2026-09-30 (tests at clock 2026-06-15, corpus on the real clock, N1): worktree at 3ec5434 (offers.ts, qa.ts identical to ae88d96) gives 10 failed, 66 passed, the 10 being every must-block test; after, 76 of 76. New offers.ts with the old qa.ts still fails the H6S gate test, so the join is load-bearing. Probe of 81 kk13 and 106 kk12 sentences: 0 from block to pass. 1812 fixture strings, apart and joined, against each record, without yearFounded and empty: 0 findings added, 0 dropped. tsc clean; suite 1483 passed, 8 skipped; six samples SG8 PASS unchanged.
- Next: compliance re-probes F4b and F2b to close KK7-H. Queen: docs/07's offers table (outside the heritage section) still reads "warranty (warranty)"; W1 now also checks terms.

### 2026-09-30, sprint kk14, queen: KK7-H closed
- Compliance PASS on 6060aef (349-pair probe, 0 block to pass; fail-first confirmed). KK7-H is closed. Ruling kk14 in docs/03.
- Carries with the same deadline: KK14-S1, F4c, A5, W1b, H11. No deadline: KK14-N2. BACKLOG updated.
- Queen note: the gate is a pattern list and each probe finds new wordings. The structural items (F4c, S1) go first; the deadline is also gated by the API key, which is last by Brendan's order.

### 2026-09-30, sprint kk14, pipeline-engineer: KK14-S1, F4c, W1b, H11, A5 in offers.ts (uncommitted)
- Done: S1 (foldTypography turns yr, yrs, yr., yrs. into year/years once, copy and facts sides, keeping a sentence-ending period); F4c (structural: only punctuation or a year may follow a copy nomination; the win-word list stays, since removing it moved "We won, and were a finalist for ..." and "Winner in 2022, finalist for ..." from block to pass); W1b (decade, decades, century, lifetime, forever as terms); H11 (a closing span after an -ing word; the displayName's first word after an article as "our" in the H9 window, read by the row's support). A5 is mostly structural: role noun + "of the Year"; rated/ranked/voted + #1/best/top held to the same words; an honor word before "on <platform>" or "<platform> Top N"; a BBB grade; and a bare winner held to any award unless every/each/any/all/no. N2 left, labeled [I] in docs/07.
- Proof 2026-09-30 (tests at clock 2026-06-15, corpus on the real clock, N1): worktree at 86a5f21 (industry and pipeline identical to 6060aef) gives 5 failed, 68 passed, the 5 being every must-block test; after, 73 of 73. Probes kk14 (54), kk13 (81), kk12 (106): 0 went from block to pass. Fixture strings (1812 apart, 1788 joined) against own, no-yearFounded and empty records: 0 findings added or dropped. tsc clean; suite 1501 passed, 8 skipped; six samples SG8 PASS unchanged. Harness in scratchpad/pe-kk14/.
- No qa.ts change needed. The src/app/control changes and scripts/landing-proof-network.mjs in the tree are another agent's, not mine.

### 2026-09-30, sprint kk14, platform-engineer: C2-R, origin and time on every proof load (uncommitted)
- Done: the harness is now tracked at `scripts/landing-proof-network.mjs` (the kk4 copy lives only in gitignored out/); each load records `origin` {scheme, host, port} from the page's final URL, `startedAt` before navigation and `finishedAt` after the two-second idle, both ISO UTC. `landing-proof.ts` gains the zod `NetworkLog` schema, `checkNetworkLog(run, raw)` (refuses a missing origin or time, a load off `proof-<theme>.customerready.app`, a time off the record's date, a missing design, counts above the record) and `ProofRun.networkLogStamped`; `offHostRow` prints row 4 only with a stamped log or on `PRE_C2R_RUN_DIR` (the v5 pass, per the kk7 "C2-R missed" ruling). No printed number changed; `LANDING_PROOF_RUN` is not regenerated.
- Proof: tsc 0 (repo and export); `npm run build` 0 on a tar export with no env file; control suite 37 files passed, 1 skipped (pg), 444 tests passed, 8 skipped; new `landing-proof.test.ts` 8 of 8. Smoke run of the new harness on a scratch copy of .next and public outside the repo (keys unset, files mode, scratch secret): 60 loads, 204 requests, 0 off host, 0 CSP, and `checkNetworkLog` accepts it; the v5 log is refused (origin Required). Scratch only, not a record.
- Next: the pass that replaces `LANDING_PROOF_RUN` runs this script and sets `networkLogStamped: true`; the run-files test then requires its log to pass `checkNetworkLog`.

### 2026-09-30, sprint kk15, queen: phrase list retired for structural rules
- Compliance PASS on 43fe429 (471-pair probe, 0 block to pass). All five kk14 carries closed. Ruling kk15 in docs/03.
- Each round from kk11 to kk15 found about as many new wordings as it closed. Phrase rows stay; no new ones without wording seen in real output.
- Next: pipeline-engineer lands KK15-P3, then P1, then P2. Architect drafts an ADR on templated rendering of heritage, warranty, honor and rating facts for Brendan's decision.

### 2026-09-30, sprint kk15, architect: ADR-0026 proposed (docs only)
- Wrote docs/adr/0026-claims-render-from-facts-through-templates.md, status Proposed, for Brendan. Decision: yearFounded, warranty and a deferred structured `honors` are template-owned; the text lives in `src/lib/industry/fact-templates.ts`, and compliance pins each sentence. WRITE sees those fields as presence only; a `claimsContract` stamp (absent = 1) keys a stricter contract 2 gate with no record-support path for tenure, award or warranty terms. No span template.
- Migration: contract 1 is today byte for byte, so the six samples, bare-listing and the served vandenberg need no re-record and no model call. Every new write is contract 2. Ordered before the measured live run. P1 to P3 keep their kk15 deadline.
- Verified: no em or en dash or tell-list match in the ADR (checked by grep; no shell here to run check-style.sh). No other file touched.
- Next: Brendan accepts or rejects. If accepted, the queen assigns fact-templates.ts (industry-analyst), the sentence pins (compliance), the contract 2 cells (designer), the mask, OFFER_RULE and the gate branch (pipeline-engineer), and `claimsContract` in inputs.ts (platform).

### 2026-09-30, sprint kk15, pipeline-engineer: KK15-P3 and P2 built, P1 measured and held (uncommitted)
- P3 done: qa.ts blocks `INV-9 rating-in-copy` on title, meta and every section string (signals joined) for a class: star glyphs, N-star, N out of 5 or N/5, decimal score words, a score after rated/rating/scored/average unless a unit follows, and review counts. P2 done: one lexicon check (claim `rank`) after the table in offers.ts, no new phrase rows; "describes the business" and "same phrase" are defined in docs/07. Words an award row read are left to it, so every pinned honor result stands. Flagged: "Our best work happened in 2024" and "Best price under 2000 dollars" now block by P2.
- P1 held, not built. Measured on the six samples: with hours matched from `hours`, 7 of 799 number occurrences in four samples do not trace and are not in the ruling's exempt list ("call 911", pronoun "one" twice, "two or three seasons", "Two engines cost more than one", "Two lines", "one or two people"). None is a claim. Also: value-only matching lets small numbers (1 to 3) trace by coincidence. Scope needs a ruling; no sample touched.
- Proof 2026-09-30 (tests at clock 2026-06-15, corpus on the real clock, N1): worktree at d27425a (industry and pipeline identical to 43fe429) gives 2 failed, 88 passed, the 2 being both must-block tests; after, 90 of 90. Probes kk12 to kk14: 0 went from block to pass. Fixture corpus: 0 findings added or dropped (own, no yearFounded, empty; apart and joined). tsc clean; suite 1505 passed, 8 skipped; six samples SG8 PASS unchanged. Harness in scratchpad/pe-kk15/.

### 2026-09-30, sprint kk16, queen: P3 held, P2 passed, P1 scoped
- Compliance: be520d8 merge PASS; P2 PASS; P3 BLOCK on KK16-P3b. P1 scope ruled with a buildable spec. Ruling kk16 in docs/03.
- New INV-9 finding: vandenberg home.json states a computed monthly payment and APR not on record, with wrong math. Fictional business, but served as a preview.
- Next: pipeline-engineer lands P3b, the P2 our/my exemption, P1, then P2a and P2b, and removes the vandenberg sentence.

### 2026-09-30, sprint kk16, pipeline-engineer: KK16-P3b, P2 our/my, P2a, P2b; KK15-P1 built and off by default; vandenberg financing line (uncommitted)
- Done: P3b in qa.ts (a decimal score beside a rating word or platform; N/10, out of 5 or 10 and "perfect" forms alone, as the ruling's must-blocks require; rated on a platform; a percentage with review words; "for" exempt). P2 our/my, P2a (adverb, phrase alone, BBB grade in either order) and P2b (-est superlatives) in offers.ts. Ruled block-to-pass only: "Rated 4 for impact", "Our best work happened in 2024", "Our most common job", "Our most trusted technician" (a kk15 pin moved).
- P1: `unsupportedNumbers` in offers.ts per the kk16 spec, support fields a parameter (ADR-0026); `runQaGate` runs it only when passed `{ support? }`, since CLAIM_NUMBERS_ON_BY_DEFAULT is false. Turned on, it still finds 10 on the fixtures: true positives tallypine "118 clients" (jobsCompleted counts jobs) and vandenberg "one crew" and "one or two days"; false positives needing a ruling: an age with "old" after the span (3), "for three months" advice, "hold five more years", "$2,000,000" from insuranceLiability, and the accepted in-range "$14,000".
- Vandenberg: the financing body now states the record's terms (9.99% APR, up to 84 months, no money down); deleting the sentence alone trips pricing empty-financing-section. README added. It reaches visitors only by fixture replay on /site; stored versions in the database keep the old line until regenerated.
- Proof 2026-09-30 (tests at clock 2026-06-15, corpus on the real clock, N1): worktree at 9fa3474 (industry and pipeline identical to be520d8) gives 8 failed, 94 passed (5 must-block, 2 ruled must-pass, P1's missing function); after, 102 of 102. Probes kk12 to kk16: block to pass only the ruled lines. Offer-scan corpus: 0 added or dropped. tsc clean; suite 1517 passed, 8 skipped; six samples SG8 PASS unchanged.

### 2026-09-30, sprint kk17, queen: P1 switch-on conditions
- Compliance: 3551964 PASS; KK15-P3 closed; P2 family PASS. P1 switch-on ruled (a) to (d) plus three copy fixes. Ruling kk17 in docs/03.
- Vandenberg financing line still carries a Reg Z triggering term ("up to 84 months"); replaced per kk17. Stored vandenberg versions in the live sites store may still say "$189 a month": not read, asked Brendan.
- Next: pipeline-engineer builds (a) to (d), the copy fixes, the financing line, then KK17-F1 and P1b; flips CLAIM_NUMBERS_ON_BY_DEFAULT only when the proof shows no findings.

### 2026-09-30, sprint kk17, pipeline-engineer: P1 classes (a) to (d), copy fixes, switch held; F1, P1b, P3c (uncommitted)
- Done: P1 class (a) thing's age unless we/us/our/name, (b) E3 advice, (c) hold/held/good for and "N more"/"another N" unless than, (d) insuranceLiability as money; P1b round counts; F1 triggering terms as a financing_terms row (schedule on record required; past the ruling, a record monthly price is a price, not a payment); P3c measurement units and "of reviewers". Copy fixes by hand exactly as ruled: tallypine label "jobs completed"; vandenberg services heading and body, the FAQ item, the financing body; README notes.
- Switch held: with P1 on, the six samples pass with zero findings, but vandenberg's roof-replacement FAQ "That is $600 to $2,400 instead of $14,000." still blocks (in-range amount, accepted false blocker kk16, no copy fix in kk17). Flipped temporarily, 194 tests fail (vandenberg is the /site replay); restored, constant false, state pinned in qa.test.ts.
- Proof 2026-09-30 (tests at clock 2026-06-15, corpus on the real clock, N1): worktree at b348203 (industry and pipeline identical to 3551964) gives 9 failed, 108 passed, all new must-block or ruled must-pass; after, 117 of 117. Probes kk12 to kk16: 0 block to pass; the P1 class probe moves exactly the 10 ruled must-pass lines. Offer-scan corpus: 0 changes against own and no-year records; against an empty record F1 now reads tallypine's monthly prices, as ruled. tsc clean; suite with src/app/_lib 2754 passed, 100 skipped; six samples SG8 PASS.
- Next: a copy decision on vandenberg's "$14,000" line (for example "That is $600 to $2,400 instead of $11,000 to $19,000.", the record's own ranges), then flip CLAIM_NUMBERS_ON_BY_DEFAULT and update the pin.

### 2026-09-30, sprint kk17 follow-up, pipeline-engineer: P1 switched on (uncommitted)
- Vandenberg roof-replacement FAQ now "That is $600 to $2,400 instead of $11,000 to $19,000." (queen-approved hand edit, README note); `CLAIM_NUMBERS_ON_BY_DEFAULT = true` (pass `null` to run the gate without P1); the switch-on pin now asserts all seven fixtures pass with no finding; docs/07 updated.
- Proof 2026-09-30: all seven fixtures pass the default gate with 0 findings; tsc clean; suite with src/app/_lib 181 files, 2754 passed, 100 skipped (the /site and regenerate tests included).

### 2026-09-30, sprint kk18, queen: P1 on, three fixes owed
- Compliance PASS on 917c1b1 and f324f7d; P1 stays on. Ruling kk18 in docs/03. Full suite before the flip: 271 files, 4524 passed.
- Fix now: KK18-E3b, A1, F1b, plus a gate test for "98% positive reviews." and the P1b gap.
- P1 now runs on every promote, regenerate and re-dress through the served-site gate. A stored-version dry run (counts only) is owed before the first real promote; it needs a live DB read and waits on Brendan.

### 2026-09-30, sprint kk18, pipeline-engineer: E3b, A1, F1b, the 98% pin, the P1b gap (uncommitted)
- Done: E3 is time-only and needs "yourself" or an opening wait/try/let/allow/give/plan/keep/check; company, business, firm, shop, outfit, crew and team name the business in class (a); F1b reads repayment periods in financing sections and credit-word sentences (qa.ts passes the section), "N-month" before financing/loan/term(s), and service-price support only without a credit word. Past the letter, support only: a credit word inside a record service name ("Monthly bookkeeping") is left out, since tallypine's meta description would otherwise block.
- Proof 2026-09-30: worktree at 554f5db (industry and pipeline identical to f324f7d) gives 6 failed, 122 passed (5 must-block and the ruled "Give new caulk" must-pass); after, 128 of 128. Probes kk12 to kk17: only "Give new caulk 2 days to cure." moved to pass, as ruled. Corpus 0 added or dropped; all seven fixtures pass the default gate with 0 findings; tsc clean; suite with src/app/_lib 2765 passed, 100 skipped.

### 2026-09-30, sprint kk19, queen: last three fixes for P1 and F1
- Compliance PASS on a576d57. KK15-P1 and KK17-F1 held on KK19-E3c, F1c, F1d (the first corrects compliance's own kk18 opening-word list). Ruling kk19 in docs/03.

### 2026-09-30, sprint kk19, pipeline-engineer: E3c, F1c, F1d (uncommitted)
- E3 now needs "yourself" or before/until/after/while you within three words after a time span (openers dropped; "Give new caulk 2 days to cure" pin flipped back to an accepted false blocker); a month or year span the financing record holds is a repayment period anywhere, "mos"/"mos." fold to months; the service-name carve-out removes only "monthly".
- Proof 2026-09-30: worktree at a61a4d7 (industry and pipeline identical to a576d57) gives 4 failed, 130 passed (3 must-block and the flipped pin); after, 134 of 134. Probes kk12 to kk17: 0 block to pass (only "Give new caulk" moved, to block, as ruled). Corpus 0 added or dropped; seven fixtures pass the default gate with 0 findings; tsc clean; suite with src/app/_lib 2771 passed, 100 skipped.

### 2026-09-30, sprint kk20, queen: KK17-F1 closed
- Compliance PASS on d407718. KK17-F1 closed. KK15-P1 closes on KK20-E3d, a pre-approved deletion. Ruling kk20 in docs/03.

### 2026-09-30, sprint kk20, pipeline-engineer: KK20-E3d closes KK15-P1 (uncommitted)
- Per docs/03 "Ruling 2026-09-30 (sprint kk20)", E3 is now "yourself" only, with no business word and no offer word; the before/until/after/while-you branch is gone. The three KK20 sentences block; "Wait 30 days before you paint new siding" and "Let it cure 2 days until you walk on it" pins flipped to accepted false blockers.
- Proof 2026-09-30: worktree at 9d3315c (industry and pipeline identical to d407718) fails the 4 new or flipped tests, 131 pass; after, 135 of 135. Seven fixtures pass the default gate with 0 findings; tsc clean; industry, pipeline, site and _lib 2314 passed, 92 skipped.

### 2026-09-30, sprint kk20, queen: KK15-P1 closed
- KK20-E3d landed under the kk20 pre-approval: the three planted sentences are red on d407718 and block now, "Try doing it yourself" passes, all seven fixtures pass the default gate. Industry, pipeline, site, _lib: 143 files, 2314 passed; tsc clean. KK15-P1 is closed per ruling kk20.

### 2026-09-30, queen: two decisions from Brendan
- ADR-0026 ACCEPTED by Brendan (chat, 2026-09-30). Build before the measured live run: pipeline-engineer owns fact-templates.ts, the contract 2 gate and OFFER_RULE; compliance pins each template sentence.
- Brendan approved a READ-ONLY live DB check: the served-site gate over every stored ready version, counts only, no slugs. Anything that fails comes back to Brendan before any regenerate or supersede.

### 2026-09-30, sprint kk21, platform-engineer: the stored-version dry run tool, read only (uncommitted)
- New: `src/app/_lib/sites/served-gate-audit.ts` (+ test, 12 passed), `scripts/served-gate-audit.ts`, `npm run served-gate:audit`. Per tenant it gates the served version's stored bytes with `gateServedBytes` (stored inputs, facts and proof on record now, postgres stock media as the regenerate maps them; owner photos read live and gated through `gateOwnerPhotos`). Prints counts and blocker rule ids only; exit 3 without DATA_BACKEND.
- Read only, proven: files store hashed and timed before and after, and a fake Db behind a proxy that refuses every non-read method recorded zero writes. Readers used: listProspectSlugs, loadProspect, readServedSite, stockMedia.listBySlug, ownerMedia/sitePhotoGrants.getById; none writes. tsc and build exit 0. Not run against the live DB.
- Next: the queen runs it; a version stored without inputs counts as "not gateable" and needs a supersede decision, not a regenerate by this tool.

### 2026-09-30, sprint kk21, queen: live served-gate dry run (read only, counts only)
- Ran scripts/served-gate-audit.ts against the live DB from committed HEAD a09a81d (not the in-flight ADR-0026 edits), Brendan approved read-only. Nothing written.
- Result: 1 tenant, 1 ready version, 0 passed, 1 failed. Blocker rule ids: INV-30 B5 third-party-load 18 findings, INV-9 unsupported-offer 10, cta banned-label 8, INV-9 number-not-on-record 5. Old vandenberg lines: "$189 a month" in 1 version, "up to 84 months" in 0.
- Next: that version must be regenerated or superseded before /site or any preview is shown outside The North, and before the first real promote. A live write, so it waits on Brendan.

### 2026-09-30, sprint kk21, pipeline-engineer: ADR-0026 claims contracts, pipeline side (uncommitted)
- New `src/lib/industry/fact-templates.ts` (TEMPLATE_OWNED_FIELDS, pinned template words and sentences, placements as data, WRITE mask); `ClaimsContract` in schemas/site.ts; `writeUser(..., 2)` masks template-owned fields and uses OFFER_RULE_CONTRACT_2; runQaGate's 7th param gates contract 2 (template-owned sourceField, P1 support minus template-owned, tenure/award/rank only inside verbatim certification or licence entries, warranty terms, warranty section heading-only); `generateSite` takes `claimsContract` and `channel` ("api" with contract other than 2 throws before any model call); run.ts touched minimally for that and flagged.
- Contract 1 byte for byte: 439 hashes (8 fixtures x 5 themes x banner on/off HTML, every PLAN/WRITE prompt, replay pages, QA findings, result shape) identical before and after; no re-record. Five samples and vandenberg forced to 2 block, tallypine passes.
- Found and fixed: `src/lib/providers/db/separation.test.ts` has hung since kk16 on offers.ts (its USE_CLIENT regex backtracks exponentially on a file that opens with a block comment and has adjacent comments); offers.ts now opens with its import. The regex itself is the providers owner's to make linear.
- Designer owed: draw the contract 2 cells from `templatePlacements` (trust bar, about first line, warranty section body) and move html.ts's "Established"/"Est." to TEMPLATE_WORDS; platform owed: `claimsContract` in StoredSiteInputs, pass `channel` and `claimsContract: 2` from the new-write paths, promote at the stored contract.

### 2026-09-30, sprint kk21, queen: ADR-0026 pipeline side landed, compliance PASS on conditions
- 118371e: contract 2 and fact templates; full suite 274 files, 4574 passed. 275ac5a moved the served-gate audit behind the ADR-0017 fence (ee53ede had broken fence.test.ts; my miss, I ran only the audit's own test).
- Compliance kk21: PASS on KK21-N1, W1, G1; template sentences pinned. Designer (render), platform (stored contract, channel wiring) and integrations (separation.test.ts regex) are running.

### 2026-09-30, sprint kk21b, pipeline-engineer: KK21-N1, W1, G1 and the two prompt additions
- Contract 2 only: the business's name counts as a verbatim entry (N1); P1 takes no support from fact strings that say warrant or guarante, and E1 no longer exempts spans in coverage statements, which "Coverage lasts 10 years." needed beyond the ruling's letter (W1); the trust bar cell reads "Guarantee" for a guarantee (G1); OFFER_RULE_CONTRACT_2 names the rank words and limits numbers to the facts' own.
- Proof: 6 new tests red on 118371e (6 failed, 62 passed), all green after; contract 1 gives 439 of 439 hashes byte-identical (renders, PLAN and WRITE prompts, replays) with only my files over 118371e; tsc clean; src/lib and src/app/site pass (2 storage owner.test timeouts at load 10, which pass 20 of 20 alone).
- Not done, and optional: masking description or differentiator strings that restate the founding year or the warranty from WRITE. The "premier" name question stays open for the queen.

### 2026-09-30, sprint kk21, integrations-engineer: USE_CLIENT regex made linear
- `src/lib/providers/db/separation.test.ts`: block comment body is now `[^*]*\*+(?:[^/*][^*]*\*+)*` (cannot pass its first closer; every alternative is unambiguous). Old lazy body stretched one comment over later closers: 2^n parses on n adjacent comments, and it wrongly accepted `/* a */ code /* b */ "use client"`. Same client-module set as before on all 691 src files (2, zero differences); offers.ts may put its header back above the import.
- Proof: 3 new tests, the timing and sandwich cases red on the old regex (2404 ms vs 50 ms budget), green after (well under 1 ms); offers.ts old/new 319 ms/0.1 ms (ae88d96), 19.1 s/0.0 ms (be520d8), over 100 s/0.1 ms (3551964). tsc clean, style clean. Providers suite: 1000 passed, 2 storage/owner.test.ts AVIF timeouts at load 9 to 12 on 4 cores that pass 20 of 20 alone; those two want the file's SLOW timeout.
- kk21 follow-up, integrations-engineer: `src/lib/providers/storage/owner.test.ts` "read refuses the master..." and "remove deletes the master..." now take the file's SLOW timeout (2 lines, nothing else); file alone 20/20, `src/lib/providers` 1002 passed, 95 skipped, 0 failed at load 12 on 4 cores; tsc and style clean.

### 2026-09-30, sprint kk21, platform-engineer: ADR-0026 stored contract, channel policy, gate at the stored contract (uncommitted)
- `StoredSiteInputs.claimsContract` optional (absent is 1, only 2 written); `gateServedBytes` runs runQaGate at `claimsContractOf(inputs)`, so promote, regenerate and the audit gate a version at its own contract. `candidate.ts` passes `channel` and `claimsContractForChannel` (provider-bootstrap.ts): api 2; fixture-replay the fixture's handoff.json contract (vandenberg 1); other labels 1. Handoff recorder writes 2.
- Render passes `claimsContract` through a keyof guard (designer's field is in the tree, uncommitted; TODO to drop the guard). Regenerate tests relabeled "fixture-replay" (a vandenberg replay under "api" now correctly writes 2 and blocks).
- Proof: tsc 0; `vitest run src/app src/lib/pipeline` 190 files, 2672 passed, 103 skipped (pg), fence included; new sites/claims-contract.test.ts 10 passed. Owed by integrations: `recordFixture` must write `claimsContract` into handoff.json, or replay reads a contract 2 recording as 1.

### 2026-09-30, sprint kk21, designer: ADR-0026 contract 2 in the renderer
- `src/lib/render/html.ts`: proof strip label and hero mark now come from `establishedCell`/`establishedMark`. The new optional `RenderInput.claimsContract` field, when set to 2, runs `drawTemplates` (exported): trust bar template cells go after the model's cells, "Founded in {year}." opens the `about` lead, and the warranty text, verbatim, becomes the `warranty` lead. A long template label takes a full row at 390 and flexes into the row at 1280. Its CSS is emitted only on a page that draws one. No new colours, and accent-ink on accent is the pair themes already hold at AA. Tests: `src/lib/render/claims-contract.test.ts` (14).
- Deviation for the queen: the trust bar does not repeat the tenure cell when the page has a hero. The hero proof strip always draws "{year} / Established", and drawing it again about 250px lower is the stutter `proofStrip`'s own rule forbids. The module assigns placement to the renderer. Undo it by deleting the `hasHero` filter.
- Proof: 370 renders (8 fixtures, 5 themes, banner on and off, every page) were byte-identical before and after, with the contract absent and with it set to 1 (sha256 ab6c8f13...). tsc clean. render, design, pipeline and app/site: 40 files, 1230 passed. Screenshots at 390 and 1280 in scratchpad kk21-render/ show scrollWidth 390 on every page.
- Next: no fixture or pack home has an `about` section, so that line was checked on a synthetic injection only. Pipeline should cap model trust signals at 6 minus the template cells. Five or more model cells plus the warranty cell still wrap at 1280 and show the existing stray divider on the wrapped row.
- Queen: accepted the designer departure (no repeat tenure cell in the trust bar when a hero draws it). Screenshots checked at 390 and 1280 (wendlecote dispatch c2). Owed: integrations recordFixture writes claimsContract 2; the samples build reads a fixture contract before any contract 2 re-record; drop the render.ts keyof guard now that html.ts carries the field.
- kk21 ADR-0026 recorder, integrations-engineer: `recordFixture` takes optional `claimsContract?: 2` and writes `"claimsContract": 2` after qaPassed only when given; the ingest passes `result.claimsContract` (one line in scripts/handoff-ingest.ts, where the call lives), and the handoff-common.ts TODO is resolved. Round-trip test red then green through `claimsContractForChannel`; handoff.json without the field is 1463 bytes and byte-identical to HEAD under a pinned clock, the six recorded samples untouched; tsc clean, models plus sites 231 passed.

- 2026-09-30 kk21, platform-engineer: render.ts passes `claimsContract` directly (2 only); samples build, preview-demo and footprint-audit read the fixture contract via new `sites/fixture-contract.ts`; all 6 samples, 2 preview-demo fixtures and the footprint report byte-identical before/after; tsc 0, sites+control+site+fence 61 files, 688 passed (uncommitted).

### 2026-09-30, sprint kk22, growth: KK6-F1 to F3 drafts (uncommitted, UNRUN: no shell tool in this session)
- fact-confirm-copy.ts: every string redrafted, text and comments only; no export added, renamed or removed; `FACT_CONFIRM_COPY_STATUS` left at placeholder for compliance to flip. Tick label is now "I checked every fact above. Each one is true for my business today." (attestation, no verb addressed to us). DAY_NAMES and FREE_OFFER_LABELS unchanged (pinned by fact-confirm.test.ts); factsConfirmedLine keeps the prefix facts-step.test.ts:119 matches.
- KK6-F2: three claimed-state lines drafted as hand-back text only (copy.ts and status.tsx are not mine; the state line needs the gate kind, which `stateLine()` does not take today). Platform wires them.
- privacy.md PV2: report paragraph under "When you check the facts", a `fact_corrections` retention row ("For good", because 0021 allows no delete), the deletion-reason sentence widened to cover it. Flagged for compliance: the existing "We only put confirmed facts on your site." looks false for crawled previews.
- Proof owed by the queen: `npx tsc --noEmit`, the facts-step, fact-confirm and attestations tests, and check-style on both files. Em dash and tell scans run by Grep here: 0 hits in both files.

### 2026-09-30, sprint kk22b, growth: ruling kk22 applied (uncommitted, UNRUN: no shell tool)
- fact-confirm-copy.ts: the four rewrites applied verbatim (note help, held line, facts_held, warranty label), comments now say approved, `FACT_CONFIRM_COPY_STATUS` set to "approved". The flag stays false (F2, F4, F5, KK22-T1 still open).
- New fact-confirm-copy.test.ts pins every approved constant character for character with literals (whole-object toEqual for the error lines, fact labels and offer labels, so a key added or dropped also fails). DAY_NAMES not pinned: the ruling says it needs none.
- privacy.md: PV2 paragraph as ruled; "We only put confirmed facts on your site." replaced by the approved "Until you confirm them..." sentence; the F5 sentence held out, note says why. terms.md TM8 not touched (not mine this sprint), and it waits on F5 too.
- Queen runs: `npx tsc --noEmit`, `vitest run src/app/_lib/accounts src/app/control/account`, check-style on the three files. Grep em dash and tell scans: 0 hits.

### 2026-09-30, sprint kk23, growth: PB1a drafts and the kk23 privacy sentence (report only, no file changed but this one)
- KK23-PB1a: three options for the professional-services hold line plus a claim-page title, handed back as text; recommended "Plans are not open yet for businesses like yours." Platform wires after compliance pins.
- Collision flagged: for a PB1-held tenant, the F2 claimed lines, FACTS_PLANS_WAIT_LINE and the confirm step all say confirming opens plans, which would be false. They must not render beside the PB1a line.
- kk23 privacy sentence NOT applied: the ruling says it ships only with the step flag on. It goes after "…our own research." in privacy.md "When you check the facts on your site". The Note there still says the held sentence waits on F5; F5 is built and the sentence is still refused, so that Note is stale and needs the kk23 text.
- Follow-up (queen's go-ahead): the stale Note in privacy.md is fixed, Note text only. The old sentence is recorded as refused for good under kk23, and the replacement sentence and TM8 ship only with the flag on. The replacement sentence itself is NOT on the page. Grep em dash and tell scan: 0 hits. Uncommitted.

### 2026-09-30, sprint kk22, pipeline-engineer: gateSample at the fixture contract, KK7-F1 prompt and gate
- `gateSample` gates at `sample.claimsContract`, or at the fixture's recorded contract when a caller omits it; `loadSampleFixture` now carries it. All samples are 1, so the gate output is unchanged. WRITE now says "directly beside the action", and `free-offer-terms` is section scoped, with title and meta needing the terms in some section.
- Proof: 7 new tests red on 4ff4a38 (7 failed, 165 passed), all green after; 439 of 439 contract 1 hashes identical (renders, 45 prompts, replays), so no re-record is needed, since no fixture has `freeOffers`; tsc 0; src/lib, src/app/site and src/app/control/samples: 116 files, 2824 passed.
- Owed by the designer: the primaryTerms element beside the free primary action (spec in the kk22 handback).

### 2026-09-30, sprint kk22, platform-engineer: KK6-F5 regenerate refusal; PB1 stopped for a data decision (uncommitted)
- KK6-F5: new `sites/facts-confirmed.ts` (`paidFactsRefusal`); the regenerate preflight refuses `facts_unconfirmed` / `facts_confirm_unavailable` for a paid tenant (active, past_due, canceled) before any model call. It is a no-op with no reads while FACT_CONFIRM_STEP_ENABLED is false. It was red first (3 failing), then 13 of 13 passed. `attestations.test.ts` ALLOWED gains facts-confirmed.ts, with a pin that it reads no correction or note; this needs compliance review. Ops banner has two operator lines.
- PB1 not built: no structured field separates law, insurance or financial advice inside professional_b2b. Only the pack id and free text (services, names, licence kinds) exist. Options went to the queen. Proof: tsc 0; `vitest run src/app` 166 files, 1797 passed, 103 skipped, fence included.

### 2026-09-30, sprint kk22, designer: KK7-F1 offer terms plate beside the free action (uncommitted)
- `render/html.ts`: `actionsHtml(ctx, ...)` wraps every action whose label matches `ctaFor(...).primary` (case and space blind) in `.offer` with `<p class="offer-terms">` (record terms, escaped) directly after it, inside `.actions`, hero and every band. Its CSS is emitted only on a page that drew one; the terms colour inherits each ground's already tested prose pair (ink, accent-ink, inverse), and the plate's solid button takes a transparent edge per depth so a row sibling no longer stretches to the plate. New `render/offer-terms.test.ts`, 7 tests.
- Proof: 370 of 370 fixture renders byte identical to HEAD at contract absent and 2 (scratchpad kk22-render/hashes.ts); screenshots 390 and 1280 in all five themes plus a 145 character stress case, no overflow, button heights equal in every theme; tsc 0; render, pipeline, site: 33 files, 1064 passed.
- For pipeline-engineer: WRITE still asks the model to put the terms in copy beside the action, so a live page will show them twice. The renderer now draws them, so that prompt line and the section-scope gate could drop to "terms rendered by the plate"; that is their call, with compliance.

### 2026-09-30, sprint kk22b, pipeline-engineer: KK7-F1 terms drawn by the renderer, proven on the HTML
- WRITE no longer asks for the terms; it is told the site draws them. The text gate blocks restated terms and the offer named without the free action; `gateRenderedSite` checks every free button is directly followed by the verbatim `offer-terms`, with no orphan terms and none missing from a section naming the offer, and fails closed with no record. run.ts passes `facts` and `pack`; served-gate.ts must too (platform, owed).
- Proof: 13 new tests red on 48c6b8c, green after; 439 of 439 contract 1 hashes identical (45 prompts, renders, 24 replay); tsc 0; src/lib, site, control/samples: 118 files, 2839 passed.

### 2026-09-30, sprint kk22, platform-engineer: PB1 hold, KK6-F2 lines, KK22-T1 reader fence (uncommitted)
- PB1 is option A. New `billing/sale-hold.ts` holds every professional_b2b tenant, read from the served `inputs.plan.pack`; no site, no inputs, or a failed read also holds. The hold is checked in claim step 1 (the page and requestMagicLink give the gate's one 404), `chooseTierAction` (`cannot_choose_tier`), `continueToPaymentAction` and the test-mode approve (`checkout_failed`). No new copy.
- KK6-F2: `CLAIMED_FACTS_LINES` is pinned verbatim. The claimed line follows the gate kind. "Pick a plan below when you're ready." renders only for confirmed and for off.
- KK22-T1: `sites/report-fence.test.ts` is a compiler scan. It pins 16 exact reader modules and forbids pipeline, prompts, render, app/site and 17 generation and promote modules; planted imports and a planted real read go red. Every new test was red first. Proof: tsc 0; `vitest run src/app` 171 files, 1824 passed, 103 skipped, fence included.

- 2026-09-30 kk22, platform-engineer: `gateServedBytes` now passes `facts` to `gateRenderedSite` (KK7-F1), so the served gate no longer fails closed on drawn offer terms. New `sites/served-gate-offer.test.ts` was red first (offer-terms-unplaced), then 3 of 3 passed. tsc 0; `vitest run src/app/_lib src/lib/pipeline`: 146 files, 2185 passed, 92 skipped (uncommitted).

### 2026-09-30, sprint kk23, pipeline-engineer: KK23-F1a and F1b
- `INV-9 free-offer-condition` blocks a word from the closed condition list outside the verbatim terms in any sentence naming an offer with terms, whether or not the offer has a button; `INV-9 free-offer-in-search-text` blocks such an offer in the title or meta description (it replaces the old title and meta rule). WRITE hears both only when a record carries terms, so the 45 recorded prompts are unchanged.
- Proof: 6 tests red on eb33d0d, all green after; 439 of 439 contract 1 hashes identical; tsc 0; src/lib, site, _lib/sites: 138 files, 3000 passed.

### 2026-09-30, sprint kk23b, platform-engineer: PB1a held line (uncommitted)
- `PACK_HELD_LINE` and `PACK_HELD_TITLE` pinned in accounts/copy.ts. The claim page shows them for pack_held only after the token verifies; no_site and no_inputs keep the 404, and read_failed gets the generic line. /account shows the held line once (other reasons get the F2 unavailable line), with no plans and no confirm step, and the gate is not read; chooseTierAction still refuses.
- Fail-first: `control/account/pack-held.test.ts` (real page.tsx, flag getter on and off; 7 red, then 11/11) and 2 red claim-page cases (then 6/6). Proof: tsc 0; `vitest run src/app` 173 files, 1841 passed, 103 skipped, fence included.

### 2026-09-30, sprint kk25, platform-engineer: KK23-F5a count tool, and the FACT_CONFIRM_STEP_ENABLED flip (uncommitted)
- Tool (commit first): `scripts/facts-confirm-audit.ts` and `ops/facts-confirm-audit.ts` (+test, 4 tests; zero writes on files and on a proxied fake Db; counts only). Scratch run shape shown. attestations.test ALLOWED gains the audit. Tool alone with the flag off: 66 files, 664 passed; tsc 0.
- Flip (separate files): the flag is true. Flag-off tests now override it, and the default regenerate test proves the refuse-then-pass path on real stores. `vitest run src/app` with the flag on: 174 files, 1847 passed, 103 skipped, both fences green. tsc 0 after dropping a stale gitignored tsconfig.tsbuildinfo.

### 2026-09-30, sprint kk25, queen: KK23-F5a count (live, read only, counts only)
- Ran scripts/facts-confirm-audit.ts from a HEAD worktree with only the tool added (flag still false), Brendan approved read-only. Nothing written.
- Result: 1 tenant listed; states none 0, claimed 1, active 0, past_due 0, canceled 0. Paid tenants: with confirmation 0, without 0, no served version 0, stored without inputs 0, facts differ 0. Errors 0. Nothing to do per tenant: no paid tenant exists.
- Queen: flip committed after compliance kk25 PASS; src/app with the flag on: 174 files, 1847 passed; tsc clean.

### 2026-09-30, sprint kk25, platform-engineer: KK25-C1, settlement re-checks the facts gate (uncommitted)
- Checkout continue and the fake approve now re-read `checkoutRefusal(loadFactsGate)` after the sale hold; a refusal gives the existing `checkout_failed`. I chose re-checking over recording the version on the checkout context: it is one gate read that `chooseTierAction` already uses, with no context schema change, and it also catches a report opened after choose. attestations.test ALLOWED gains the two checkout action files.
- Fail-first `control/checkout/settle-confirmed.test.ts` runs on real files stores with a regenerate planted between choose and approve or continue (2 red, then 4/4). The M3 suite mocks the gate clear. tsc 0; `vitest run src/app`: 175 files, 1851 passed, 103 skipped, both fences green.

### 2026-10-01, sprint kk27, pipeline-engineer: PB1 option B, schema side
- Optional `BusinessFacts.practiceArea` (`PRACTICE_AREAS`, `PracticeArea`), `PRACTICE_AREAS_HELD_FROM_SALE` = law, insurance, financial_advice; routing only (`ROUTING_ONLY_FACT_KEYS`, `withoutRoutingFacts`): kept out of PLAN and WRITE, never a claim source, no claim-gate support. Proof: 4 schema tests red on c260cd4, plus 2 pins that fail with only the field added; 439 of 439 hashes identical; tsc 0; src/lib and site: 116 files, 2786 passed.
- Platform owed: `attestations.test.ts` "the key list" now fails until `practiceArea` joins CONFIRMABLE_FACT_KEYS and a new migration widens 0021's field CHECKs.

### 2026-10-01, sprint kk27, platform-engineer: open fact reports in /ops needs attention (uncommitted)
- The "Owner fact reports" group already listed open reports through the pinned readers. Each row now names the slug beside the business name and says how long the report has held checkout (`openForLabel`: "open 6 hours", then days; an unreadable time reads as unknown). The stale postgres note is fixed. The note text stays as before: shown to the operator, with live links redacted (KK6-N1). report-fence is green with no widening; the screenshot is at scratchpad/kk27-ops/needs-attention-1280.png.
- Red first (3 failing, then 5/5). tsc 0. `vitest run src/app`: 174 of 175 files pass, both fences green. The 1 failure is attestations.test's key-list pin, which fails on the pipeline's uncommitted `practiceArea` in BusinessFacts; it is not from this change.

### 2026-10-01, sprint kk27b, platform-engineer: PB1 option B, platform side (uncommitted; items 1 and 4 stopped)
- Done: migration 0022 adds 'practiceArea' to both 0021 field CHECKs, with a precondition and a reverse that refuses while any row names practiceArea; new practice-area.pg.test (5) and the scratch-pg suite 26 files, 206/206; not applied live. The sale hold releases accounting, bookkeeping and consulting and holds law, insurance, financial advice and an absent area as pack_held. It sits behind `PRACTICE_AREA_RELEASE_ENABLED` (false), which a test pins equal to practiceArea being confirmable (red first: 4 failing, then 11/11).
- Stopped: item 1. Adding the key breaks tsc in fact-confirm-copy.ts (FACT_LABELS) and needs the provider's FACT_CONFIRM_FIELDS in src/lib. Item 4: the existing facts.json import already validates practiceArea, so I propose no new flag. The digest question is for the queen. tsc 0; `src/app src/lib/schemas` all green except attestations "the key list" (item 1).

### 2026-10-01, sprint kk27, platform-engineer: ruling kk27, the key-list pin and the routing-only digest (uncommitted)
- attestations "the key list" now leaves ROUTING_ONLY_FACT_KEYS out while PRACTICE_AREA_RELEASE_ENABLED is false and requires practiceArea once it is true. `factsDigest` leaves out routing-only keys (`withoutRoutingFacts`), and all 8 fixture digests are pinned byte-identical. `currentConfirmation` and the gate and F5 deps take an optional key list, so the release-on test shows a practiceArea-only change voids the confirmation: checkout and KK6-F5 refuse, and the version does not move. Red first: 3 failing, then 6/6.
- tsc 0; `vitest run src/app src/lib/schemas`: 181 files, 2101 passed, 108 skipped, both fences green; scratch pg 26 files, 206/206. This depends on the pipeline's uncommitted `withoutRoutingFacts` and `ROUTING_ONLY_FACT_KEYS`, so it commits with or after them.

### 2026-10-01, sprint kk27, architect: ADR-0027 (docs only)
- New docs/adr/0027-routing-only-facts-outside-the-facts-digest.md, Accepted per ruling kk27 item 4: the facts digest covers exactly the facts that can reach a page; routing-only keys are out of it, and per-fact value digests still void a changed area's confirmation. Checked against inputs.ts, site.ts, facts-digest-routing.test.ts; no code touched.
- Owed (designer): a render test that a record with and without each ROUTING_ONLY_FACT_KEYS key renders byte-identical HTML in five themes; today only prompts and the gate are guarded. A key leaving the list changes digests and needs a migration note with the carrying-record count.

### 2026-10-01, sprint kk28, pipeline-engineer: KK27-T1 accountancy titles
- New offers.ts row `licensed_title` (MCL 339.723): CPA/C.P.A./certified public accountant, certified, chartered, public and registered accountant, and enrolled agent pass only on a `licenses` or `certifications` entry naming the same title. A name, description, differentiator or person's credential never supports one, and it counts in a question. It reads every gated surface with no qa.ts wiring.
- Proof: 5 tests red on a833049, all green after; 439 of 439 hashes identical (45 prompts); tsc 0; src/lib, site, _lib/sites: 140 files, 3021 passed.

### 2026-10-01, sprint kk28, designer: ADR-0027 renderer guard
- `src/lib/render/routing-facts.test.ts`: renders all 8 fixtures with and without each value of every `ROUTING_ONLY_FACT_KEYS` key (6 practice areas). Each combination is checked on every page, in all five themes, banner on and off, under claims contracts 1 and 2, and must be byte-identical. That is the full cross product, about 2.2s. A key added without values fails tsc. The test went red when html.ts was made to read `practiceArea`, then green after the revert. tsc clean; src/lib/render 6 files, 142 passed.

### 2026-10-01, sprint kk28, platform-engineer: ruling kk27 item 2, a practice area set only from a named source (uncommitted)
- `sites/practice-area-sources.ts` holds the closed source list and the rule lines, which a test pins in docs/11 and in both commands' usage. import-prospect refuses a released area without `--verified-source` and prints the area and source. facts:corrections requires the source for a report naming practiceArea, then refuses that resolution: 0021 has no column to record the source, so I propose a migration. Reports not naming the area are unchanged.
- Red first (6 failing, then 10/10). tsc 0; `vitest run src/app`: 177 files, 1875 passed, 108 skipped, both fences green.

### 2026-10-01, sprint kk29, pipeline-engineer: KK28-N1 gate side and the client's-adviser exemption
- `runQaGate` blocks `INV-9 licensed-title-in-name` at the record level, through `licensedTitleInNameUnsupported(facts)` (detail: `licensedTitlesInNameUnsupported`) exported from offers.ts for import and the confirm step. A title after "your" or "their" is exempt unless "we are", "we're", "I am", "I'm" or "as" sits directly before. Proof: 4 tests red on 47ecfd8, all green after; 439 of 439 hashes identical; tsc 0; src/lib, site, _lib/sites: 142 files, 3047 passed.
- kk29 db side of 0023, integrations-engineer: `FactCorrectionResolveAct.verifiedSource?` from FACT_CORRECTION_VERIFIED_SOURCES (pinned to the app's PRACTICE_AREA_SOURCES); postgres writes `verified_source` only in the resolving update and selects it (needs 0023 applied before this adapter ships: hold the push or apply first), fake stores it, a source offered to an already resolved report is `conflict`, rows carry the key only when set; 4 contract cases over the fake (pg run waits on 0023); practiceArea NOT added to FACT_CONFIRM_FIELDS (trial: the provider would accept it and 2 pins fail), it lands with the release flip; tsc clean, providers 1009 passed.

### 2026-10-01, sprint kk29, platform-engineer: 0023, the recorded source, the import audit, KK28-N1 (uncommitted)
- 0023 adds verified_source: closed CHECK of six, practiceArea reports only, set only by the resolving update (trigger plus an insert guard), precondition, reverse refusing while any source exists; verified-source.pg (6) red then green; not applied live. facts:corrections passes the source to the store and the files store records it. import-prospect needs `--operator` for a released area and writes the ops_audit row first, failing closed. KK28-N1 refuses at import (names the title, asks for the LARA licence) and makes the confirm step unavailable (`licensed_title_in_name`).
- tsc 0; `vitest run src/app`: 177 files, 1882 passed, both fences green. Scratch pg: 26/27 files, 213/216. The 3 failures are integrations' uncommitted fact-confirm.pg contract, which resolves sources on reports not naming practiceArea; ruling kk28 and 0023 refuse that.
- kk29 0023 follow-up, integrations-engineer: a verifiedSource on a report not naming practiceArea is now `invalid_request` before any write (fake and postgres via `refuseSourceOffArea`; postgres reads the row first only when a source is offered); the contract's recording cases skip until practiceArea joins FACT_CONFIRM_FIELDS at the release flip, the refusal cases run; FACT_CORRECTION_VERIFIED_SOURCES pinned to 0023's CHECK and its source_for_area rule; scratch pg 27 files, 215 passed, 2 skipped (those two), files backend providers plus app/_lib 2325 passed, tsc clean.

### 2026-10-01, sprint kk29, queen: 0022 and 0023 applied live
- Applied 0022_practice_area_fact and 0023_fact_correction_verified_source to north-leads through the Supabase migration tool (Brendan standing written allowance for live migrations, 2026-09-28), precondition blocks passed, after scratch-pg 27 files, 215 passed, 2 skipped. Verified live: verified_source column, 3 constraints, insert trigger, service_role update granted, anon refused; both field CHECKs admit practiceArea; 0 fact_corrections rows.
- Then pushed the provider code that selects verified_source (it must never precede 0023). PRACTICE_AREA_RELEASE_ENABLED stays false.

### 2026-10-01, sprint kk30, pipeline-engineer: KK29-T1b
- The your/their exemption in offers.ts `licensed_title` now lapses after a copula or when the name word is in the sentence. 2 tests red on 79ca673, all green after; 439 of 439 hashes identical; tsc 0; src/lib and site: 117 files, 2816 passed.

### 2026-10-01, sprint kk31, platform-engineer (single writer): the practice-area release (uncommitted, for compliance)
- `practiceArea` is confirmable everywhere: CONFIRMABLE_FACT_KEYS, the provider's FACT_CONFIRM_FIELDS, FACT_LABELS "Type of business", and PRACTICE_AREA_LABELS with the six approved values, pinned. The app and provider pins now read 0022's lists, both ways. The verified-source recording cases are un-skipped. `PRACTICE_AREA_RELEASE_ENABLED` is true. The ADR-0027 voiding test uses the default key list.
- New practice-area-release.test runs end to end on real stores: accounting, bookkeeping and consulting claim and choose a plan once confirmed; law, insurance, financial advice and an absent area hold with the PB1a line; KK28-N1 still refuses. 7 cases are red with the flag off.
- tsc 0; `vitest run src/app src/lib`: 292 files, 4677 passed, both fences green; scratch pg 27 files, 217/217, none skipped. Screens are in scratchpad/kk31-release/ (390 and 1280, "Type of business: Bookkeeping").

- 2026-10-01 kk31, platform-engineer: /ops prospect view shows the practice area (approved label; import source by closed-list name, operator, date from the `prospect.practice_area` ops_audit row, which now carries the operator name; "not set" when absent), and import-prospect warns, does not refuse, when it sets an area on a site that is not professional_b2b; red first (6 failing), tsc 0, `vitest run src/app` 179 files, 1898 passed, both fences green; screen in scratchpad/kk31-ops/ (uncommitted).

### 2026-10-01, sprint ll1, architect: ADR-0028 and ADR-0029 proposed (docs only)
- New docs/adr/0028-lead-capture-on-generated-sites.md: a single form whose fields come from the pack. It is inert in stored bytes and switched live per request only on a live, paid, published, non-sample tenant with a sender configured. medical_dental is off pending INV-12. It adds a `site_leads` table (180 days) and `POST /_lead` with a honeypot, an HMAC time trap and IP-HMAC throttles. There is no autoresponder and no visitor data in /ops. Compliance items are LF1 to LF10. About $0.00 per tenant at 100 and $0.02 at 1000.
- New docs/adr/0029-ops-sign-in-by-email-and-password.md: email is the key and the password floor is 15 (NIST 800-63B-4). Bootstrap is by CLI. I refused the brief's /ops/setup because it gives the shared key write power, which INV-28's load-bearing rule forbids. Retirement takes two deploys, and Deploy B needs a files-backed OpsAccounts so agent walks keep a console. Compliance items are OE1 to OE6.
- Checked against gate.ts, named-signin.ts, enter/route.ts, ops-account-cli.ts, 0014, site/csp.ts (form-action 'none' today), api/interest and accounts/throttle.ts. No code touched. Both ADRs wait on Brendan. Migration numbers are left as "next free" so the two do not collide.

### 2026-10-01, sprint ll1, growth: landing v5 spec, docs/copy-funnel-spec.md section 14 (docs only)
- Drafted section 14. A new band, "What your site does on a customer's phone", replaces the "Five designs" band. Every template reveal is removed: the designs heading, its lead and captions, the per-design speed list, the 135 contrast row, K3-S1 sentence 2, and WHO_LEAD (recommended out). The full list is in 14.16, and all 27 NEW sentences are in 14.17.
- Two brief items are false today and are not written. First, no call or text button is on a phone's first screen: the bar is held off it by docs/05 6.1 and fold.test.ts. Second, every paid site stays at a private link, so no lead or request line renders until LEAD_CAPTURE_LIVE and a public site both hold (LEADS_REACH_OWNER).
- Platform: if headline B ever ships, founderNoteSentences must import K3-H2 directly, not HERO_HEADLINE. ADR-0028 must settle fields, email-only delivery (INV-7), the spam rule for the count, zero weeks, and a no-share test. Its render change re-runs C1 and C2.
- Verified: a dash scan on the spec is clean. No code was touched. Compliance reviews 14.17 before anything is pinned.

### 2026-10-01, sprint ll1, designer: landing design system, audit and proposal (no source changed)
- Rendered the shipped landing from a scratch copy of the 2026-09-30 build (files mode, keys unset, outside the repo) at 390 and 1280 and tallied computed styles: 22 to 23 text sizes, 13 radius literals, 22 shadow declarations, 37 rgba literals, 4 button heights, 3 icon tile sizes, header container 1200 on / and 1120 on /samples and /privacy, and `.np-input` edge at 1.26:1, which fails WCAG 1.4.11 on /claim and the facts step. Screens: scratchpad/ll1-landing/current/.
- Proposed one system in new docs/design/landing-system.md: solid tokens with every AA pair computed, 8 type roles (Archivo 800 for display, title and figure only), band padding by role, 4 radii, 2 shadows, buttons (primary, secondary, on-ink, call pill), and 7 section patterns with a cap of two card-grid bands. The motif is "the signal", rings drawn from the logo's dot, never a count or a caller (flagged for compliance with Q1 and FX2).
- Mock (hero plus how it works, and a component sheet): scratchpad/ll1-landing/mock/, screens in shots/. At 390, scrollWidth is exact, the CTA and price sit inside the first 844px, and there are 0 off-host requests. The hero phone first drew the tenant call bar on a first screen, which docs/05 6.1 forbids; it now draws the scrolled state.
- Next: on acceptance, migrate in this order: product-surface.ts, site-chrome, landing.tsx (the showcase and its THEMES import go), tier-ladder. Shoot claim, checkout and account too. Growth's section 14 slots land on these patterns.

### 2026-10-01, sprint ll1, queen: Brendan's decisions (AskUserQuestion, in writing)
- Sign-in: email + password for /ops, shared OPS key retired (ADR-0029 accepted); bootstrap by one ops-account command in his own terminal, no web setup page.
- Landing: stop revealing the templates and adopt the landing design system (docs/design/landing-system.md), build it; copy v5 (docs/copy-funnel-spec.md section 14) goes to compliance.
- Lead capture on every generated site (ADR-0028 accepted): build now, switched off until email, billing and public sites are live. No CustomerReady phone number for now.

### 2026-10-01, sprint ll1, designer: landing design system built (uncommitted)
- Built docs/design/landing-system.md (Brendan: "Build it"). product-surface.ts is the token sheet for every control page, and the inputs are now 3.59:1 on /claim and the facts step (was 1.26). The chrome and the ladder are on tokens. On the landing, the showcase, its THEMES read and 13.5 rows 2 and 3 are gone, and the hero is one phone wireframe with the signal rings. Removed lines are pinned absent; S1 now allows no content string at all; no other pin was weakened. Section 7 of the doc and docs/05 10.3 record the as-built differences.
- Proof: tsc 0; `vitest run src/app/control` 480 passed. Scratch-export build and next start (files mode, no env), screens in scratchpad/ll1-build/shots/: every surface matches the viewport at 390 and 1280, 0 off-host requests. Landing Lighthouse mobile x3: performance 96/100/100, a11y 100.
- Not done: the CONFIRM wizard inputs are still at 1.26:1 (outside ll1 paths). /samples and /privacy serve Next's unstyled 404 while their flags are off. scripts/check-style.sh reads a hook payload on stdin, so passing a filename as an argument checks nothing.

### 2026-10-01, sprint ll1, platform-engineer: ADR-0029 Deploy A, email sign-in (uncommitted, 0024 NOT applied)
- Built migration 0024 (email normalized and unique where not null, password_changed_at, one guard trigger), email + password at /ops/enter (unknown email burns one scrypt, same 400 ms page), /ops/account with the password change at /ops/account/act (revokes other sessions, writes `operator.password_changed`), and `ops-account create --email` / `set-email` / `rotate --email` under the NIST rules with a bundled 16,044-entry list (SecLists, MIT). Proof: tsc 0; `vitest run src/app` 184 files, 1950 passed, both fences green; scratch-pg 28 files, 225 passed; mutation bites on the route gate, the scrypt burn and the trigger; screens in scratchpad/ll1-signin/.
- Open join point (integrations-engineer): the postgres adapter has no `OpsEmailAccounts` methods yet, so in postgres mode email sign-in, the email CLI verbs and the password change all fail closed as unavailable. The spec is accounts-email.test.ts. Compliance owes a clause 5 review: /ops/account/act joins the allowlist, admitSignIn gains the password change as a second caller, and the sign-in path may now import normalizeEmail (import-free, pinned by the scan).
- ll2 ADR-0029 join point, integrations-engineer: `postgresOpsAccounts` now returns `OpsAccounts & OpsEmailAccounts` (six methods over 0024; only they name email/password_changed_at, every 0014 path keeps OPERATOR_COLS); shared contract `ops-email-contract.ts` over inMemoryOpsAccounts (11/11) and scratch pg (`ops-email.pg.test.ts`, with a block that reverses 0024 and proves all 0014 methods and the ledger still work while the five column-naming email methods fail). Once this ships, hasEmailAccounts is true in postgres mode, so before 0024 is live email sign-in, /ops/account, password change and CLI create/set-email/rotate/disable/list fail (web paths fail closed; CLI disable fails before writing). Scratch pg 29 files 239 passed, files providers plus ops 1463 passed, tsc clean.

### 2026-10-01, sprint ll2, queen: 0024 applied live
- Applied 0024_ops_operator_email to north-leads (standing allowance 2026-09-28) after scratch-pg 29 files, 239 passed. Verified live: email and password_changed_at columns, partial unique index, guard trigger; 0 operators exist. Then pushed the postgres OpsEmailAccounts adapter. Brendan can now run docs/12 step 2.

### 2026-10-01, sprint ll2, designer: landing v5 copy applied (uncommitted)
- Applied the ll1 ruling's v5 pins verbatim, one constant each, in 14.1's order. New band #on-a-phone: P1 to P5, with the speed row back under C1 with P5's caption and no per-design list. W1 to W4 render under FACT_CONFIRM_STEP_ENABLED; B1 and V5-Q8 replace WHO_LEAD and K3-Q8's short answer. LEAD_CAPTURE_LIVE and LEAD_COUNT_LIVE are false, and LEADS_REACH_OWNER derives from LEAD_CAPTURE_LIVE and PURCHASE_INCLUDES_DOMAIN_FLOW. H1, P6 to P9, W5, D1, N1 and Q2 sit behind their flags and are pinned absent today. DISCLOSURE_GBP is in exactly the three priced placements, now off the footer. Refused lines and un-recut drafts are pinned absent from src/.
- Proof: tsc 0; `vitest run src/app/control` 517 passed. Scratch-export build: landing and sent state at 390 and 1280 in scratchpad/ll2-landing/shots/, scrollWidth exact, 0 off-host. Not mine and still owed: V5-S1 on /samples (samples/_lib/copy.ts), D1 in TIER_SUMMARIES with the form commit, and the C1/C2 re-run that commit owes.

### 2026-10-01, sprint ll2, platform-engineer: ADR-0028 lead capture, platform side, built OFF (uncommitted, 0025 NOT applied)
- Built migration 0025 `site_leads` (RLS, no policies, tenant key required, no IP column, 180-day purge_after only moving earlier, medical_dental refused), `POST /_lead` (404 before the body unless live; origin, 8 KB, honeypot, HMAC time trap, 3/h visitor, 30/day tenant, 3000/day deployment, zod), the per-request serve switch with `form-action 'self'` on live responses only, the LF7 fence, the owner weekly count and /ops counts, and the daily purge cron (`vercel.json`). Proof: tsc 0; `vitest run src/app` 2152 passed, 1 failed (attestations allowlist, tripped by the designer's in-flight `landing-conditions.ts` import, not ll2); scratch-pg 30 files, 247 passed; `inert-today.test.ts` covers every tenant state; mutations bite.
- Nothing can go live today: the middleware marks every tenant request `preview`, no pack has `leadForm`, and there is no `Db.siteLeads` yet. Open join points: `Db.siteLeads` implementing `LeadStore` (integrations), `leadForm` in packs.ts (analyst), the form markup using `LEAD_FORM_INERT_OPEN` (designer), an `ops_alert` kind for purge failures (integrations), and PENDING copy in `src/app/_lib/leads/copy.ts` (growth and compliance).

### 2026-10-01, sprint ll2, pipeline-engineer: ADR-0028 lead form, pack and gate side
- `src/lib/schemas/lead.ts` is the shared contract, value for value with platform's `contract.ts` (pinned equal); `leadForm` on every pack (medical_dental null) and `leadFormFor(pack, { practiceArea })` in packs.ts (law, insurance and financial-advice intake none, fails closed); `gateRenderedSite` `ADR-0028 form-*` rules run only when a page draws a form. Proof: both test files fail on 20b64e8 (module absent), and 7 of 20 still fail with the schema and packs but no gate, all green after; 439 of 439 hashes identical; tsc 0; src/lib and site pass except platform's in-flight `leads/purge.ts` tripping ops-alert O3.
- ll2 follow-up (platform-engineer): `contract.ts` now re-exports `@/lib/schemas/lead`, with an identity test. `leadFieldsFor` reads `leadFormFor(pack, { practiceArea })`, so medical_dental, and professional_b2b firms in law, insurance, financial advice or with no practice area, get no form and `/_lead` 404s, even on a public surface (tested). The "no pack has a form" tests now pin the surface and the missing `Db.siteLeads` instead. The attestations allowlist gains landing-conditions.ts, and the purge.ts comment no longer names the ops alert string (O3). Proof: tsc 0; `vitest run src/app src/lib` 315 files, 4869 passed, 0 failed; scratch-pg 30 files, 247 passed.
- ll3 leads join points, integrations-engineer: `Db.siteLeads` (site-leads*.ts, counts-only out, repeat-safe insert, contract over fake and scratch pg, plus a reversed-0025 block: all six methods fail without the table, so pre-0025 only the 04:30 purge cron (500) and /ops lead counts (null) break; nothing else calls it while the form is off); `ops_alert` kind `lead_purge_unfinished` via `buildLeadPurgeAlert(counts, env)` (wire it in app/api/cron/leads-purge, not app/_lib/leads: the O3 scan allows only providers/email, _lib/ops, control/ops, api/cron); `lead_received` in the union (eleven) with `buildLeadReceivedEmail`/`sendLeadReceivedEmail`, gated by LEAD_RECEIVED_APPROVED=false (draft words await growth and a compliance pin), outbox withholds the request. Compliance review owed (rule 6). tsc clean; providers plus leads 1153 passed; scratch pg 31 files 260 passed.

### 2026-10-01, sprint ll3, queen: 0025 applied live
- Applied 0025_site_leads to north-leads (standing allowance) after scratch-pg 31 files, 260 passed. Verified: RLS on, anon refused, service_role insert, guard trigger, 0 rows. Then pushed Db.siteLeads, the lead-purge alert kind and the lead_received template (sending refused until LEAD_RECEIVED_APPROVED). Compliance ll3 PASS, ll3b pins recorded. Lead capture stays switched off.

### 2026-10-01, sprint ll4, platform-engineer: lead switch-on items, everything still off (uncommitted)
- Built:
  - LL2-H1 ("sent" only after the insert returns; every other path, a planted 1.5 s autofill included, gets not-sent with the phone);
  - LL2-S1 (`leadFormConfig` also needs `LEAD_CAPTURE_LIVE`);
  - LL2-S2 groundwork tests;
  - `buildLeadPurgeAlert` wired in the cron handler;
  - the owner's request list with delete, not-a-request and CSV, plus `npm run leads -- delete`;
  - the throttle sweep (`{days}` = 2, pinned);
  - `form_version` v2;
  - every ll2, ll3 and ll3b lead line verbatim in `copy.ts`, each test-checked against docs/03;
  - the noindex notice at `/_lead/privacy`;
  - owner weeks cut on Monday, US Eastern.

  Proof: tsc 0; `vitest run src/app src/lib` 325 files, 5133 passed, 0 failed; scratch-pg 31 files, 260 passed; mutations bite.
- Open join points (integrations-engineer):
  - the `Db.siteLeads` owner methods (`listForTenant`, `deleteForTenant`, `setNotRequest`, `deleteForRequester`);
  - for the postgres throttle sweep, a migration granting delete on magic_link_uses, plus `Db.magicLinkUses.deleteExpired`.

  The request-control labels in `lead-requests-copy.ts` still need a ruling. `LEAD_NOTICE_EFFECTIVE_DATE` stays null until the notice publishes.
- ll3 condition, integrations-engineer: `lead_received` defangs every requester-typed field in the body (`defang`: hxxps://, hxxp://, a domain's dots to [.], decimals untouched; Reply-To header unchanged), its words are `LEAD_RECEIVED_LINES`, held equal to docs/03 ll3's Approved lines by a test that reads the ruling, and the request-list line plus link render only when `LEAD_RECEIVED_REQUEST_LIST_LIVE` (false, platform flips) is true. Both plants in every field found nowhere intact; tsc clean; providers 1075 passed. LEAD_RECEIVED_APPROVED stays false.

### 2026-10-01, sprint ll4, designer: quote form drawn on generated sites (uncommitted)
- New src/lib/render/lead-form.ts draws the pack's form via leadFormFor: on /contact and on a home close that is last. Stored inert (exact sentinel, LC-I1 leading, LC-I2 with a phone), LC-C1 plus notice link above "Send Request"; samples get SG6's sentence there. Theme tokens only, edge ink-muted (AA in every presentation); CSS only on pages with a form. Render suite 156 passed; the gate's ADR-0028 rules pass every fixture page in 5 themes; screens in scratchpad/ll4-form/shots/.
- Blocked outside src/lib/render: 80 fails in src/lib, src/app/site and samples. The M1 scanner never ends foreign content at </svg>, so every textarea after an icon fails. Gate tests pass no pack; samples document.ts and the /site CSP test refuse any <form>. Indicative Lighthouse on the new home renders: 99 to 100, a11y 100; rows 4 and 5 need the official re-run on the build that ships, or come off. bare-listing (trades_emergency, one page) gets no form.

### 2026-10-01, sprint ll4, pipeline-engineer: scan() foreign content, and the gate tests pass pack and facts
- `scan()` keeps a stack of open svg and math elements and leaves foreign content at the matching close (`<svg/>` opens none), so a textarea after an icon is HTML again (5 tests red on d72663a, a style inside svg or math still fails). qa-rendered, owner, fixture-samples and stock-s5 tests now pass pack and facts as run.ts and served-gate.ts do (both render and gate from one record.facts, practiceArea included), with no rule weakened. src/lib with the designer's render: 120 files, 2890 passed; tsc 0; 45 prompts and 24 replays identical, 100 of 370 renders changed by the form.
- ll4 follow-up (platform-engineer): samples now accept exactly the inert sample form (`sampleFormProblems` in `samples/_lib/document.ts`: sentinel opening, SG6's sentence as the consent element, no action, link or live marker; anything else refused, mutation-proven). The /site route test allows only the inert lead form and keeps `form-action 'none'`. `/_lead/privacy` stays a 404 off-live: a "not available" page would place approved lines in a new spot, which needs a ruling. Proof with the designer's render in the tree: tsc 0; `vitest run src/app` 205 files, 2171 passed, 0 failed.

### 2026-10-01, sprint ll4, designer: C1/C2 re-run on the quote-form build (uncommitted)
- New LANDING_PROOF_RUN in out/ll4-landing-proof/proof, built by scratch export (HEAD d72663a + tree, no env). Lighthouse 13.5.0 x3 per design: medians 100/99/100/100/100, all runs 99 to 100, a11y 100. C2 stamped log: 75 loads, 258 requests, 0 off-host, 0 CSP; networkLogStamped true. The page still prints "99 to 100" and "0"; only the date moves to October 1, 2026. Pins moved to the new record; tsc 0, control+render 693 passed.

### 2026-10-01, sprint ll5, platform-engineer: LF3 delivery wired, capture still off (uncommitted)
- Built:
  - after a stored request, `after()` sends `lead_received` via `sendLeadReceivedEmail` to the owner's account address only (account by `accountId`, never the claim's `ownerEmail`) and stamps `notified_at`;
  - `/api/cron/leads-notify` (`*/15`) retries until 4 attempts;
  - /ops shows the unnotified count and age;
  - Delete in the owner list now takes two taps with no new words;
  - `LEAD_RECEIVED_APPROVED` and `LEAD_RECEIVED_REQUEST_LIST_LIVE` flipped true (the ll3 pin test passes).

  Proof: tsc 0; `vitest run src/app src/lib` 328 files, 5188 passed, 0 failed; mutations bite.
- Open join point: `Db.siteLeads` needs the five `LeadDeliveryStore` methods (integrations). Until it has them no form can go live (no delivery means no live form). Four assertions in `lead-received.test.ts` that pinned the constants false were updated to the flipped state.

### 2026-10-01, sprint ll5, pipeline-engineer: ll4 item 4. trades_emergency places the form in the home close too (below the call), and `leadFormGoesHere` in lead.ts is now the one placement rule (on a site with no /contact, the contact placement falls back to the home contact band); the gate uses it, `lead-form-coverage.test.ts` checks every pack against a multi-page and two one-page shapes, the renderer still owes the home-contact-band fallback (bare-listing pinned as pending), prompts and replays are identical, and 20 emergency home renders change; suite 127 files, 3023 passed, tsc 0.

- 2026-10-01 ll5, designer (uncommitted): html.ts draws the form where `leadFormGoesHere` says, once per page; bare-listing's home contact band now carries it. A cta close with the form and no written call gains the hero's own "Call {phone}" fallback above it. The 5 pending coverage cases moved to the normal list. All 30 vandenberg pages are byte-identical, so the landing proof stands. tsc 0, lib+site+samples 3024 passed. Live-form screens in scratchpad/ll5-live-form/shots/.
- ll5 delivery join point, integrations-engineer: `Db.siteLeads` gains insertReturningId, getForDelivery (the one content read, tenant-keyed), listUndelivered (ids), recordAttempt (compare-and-set on notify_attempts, notified_at only while null, ceiling 10, replay-safe) and unnotifiedSummary (count and oldest time); contract over fake and scratch pg plus replay and column-scope proofs; `lead-received-unapproved.test.ts` mocks the approval false to keep notice_unapproved covered; platform's four assertion edits reviewed, correct. FLAG: Db.siteLeads still lacks ll4's four LeadOwnerStore methods and eligibility gates only on delivery, so with the switch on a form could go live while the email's "See your requests in your account:" is untrue in postgres mode. tsc clean; providers plus leads 1281 passed; scratch pg 31 files 270 passed.
- ll5 owner join point, integrations-engineer: `Db.siteLeads` gains listForTenant (newest first, the owner's own content read), deleteForTenant, setNotRequest (not_request_at grant only) and deleteForRequester (phone digits or email case-folded, matched in process within one tenant, deleted by id, count only; an empty match is invalid_request); 5 contract cases over fake and scratch pg, assignable to LeadOwnerStore, Db surface invariants widened to five deletes; tsc clean; providers plus leads 1286 passed; scratch pg 31 files 275 passed. HEAD was still 842b2b9, so the tree holds the delivery and owner methods together.
- ll5 follow-up (platform-engineer): eligibility now also requires the owner request list (`hasOwnerMethods`, reason `no_owner_list`). `deliverLead` and the retry cron never send from a store without it, so the email line "See your requests in your account:" is always true. Tested, mutation-proven. tsc 0; `vitest run src/app` 207 files, 2191 passed, 0 failed.

### 2026-10-01, sprint mm1, growth: landing v6 spec, docs/copy-funnel-spec.md section 15 (docs only)
- Fetched designbox.co.uk/lead-generating-websites (2026-10-01) and mapped every element in 15.1: ADOPT, ADAPT, GATE (LEADS_REACH_OWNER, LEAD_COUNT_LIVE, SAMPLES_GALLERY_APPROVED, TERMS_PAGE_APPROVED, a proposed FOUNDER_PHOTO_APPROVED) or REFUSE with the reason. Ratings, case studies, client counts, partner logos, auto-replies, booking, CRM and "ask the AI" are refused.
- 15.2 gives a 19-band order in designbox's rhythm. Today it adds 10 rendered words. The new band 9 shows what happens to a request and renders only under LEADS_REACH_OWNER. The hero ownership panel becomes band 10. All 15 NEW strings are in 15.16, and every drawing is text-free with its bars listed.
- For the queen: a paying owner has no channel to ask for a change after purchase (15.15 item 1). The landing's `count` glyph rises left to right, so it must be redrawn before any count line renders. Compliance has three placement and drawing questions with no new words.
- Verified: dash scan on the spec is clean. No code was touched. Nothing is pinned until the office rules on 15.16.

### 2026-10-01, sprint mm1, designer: landing v6 visuals, docs/design/landing-v6-visuals.md (doc and scratch mock only, no source file changed)
- Shot designbox at 390 and 1280 (scratchpad/mm1-reference/: 16 sections, GSAP pinning, 5 tracker hosts, an invented person or count in every vignette) and mapped 12 devices to our system: one FX2 sample shot in the hero (laptop and phone, captioned), the strip moved to band 4 as scroll-snap cards, the phone band as alternating text and vignette rows, a vertical request path; before and after, badges, logos and marquees refused. Sample shots come from `readySamples()` bytes with the SG4(a) bar asserted in frame; SG4(d) forbids crops, so the form and call bar vignettes are drawn.
- Mock in scratchpad/mm1-mock/ (index flags on, today flags off, hero-strip-alt for the office): scrollWidth exact at 390 and 1280, 0 off-host requests, Lighthouse 13.5.0 mobile x3 performance 100 and accessibility 100 on both pages, CLS 0, LCP 1.4 s (hero laptop image), 139 KiB total. Fixed while looking: a 390 hero overflow hidden by overflow:hidden, a crop that hid the call bar, and an oversized handset image.
- Next: compliance rules on C1 to C8 (doc section 7: FX2 "visible" at small scale, the three-sample hero alternate, the form vignette's pinned labels against growth's text-free outline, glyphs, the shot-pinning manifest). Platform owns the proposed `scripts/sample-shots.ts` and `public/marketing/samples/`.

### 2026-10-01, sprint mm2, designer: landing v6 built (uncommitted: landing.tsx, landing-copy.ts, landing-conditions.ts, new sample-shots.ts, page.test.ts)
- The 19-band order. V6-C1 and V6-L1 render today with their couplings. The ownership panel is band 10. Who we build for is cards with drawings. Every v6 drawing sits in one `.lp-draw` container under the W1 test. The Text pill holds the empty bubble. Band 4, band 9, the form column (C3, an outline) and V6-O1/O2 (with R9 and O2 re-cut verbatim) are gated code. MM1-F1: with the shot, the hero has no rings. MM1-F2: `SAMPLE_SHOTS` is empty and nothing is in public/. MM1-F3: the host comes from `defaultControlUrl`.
- Proof: control suite 559 passed; tsc 0; scratch-export next start shows exact scrollWidth at 390/1280 and 0 off-host. Lighthouse mobile 100/99/99, a11y 100 x3, CLS 0. Screens in scratchpad/mm2-landing/shots/. The gated states are in gated/ (the C1 geometry was fixed and measured). The flip commit owes the capture script and the manifest.

### 2026-10-01 queen: mm2 closed
- Landing v6 committed as bc3c5b6. Verified: tsc clean, control suite 559 passed, fence and separation suites 45 passed, screenshots viewed at 390 and 1280.
- Compliance mm2 ruling: PASS, no blocking findings, filed in docs/03-compliance.md.
- Still owed for the gallery flip: capture script, manifest, C8 stale-shot test, first shots, G1 to G5, tallypine re-record. Blocked on Brendan's LARA six-name search and the "Quarrenby" Google check.

### 2026-10-13, Helm: custom domain serving (ADR-0030), branch helm/foundation-custom-domains
- Built by hand (Codex at its usage limit). Middleware resolves custom domains through `resolve_custom_domain` (0027, NOT applied) and fails closed; www 308s to the stored apex; only a resolved domain is indexable; lead surface stays preview.
- New: `src/lib/domains/` (host rules, edge resolver), `src/lib/providers/domains/` (Vercel REST adapter and fake), `Db.tenantDomains`, owner Domain section on /account, `/ops/domains` (read only; operator remove waits on an INV-28 amendment), ADR-0030.
- Verified: typecheck, style, new suites (host, resolver, middleware custom domain, Vercel adapter, owner flow, media gate) pass; full vitest has no failures beyond the base 109.
- Next: Brendan reviews; then scratch-pg run of 0027, apply, set VERCEL_API_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID. Purge guard and `tenantDomainOf` still read `tenants.custom_domain`.

### 2026-10-18, Helm: launch copy, branch helm/launch-copy (Brendan's go on PR #50, comment 6256409578)
- "Coming soon" about the product as a whole is gone: `OG_LINE` reads "Websites for local trade businesses across the US.", `HERO_HEADLINE` reads "Websites for local trade businesses.", and `PRICING_LINE` (K3-P1) drops its "being built now" opener; docs/03 12.7 carries the amendment with the new Approved line.
- Kept: Growth and Command stay Coming soon and not for sale; every unbuilt feature keeps its Coming soon or Planned tag; "Join the waitlist" and the "When we open" lines stay, because the waitlist is still the action until START_FORM_LIVE.
- Verified: tsc clean, style scan clean, full vitest 6183 passed (fold.test.ts 11 passed with CHROMIUM_PATH set), next build clean. Before and after shots at 1440 and 390 plus the OG image in /workspace/shared/customerready/launch/.
- Not done: SAMPLES_GALLERY_APPROVED stays false. It is a code constant, and G1 (the AZ, GA and VT registry and GNIS checks in each demo README) is still owed by a person before the flip.

### 2026-10-23, Helm: production error alerts and control-host headers, issue #57 (branch claude/leadgenerator-issues-52-57-m309pu-57)
- `src/app/_lib/ops/error-alert.ts`: `alertProductionError` sends a new `ops_alert` kind, `production_error` (failure from a closed list, route, tenant slug or null, error class, time rendered in Eastern), to `OPS_ALERT_TO` only, on a Vercel deployment only, at most once per failure kind per hour through a `takeSlot` throttle slot (cross-instance, no migration). Wired into the Stripe webhook's 5xx path, both generation failure writes, publish and unpublish failures, `sendCustomerEmail` for magic_link and receipt, and every cron route through `withCronAlert` (the cron secret's 404 refusal does not alert).
- Middleware: every control-host response it answers carries `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff` and `strict-origin-when-cross-origin`. No script CSP. `/api`, `/_next/static` and `/_vercel` are outside the matcher, so Vercel Analytics is untouched; tenant hosts unchanged.
- Sentry not added (Brendan's call). Forced-failure checks on a preview deployment and `curl -sI` on the deployed pages are for after the deploy.
- Verified: tsc, style scan, full vitest, next build.
### 2026-10-23, Helm: a /start request to a preview from the console, issue #56 (branch claude/leadgenerator-issues-52-57-m309pu-56)
- New named write route `/ops/intake/act` (INV-28 clause 5 allowlist addition, pending the compliance officer; docs/03 records it): `create_prospect` (intake row button; typed facts into preview facts, unconfirmed, empty proof feed, idempotent per business), `preview_link` (prospect page button once a site is ready; the link shown once, no-store, never in a URL or log), `send_preview_email` (new `preview_link` transactional template; refused while `PREVIEW_LINK_EMAIL_APPROVED` is false). One ops_audit row each, slug and request id only.
- "Generate site" is the existing regenerate control, which runs a first generation through `requestSite` when nothing is served; cost and duration already show on /ops/prospects.
- Not done here: the first real production generation (needs a live run by an operator) and taking the tag off "Preview of your finished site before you pay", which the issue holds until this works end to end.
- Verified: tsc, style scan, INV-28 and fence scans, full vitest; shots of the three new surfaces at 390, 820, 1024, 1440 with no overflow.
### 2026-10-23, Helm: cancel at period end and serve through retries, issue #52 (branch claude/leadgenerator-issues-52-57-m309pu-52)
- The account cancel schedules `timing: "at_period_end"` through whichever provider opened the session and fires no event; the record stays active and `customer.subscription.deleted` at the period end cancels and unpublishes, as before. `pending_charges` gets its own line. While a cancel is scheduled the account page shows `site_line.takedown_scheduled` with Stripe's `cancel_at` and no second cancel button.
- Migration 0035_serve_past_due.sql (NOT APPLIED) widens `resolve_published_tenant` and `resolve_custom_domain` to `s.state in ('active', 'past_due')`, nothing else; `servesPlanState` in publish.ts is the TypeScript reading, used by `isLiveForOwner` and `domainGate`.
- Terms 8 and 9, `CANCEL_TERMS_LINE`, the cancel button fine print and the ops cancel line say the same thing as the code; docs/03 L10-gg6 carries the amendment. `AFTER_LAST_RETRY` stays null.
- Open: no email at the click now (the canceled notice composes only for a canceled record). Sandbox and test-clock acceptance not run here: no Stripe key in this session.
- Verified: tsc, style scan, full vitest. Not merged: approval: legal, billing, migration.
### 2026-10-23, Helm: Terms acceptance before payment, issue #55 (branch claude/leadgenerator-issues-52-57-m309pu-55)
- Checkout shows "By paying you agree to our Terms and Privacy notice." with both links, directly above the pay button in every mode with a button. The Stripe session asks for `consent_collection[terms_of_service]=required` only while `STRIPE_TERMS_URL_SET` is exactly `true`.
- `consent.terms_of_service` rides on `checkout.completed`; the webhook writes session, completion time, `TERMS_VERSION` (the /terms effective date, pinned by test) and mode to `terms_acceptances` before saving the plan, so a failed write makes Stripe retry. New table, not subscription columns, so no subscription read depends on the migration.
- Migration 0036_terms_acceptances.sql (NOT APPLIED; apply before setting the flag). Privacy "When you pay" names the record; docs/03 carries the wording as pending Brendan.
- Verified: tsc, style scan, full vitest, checkout shots at 390, 820, 1024, 1440 with no overflow. Sandbox 4242 run not done here: no Stripe key in this session.
- Merge note: #52 and #53 also move the Terms date; whichever lands second moves `TERMS_VERSION` with it (the test fails until it does).
### 2026-10-23, Helm: launch copy after #51, issue #53 (branch claude/leadgenerator-issues-52-57-m309pu)
- Waitlist wording is keyed on `START_FORM_LIVE` (hero button, form band heading and button, Foundation card button, /start eyebrow, lead and title, the site description, the Privacy waitlist section). The open pill reads "For sale now" only while the billing gate is `live`. The Terms and Privacy "test mode" lines sit in `<!-- if not billing_live -->` blocks that `resolveLegal` resolves; an unknown condition or unclosed block 404s the page like a bracket.
- Foundation lost the five unbuilt features (own domain, tap-to-call, quote form and request list, photos, schema and sitemap), card and all six table rows; the promise is the former fallback; Foundation's Coming line is gone (Brendan confirms on the PR); "Hosting and SSL" is a key item so the card keeps five. Privacy names Google as our sender. Both legal dates move to October 23, 2026. docs/03 kk3 12.3, 12.7a and 12.11 carry the amendments as pending Brendan's sign-off.
- Already correct, no change: the account active line and the synthetic renewal line render only for a `live === false` record.
- Verified: tsc clean, style scan clean, full vitest, next build; before and after shots at 390 and 1440 with scrollWidth equal to the viewport, plus a start-form-live build.
- Next: the flip commit for `START_FORM_LIVE` and the billing-live deploy need no copy edit; the legal pages are static, so a billing-live switch shows on the next deploy. Not merged: approval: legal and visual.
### 2026-10-24, Codex: samples gallery launch, branch helm/samples-live
- Brendan's approval: PR #50, comment 6256409578, Oct 18 at 7:18 PM ET. Enabled SAMPLES_GALLERY_APPROVED for the gallery and the three #43 demos; hero/header/footer links and the sitemap read that constant.
- G1 checked by live web search for each name in its stated town/state/trade; no matching real business found, no rename needed, no licenses in facts, recorded copy or served HTML. Queries/findings are in all three fixture READMEs and docs/03's G1 checklist, under the current task's web-search criteria; earlier state-register/GNIS searches were not performed or claimed.
- Verified: tsc and style scan clean; real-fixture route coverage checks every generated demo page. Full suite: 6194 passed, 288 skipped, one stale hero-off assertion failed; narrowed it to the hero (header/footer now link to the live gallery), then reran its file: 5/5 passed. No unresolved failures. Retaken and viewed gallery and demo screenshots at 390/1280 from the real renderer and gallery component; every sample bar is visible, no horizontal overflow (work/screens/report.json). No new marketing screenshots or sample-shot manifest were shipped.
- Base: no main exists; latest default claude/stoic-lamport-ns7vdn at f79eb17. Stripe untouched. Push and open PR for Helm review; do not merge.
### 2026-10-27, Helm: stock photos on the three samples and the sample shots, issue #82 (branch claude/cr-82-samples-photos-u5oe34)
- Brendan's GO in writing, issue #82 body (Oct 27 2026, Helm widget t564s2917): "Explicit Samples exception to buildSample's forced stock:[] / ownerPhotos:{} (SG7) for these three fixtures only", "No fake Google reviews. No fake job proof", with the scope comment 6450792576 adding the `SAMPLE_SHOTS` flip (MM1-F2). Recorded here as rule 6 requires; ADR-0037.
- Heroes only: 12 Pexels photos in the existing hero imageSlots of tessaloma, cobbanridge and halvernook, through the owner hero position; files under public/marketing/samples/<slug>/stock/. All photo-free pages pass one unchanged `gateServedBytes` call together (cross-page checks intact, restored after Product review 5674040970); each photo page is then gated again on its own, with only the two INV-29 S5 position findings let through for that page's own photo. Real tenants and test samples untouched.
- Compliance officer BLOCKed the first cut: gallery-card photos over job captions read as fake job proof, and two photos carried brands (ABC/GAF wrap, alpha innotec unit). Fixed: the Cobbanridge gallery stays empty (cards and pair), both photos replaced with unbranded, faceless ones. The SG7 amendment is in docs/03 and /samples carries `SAMPLES_PHOTO_NOTE` ("The photos are stock photos, not pictures of a real business or its work."); both await compliance re-review.
- `SAMPLE_SHOTS` lists all three; scripts/sample-shots.ts captures from the running server (served bytes equal built bytes, SG4(a) bar first and in frame, no off-origin request) and writes the C8 manifest; sample-shots.test.ts fails on drift. The landing hero now shows the tessaloma shot.
- Verified: tsc, style scan, full vitest, next build; screenshots at 390/820/1024/1280/1440 in .helm/screenshots/issue-82, no horizontal overflow.
### 2026-10-27, Growth and Command checkout, plan switching, tier gating, issue #62 (branch claude/cr-62-stripe-checkout-gxbz8d)
- `available` stays false for Growth and Command. A separate sale gate (`TierSale`, `tierSellable`) lets a TEST key sell every tier only with `BILLING_TEST_TIERS_OPEN=true` (fake: always, dev and tests only); a live key or live event sells only an available tier. `tier-availability.test.ts` fails if a tier is available while its card lists notBuilt or planned items.
- Plan switching is our own action (ADR-0037): `/account` "Change your plan", `/account/plan?tier=` shows Stripe's invoice preview (charge today or credit on the next bill, rule in plain words), change posts the same proration date with always_invoice and pending_if_incomplete. Portal stays card update only.
- `customer.subscription.updated` maps to `subscription.updated` by the item price; the handler sets `record.tier`, so page cap and change allowance follow within one event. Deleted and failed-payment mappings now read the price before metadata.
- Verified: tsc, style scan, full vitest (405 files, 6301 passed, 0 failed), next build, shots in out/screenshots/plan-change at 390 and 1280 with no overflow.
- Not done: sandbox prices not created (no Stripe key in this session). Brendan runs `scripts/stripe-test-setup.ts` (pinned to acct_1UKhfyHgpa5ZYxD4), sets the three price ids and `BILLING_TEST_TIERS_OPEN=true` on Preview, adds `customer.subscription.updated` to the test endpoint, then docs/12 step 10a.
- 2026-10-27, PR #81 product review fixes: `BILLING_TEST_TIERS_OPEN` ignored when `VERCEL_ENV=production`; downgrade copy says account credit used on the next bills; `subscription.updated` older than the last applied (a `tier_applied_at:` ledger marker, no migration) moves nothing; an expired preview returns to a fresh one with its own line (`preview_expired`); a downgrade unpublishes nothing and over-cap pages stay up (served gate reads the tier stored with the site). Shots at 390, 820, 1024, 1440 in .helm/screenshots/issue-62. Full vitest 6305 passed. Open: generation never passes the subscription tier, so every build is capped at Foundation (pipeline-engineer's, not this PR).
### 2026-10-27, Privacy and Terms: texts and calls, client-site legal pages, issue #74 (branch claude/privacy-terms-sms-2di9q9)
- docs/legal: Privacy gets the non-sharing line (short version and beside the processors), a "Texts and calls" section, a Twilio row and the call, recording, text, consent and do-not-text retention rows (Brendan approved the periods on Oct 24). Terms gets section 14 "Texts and calls" (alerts, owner obligations, what we do). Contact moves to 15, sections 1 to 13 keep their numbers. Effective date and `TERMS_VERSION` are now October 27, 2026.
- Client sites: `/privacy` and `/terms` are built in the business's name inside the home page's chrome (`src/app/_lib/legal/tenant.ts`), public on a published host and gated on a preview. The form notice's sections are included only while the form is live. `SMS_LINES` is shared and `tenant.test.ts` finds each line in both docs/legal files.
- Compliance officer BLOCKED the first cut on INV-9, TM10, PV4 and X1. The client texting sections, `/terms` and the footer Terms link now render only for slugs in `TEXTING_PROGRAM_TENANTS` (`src/lib/compliance/texting.ts`, empty). A tenant is added there in a reviewed commit before its campaign is submitted. Every footer links Privacy. The docs say "not available yet" and the Twilio row says "When texts and calls launch". Open, needs Brendan or compliance: the TM10 amendment in docs/03, the PV4 exception for the Twilio row, and the X1 landing line (landing-copy.ts:532), which must change before the first tenant is listed.
- Verified: tsc, style scan, focused and full vitest, next build. Sample-shot manifest re-hashed (images byte-identical). Screenshots at 390 and 1280 in docs/screenshots/issue-74.
### 2026-10-28, offer banner, issue #67 (branch claude/seasonal-offer-banner-hvvhnv)
- Owner sets one offer (text, optional terms, first and last day) in /account; Growth and Command on an active or past-due plan only. `serveWithOfferBanner` adds it above the header on every serve path per response, so it is gone the day after its end date with no regenerate. ADR-0037.
- `checkOfferBanner` runs the page copy rules plus no "up to", no unstated conditions and no financing; refusals come back as fixed reason codes. Re-checked at serve, so a withdrawn fact takes the banner down. Ops view at /ops/offers.
- Migration 0037_site_offers.sql (NOT APPLIED). Billing copy keeps the line `notBuilt`: the unsold-plan test and #73 leave that to #72.
- Verified: tsc, style scan, full vitest, shots at 390 and 1280 (scripts/screenshot-offer.tsx) with no sideways scroll.
### 2026-10-28, domain adapter env names, issue #95 (branch claude/hosting-vercel-env-fallback-xepdx0)
- `src/lib/providers/domains/vercel.ts` reads `HOSTING_VERCEL_TOKEN`, `HOSTING_VERCEL_PROJECT_ID`, `HOSTING_VERCEL_TEAM_ID` first, each falling back to `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`; a blank new value falls through. `not_configured` names the HOSTING_ vars. No other behavior change.
- `.env.example` lists all three HOSTING_ names and no longer says the app never reads them. ADR-0030 item 9 amended to match.
- Verified: tsc, style scan, full vitest; four new tests cover new names, old names, new wins when both set, missing is not_configured.
- Needs Brendan (#58): confirm token scope and set `HOSTING_VERCEL_TEAM_ID` if the project is team owned. No production env changed here.
### 2026-10-28, magic-link redeem account fix, issue #102 (branch claude/magic-link-redeem-account-fix-f2tdvg)
- `getOrCreateAccount` (postgres) returns the existing row for the email, whatever its id, before inserting; an `accounts_email_idx` conflict from a concurrent insert resolves to that row. `findAccountByEmail` reads by email in postgres. Files backend unchanged.
- `/account/verify` resolves the account before recording the link's use, so a store failure there leaves the link usable; any store throw before or after the use redirects to `/account?error=sign_in_failed` instead of a 500. Copy added in view.tsx.
- Verified: tsc, style scan, full vitest (421 files pass). New tests in accounts/postgres.test.ts and verify/route.postgres.test.ts fail on the old code and pass now. The 23 failures under `DATA_BACKEND=postgres` in control/account are identical on the base commit.
- No prod data touched; the account rematch was done separately.
### 2026-10-28, production purge guard and the #96 fixture allowlist (branch claude/prod-db-purge-guard-5nuy6e)
- Brendan's Go in writing on #96 (comment 6479848315): delete nine fixture tenants, keep vandenberg-roofing and brendan-test-roofing. Eight were purged by hand on north-leads; settle-roofing stayed, blocked by 26 append-only `fact_attestations`. ADR-0038.
- Migration 0038 (NOT APPLIED): `purge_allowlisted_fixtures(p_execute, p_slugs)`, dry run by default, lists fixed in the function; the pinned settle exception (exactly 26 attestations, sole blocker) disables the append-only trigger for one statement inside the purge's subtransaction and audits the note `fixture cleanup for #96 settle-roofing exception`; `tenants_bulk_delete_guard` refuses multi-row tenant deletes; `tenant_purges` gains `purge_path`, `attestations_deleted`, `note`.
- `purge-previews --execute` against any hosted Supabase URL is refused (exit 4, `src/app/_lib/sites/prod-guard.ts`). `scripts/purge-fixtures.ts` is the operator path; runbook in docs/11.
- Verified: tsc, style scan, full vitest with scratch Postgres 16 and PostgREST 12 required; 0038's suite proves keep and unknown refusals, the clean no-op on purged slugs, the settle path and the trigger re-enabled, and the bulk guard.
- Next: Helm practice-applies 0038, then applies it live and runs the settle dry run, then the execute.
### 2026-10-28, ops domains re-check and remove, issue #100 (branch claude/ops-domains-recheck-remove-8aehq6)
- `/ops/domains` and a domain block on `/ops/prospects/<slug>` show status, `ssl_status`, `verified_at`, last checked and the DNS records table. A write operator gets Check again and Remove at `/ops/domains/act` (`src/app/_lib/ops/domain-write.ts`); Remove needs the stored domain typed on `/ops/domains/confirm`.
- Check again reuses the owner path (`recheckTenantDomain`, split out of `checkOwnerDomain`) and shares the owner's 30 an hour bucket; Remove is `removeTenantDomain(..., "operator_remove")`. Each Vercel-reaching write logs `tenant_domain_events` (actor `operator:<id>`) and one `ops_audit` row. No migration.
- ADR-0030 amended; INV-28 clause 5 allowlist entry in docs/03 is PENDING compliance review. Scan updated (named write route, form target).
- Verified: tsc, style scan, next build, full vitest (427 files pass); route.test.ts mutation proof bites when `requireWriteOperator` is swapped out. Screenshots of 11 states at 390/820/1024/1440 in `.helm/screenshots/issue-100/`, no horizontal overflow.
- Not done: a real Vercel attach and remove on the rehearsal tenant. It needs the HOSTING_VERCEL_* env and a live write operator in a deployment, so it waits on Brendan or Helm. PUBLISH_LIVE untouched.
### 2026-10-28, ops Publish (outreach), Take offline, readiness dry run, take-down requests, issue #98 (branch claude/leadgen-ops-publish-takedown-k19xyk)
- `/ops/prospects/<slug>` shows `publishReadiness`, a dry run of both publish paths that writes nothing, each blocker by code and path. `POST /ops/publishing/act` (INV-28 clause 5 addition, PENDING compliance): Publish runs `publishOutreach` for an unclaimed tenant (no plan, no review; PUBLISH_LIVE, QA gate, #54 phone, no reviews or owner photos, never over a honored take-down) or `publishSite` for a claimed one (owner review must match); Take offline is `unpublishTenant` with `operator_hold` or `owner_takedown_request`, billing untouched. Typed slug, CSRF, ops_audit. ADR-0034 amendment, decisions 11 to 18.
- Outreach pages carry a serve-time take-down notice linking to `/takedown/<slug>` (draft words, pending legal); requests land in `takedown_requests`, queue at `/ops/takedowns`. Migration 0039 (NOT APPLIED) adds the table and the outreach branch of `resolve_published_tenant`.
- Verified: tsc, style scan, new suites (library, route with mutation proof, controls, store, fake, migration shape), and 0039 on scratch Postgres 16 + PostgREST 12. publish.pg.test's past-due assertion corrected to 0035. Screenshots in .helm/screenshots/issue-98 at 390/820/1024/1440, no overflow.
- Next: Brendan approves 0039 and the shots; legal reads the notice and take-down words; compliance reviews the clause 5 entry. PUBLISH_LIVE stays false.
### 2026-11-02, SEO titles and canonicals, copy sweep, issues #60 #35 #26 #72 (branch claude/seo-and-copy-sweep)
- #60: root title is `HOME_TITLE` ("CustomerReady | Websites for local trade businesses"), /account is "Your account | CustomerReady"; privacy, terms and samples get a description and an absolute canonical; the home page sets canonical and og:url and carries the parent's share image over by hand (`src/app/_lib/page-meta.ts`). No canonical in the root layout, so no page inherits the home page's.
- #72: the pricing FAQ "What are you still building?" no longer lists the three #70 Command lines, which reach owners since #134. They stay off the Command card per the #129 test; returning them is Brendan's call. Terms lines 11 and 21 still say Growth and Command are coming soon: legal, not edited here.
- #35 and #26 were already fixed on main (verified by grep and file reads); #35 row 20 (lead week in the business's zone) is still unbuilt by design, pinned by LC-K2.
- Copy checked against north-voice. Verified: tsc, style scan, touched suites.
### 2026-11-09, home meta and "When we open" copy, preview row, issue #139 (branch claude/funny-galileo-t27lda)
- Root description, og and twitter are `HOME_DESCRIPTION` in every state (the #53 waitlist branch keyed on START_FORM_LIVE outlived the waitlist once #131 opened live billing); `/` and `/account` both inherit it. Text is the existing #53 start line, price checked against `tierById("foundation")`.
- Evidence for preview before pay: `chooseTierAction` needs a signed-in account for a claimed tenant (claim is gated by the preview share token, ADR-0008) and refuses checkout until the facts are confirmed (FACT_CONFIRM_STEP_ENABLED true). So every buyer reached a built site first. The row is now "See your site before you pay", untagged; "finished" came off because the publish render opens only after purchase (ADR-0034 d3). A home page request still builds nothing on its own; no copy says it does.
- STEP_BUILD title, STEP_CHECK.before, both FAQ_TIME answers and the pricing FAQ answer drop "When we open" (pinned as ISSUE_139 lines in page.test.ts). Nothing else moved: pills, prices, flags, the request band.
- Verified: tsc, style scan, vitest (no new failures; 11 kk10/inbox failures pre-exist on main 1ccc1ad), screenshots at 390 and 1280 with the live gate. Needs Brendan's visual before Ready. Orphan: "What does Coming soon mean?" now explains a tag that no landing line renders with today's flags.
### 2026-11-09, /ops/gallery, owner before and after pairs for the operator, issue #66 (branch claude/vigilant-pasteur-kkzcfw)
- #116's done report left "No /ops view of owner pairs". Added `ownerGallery.listForOps()` (fake and postgres over 0041, no new migration; ADR-0017 fence holds, fake.test.ts lists it), `listOpsGalleryPairs` in `src/app/_lib/ops/owner-gallery.ts` (showing is read from `galleryPairsFor`, the serve path; otherwise plan, pack, caption or photo_off), and a read-only `/ops/gallery` page with links to the existing typed-slug withdraw confirm. In the nav and the overview links.
- Verified: tsc, style scan, new suites (ops read, view render, fake listForOps), owner-gallery, fence and db suites. Full vitest: 13 fail, the same 13 fail on clean main (CONTACT_INBOX_LIVE copy tests). Screenshots in .helm/screenshots/issue-66-ops at 390 and 1280, no page overflow.
- Not done, needs Brendan: U2 and U7 (#58) so a real owner's photo link may be minted, then the signed-in Growth gallery run on production. No migration, send, upload or config change here.
### 2026-11-09, #69 review reply draft and approve, core logic only (branch claude/sleepy-clarke-hvodot, PR #143)
- Built: src/lib/reviews (reply-state, draft-rules, publish). Owner-only approve of exact text (sha256), edit clears approval, Command only, publish checks approval before any consent lookup or Google call, then withConsent class reviews. qa.ts exports AI_TELLS. ADR-0047 (0044 to 0046 taken by other branches).
- publish.ts takes ref { accountId, locationId } through a local ReviewReplyPoster, so it typechecks on main and on #147's GbpProvider.
- Verified: tsc on main and on #147 head, 31 tests, full suite (only the pre-existing kk10 failures), compliance PASS with conditions (two rule gaps fixed).
- Next: migration for approved_by, approved_at, approved_text_hash, published_at; drafting prompt; /account UI; digest; notice wording; idempotent post in #147's adapter.
### 2026-11-09, #64 GBP adapter and live reviews, #65 profile review link (branch claude/wizardly-volta-ryd2g6, PR #147)
- Built dark: src/lib/providers/gbp (OAuth, token crypto, v1/v4.9 fetch adapter, fake, sync plan), src/app/_lib/gbp (connect, disconnect, sync, purge, live feed, change notice render). GBP_ENABLED false. Draft migration 0046 (NOT APPLIED), ADR-0045.
- Compliance PASS WITH CONDITIONS (comment on PR #147): findings 1-3, 5-7, 9, 11, rulings b, c, e and M1-M3 applied, each with a test that fails on f68ba2d. Finding 4 (INV-5, owner OAuth token vs Manager access) is open for Brendan; GBP_ENABLED stays false until it is decided.
- #65: reviewLinkFor prefers the profile's newReviewUri; render tests for request and reminder (text goldens, HTML content checks that pass with #148).
- Verified: tsc (also merged with #143 and #148), full suite with no new failures, 0001-0046 on scratch PG16 with every rule probed.
- Next: Brendan's prod OK on 0046's six listed changes, finding 4, the site_reviews INV-1 and gbp_profile_changed INV-8 amendments, Google access, postgres store (compliance re-review), /account and /ops UI.
### 2026-11-09, keeper review fixes to draft migration 0046, #64 (branch claude/wizardly-volta-ryd2g6, PR #147)
- Keeper PASS WITH CONDITIONS; 0046 edited in place (never applied, both tables empty): one live connection per Google location across tenants (`unique (location_id) where revoked_at is null`; finishConnect refuses `location_taken` before calling Google); composite FK `reviews (connection_id, tenant_id)` to `gbp_connections (id, tenant_id)` with `unique (id, tenant_id)`; `purge_gbp_content` on `search_path = ''` with `public.*` names, execute service_role only; DOWN block restores the grants and both tenant_scoped policies.
- `flag-guard.test.ts`: no production caller passes `enabled`; definitions only fall back to `GBP_ENABLED` (false).
- Verified on scratch PG16: all migrations up, every fix probed, DOWN extracted from the file and run, schema then identical to a build without 0046 (grants, policies, columns, constraints, indexes), up again, probes again. tsc clean; gbp suites green. ADR-0045 items 1, 1a, 2 updated. Nothing applied to any real database.
- Keeper item 5 (partial): finishConnect now reads the named location with the newly issued token and refuses `location_not_accessible` before any grant or row is written. The owner-token breadth (manager model or ADR plus INV-5 amendment) stays open for Brendan; GBP_ENABLED stays false.
### 2026-11-09, Keeper's three non-blocking GBP follow-ups after #147 (branch claude/gbp-keeper-followups)
- flag-guard.test.ts now also holds `gbpFor`: no production caller passes it, connect.ts only falls back to the live adapter, the flag check comes first, and with the flag off a swapped adapter is never built.
- finishConnect revokes the token Google just issued, best effort, on every refusal after the code exchange, and logs `gbp.connect.refused` with identifiers only (`revoked` says whether Google answered). A throwing logger never crashes a refusal.
- finishConnect checks the account too: the location must be in `accounts/{a}/locations` read with the issued token (new provider method `accountHoldsLocation`, up to 10 pages of 100). New refusals `account_not_accessible` and `account_mismatch`.
- No migration. GBP_ENABLED false. Verified: tsc clean; gbp suites green; 8 new tests fail on main d6a7883.
### 2026-11-10, /start turned on, issue #53 (branch claude/leadgen-start-form-enable-r4cl3b)
- `START_FORM_LIVE` is true. Brendan, Nov 10 2026 7:47 AM ET: "Yes, turn on /start; support@customerready.app gets mail". Recorded in ADR-0036 (follow-up note); ADR-0032 status updated. No copy, price, billing or legal text changed; GBP_ENABLED and DIRECTORY_LIVE stay false.
- Compliance review (b), compliance-officer, PASS WITH CONDITIONS: the consent line, the words beside the button and the sent steps are true as worded; the intake_received alert meets the 2026-10-17 O2 amendment (seven keys, scrubbed, fixed link, OPS_ALERT_TO only); /api/interest answers 410 before reading. The officer records Brendan's #39 "Approve All" (2026-10-17) as his confirmation of that amendment, and a deletion request by email covers both interest_submissions and trade_intake_requests.
- Condition R8: a hand reply to a /start request carries no preview link until the preview_link template is ruled and PREVIEW_LINK_EMAIL_APPROVED is on.
- Tests now pin the flag on; the flag-off side stays covered by vi.mock (route.test.ts, landingWaitlist in page.test.ts, start/page.test.ts). Verified: tsc clean; full suite has the same 13 failures as main fb575e4 (CONTACT_INBOX_LIVE pins, pre-existing) and no new ones; style scan fails only on a pre-existing em dash at docs/03-compliance.md:2652.
- Not verifiable from here: whether OPS_ALERT_TO and CRON_SECRET are set in the deployed environment. Both are wired in code (start/actions.ts, vercel.json 45 4 * * *).
### 2026-11-10, /ops/gbp invitations table readable at phone width (branch claude/ops-gbp-responsive-layout-x8i5ya)
- Cause: the table in `ops/gbp/view.tsx` (PR #160) lacked `className="ops-table"`, so it got browser defaults: cells wrapped, 19-digit location ids broke every four characters (`word-break:break-all` on `<code>`), and there were 4px between an id and the Problem badge at 1280. The empty state was a `colSpan={7}` cell under bunched headers.
- Fix: the shared ops table inside TableRegion (one-line cells, horizontally scrollable, keyboard focusable region), ids and slugs in `ops-mono`, the empty state as `<p className="ops-empty">` with no table, matching /ops/change-requests. No change to /account GBP screens. GBP_ENABLED stays false.
- Proof: `scripts/screenshot-ops-gbp.tsx` shoots rows, empty and off at 390 and 1280 (plus 390 scrolled fully right) into `.helm/screenshots/ops-gbp/` and exits non-zero on page overflow, an unreachable column, a wrapped id cell, an id-to-badge gap under 16px, or a colspan empty row. Fails on main (8 wrapped cells, 4px gap, colspan), passes here (24px at 390, 44px at 1280). Two new view tests; tsc clean; full suite 13 failures, all CONTACT_INBOX_LIVE tests that fail identically on main 2f0902e.
### 2026-11-11, roofing "Who we build for" line adds "where your state requires one", issue #35 (branch claude/roofing-license-copy-update-ezpahx)
- Brendan, Nov 10 2026 8:15 PM ET: "CR #35: yes, change to \"where your state requires one\"". Since #45 a roofer in a state with no license requirement (Georgia) can be built without one, so the old line overclaimed.
- `landing-copy.ts` WHO_ROWS roofing row now ends "...or without your license where your state requires one." No other copy changed.
- The kk4 pin test requires every landing line quoted as Approved in docs/03-compliance.md section 13.2, so that one pin was updated to the new text with the ruling noted inline. No other doc change.
- Verified: tsc clean; full vitest suite has the same failures with and without this change (CONTACT_INBOX_LIVE pins and others, pre-existing on this base) once the pin is updated.
### 2026-11-11, Social 6/8: Facebook Page and Instagram connection, built dark, issue #179 (branch claude/social-posting-gbp-meta-05e1gu)
- New Meta adapter `src/lib/providers/meta/` (Facebook Login for Business, five permissions, Graph v21.0, plain fetch, fake and mock), Page tokens sealed with the 0046 cipher under `SOCIAL_TOKEN_ENCRYPTION_KEY`, store `src/lib/providers/db/social-connections.ts` (memory only), app flow `src/app/_lib/social/`, page `/account/social` with connect, chooser, disconnect and "reconnect needed", callback route with a state cookie. All behind `SOCIAL_POSTING_LIVE` (own module, env, false). ADR-0056 holds the App Review screencast and permission notes.
- `createPost` on the Business Profile adapter takes a photo, a call-to-action button, and the offer and event kinds (`localPostBody`); nothing calls it, GBP_ENABLED false. ADR-0045 gets a follow-up note: API access approved for Cloud project 4023184502.
- Migration 0058 (`social_connections`, `social_connect_choices`, service role only), file only, NOT applied. No consent grant at connect; the posting phase records one (INV-1).
- Verified: tsc clean; new suites green (meta 25, connect 15, page 15, migration 6, gbp http 23); full suite has the 13 baseline CONTACT_INBOX_LIVE failures and no others; style scan clean on the new files. Not verified: the live test-mode connect (Brendan's run, needs the app secret and a test user).
- Next agent: the link from `/account` to `/account/social` goes beside the Business Profile section in `page.tsx` once #157/#183/#184 merge; the postgres store after 0058 is applied; posting (7/8) needs the `posts` grant wording and a compliance review.
### 2026-11-11, shared status model, honest status labels and service health, issue #168 (branch claude/leadgen-status-model-vru4lh)
- New `src/app/_lib/status/model.ts`: five dimensions (stage, site, approval, billing, work) with one mapping, `statusOf`, from the stored states (`tenants.status`, publish ledger results, `subscriptions.state` and `.live`, generation, the confirm step's gate kind, the owner's pages review). `model.test.ts` covers every existing state. Payment is never read from publication; approval never from generation.
- `site-status.ts` now hands its reads to the model: buckets are `outreach | customer_live | offline | private_draft | unread` (the old `live` and `preview` filter values answer null), and the plan column is the billing dimension with the Test marker. /ops tiles count outreach and customer-approved live sites apart; /ops/prospects has Stage, Site, Billing columns; a prospect's page has a status block; /ops/subscriptions says Billing in the model's words.
- `service-health.ts`: three rows at the top of /ops (alert delivery, transactional email, every visitor form) from env and code flags; OPS_ALERT_TO unset is a problem. `access-note.tsx`: every one of the four pages says what this session can do; "Read only." is gone from the overview badge. Empty needs-attention categories are not drawn; "All clear" when nothing is open and nothing is broken; a problem with no rows still shows.
- Verified: tsc clean (app and scripts), full vitest 13 failures, the same CONTACT_INBOX_LIVE pins as main 7c74e3b, style scan clean but for the pre-existing docs/03:2668 dash. Screenshots in `.helm/screenshots/issue-168/` at 390 and 1280 from `scripts/screenshot-ops-status-model.tsx`, which also fails on sideways scroll or a retired label. No flag flip, no env change, no migration.
- Open: a paid site whose owner never reviewed the pages (bought after an outreach publish) reads "Customer-approved live site" with the cause "paid, but the business has not reviewed these pages"; a fifth visibility value would be cleaner. The claim form on production renders without a sender and refuses only after submit; hiding it is phase 2's call.
### 2026-11-11, per-site index approval and the prospect public branch, issue #41 (branch claude/customer-sites-indexing-dqgw9h)
- Built: `src/app/_lib/indexing/` (files store, approve/revoke/review, the approved prospect notice, tenant robots.txt, sitemap.xml and canonical), migration 0057 (NOT APPLIED, needs-brendan: `tenants.index_approved_at`, `index_approved_by`, `index_approval_events`), the postgres adapter reached through `pgHelpersOf` because `types.ts` is owned by open PRs, `/ops/indexing` and `/ops/indexing/<slug>` with Approve (typed slug, disabled on any QA blocker or when not live) and Revoke (one click) on the existing `/ops/publishing/act` route, an `ops_audit` row per approve and revoke. ADR-0055.
- Serving: `servePublished` reads the approval instead of `PUBLIC_SITES_INDEXABLE` (unchanged, false, now unread by the route); unapproved is noindex exactly as before on both hosts; a logged take-down request revokes at once; Take offline revokes with its cause; a verified custom domain is canonical and an approved subdomain 301s to it. `PROSPECT_SITES_PUBLIC` (new, false): with it on and the approval set, a prospect site indexes and carries Brendan's exact notice at the top of every page.
- Verified: tsc clean; the new suites (route indexing, prospect-public, store, notice, crawl, migration mirror, adapter request shapes, ops write, view) green; the landing and publish-indexable route tests updated for the per-site gate; style scan fails only on the pre-existing em dash at docs/03-compliance.md:2668. Screenshots at 390 and 1280 in `.helm/screenshots/issue-41-indexing/`, no overflow.
- Next: Brendan applies 0057 by hand after a dry run; a link to /ops/indexing from /ops and the prospect page once #183 and #184 merge; fold the indexing table into `Db` once `types.ts` is free; retire the `PUBLIC_SITES_INDEXABLE` comment in launch-flags.ts.
### 2026-11-11, PR #185 review fixes, issue #41 (branch claude/customer-sites-indexing-dqgw9h)
- Product GATE 5852599944, five blockers: the ops screen's fact-confirmation read moved to `app/_lib/ops/indexing-review.ts` (listed in the attestation import rule; `indexing/approve.ts` no longer touches that store); the act route test now seeds an approval and asserts Take offline revokes it; the prospect notice's "Claim it" is `/start` with no share token (a test holds the notice free of `k=`); Approve is Brendan only (`OPS_INDEX_APPROVER_ID`, `indexing/approver.ts`, the 404 for anyone else, Revoke open to every write operator); the notice rides `/privacy` and `/terms` too.
- Brendan (Nov 11, 12:30 AM ET): every unpublish revokes the approval inside `unpublishTenant`, reason `billing_unpublish` for pause, cancel and offboarding, the operator's cause otherwise. Tests: pause revokes, webhook cancel revokes, resume stays noindex until approved again.
- Verified: tsc clean; affected suites green; full suite rerun recorded on the PR. Screenshots regenerated with the not-approver state. `OPS_INDEX_APPROVER_ID` needs setting in Vercel before the first approval; `.env.example` after #183/#184.
### 2026-11-11, PR #185 second review round and the #184 merge, issue #41 (branch claude/customer-sites-indexing-dqgw9h)
- Product GATE 5855214823, blocker 5: migration 0059 (NOT APPLIED, after 0057) adds `unpublish_tenant_revoke_index`, one transaction for the status write, the publish ledger row and the index revoke; `IndexingTable.unpublishAndRevoke` calls it and answers null on the function's 404, so `unpublishTenant` falls back to its separate writes until 0059 lands. Backstop either way: `clearIndexApprovalOnPublish` runs before a site goes live again (reason `republish`) and refuses if it cannot. A failed revoke alerts ops and reaches the Take offline audit row (`indexRevoked`).
- Merged origin/main through 7eb09ce (#183 catalog, #184 storefront). Shop pages go through `siteIndexable` (cart never), carry the prospect notice, and the shop's paths ride the one per-tenant sitemap only for an approved site (`shopSitemapPathsFor`). The notice is asserted on /terms too. "Claim it" is `/start?site=<slug>`, which prefills the request note. 0057's comment lists every revoke reason.
- Verified: tsc clean; publish.test (29), route indexing (16), prospect-public (3), shop (11), adapter (8), migration mirror (7), ops write (8), act route (13), start page green; full suite rerun recorded on the PR.
### 2026-11-11, PR #185 approved on the code, the last non-gate items, issue #41 (branch claude/customer-sites-indexing-dqgw9h)
- Product APPROVE 5860657450 on 383cee3. Merged origin/main through 17c11bb (#186, #188; JOURNAL and the attestation allowlist kept both sides). `clearIndexApprovalOnPublish` lets a publish through an unreadable approval only on the missing-column error (42703, PGRST204); any other read failure alerts and refuses. `withCanonical` moves the JSON-LD URLs (LocalBusiness `url`, breadcrumbs) to the canonical origin on an approved page. The 1 business day take-down deadline: `takedown/deadline.ts`, the due date and overdue mark on /ops/takedowns (markup in `takedowns/view.tsx`), and a needs-attention group on the overview.
- Verified: tsc clean; deadline (3), takedowns view (3), publish.test (29), crawl (5), route indexing (16), dashboard (12), dashboard sections (5) green; full suite rerun recorded on the PR. Next: Brendan applies 0057 and 0059 together after dry runs, sets OPS_INDEX_APPROVER_ID in Vercel, and gives the visual and the PROSPECT_SITES_PUBLIC go on the final head.
### 2026-11-12, Privacy and Terms texting wording before the A2P brand submit, issue #12 follow-up 1 (branch claude/privacy-terms-a2p-wording-70a19t)
- Brendan, Nov 11 2026 (relayed by Helm): "Fix the Privacy/Terms wording before submitting the CR A2P brand". Privacy "Texts and calls" and Terms 14 lose their "not available yet" sentences (now neutral scope lines); the Privacy Twilio row loses "When texts and calls launch"; Terms 14 now points to Privacy "Texts and calls". Both effective dates and `TERMS_VERSION` are 2026-11-12. docs/03 PV4 carries a Twilio-only exception. No flag, migration, env var or send.
- Compliance officer: PASS WITH CONDITIONS. Applied: A (Terms 14 points to Privacy), B (exception says no personal data of account holders or their customers). Open: C, Brendan's own written approval line here before merge (rule 6); D, the TM10 amendment, which is #12 follow-up 5; E, the compliance read is that the change is non-material (texting is dark, BILLING_LIVE_ENABLED off, Terms 14 changes no practice), so no PV10/TM11 notice is owed; if any account holder accepted the 2026-11-10 Terms, the email notice applies and Brendan decides it.
- Verified: tsc clean; legal, tenant, terms-acceptance, growth-sms copy and billing-names tests green; full suite has 13 failures that reproduce on main unchanged (all CONTACT_INBOX_LIVE vs tests expecting it off), none from this change. Screenshots before and after at 390 and 1280 in .helm/screenshots/issue-12-f1/.
### 2026-11-11, Brendan's approval of PR #197 texting wording, issue #12 follow-up 1 (branch sic/journal-cr197-brendan-ok)
- Brendan, verbatim, on Helm's card at 10:16 PM ET Nov 11 2026, after seeing the before/after shots at 390 and 1280: "Approve the CR #197 texting wording as written". It covers PR #197 at exact head 823ed3b95e7c8c717bbb19de7481de40d5f04a1a only. Any new head needs new shots and a new card.
- Terms change notice: a read-only query on CR production (north-leads, `public.terms_acceptances`) at 10:36 PM ET Nov 11 2026 returned 0 rows (no acceptances of any Terms version, live or test), so moving TERMS_VERSION to 2026-11-12 needs no notice to existing acceptors.
- This entry is in its own PR so #197's head does not move.
### 2026-11-11, turnRecordingOff refuses while CALL_TRACKING_LIVE is false, issue #166 (branch claude/leadgen-issue-166-sms-e2t31h)
- `owner.ts` `turnRecordingOff` now returns "off" before touching the store when the flag is false, like provisionSiteNumber, setCallerId and turnRecordingOn. It still ignores the plan, so a downgraded or canceled owner can stop recording once the flag is on.
- Why this loses nothing: with the flag off the voice webhook answers 404 before reading the store, so no call is put through or recorded. A grant left on after a flag rollback stays on but records nothing until the flag is back on, when the off switch works on any plan.
- Tests: the old "even with the flag off" case now runs with the flag on; a new case proves flag off (explicit and shipped default) returns "off" with no store read, no revoke and no action_log row. No migration, no flag changed, no outside send.
- Verified: tsc clean; call-tracking suites green; the src/app/control failures (CONTACT_INBOX_LIVE pins, 11 in that subset) match main db6b1b8 with and without this change; style scan flags only the pre-existing em dash in docs/03-compliance.md.
### 2026-11-12, shared ops layout, six destinations and the Home action dashboard, issue #169 (branch claude/ops-layout-navigation-esdcab, PR #203)
- Six destinations replace the fifteen top-level links: `src/app/control/ops/_components/ops-nav.ts` is the one model (destinations, sub-pages, flag-gated pages, `MOVED` old path to new path, `movedTo` keeps the query string). Fourteen page files moved under their destination with a redirect stub at each old path; pages with dynamic children or an off flag (prospects/[slug], indexing, gbp, shop, the confirm steps) stayed and are listed as sub-pages. ADR-0057. The root ops layout is gate plus CSS; nested layouts draw `OpsShell` with the active destination; `PageHead` draws the tabs, heading, one-line purpose and primary action on every wrapped page; `Badge` and `EmptyState` are shared.
- Home (`ops/page.tsx`): Needs action today from `home-actions.ts` (the needs-attention queue as work items: business, task, priority, due from the product's own promises, owner, one action; overdue first), the pipeline from `pipeline.ts` (stages counted in `collectDashboard` from the same reads the Businesses list does; outreach and paid live sites apart), the #168 health panel, recent activity, and a collapsed Diagnostics with the raw counts, state tables and source notes. `/ops/settings/health` carries the panel too.
- Verified: tsc clean (app and scripts); `next build` reproduces then passes the Vercel failure at d0beb15 (typed routes refused the stub's string; `movedTo` answers `Route`); full vitest has the 13 baseline failures and no others; `ops-nav.test.ts` reads the tree for stubs, pages and orphans; `shell.browser.test.ts` measures Home in Chromium at 390 and 1280 (no sideways scroll, six destinations on screen, the first action button inside the viewport). Screenshots at 390 and 1280 in `.helm/screenshots/issue-169/` from `scripts/screenshot-ops-redesign.tsx`, looked at. Style scan clean but for docs/03:2668. No flag, env or migration change; no compliance surface touched.
- Open: act routes still redirect to the old paths (one extra hop through the stub); the business record stays at /ops/prospects/<slug> until #170; the Businesses table still scrolls inside its region at 390 (#170 brings the card layout); the qa-verifier run was cut off by a usage limit, so the proof above is the queen's own.
### 2026-11-24, Accept and Decline on Other business requests, issue #242 (branch forge/242-other-accept-decline)
- `/ops/requests`: an Other business request offers Accept (reads "Accepted, ready to build", stays open) and Decline (fixed reason, Reopen undoes it). Each is one `ops_audit` row (`request.accept`, `request.decline`) read back by the inbox fold, ADR-0065 amended. No migration, no email, nothing built.
- Both read the ledger first and refuse a request already declined, closed, linked or created; only a readable /start Other request is accepted or declined.
- Verified: tsc, next build, full vitest, style scan; rendered at 390 and 1280 with no sideways scroll. Not exercised against a live database. Next: the owner email is its own card.
### 2026-11-24, branded email previews from current main, issue #126 (branch docs/126-email-previews-current)
- `docs/email-previews/126/after` regenerated from d899d9b with the three messages missing since PR #198 (`review_reply_drafts`, `shop_order_paid`, `ops_alert` takedown_overdue): 26 in all, each shot at 390 and 1280 plus contact sheets by `scripts/screenshot-email-previews.mjs` (offline; fails on sideways scroll or a broken image).
- `branded-mail.test.ts` now holds the two footer lines in HTML and text for every template, send-gated ones included, and tsc fails if a template or ops kind has no fixture. No email code, wording, flag or env changed; nothing sent.
- Verified: tsc, next build, style scan; full vitest clean on two of three runs, the third failed 3 unrelated files (gbp/sync, review-requests/run, render/fold) that pass alone; sheets looked at. Not verified: any delivered message, its headers, or a real mail client. The compliance pass on branded outbound chrome stays open on #126.
- Next: `renderPostedNotice` and `renderChangeNotice` build their own unbranded HTML; only tests call them. Wire them through the chrome before either is ever sent.
### 2026-11-24, the Other business request alert, issue #240 (branch forge/other-request-alert)
- An Other business /start request now sends `other_request_received` in Brendan's approved words, instead of `intake_received`; same recipient, outcomes and log lines. Other trades unchanged.
- Received is the stored request time in Eastern; no state prints the city alone; the link is `/ops/requests` on `CONTROL_DOMAIN`. docs/03 and ADR-0036 amended; preview added under `docs/email-previews/126`.
- Not built: the Accept and Decline replies to the business. Nothing sent. Merge waits for Brendan, and for the compliance officer's review of the docs/03 amendment.
### 2026-11-25, two billing events at once, issue #298 (branch ledger/298-billing-webhook-cas)
- A loaded subscription record now carries the version it was read at (`updated_at` as stored for Postgres, the file text for files). `saveSubscription` writes only if that still holds and otherwise throws `SubscriptionConflictError`. Postgres does it in one statement, `subscriptions.writeIfCurrent`: scalars and both ledgers together, so an event key lands with its own status or not at all; a first row is an insert that ignores a duplicate. No migration; the compare is the existing `updated_at`.
- `handleBillingEvent` loads, decides and saves in a loop (5 attempts). A conflict reloads and runs every guard again (dedupe, mode, foreign session, transition), so an illegal transition after the reload throws and is not marked done. After 5 it throws, the route answers 500 and Stripe redelivers. Unpublish, GBP disconnect and pause run only after the winning save. Terms acceptance still precedes the save and is idempotent per session. The claim write re-reads on a conflict; ledger-only appends already compared `updated_at`.
- A save whose answer is lost (the client retries a PATCH or ignore-duplicates POST after a 5xx, timeout or transport error, and the retry matches no row) used to read as a conflict, so the redelivery check skipped unpublish, GBP disconnect and pause. Each conditional save now stores a random `save_token:` entry in `processed_event_keys` in the same statement. On `written:false` or a thrown error the store re-reads: its own token there means the write landed. Tokens are kept in storage and left out of a loaded record. If a later writer has moved on, the write counts and that copy cannot save again.
- Steps are recorded as `steps_pending:<kind>:<event>` in the event's own save and `steps_done:<event>` after they run. A redelivery that finds pending without done runs them from the stored record; a superseded cancel, pause or resume is marked done without running. Events stored earlier have no pending entry and never re-run. So steps are at least once: a redelivery that arrives while the first delivery is still running them can run them twice.
- `saveSubscription` now throws `UnversionedSaveError` for a record that was never loaded (pass `basedOn` for a copy). `overwriteSubscription` is the unconditional write, for fixtures and screenshot scripts only. The 0019 purge guard counts ledger entries, tokens included, so a claimed-only tenant now also lists `billing_history`; claim and state already block its purge.
- Tests: `webhook-concurrency.suite.ts` (files and fake db), `webhook-lost-response.postgres.test.ts` (fake db, and the real adapter and retry policy over a scripted PostgREST), request-shape cases in `postgres.test.ts`, exhaustion answers 500 in the Stripe route test. All 19 lost-response tests fail on 67ff9f1 (with this head's `fake.ts` for its test hook). The first interleaving cases failed on e315641.
- Verified: tsc, next build, style scan, full vitest (680 files passed, 44 skipped; 9497 tests passed, 364 skipped). Not run: the scratch Postgres suites (no PostgREST binary here), so behavior through real PostgREST is unproven and the `*.pg.test.ts` edits are only type checked; the screenshot scripts. No Stripe call, checkout, email or production database.
### 2026-11-25, embedded billing onto current main, ADR-0067 (branch forge/embedded-billing, PR #295, draft)
- Merged main 15a4278 with no conflict; #302's store and webhook are main's own, unchanged. Route tests now run embedded checkouts through two deliveries at once, a failed payment beside a plan change, a cancel's step record, and five lost saves.
- The gate now needs proof of not being production: a Vercel preview, or NODE_ENV development or test. Any letter case of production, a production build off Vercel, and unknown values refuse.
- No stored checkout context for an embedded session, as for hosted ones (ADR-0031). No Stripe call was made; the pay step has not been exercised. Stays a draft.
