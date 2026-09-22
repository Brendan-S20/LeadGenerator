# Northlight: Compliance Invariants

**These are not guidelines. Every one of them is a hard gate. Verified 2026-09-20 against primary sources listed in `docs/research/sources.md`.**

Any agent or human proposing code that violates an invariant below must stop and escalate to Brendan rather than implement it. The `compliance-officer` agent has veto authority over merges that touch the surfaces named here.

---

## INV-1: No action without recorded, specific, express consent

**Source:** Google Business Profile API policy, developers.google.com/my-business/content/policies, verbatim: "You must not automate or trigger review replies, Q&As, listing creations, listing edits, or other actions without the user's prior specific and express consent."

**Implementation:** `action_log.consent_grant_id` is `NOT NULL` with a foreign key to `consent_grants`. Consent is granted per action class, not globally. The classes are: `posts`, `reviews`, `profile_info`, `listings`, `media`. A grant records the exact wording shown to the customer at grant time.

**Penalty for violation:** Google may disable the Cloud project without warning. That ends the product for every tenant simultaneously.

## INV-2: Notify the client within 48 hours of any change made on their behalf

**Source:** same policy document.

**Implementation:** `action_log.notified_at`. A cron job alerts the operator when any row exceeds 36 hours unnotified. Notification is a real email to the business owner, not a dashboard entry they might never see.

## INV-3: Never auto-discard Google's suggested edits

**Source:** GBP API policy: "When you take automated actions to discard suggested updates without consulting the merchant, you violate our terms."

**Implementation:** suggested edits are surfaced to the operator and to the customer. No code path dismisses one automatically.

## INV-4: No review gating, no sentiment routing, no incentives

**Sources:** Google Maps user contributed content policy, support.google.com/contributionpolicy/answer/7400114, which prohibits merchants that "discourage or prohibit negative reviews, or selectively solicit positive reviews." FTC Rule on Consumer Reviews and Testimonials, 16 CFR Part 465, effective 2024-10-21, civil penalties up to $53,088 per violation.

**Implementation:**
- Every customer on a review request list receives identical wording through an identical channel.
- No satisfaction pre-screen. No branching on sentiment. No "1 to 3 stars goes to a private form."
- The private feedback channel, if offered, is offered to everyone alongside the public review link, never instead of it.
- No incentive, discount, or free service is ever offered in exchange for a review.
- **Northlight never pre-fills or drafts review text for a consumer.** Drafting the merchant's reply is fine. Drafting the customer's review is a 16 CFR 465.2 violation for Northlight and for the client.

This invariant eliminates a feature that competitors openly sell. That is the point. It is also a sales asset: say out loud that the funnel is compliant and name the rule.

## INV-5: The client owns the profile, always

**Source:** support.google.com/business/answer/7353941, re-read verbatim 2026-09-22. The three
clauses this invariant rests on: "Within 7 business days of notice from an end customer, you must
provide that client the ability to disassociate the Google Account"; "If a client already has a
Business Profile, ask them to invite you as a manager, not as an owner"; "all end customers must
retain ownership or co-ownership of their Business Profile at all times".

**Implementation:**
- Northlight requests **manager** access, never owner.
- Offboarding returns exclusive control within **seven business days**, automated, not ticket-driven.
  The number is Google's rule for profile control and it never travels to the site, the content or
  the domain. See INV-26.
- Invoices itemize the management fee and state that a Google Business Profile is free to create and manage.
- Never use "Google certified," never imply partnership with Google, never guarantee rankings.

## INV-6: Third-party data caching limits

**Sources:** Google Maps Platform Terms of Service section 3.2.3, cloud.google.com/maps-platform/terms; Google Maps Platform Service Specific Terms sections A.3 and 14, cloud.google.com/maps-platform/terms/maps-service-terms; Places API policies and attributions, developers.google.com/maps/documentation/places/web-service/policies; Google Business Profile API policy 30-day storage cap; Yelp API Terms of Use, 24-hour cache limit and prohibition on building a derivative business database. The Maps sources were re-read in full on 2026-09-21 and the amendment below is the result.

**Implementation:**
- Place IDs may be stored indefinitely. Service Specific Terms A.3, verbatim: "Customer may cache the Google ID values from the Services that return such field and allow caching, in accordance with its Documentation. For example, Customer may cache (a) place_id from Places API". A stored ID is refreshed once it is more than 12 months old, which the Place IDs guide recommends and which costs nothing when the request asks for the ID field alone.
- Latitude and longitude from Places may be cached for at most 30 consecutive calendar days and must then be deleted. Service Specific Terms 14.3. v1 has no use for this and does not open it.
- Nothing else from Places is persisted anywhere. Terms of Service 3.2.3(a) bars "pre-fetch, index, store, reshare, or rehost" and names our exact case: "copy and save business names, addresses, or user reviews".
- Google Business Profile content, including reviews and performance metrics, is purged at 30 days by a nightly job with an alert if it fails.
- Facts become durable only after **customer confirmation**, at which point we treat them as customer-provided data. **This is a position we take, not a term Google grants.** See the amendment below and the counsel item on the checklist.
- Yelp data is not used at all in v1. The 24-hour cache limit plus the derivative-database clause make it a poor fit.
- Google Maps attribution is rendered wherever Places-derived data is displayed. The mark is the Google Maps logo, or the text "Google Maps" where space is tight. Not "Powered by Google", which is prior guidance, and not a bare "Google", which the policy page now reserves for existing implementations only.

**Amendment 2026-09-21, the Places terms carry a derivation rule as well as a caching rule.** The
2026-09-20 reading of this invariant was correct on place ID and incomplete everywhere else. Three
clauses were not quoted in this document and each of them constrains Stage 1 DISCOVER and Stage 2
CONFIRM. Verbatim, from Terms of Service 3.2.3, read 2026-09-21:

- **(a) No Scraping.** "Customer will not export, extract, or otherwise scrape Google Maps Content
  for use outside the Services. For example, Customer will not: (i) pre-fetch, index, store,
  reshare, or rehost Google Maps Content outside the services; ... (iii) copy and save business
  names, addresses, or user reviews".
- **(c) No Creating Content From Google Maps Content.** "Customer will not create content based on
  Google Maps Content. ... (vii) use Google Maps Content to improve machine learning and artificial
  intelligence models, including to train, test, validate or fine-tune the models."
- **(d)(iii)** "Customer will not ... use the Google Maps Core Services in a listings or directory
  service or to create or augment an advertising product".

Clause (c) is not a caching rule. It is a derivation rule, and it does not care that the source data
was ephemeral in memory when the derivation happened. Service Specific Terms 10.2 grants the Maps
Grounding Lite API a limited exception "to the prohibition on using Google Maps Content to create
content", which confirms the prohibition is general and that we do not hold the exception.

**This reads with the 2026-09-20 media ruling above rather than against it.** That ruling reasoned
from silence in the Business Profile terms and was labelled conservative for that reason. On the
Maps side the terms are not silent: derivation is named and forbidden outright. The conservative
reading has become the plain one.

**The one adoption carve-out that exists, and its limits.** The Places policy page grants exactly
one, verbatim: "When an end user uses Autocomplete functionality within your Customer Application to
type ahead a street address and that street address would have been completely and accurately
provided by that end user without Autocomplete, the end user's selected address is then not subject
to the Google Maps Content restrictions ... This exception applies only to the street address
selected by the end user and solely for that end user's specific transaction; it does not apply to
the list of suggested addresses ... or to other Google Maps Content. This exception does not apply
to any POI or address lookup functionality offered by other Google Maps Platform Services." It
frees the street address a prospect types and selects. It does not reach POI lookup, which is what
"enter a business name and pick yourself from candidates" is. It covers one field of the
confirmation form and nothing else.

**What follows** is registered as INV-21 and INV-22 rather than buried here, because each needs its
own enforcement and its own merge gate. The review-body ruling of the same date sits under
INV-22, because it governs fixtures and previews rather than the live cache.

**Ruling 2026-09-20, a value derived from Google-supplied media is Google-derived data.** ADR-0010
left one question to this document: when a presentation option index is derived from a photograph
pulled from a Google Business Profile under the consent ledger, is the index itself covered by the
30-day rule? **It is. Treat a value derived from Business Profile Content as Content.** The storage
policy is verbatim: "You cannot pre-fetch, cache, index, or store any content provided through the
Business Profile APIs ("Content")", stored Content "must be stored temporarily for no more than 30
calendar days", and "It cannot be manipulated or aggregated in any way". Nothing in the published
terms says a value computed from Content stops being Content, so the only clause that speaks to
derivation at all reads against us. The contrary argument, that an integer carrying no place data
and no likeness is our own artifact, is available and may well be right, but it is an argument and
not a term, and the exposure is asymmetric: being wrong costs the Cloud project for every tenant at
once under INV-1, being conservative costs one re-derivation measured in milliseconds.

**Source:** developers.google.com/my-business/content/policies, "Content storage", read 2026-09-20.
The terms are silent on derivative artifacts. This is a conservative reading, not a settled one, and
it stands until counsel says otherwise.

**What follows:**
- An option index whose only provenance is Google-supplied media is stored on that media row, is
  purged by the same nightly job at 30 days, and is re-derived on next use.
- Such an index is never pinned under INV-20. A published presentation may pin only indices derived
  from tenant identity, from confirmed `business_facts`, or from owner-supplied material under
  INV-14. This is the existing INV-6 rule applied unchanged: derived data becomes durable at the
  same moment its source does, which is **customer confirmation**.
- Until the owner uploads or confirms the material, slug seeding is the path. ADR-0010 already makes
  that the permanent default rather than a stopgap, so this ruling costs nothing shipped today.

## INV-7: No SMS until the 10DLC operation exists

**Source:** Twilio A2P 10DLC documentation; TCPA statutory damages of $500 to $1,500 per message.

**Facts that force this:** each client business needs its own registered brand and campaign. A Tax ID may hold at most five standard brands, so clients cannot be registered under The North's EIN. Throughput is per brand, not pooled. Sole proprietor brands are capped at one phone number.

**Implementation:** email only through Phase 3. Any SMS feature requires a written plan for per-client brand registration via the ISV API and per-recipient consent capture, approved by Brendan, before a line of code.

## INV-8: Transactional and cold email never share infrastructure

**Source:** Resend acceptable use policy, which forbids "cold outreach, purchased lists, or scraped contact data," with account termination thresholds at a 0.08 percent complaint rate and 4 percent bounce rate.

**Implementation:** Resend sends transactional mail from the primary domain. Outbound prospecting runs on separate domains through a provider whose terms permit it. The two adapters are separate types and a lint rule forbids importing the outbound client from any transactional path.

## INV-9: Generated copy may not state a fact that is not in `business_facts`

Not a legal rule from an external body, a liability rule of ours. An invented certification, award, years-in-business, or license number on a customer's website is the customer's legal exposure and our reputational death. The QA gate traces every factual claim to a confirmed row or fails the build.

## INV-10: Speculative previews are not public

Previews generated for prospects who have not asked for them are served `noindex, nofollow`, are reachable only by share token, carry a visible preview marker, do not use the prospect's logo or photographs in a way implying endorsement, and are deleted at 90 days if unclaimed.

## INV-11: Industry licensing disclosures are rendered, or the build fails

**Source:** Mich. Admin. Code R 338.1532(1): "A licensee shall include the name, license number, and
actual business address, as shown on the license, in all advertising. The use of a telephone or post
office box number alone is prohibited."

**Implementation:** the `trades_replacement` pack requires a license number and a street address in
`business_facts` before a site publishes. The gate blocks on either being missing. R 338.1532(2)
also bars contingent bonus or model home referral offers, which is a banned copy pattern.

**Deliberate asymmetry:** no equivalent display requirement was found for Michigan electrical,
mechanical or plumbing contractors. We do not invent one. What is barred for those trades is
advertising licensable work without a license.

**Also encoded:** a Michigan law firm site under a trade name names a responsible attorney plus
office address and phone (MRPC 7.2(d)); "best", "number one", "specialist", "expert" and "certified"
without a certifying body are blocked (MRPC 7.1(c), 7.4); any dollar figure, verdict or win rate
requires an equally prominent disclaimer (MRPC 7.1(b)). The verbatim MRPC text could not be fetched
from the official source, so **subsection lettering must be confirmed with counsel before the
professional pack ships to a real customer.**

## INV-12: Health practice sites follow HIPAA, not marketing convention

**Sources:** 45 CFR 164.508(a)(3); OCR tracking-technologies guidance as narrowed by
*AHA v. Becerra* (N.D. Tex. 2024); MCL 333.16221.

**Implementation, all enforced in the `medical_dental` pack:**
- Patient testimonials and clinical before and after photos require a recorded signed authorization.
- Reviews render first name and last initial, no clinical detail, no photo, until authorization is
  on file. The gate blocks a full name.
- **Owner responses are never rendered.** A reply confirming somebody is a patient is a disclosure.
  The gate blocks it.
- No third-party ad or analytics tag on any page carrying a condition, symptom or appointment form.
- Intake forms collect name, phone, preferred time and a reason dropdown only, unless the backend is
  covered by a business associate agreement.
- No cure, guarantee or unjustified-expectation copy.

## INV-13: Triggering terms drag the whole disclosure with them

**Source:** 12 CFR 1026.24(d).

**Implementation:** any monthly payment amount, down payment, number of payments or finance charge
in generated copy requires APR, down payment and full repayment terms in the same place. The gate
blocks a bare "$189/mo". This is also why the financing block is a structured component rather than
free text.

## INV-14: Imagery provenance is recorded and scraping is never used

**Sources:** Meta Platform Terms; copyright; Unsplash and Pexels API terms; `docs/09-imagery.md`.

**Implementation:** `media.license` is NOT NULL with a constrained set. Images come from the client
by upload or authorized API, from AI generation for non-representational slots, or from stock under
a license that permits end-client use. **Scraping a business's social media is never used, even with
the owner's verbal say-so**, because the copyright may not be theirs to grant. AI-generated images
are never presented as the client's actual work, premises, staff or customers.

## INV-15: Generated location pages must earn their existence

**Sources:** Google spam policies, scaled content abuse and doorway abuse, last updated 2026-08-28;
`docs/08-seo-standard.md` section 4.

**Implementation:** `canPublishCityPage` requires a real local job, a local review or photo, a
service detail true of that city, and a link from navigation. `cityPageCap` bounds page count to the
confirmed service area, maximum fifteen. Shared subdomains stay `noindex` until a custom domain is
connected, because tens of thousands of template-derived pages under one registrable domain is a
machine-detectable fingerprint and enforcement precedent is domain-wide.

## INV-16: Accessibility is shipped, never claimed

**Sources:** DOJ Title III guidance; *FTC v. accessiBe* (2025).

**Implementation:** WCAG 2.1 AA is enforced by the theme contrast test and the renderer's semantics.
We never render an "ADA compliant" badge and never use an accessibility overlay widget. Both create
liability rather than reducing it.

## INV-17: A derivation function reads only tenant identity, confirmed facts and owner-supplied material

**Source:** ADR-0010, decision 1 and invariant INV-17.

**Implementation:** `derivePresentation(seed, themeId)` reads the tenant's stable identity, the slug
in Phase 1, plus `business_facts` and media the owner supplied or authorized under INV-14. It makes
no model call and reads no model output other than the theme id, which stays the only design field
`SitePlan` may carry. It is pure: no network, no clock, no randomness. The same seed returns the
same presentation permanently.

**Enforcement:** the golden rendezvous-selection test pins the resolved presentation for a fixed
list of slugs, so any change to the hash, the inputs or the option sets appears as a visible diff in
review rather than as a silent restyle of the live fleet. Rendezvous selection is required and `%`
is forbidden on these axes, because a modulus reshuffles every existing tenant when a set grows.

**Boundary with INV-6:** derivation from Google-supplied media is additionally governed by the
ruling recorded under INV-6. A derived index is Google-derived data and expires with its source.

## INV-18: A derivation function returns option ids, never computed values

**Source:** ADR-0010, decision 2 and invariant INV-18.

**Implementation:** a derivation function returns option ids drawn from version controlled sets in
`src/lib/design/`. It never returns a hex value, a pixel, a font stack, a ratio, or markup, and it
performs no arithmetic on tokens. Every option was hand built, contrast tested, and rendered at 390
and 1280 before merge. No option arrives at runtime from a database, a config file, an environment
variable, or a model response. When logo and photo color extraction arrives, extraction selects the
nearest member of the pre-tested accent set. **An extracted color is never a rendered color.**

**Enforcement:** the design test suite, `src/lib/design/themes.test.ts`, with its contrast and
single-family assertions iterating over presentations rather than themes, plus the distribution
assertion that no option takes less than half or more than double its fair share across synthetic
seeds.

**Why this is an invariant and not a preference:** nobody reviews a generated site before a
stranger's customers see it. ADR-0007 bounded that risk by giving the model one design decision.
This rule is what keeps the bound: every path to the screen still runs through a set a person built
and a machine verified. A pull request adding "just one small computed value" is reversing ADR-0007
and ADR-0010 at once, and is refused rather than debated.

## INV-19: Variation never touches the nine structural signature dimensions

**Source:** ADR-0010, decision 3 and 7, and invariant INV-19.

**Implementation:** density, header, hero, list style, section marker, radius, heading case, type
stack and hero inversion are theme identity, not variation axes, now or later. Neither are accent
duets or triads, since `docs/05-design-system.md` holds that a theme has exactly one accent and
nothing in ADR-0010 is a reason to overturn it.

**Enforcement:** a type-level guard makes a variation axis unable to name a signature dimension, and
the pair separation test in `src/lib/design/themes.test.ts`, which keeps every pair of themes at
least seven structural choices apart, retains its meaning only while these dimensions stay theme
level. If a variation axis reached one of them, that test would still pass while silently measuring
nothing.

## INV-20: A published site's presentation is pinned, not recomputed

**Source:** ADR-0010, decision 5 and invariant INV-20.

**Implementation:** at publish, the resolved presentation is written to the site record and reused
on every regeneration. The renderer reads the pinned record and never a fresh derivation. An unknown
option id falls back to the theme default, so retiring an option needs no migration.

**Why compliance owns this and not design:** a paying customer's site changing appearance because we
shipped a new accent on a Tuesday is a change made to their property without their knowledge. That
is the same shape INV-1 and INV-2 govern for Google Business Profile actions, and the answer is the
same: do not do it silently. A deliberate fleet-wide restyle is a customer-notified event, not a
deploy. Indices covered by the INV-6 ruling are never pinned, because pinning them would defeat the
30-day purge.

**Status of enforcement, 2026-09-20:** the golden rendezvous-selection test and the presentation
level assertions named in INV-17 through INV-19 do not exist yet, because implementation follows
this registration. **No derivation code merges until they do.** Registering an invariant whose
enforcement is unwritten is how an invariant becomes a comment.

## INV-21: Places is an identity resolver, never a content source

**Source:** Google Maps Platform Terms of Service 3.2.3(a) and 3.2.3(b); Service Specific Terms A.3
and 14.3; Places API policies, attribution and third-party data provider sections. Read 2026-09-21.
Supersedes the `fact_candidates` decision in ADR-0003 and the DISCOVER stage output in
`docs/02-architecture.md`.

**Implementation:**
- A Places lookup answers one question, which business is this, and yields one durable value, the
  `place_id`. Everything else in the response is rendered to the prospect and then discarded.
- **`fact_candidates` is not a holding table for Places data, under any TTL.** There is no cache
  window that makes it lawful: the only Places time allowance in the terms is 30 days for latitude
  and longitude, and 3.2.3(a)(iii) names saved business names and addresses directly. The table may
  exist for non-Google sources, in which case it carries a CHECK constraint forbidding
  `source = 'google_places'`, so the rule sits in the database rather than in caller discipline.
- The allowed shape is request scoped. The confirmation screen fetches on render, renders, and holds
  nothing. Across steps of a wizard the session carries the `place_id` only and the next step
  re-fetches.
- **"Stored" covers more than a table.** Forbidden: any module-scope or process-level cache, a
  memoized or `revalidate`d fetch, an edge or Redis entry, a log line or error report carrying a
  response body, `localStorage`, `sessionStorage`, IndexedDB, a cookie, a file under `out/`, and a
  committed fixture. Allowed: a local variable inside one request handler, and the live DOM of the
  page being viewed. The adapter logs the place ID and the HTTP status, never the body.
- **Confirmation writes a provenance record.** An append-only `fact_attestations` row per field:
  provenance (`typed`, `adopted_from_suggestion`, `own_website`, `operator`), suggestion source,
  whether a suggestion was shown, the exact wording shown, the actor, a SHA-256 of the **confirmed**
  value, and a `suggestion_match` outcome. Nothing derived from the suggested value is stored.
  Storing the suggested value in plaintext "for audit" is `fact_candidates` under another name.
- **Ruling 2026-09-21, the ledger stores a match outcome and never a hash of the suggestion.**
  ADR-0011 departed from an earlier draft of this bullet, which called for a
  `suggested_value_sha256`. The departure is accepted and the earlier draft was wrong, for two
  independent reasons, either one sufficient. **First, the hash is not one way in practice.** A
  business name and address is low entropy and enumerable, so a stored digest is a verification
  oracle that anyone holding a candidate list can invert by enumeration, and a candidate list of
  local businesses is the easiest artifact in this industry to obtain. The draft asserted that "a
  hash is not the content and cannot be reversed to it", which is true of high-entropy inputs and
  false of these. **Second, it contradicts the reading this document just adopted.** If an option
  index derived from Google-supplied media is Content under the 2026-09-20 ruling, and if 3.2.3(c)
  forbids creating content based on Google Maps Content, then a durable digest of a Google
  suggestion is a durable derivative of one. Holding otherwise would make the derivation rule mean
  whatever is convenient in the sprint that cites it.
- **The match outcome is a coarse enum and stays coarse.** `matched`, `differed`,
  `no_suggestion_shown`, and nothing finer. **No edit distance, no character or token diff, no
  per-field similarity score, no "differed in 3 characters".** Any of those is a partial encoding of
  the suggested value and reintroduces exactly what this ruling removed, in a shape that looks like
  telemetry rather than like storage. The comparison happens in request memory against the live
  response and the comparison input is never written anywhere.
- **The confirmed-value hash stays**, because that value is customer-provided and is already durable
  in `business_facts`. Its purpose in the ledger is tamper evidence for the ledger itself, not
  provenance. The audit question this ledger has to answer is "did the customer supply this, and did
  they agree with what we showed them", and provenance plus `suggestion_was_shown` plus the match
  outcome answers it completely. The suggested value adds nothing to that answer and adds the whole
  of the risk.
- **Confirmation is not an action taken on a customer's behalf.** It does not enter `action_log` and
  does not mint a `consent_grants` row. INV-1's classes are Business Profile action classes and
  widening them to mean "the customer clicked a button" is how a NOT NULL foreign key becomes a
  formality.
- **Content authored by Google or by Google's users never enters `business_facts` under any
  confirmation.** Review text, ratings, rating counts, photos, editorial and AI summaries, popular
  times, price level, place types. No adoption theory reaches these, and each carries its own
  display duties (author attribution, source link, `flagContentUri`, ordering and verification
  notices). v1 requests a field mask narrow enough that they never arrive.
- **Display duties when a suggestion is on screen.** Google Maps logo, or the text "Google Maps" in
  Roboto at 12sp to 16sp in white, `#1F1F1F` or `#5E5E5E`, unlocalized, unwrapped, with
  `translate="no"`. The suggestion sits in a visually distinct region, because the policy requires
  distinguishing Google Maps Platform Content "from other content by using UI cues such as a border,
  background color, shadow, or sufficient whitespace" and forbids mixing it "with content from other
  sources". **Our form inputs are therefore not pre-filled from the response**, which is also what
  makes the provenance record above honest rather than decorative. No non-Google map on or near that
  screen, per 3.2.3(e). Service Specific Terms 14.1 permits Places content with no map at all, which
  is the simplest compliant answer.

**Enforcement:** the Places adapter returns a `PlaceSuggestion` type that is not structurally
assignable to any `business_facts` insert type; the CHECK constraint on `fact_candidates.source`;
and the repository marker scan described under INV-22.

**Status of enforcement, 2026-09-21:** none of the three exist yet. The adapter is unwritten, the
table is unmigrated, and the scan is in progress with the pipeline-engineer this sprint. **No
DISCOVER or CONFIRM code merges until the enforcement named for the path it touches exists.** This
is the INV-20 standard applied unchanged: registering an invariant whose enforcement is unwritten is
how an invariant becomes a comment.

## INV-22: A speculative preview is seeded only from non-Google sources

**Source:** Google Maps Platform Terms of Service 3.2.3(c), "Customer will not create content based
on Google Maps Content", and 3.2.3(d)(iii), which bars use "to create or augment an advertising
product". Read 2026-09-21. Reconciles ADR-0002 with INV-6 as amended.

**Implementation:**
- A preview is seeded from the prospect's own website crawled with `robots.txt` respected, from a
  public registry or licence lookup, from operator research, or from what the prospect typed. Places
  contributes the `place_id` and the answer to "which of these is you". Nothing else.
- The generated site is our content and persists under INV-10's 90-day unclaimed deletion. That
  resolves cleanly only because, under the rule above, no field in it traces to a Places response.
- `sites` can therefore exist before `business_facts` does. No schema may add a NOT NULL foreign key
  from a site to a confirmed facts row, or the preview-first motion in ADR-0002 breaks on day one.
- **The handoff channel is the live hazard.** ADR-0009 writes prompts to `out/handoff/` and a person
  pastes them into a Claude session, and the recorded output lands in a committed fixture. A
  Places-derived value on that path does three forbidden things at once: writes Google Maps Content
  to disk, transmits it to a third-party AI service, and publishes it in a repository.
- **A real-prospect fixture may contain** name, address, phone, hours, services, differentiators,
  licences and photographs where every value came from the prospect's own website, the prospect's
  own typing, a public registry, or the owner's written supply, with provenance recorded per field
  before recording begins.
- **A real-prospect fixture may not contain** any value whose only provenance is a Places response,
  nor a `place_id`, a latitude or longitude, a rating, a rating count, review text, a Google photo or
  photo reference, an editorial or AI summary, or a Google Maps URI. Not in `facts.json`, not in an
  emitted `.prompt.md`, `.system.txt` or `.user.txt`, not in a recorded `.response.json`.

**Ruling 2026-09-21, review bodies in a proof feed.** The pipeline-engineer's scan catches shapes,
not sentences. A place ID has a form a regex can hold; a copied review is ordinary prose and no
pattern distinguishes it from invented prose. So this rule is enforced by declared provenance and by
review, and the enforcement gap is stated here rather than papered over.

A proof feed, in a fixture or in a preview, may carry review text from exactly two places:

1. **Invented composite content, marked as invented.** It is never attributed to a real named person
   at a real business, and it never carries a rating, a count or a date presented as measured.
2. **Content the owner supplied in writing from their own records**, such as a testimonial given to
   them directly or their own copy of what a customer wrote. Provenance is recorded the same way
   INV-14 records imagery provenance, and the owner's written supply is the artifact.

Nothing else. **Review text is never copied from a Google surface, and "by hand" is not an
exception.** 3.2.3(a)(iii) bars "copy and save business names, addresses, or user reviews" and says
nothing about mechanism: a person retyping a review out of a browser is copying and saving it. The
API is not the boundary, the content is.

`averageRating` and `reviewCount` follow the review bodies. When real they are Google-authored
aggregates, so in a fixture they are invented and marked, and on a live site they are Business
Profile Content under the 30-day rule above and a factual claim under INV-9.

**Once the GBP connection exists,** live review content flows only through the consent-ledger path,
is purged at 30 days, is never pinned under INV-20, and never lands in a fixture, an emitted prompt
file, or anything under `out/`. A fixture is a development artifact with an indefinite life, which
is the one thing Business Profile Content may not have. INV-12 governs how any of it renders on a
health practice site.

**Required change to the proof schema, and it is a merge gate.** Every review object carries a
`provenance` field, zod-constrained to `invented_composite`, `owner_supplied` or `gbp_live`, with
`gbp_live` structurally rejected by the fixture loader. `platform: "google"` is not a provenance
claim and must stop standing in for one. `src/lib/pipeline/__fixtures__/vandenberg-roofing/proof.json`
carries three composite bodies labelled `"platform": "google"` with a `fetchedAt` date, which asserts
a fetch that never happened and labels invented text as Google's. The bodies are clean, the labels
are not. **No real-prospect fixture is recorded until that schema field exists and that file is
corrected**, because the label is the only thing that will tell the next person which kind of text
they are looking at.

**Enforcement:** a marker scan over `src/lib/pipeline/__fixtures__/**` and `out/handoff/**` failing
the build on place ID shape (`ChIJ` prefixed and the `places/` resource-name form), `maps.google.com`
and `google.com/maps`, `googleMapsUri`, `photo_reference`, `photos/`, and latitude and longitude
float pairs. `scripts/check-style.sh` is the working pattern to copy, hook included.

**Status of enforcement, 2026-09-21:** the scan is being built by the pipeline-engineer in this
sprint and does not exist at the time of writing. **No DISCOVER or CONFIRM code merges, and no real
prospect fixture is recorded, until it runs in CI and in the hook.** Both fixtures in the repository
today were checked by hand and are clean, carrying no place ID and no Google field of any kind, and
`out/` is gitignored so no emitted prompt has ever been committed. That is luck plus the fact that
no Places call has ever been made, not a control, and it stops being true the first time one is.

**Ruling 2026-09-21b, backlog 10l: WRITE may not author review content, on any surface, for real
businesses.** The open design question the pipeline-engineer and the designer put to this office:
an invented review ("Dale R., St. Clair Shores, June 2026", a star rating, a date) on a composite
demo fixture is harmless; the same object on a real business's preview is a fabricated consumer
testimonial presented as genuine, 16 CFR Part 465 territory at up to $53,088 per violation, whatever
the JSON provenance field says. Ruled per surface, as asked.

- **Composite demo fixture, no real business attached, never emitted through the handoff or live
  channel.** Unchanged. `InventedReview` with disclosed `provenance: "invented_composite"` is
  exactly what case 1 above already permits, and nothing about it names a real business or reaches a
  real reader.
- **A real prospect's unpublished, noindex, share-token preview.** Dies. Two reasons, either
  sufficient. First, the audience is not nobody, it is the one person best placed to notice the
  fraud: the business owner, who has no customer named Dale R. and who reads the card as either a lie
  told about their own business or a capability being sold to them that the product cannot lawfully
  ship once it is real. Noindex defeats a crawler, not a person holding the link, and a share token is
  a bearer credential the owner can forward to anyone. Second, nothing between an unpublished preview
  and a published site strips this content: publish is a payment event, not a regeneration, and
  INV-20 pins presentation, never page copy. An invented review tolerated in a preview because "it is
  not live yet" becomes, on the first missed step, the paradigm 16 CFR 465 violation on an indexed
  site. Treating the unpublished state as a safe harbor requires a control that is not built and is
  not proposed.
- **A published site.** Dies, for the reason INV-4 and 16 CFR 465 exist.

**Net rule: `Section.reviews`, the WRITE stage's authority to write review-shaped content (an author,
a town, a rating, a date, a body) into a page it is generating, is withdrawn entirely, for every
run.** Not "for real businesses only": a schema cannot know at parse time whether the business behind
a WRITE call is fictional, and the one legitimate use of invented review content, demonstrating the
reviews section's layout, already has a home that does not require the model to write it, a
hand-authored `ProofFeed` fixture carrying `invented_composite` entries, exactly as
`vandenberg-roofing/proof.json` does today. Reviews reach a rendered page through the proof feed
alone (`owner_supplied` today, `gbp_live` once the consent ledger exists), never through generated
page copy.

**Enforcement, both, and both are the merge gate for backlog 10l:**
1. **Schema.** `Section` in `src/lib/schemas/site.ts` drops the `reviews` field. `SectionKind =
   "reviews"` becomes a layout marker whose content is supplied at render time from the `ProofFeed`,
   never from the `SitePage` the model returns. A WRITE response carrying a `reviews` array fails the
   parse, the same way a stray `platform` field does today.
2. **QA gate.** `src/lib/pipeline/qa.ts` gains the check the backlog item itself asked for: a
   "reviews" section fails the gate unless it is backed by a `ProofFeed` whose entries carry a
   provenance valid for the surface being built, a preview may carry `invented_composite` or
   `owner_supplied`, a publish run may carry `owner_supplied` or `gbp_live` and never
   `invented_composite`. This is "the QA gate receiving the proof feed" and it is load bearing, not a
   nice to have: the schema change alone cannot stop an `owner_supplied` or `gbp_live` claim from
   reaching a publish run before the consent ledger and the 30-day purge exist to back it.

**Visual replacement is the designer's**, per the brief. The card the pipeline-engineer flagged, an
invented star rating, author, town and date with no disclosure, no longer exists once
`Section.reviews` is gone. What the reviews section shows for a real business with no `ProofFeed`
entries yet, which is every real business before backlog items 8 and 9 ship, is a design decision,
not a compliance one, and the section should not silently vanish from a pack's word budget and layout
rhythm without the designer deciding what replaces it.

This closes backlog 10l. The 25-prospect send, backlog 11, stays blocked, but now on enforcement
landing rather than on an open ruling: the ruling is done here, the schema change and the QA gate
check are not yet built.

## INV-23: A crawl of a prospect's own website extracts facts, never phrasing

**Source:** 17 U.S.C. 102(b), "In no case does copyright protection for an original work of
authorship extend to any idea, procedure, process, system, method of operation, concept, principle,
or discovery"; *Feist Publications, Inc. v. Rural Telephone Service Co.*, 499 U.S. 340 (1991), which
holds that facts are never copyrightable and only original selection or arrangement of them is
protected. Internal: INV-9, and ADR-0011 open item 2, raised by the compliance officer 2026-09-21.

Two independent risks force this rule. Either alone would be enough.

**First, copyright.** DISCOVER runs before any consent moment: at speculative-preview time no
engagement exists and no license from the prospect covers use of their own words. A fact standing
alone, a phone number, a service offered, a license number, a founding year, is not protected
expression and may be extracted regardless of who wrote the page it sits in. A sentence, a run of
sentences, or a close paraphrase of one is somebody's expression, the prospect's or a prior web
vendor's, and landing it in a preview we generate and may later sell is reproducing that expression
without a license, before we have even asked the business for one.

**Second, the INV-9 laundering risk.** The QA gate traces a claim to a populated field and treats
that as sourced. It checks that a field exists, not that its content is true or independently
verifiable. If a crawler writes "Michigan's most trusted roofer since 1998" verbatim into a facts
field, the gate sees a claim with a `sourceField` and passes it, and an old site's unverifiable
superlative reaches the new site wearing the clothes of a fact the customer confirmed. The gate was
built to catch a claim with no source, not a copied claim wearing one. A crawler that lands phrasing
defeats it by construction, not by a gap someone forgot to close.

**Implementation:**
- A crawler may extract, into `fact_candidates` with `source: 'own_site'`: business name, street
  address, phone number, hours, a list of named services, license or registration numbers, and
  stated service area, each as its own field, atomic and short.
- A crawler may never extract, and no `fact_candidates` row may hold: a sentence or a near-paraphrase
  copied from the site, a superlative or ranking claim ("best", "most trusted", "number one"), or an
  unverifiable claim, an award, a certification, a years-in-business figure not independently
  corroborated by a structured field such as a founding date. The practical test: a value fit for
  `own_site` is a name, a number, a date, an address, or a short noun phrase drawn from an enumerable
  list. A clause built around a verb doing rhetorical work is not a fact and is never extracted.
- Each `own_site` candidate row carries the field name, the source URL, and the date crawled, per
  field, not per page: an About page yields a `foundedYear` candidate, never a paragraph.
- WRITE and the QA gate treat an `own_site` candidate the way INV-9 already requires of any
  candidate: the candidate licenses the fact, never the sentence. Generated copy may state that a
  business has operated since a given year; it may not reproduce the sentence the year was found in.
- `robots.txt` is read and honored before any request past what it allows. A `Disallow` is a hard
  stop, never a signal to route around. The crawler identifies itself with a real user agent naming
  Northlight.
- Rate limits are a hard rule, not a courtesy: one request in flight per domain, a minimum interval
  between requests to the same domain, and a hard page cap per crawl, because a small business's own
  site is often shared, unmetered hosting and a DISCOVER run must never be mistaken for an attack on
  it.
- This governs DISCOVER's crawl of a prospect's own site only. It narrows nothing in INV-21 or
  INV-22, which remain the controlling rule wherever they would overlap; a prospect's own site cannot
  supply a `place_id` or any value INV-21 reserves to Places.

**Enforcement:** not yet built, same posture as INV-20 and INV-21 at registration. No DISCOVER
crawler code merges until the field-versus-phrase boundary is enforced structurally, an extraction
function that returns a typed fact record and never a string longer than an enumerable phrase, rather
than left to a prompt's good behavior, and until `robots.txt` compliance and rate limiting live in the
fetcher itself rather than in caller discipline.

## INV-24: State registry access requires read, recorded terms per registry before any code queries it

**Source:** Michigan.gov Terms of Use Policy, michigan.gov/som/footer/policies, updated December
2021, read in full 2026-09-21. Verbatim: "You specifically agree not to access, or attempt to access,
or allow any employee, agent, or contractor to access or attempt to access any of the website through
any automated means (including, but not limited to, use of scripts, web crawlers or screen
scrapers)... You agree not to use for commercial purposes, or resell, or allow your employees,
agents, or contractors to use for commercial purposes or resell any of the data derived from this
website unless you have been specifically allowed to do so in a separate, written agreement with the
State of Michigan." The same page states each department or agency may carry additional policies.
LARA's license verification (val.apps.lara.state.mi.us, statelicensing.apps.lara.state.mi.us) and
business entity search (the Corporations Online Filing System and the MiBusiness Registry, both under
LARA's Corporations, Securities and Commercial Licensing Bureau) run on state.mi.us application
subdomains that could not be reached this session to confirm a page-specific policy. Only the
statewide Michigan.gov policy is confirmed verbatim; the app-specific pages are unread and are not
assumed to be looser.

**What this bars outright, on the terms as read:** an automated crawler or script requesting LARA's
license verification or business entity search pages, at any rate, is the access the terms name first
and forbid without qualification. Whether an operator manually reading a search result in a browser
and hand-typing the extracted fact clears the second bar, commercial use or resale of data derived
from the site, is not settled by this text: the clause reaches "data derived from the website," not
the mechanism used to derive it, and building a fee-generating website around a license number pulled
from the search is commercial use by any ordinary reading. Counsel confirms before this source ships.
See the checklist.

**Implementation:**
- No registry, license lookup, or entity search operated by a government body is queried by automated
  code, a crawler, a script, a scheduled job, or a tool call hitting the site directly, unless that
  registry's own terms are read in full and recorded here or in a linked source of truth, verbatim
  quote and date read, and permit it.
- LARA license verification and LARA business entity search are not queried by automated code today.
  The Michigan.gov statewide terms forbid it without a separate written agreement, and none exists.
- **A per-registry allowlist with recorded terms is an invariant, not a checklist item**, for the same
  reason INV-21 is one: a third party's terms name the exact mechanism our own pipeline would use, a
  script or a crawler, and forbid it outright; the penalty side is asymmetric, a state agency
  terminating access to or pursuing a claim against a compliance-branded product is a cost out of
  proportion to one registry's data; and an invariant is read before every merge that touches
  DISCOVER's registry sources, where a checklist item is read once at launch and then forgotten. If a
  future registry's terms permit automated access, or a written agreement is obtained from a state
  agency, the registry is added to the allowlist here with the citation discipline INV-6 and INV-21
  use, never assumed clean because a scraper for it got written first.
- Manual, human-driven lookup, an operator typing a query into the state's own interface, reading the
  result on screen, and typing the extracted fact into our system by hand, is not the automated-means
  violation. Whether it is a commercial-use-of-derived-data violation is the open counsel question
  above, and no registry-sourced fact reaches `fact_candidates` by any mechanism, automated or manual,
  until that question is answered for the registry in question.

**Enforcement:** none yet, matching the INV-20/INV-21 posture. No DISCOVER code path calls LARA
license verification or LARA business entity search, and no registry-sourced `fact_candidates` row
exists, until a registry sits on the allowlist above with its terms read and recorded and counsel has
answered the manual-lookup question for that registry.

## INV-25: Commercial outbound carries the CAN-SPAM content duties, and the send path checks a suppression list

**Sources:** CAN-SPAM Act, 15 U.S.C. 7704(a), read 2026-09-22 at uscode.house.gov; the FTC's CAN-SPAM
Rule, 16 CFR Part 316, sections 316.2, 316.3 and 316.5; FTC, "CAN-SPAM Act: A Compliance Guide for
Business," ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business, edited January
2024, read in full 2026-09-22. Penalty stated by the FTC on that guide: "up to $53,088" per violating
message, and each separate email in violation counts separately. Registered per finding F5 of the
sprint-g compliance review, which recorded that this document governed only sending infrastructure
and said nothing about message content or opt-out.

**Evidence note on one source.** eCFR was unreachable from this session, so Part 316 was read from the
govinfo CFR annual edition XML rather than from eCFR's current text. The FTC compliance guide, which
is the FTC's own restatement of the same duties, was read live and agrees with it on every point
below. Re-verify Part 316 against eCFR before the first send, and treat the FTC guide as controlling
if the two ever differ.

**Why this is separate from INV-8, and why neither one covers for the other.** INV-8 is an
infrastructure rule: it decides which stack a message leaves on, and it exists because Resend's
acceptable use policy forbids cold outreach and terminates accounts over it. INV-25 is a content and
consent rule: it decides what a commercial message must say, who it may be sent to, and what happens
when someone asks to stop. Both apply to every outbound send. Moving a message onto the outbound
stack satisfies INV-8 and does nothing for INV-25. A perfect CAN-SPAM footer satisfies nothing in
INV-8 and does not license a cold send through the transactional provider.

**Scope, and the exemption that does not apply to us.** This governs every message whose primary
purpose is commercial and whose recipient has no active subscription record. The seam is the same
seam INV-8 uses, per the sprint-g ruling: mail to an unsigned prospect is cold. A preview offer, a
follow-up on an unanswered preview, a re-send of an earlier campaign, and a "your preview expires
soon" note to a prospect who never signed are all commercial and all in scope. 16 CFR 316.3 decides
primary purpose by content, so wrapping a sales message in transactional framing does not convert it.
The transactional or relationship exemption is defined at 15 U.S.C. 7702(17) and carried into the
Rule at 316.2(o), and it turns on an existing transaction, warranty, subscription, membership or
account relationship. A prospect who has not signed has none of those. **No outbound message is ever
classified transactional because classifying it that way removes a duty.**

**Implementation:**

- **Sending identity is accurate.** 15 U.S.C. 7704(a)(1) makes it unlawful to send a commercial
  message with "header information that is materially false or materially misleading." The FTC guide:
  "Your 'From,' 'To,' 'Reply-To,' and routing information ... must be accurate and identify the person
  or business who initiated the message." The from-name names The North or Northlight, the from-domain
  is one of the registered outbound domains, and reply-to resolves to a mailbox a person reads. No
  lookalike domain, no invented sender who does not work here, no reply-to that discards mail.
- **Subject lines describe the message.** 7704(a)(2) bars a subject heading "likely to mislead a
  recipient, acting reasonably under the circumstances, about a material fact"; the FTC guide states
  it plainly: "The subject line must accurately reflect the content of the message." Banned outright
  on a first-contact message: a "Re:" or "Fwd:" prefix, any phrasing implying prior correspondence, a
  fabricated referral, a fabricated deadline, and a personalization token standing in for a fact we do
  not hold. These are the cheap tricks an outbound copy task reaches for, so they are named.
- **Every commercial message discloses that it is an advertisement.** 7704(a)(5)(A)(i), "an
  advertisement or solicitation," clear and conspicuous. The statutory exemption for prior affirmative
  consent is unavailable to us by definition: cold means no consent.
- **Every commercial message carries a valid physical postal address.** 7704(a)(5)(A)(iii); the FTC
  guide: "Your message must include your valid physical postal address," being a street address, a
  registered post office box, or a commercial mail receiving agency address. Brendan supplies the
  address before the first send. A placeholder in a template is a failed build, not a TODO.
- **A working opt-out, honored fast.** 7704(a)(3)(A) requires "a functioning return electronic mail
  address or other Internet-based mechanism," functional for "no less than 30 days after the
  transmission." 7704(a)(4)(A) makes further sending unlawful more than 10 business days after receipt
  of the request. The FTC guide states both: the mechanism works "for at least 30 days" and requests
  are honored "within 10 business days." **Our implementation target is immediate, on receipt**, and
  the 10 business days is the legal ceiling we never plan against. The unsubscribe endpoint carries no
  expiry at all, which is cheaper than tracking one.
- **The opt-out costs the recipient nothing and asks nothing.** 16 CFR 316.5, verbatim: "Neither a
  sender nor any person acting on behalf of a sender may require that any recipient pay any fee,
  provide any information other than the recipient's electronic mail address and opt-out preferences,
  or take any other steps except sending a reply electronic mail message or visiting a single Internet
  Web page, in order to" submit or have honored an opt-out request. So: no login, no account, no form
  asking why, no multi-step preference center, no second confirmation page. One link, one page, one
  confirmation, done.
- **A suppression list that outlives every campaign.** Append-only, keyed on the normalized address
  (trimmed and lowercased), recording the address, the source of the request (link, reply, complaint,
  hard bounce, operator), and the timestamp. It survives campaign boundaries, re-sends, list rebuilds,
  prospect record deletion and prospect record re-creation. **There is no delete path in application
  code.** A deleted suppression row is an address that gets mailed again, which is the exact failure
  this invariant exists to prevent, and it is the failure a spreadsheet produces by default.
- **An opt-out does not require a prospect record.** The list accepts an address matching nothing in
  the database, because a forwarded message reaches people no list of ours ever named.
- **A suppressed address is never sold, transferred or released.** 7704(a)(4)(A)(iv) makes it unlawful
  to "sell, lease, exchange, or otherwise transfer or release the electronic mail address" of someone
  who opted out, except as necessary to comply with the law. The list exists to suppress and for
  nothing else, and it is not shared with any vendor for any other purpose.
- **A hard bounce and a spam complaint both enter suppression.** INV-8 owns the rate thresholds that
  end the account. This owns the fact that the address stops being mailed.
- **Delegation does not move the liability.** FTC guide: "you can't contract away your legal
  responsibility to comply with the law." If any part of the sending is ever run by a vendor, an
  agency or a contractor, The North is still the sender and every duty above is still ours to prove.

**Enforcement, and this is the merge gate for backlog 11:**

1. **The suppression check lives inside the send path.** `OutboundEmail.send` in
   `src/lib/providers/types.ts` today takes `{ to, subject, html, prospectId }` and performs no check
   of any kind. The adapter itself queries suppression on the normalized recipient immediately before
   handing the message to the provider, and refuses otherwise. **An operator consulting a list before
   pressing send is not an implementation of this invariant.** Neither is a check in a campaign builder
   that a re-send path can go around, which is the specific hole named in F5.
2. **The required footer elements are assembled structurally, never authored.** The postal address,
   the advertisement disclosure and the unsubscribe link are built by the outbound adapter, and a
   message that lacks any of the three fails to construct. This is the pattern `EmailMessage` already
   uses on the transactional side, where a closed template union makes a cold send unspellable, and it
   is chosen for the same reason: a copy edit must not be able to drop a legal element.
3. **A test that proves a re-send suppresses.** The named case, because it is the one that will
   actually happen: an address opts out after send 1, the same campaign is re-sent, and the send path
   refuses that address. Plus a test that suppression survives deleting and re-creating the prospect
   record, and a test that the adapter refuses an address suppressed under different casing or
   surrounding whitespace.
4. **The unsubscribe endpoint is reachable with no session and no cookie**, records the suppression
   synchronously before it returns a success page, and never expires.
5. **The suppression store is append-only in the schema**, not by convention, with the same posture as
   `consent_grants` under INV-1.

**Status of enforcement, 2026-09-22: none of it exists.** There is no outbound provider, no
suppression store, no unsubscribe endpoint, no recorded postal address, and `OutboundEmail` is a bare
type with one method and no suppression argument. **This invariant blocks the 25-prospect send,
backlog 11, until items 1 through 5 exist and are verified with proof.** Sprint c cleared the last
code-side blocker on that send, so as of today this is the gate on it, and that is deliberate. Same
posture as INV-20, INV-21 and INV-24: registering an invariant whose enforcement is unwritten is how
an invariant becomes a comment.

**Brendan-side prerequisites, none of which an agent can supply:** the physical postal address, the
separate outbound sending domains already on the critical path in `.claude/hive/STATE.md`, and an
outbound provider whose acceptable use policy permits cold outreach.

**What this invariant does not cover.** State law. CAN-SPAM is the federal floor for commercial email,
and whether any Michigan provision adds to it is the open backlog item on Michigan telemarketing,
which is not settled here and must be before any discovery call is dialed. Recipients outside the
United States are also out of scope: a send list carrying a Canadian or EU address raises CASL and
GDPR questions this document has never examined. v1 mails Michigan businesses only.

## INV-26: The ownership claim is true at the registrar, or it is not made

**Sources:** ADR-0013 decision 5, which asks this office to register the clause at the next free
number; FTC Act section 5, 15 U.S.C. 45(a), unfair or deceptive acts or practices; ICANN Transfer
Policy, under which a change of registrant can attach a sixty day transfer lock;
support.google.com/business/answer/7353941 for the profile half, which is INV-5. Registered
2026-09-22 out of the sprint-h review of `docs/copy-funnel-spec.md`.

**Why this is an invariant and not a copy preference.** Ownership is the whole wedge, and it is the
one claim in the funnel a buyer can check himself in two minutes at a registrar. A claim that fails
that check is not a weak line, it is a deceptive representation on a money-bearing surface, made to
the exact audience best placed to catch it. The failure mode is cheap to reach: a sentence that says
"the domain is yours" survives an edit that removes the mechanism making it true.

**Implementation:**

- **No customer-facing surface states or implies that the customer owns, holds, or is the registrant
  of a domain unless the registrant of record on that domain is the customer.** While open question 2
  in `.claude/hive/STATE.md` is open, the word "domain" does not appear in an ownership sentence on
  any shipped surface, including a line labelled a safe-now fallback. The sentence that is true under
  either answer is about the site and its content, and that is the only one that ships.
- **A domain the customer already owns is theirs by fact, not by our promise.** A surface may say we
  ask for a DNS record and never for the name, because that is true today under either answer.
- **No time window is ever attached to the site, the content or the domain export** until the export
  flow ships and someone measures it. The seven business day number is Google's rule for profile
  control only. The profile sentence and the site sentence render as two sentences, profile first,
  never merged, never joined by "and," never summarized as everything in seven days. The profile
  sentence never runs alone. This is the sprint-g standing ruling, moved here from
  `.claude/hive/STATE.md` so it outlives the sprint that made it.
- **Transfer-out is never gated on payment status.** Not on an unpaid invoice, a chargeback, the
  reason for leaving, or a conversation with anyone. No auth code held as leverage, no transfer fee,
  no retention interstitial in front of the unlock, no export path that requires a human to answer.
  The only permitted gate is legal compulsion, such as a court order or a UDRP proceeding. ADR-0013
  decision 5.
- **Export is the customer acting, so it does not touch `action_log`.** No "domain export" consent
  class is added and INV-1 is not widened to fit it. This is the same boundary INV-21 draws for
  confirmation: `action_log` records what we do on a customer's behalf. ADR-0013 decision 6.

**Enforcement:** the exit sentences are code constants beside `DISCLOSURE_FEE` and `DISCLOSURE_GBP`
in `src/lib/render/html.ts` and `src/app/_lib/billing/copy.ts`, with a test that no surface renders
them concatenated and that the profile sentence never renders without the site sentence. Any sentence
claiming the customer owns a domain lives behind a single exported constant that does not exist in
the codebase until Brendan answers "the customer," so an implementer cannot reach the claim by
typing it.

**Status of enforcement, 2026-09-22: the six shipped violations are fixed; automated enforcement
does not exist yet.** The merged export claim and the unqualified domain claims in
`src/lib/render/html.ts`, `src/app/_lib/accounts/copy.ts` and `src/app/control/page.tsx` were
replaced the same day by the queen, in-close of sprint 2026-09-22-h: `EXPORT_PROFILE` and
`EXPORT_SITE` are now single-sourced constants in `src/lib/render/html.ts` beside
`DISCLOSURE_GBP`, imported everywhere they render, with the domain word absent while ADR-0013 is
open. What still does not exist is a check that would catch a regression (a scan for a number
attached to the site-export sentence, or for an ownership claim outside the constants). Until one
does, this invariant is enforced by review. Same posture as INV-20, INV-21, INV-24 and INV-25:
registering an invariant whose enforcement is unwritten is how an invariant becomes a comment.

---

## Pre-launch checklist, owner: Brendan

- [ ] Google Business Profile API access application submitted (blocks everything in Phase 3)
- [ ] Google OAuth consent screen verification started for the `business.manage` scope
- [ ] Terms of service and privacy policy drafted, covering data ownership and offboarding
- [ ] Management services agreement reviewed by counsel, covering the Google third-party rules above
- [ ] Billing template includes the mandated fee disclosure
- [ ] Offboarding export flow tested end to end before the first paying customer
- [ ] **Counsel confirms the Michigan MRPC subsection lettering before the professional pack ships**
- [ ] **Counsel confirms the platform stock licence permits end-client sublicensing**
- [ ] **Counsel confirms whether a value derived from Business Profile Content is itself Content under the 30-day storage cap. We currently assume it is. See the ruling under INV-6**
- [ ] Confirm whether R 338.1532 reaches websites specifically. No LARA ruling was found either way, and we currently assume it does
- [ ] **Counsel confirms whether a merchant's adoption of their own business facts from a Places suggestion removes those values from "Google Maps Content" for storage purposes. No published term says it does, and `docs/00-business-case.md` section 3.3 rests on it. See INV-6 as amended and INV-21**
- [ ] **Counsel confirms whether Northlight is "a listings or directory service" or "an advertising product" under Maps Platform Terms of Service 3.2.3(d)(iii)**
- [ ] **Counsel confirms whether transmitting Places content to a third-party LLM breaches 3.2.3(c), and whether a provider's no-training commitment satisfies 3.2.3(c)(vii)**
- [ ] Terms of Use and a Privacy Policy published and incorporating Google's own, before the first production Places call. Required verbatim by the Places policy page and not satisfied by the generic policy item above (blocks backlog item 9 reaching production)
- [ ] Brendan accepts that the outbound preview is seeded from the prospect's own website, registry data or operator research rather than from Places. This changes what the acquisition motion can generate from. INV-22
- [ ] Written agreement from the first real prospect that their business appears in development fixtures, separate from any Google question
- [ ] **Counsel confirms whether an operator's manual, non-automated lookup of a LARA license or
  entity record, transcribed by hand into `fact_candidates`, is "use for commercial purposes" or
  "resale" of data derived from a Michigan.gov-operated website under the statewide Terms of Use
  Policy. See INV-24**
- [ ] A written agreement with LARA or the State of Michigan is obtained, or the manual-lookup
  question above is answered clean, before any LARA-sourced fact reaches `fact_candidates`. INV-24
- [ ] Confirm whether the LARA license verification and business entity search application
  subdomains carry terms beyond the statewide Michigan.gov policy; they could not be reached this
  session for a page-specific confirmation. INV-24
- [ ] **Physical postal address for outbound recorded and wired into the outbound footer builder,
  before the first commercial send. INV-25**
- [ ] Outbound provider selected whose acceptable use policy permits cold outreach, on sending
  domains separate from the transactional stack. INV-8 and INV-25
- [ ] Re-verify 16 CFR Part 316 against eCFR before the first send. This session read the govinfo
  CFR annual edition because eCFR was unreachable. INV-25
