# ADR-0011: Places resolves identity, the customer supplies the facts

- Status: **accepted**, in both halves. Accepted as to the compliance constraints, which restate
  binding contract terms and the compliance officer's review of 2026-09-21. Accepted as to the
  acquisition-motion consequence, seeding previews from the prospect's own website rather than from
  Places, on Brendan's written acceptance of 2026-09-21 recorded in `.claude/hive/JOURNAL.md`. That
  half changes an assumption in `docs/00-business-case.md` section 3.3 and in ADR-0002, and both
  need a follow-up amendment by their owners.
- Date: 2026-09-21
- Supersedes: ADR-0003
- Related: INV-6 as amended 2026-09-21, INV-21, INV-22, INV-9, ADR-0002, ADR-0004

## Context

ADR-0003 got the boundary right and the mechanism wrong. Its decision line had third-party data
enter as `fact_candidates`, sit in a table with a source and an expiry, and get promoted to
`business_facts` on confirmation. Its own consequences paragraph then said the opposite, that
anything unconfirmed must be re-fetched live on each render. The consequences paragraph was
correct.

The compliance officer re-read the Maps Platform terms in full on 2026-09-21. Two clauses decide
this. Service Specific Terms A.3 permits caching `place_id` indefinitely, and 14.3 permits lat/lng
for thirty days, which v1 has no use for. Everything else is barred from storage by Terms of
Service 3.2.3(a), which names our exact case, saving business names and addresses. Separately,
3.2.3(c) forbids creating content based on Google Maps Content at all. That is a derivation rule,
not a caching rule, and it does not care that the source value was only ever in memory. So a
`fact_candidates` row holding a Places value was never lawful, and neither was a speculative
preview written from one.

## Decision

**1. Places is an identity resolver, not a content source.** It answers one question, which of
these candidates is you, and contributes one durable artifact, the `place_id` on the tenant row.
It contributes no name, no address, no hours, no category, no rating, no review, and no photograph
to anything that persists.

**2. Suggestions are rendered live and die with the request.** The Places response is fetched
inside the request that displays it, rendered with Google Maps attribution, and discarded. It never
becomes a database row, a cache entry, a log line, a file in `out/handoff/`, or a fixture in
`__fixtures__/`. The handoff channel is explicitly in scope here: pasting a suggestion into a
consumer Claude session is covered by 3.2.3(c)(vii), and a recorded fixture is committed to git,
which is the durable form the terms are about.

**3. `business_facts` is populated by the customer, not by us.** Every durable value originates
from a keystroke or from an explicit adoption click. The confirmation form is never pre-filled from
a Places response. The Google panel is a separately attributed region of the screen, visually and
structurally distinct from the form, and moving a value across that boundary is an act the customer
performs. The one exception is the Autocomplete end-user street address carve-out, which reaches
the address field of the confirmation form and nothing else.

**4. Provenance lands in an append-only ledger, `fact_attestations`.** One row per confirmed field,
recording the field, the origin (`typed` or `adopted`), whether the confirmed value matched what
was suggested, a hash of the confirmed value, the actor and the timestamp. It never stores a
suggested value.

**5. `fact_candidates` survives for non-Google sources only.** The prospect's own website, public
registries, and operator research. `source` is an allowlist enum, plus the `CHECK` constraint the
review asked for forbidding `google_places`, because a denylist alone invites a future agent to add
`google` or `places` and pass. Candidates carry `expires_at` and may seed a speculative preview.
They never appear on a published site.

**6. Speculative previews are seeded only from non-Google sources.** A preview is generated from
`fact_candidates`, and a published site renders from `business_facts` alone. The claim-tracing gate
therefore takes a source set: candidates for a preview, `business_facts` only at publish. INV-9 is
unchanged in force, it is parameterized in scope.

**Departure from the review, stated rather than slipped in.** The review specified hashes of both
the suggested and the confirmed value. I am specifying a `suggestion_match` outcome instead of a
hash of the suggested value. A business name or a street address is low entropy and enumerable, so
a stored hash of one is a verification oracle: with a candidate list you recover the value. Under
the same strict reading of 3.2.3(c) that removes the preview seed, a durable hash of a Google
suggestion is a durable derivative of Google Maps Content, and it is not meaningfully less than the
value itself. The match outcome answers the only audit question we actually have, whether the
customer typed the value or adopted ours and whether the two agreed. The confirmed-value hash stays
because a confirmed value is customer-provided data, its purpose tamper evidence for the ledger.

Ruled on by the compliance officer 2026-09-21: departure accepted, spec struck, and one guardrail
added that binds this design. The outcome is a coarse enum, `matched`, `differed`,
`no_suggestion_shown`, and nothing finer. No edit distance, no character or token diff, no
similarity score: any of those partially encodes the suggested value and reintroduces what the
ruling removed, wearing telemetry's clothes. The comparison runs in request memory against the
live response and its input is never written. Registered under INV-21.

## Schema shape

- `tenants.place_id` stays, nullable, the only Google-sourced value anywhere in the database.
- `business_facts` is written only by CONFIRM, never by DISCOVER.
- `fact_attestations` is append-only, with the same posture as `consent_grants` under ADR-0004.
- `fact_candidates` keeps `source`, `expires_at`, and the Google `CHECK`.
- `sites` may exist before `business_facts`, because a speculative preview precedes any customer.
  There is therefore **no NOT NULL foreign key from `sites` to `business_facts`**. A future agent
  who adds one breaks the acquisition motion, and this line is why it is not an oversight.

## Consequences

- **Operator minutes per tenant per month: zero, for the mechanism.** Adoption clicks are the
  customer's keystrokes, not ours. The threat to this metric sits in the seeding change, below.
- **Infrastructure cost per tenant: $0.00 per month at 100 tenants and $0.00 at 1000.** No Google
  call is on the render path at all, because nothing unconfirmed is ever rendered, so ADR-0003's
  re-fetch-on-every-render cost line disappears with it. The remaining spend is Places calls bounded
  by confirmation sessions, on the order of cents per tenant, once in a tenant's life. The twelve
  month `place_id` refresh asks for the ID field alone and is free per INV-6. `fact_attestations`
  is a few dozen short rows per tenant, which is storage noise.
- **Who is previewable changes. This is now a design input, not an open question.** A prospect with a
  website can be previewed from their own site, which is the better seed anyway, since it carries
  services and proof that Places never had. A prospect with no website needs a registry-seeded or
  an operator-researched preview instead. Operator research is the only seeding source that costs
  human attention, and at outbound volume it is per prospect, which is the dominant cost in the
  whole system. **The recommendation is not to pay it.** Cap operator research to a hand-picked
  list, and reach no-website prospects with a first touch that asks four questions and links a form
  rather than with a speculative preview. A preview built from nothing is a template with a name in
  it, which is the exact failure ADR-0010 exists to prevent.
- **Better previews on the prospects we keep.** A crawl of the prospect's current site yields
  services, service area, staff count, and claimed credentials. That is a stronger `SitePlan` input
  than a name, an address and a star rating.
- **Reversibility.** Most of this is cheap to undo: the ledger, the `CHECK`, the missing FK, the
  source-set parameter. Two things are not. First, the commit-time prohibition, because a fixture
  containing Google Maps Content is in git history and the remedy is a history rewrite on a shared
  branch. The gate has to hold before the commit, which is why INV-21 and INV-22 carry a merge gate
  and not a cleanup job. Second, `place_id`-only is a **one-way door with Google, not with us**: the
  expensive version of being wrong here is the Cloud project disabled for every tenant at once.
- **Cost paid.** DISCOVER gets harder, since crawling an arbitrary small business website for facts
  is messier than reading one JSON response. We take that trade because the alternative is not
  available to us.

## Open items, updated 2026-09-21 after the officer's rulings

1. Whether merchant adoption launders the merchant's own facts out of Google Maps Content: still
   open, counsel's, on the checklist under INV-6.
2. ~~Whether crawling a prospect's own site for facts is clean~~: resolved by **INV-23**, facts
   never phrasing, with Feist as the ground and robots.txt plus rate limits as hard rules.
3. ~~Whether public registries permit automated access~~: resolved by **INV-24**, a per-registry
   allowlist with recorded terms. Michigan's statewide terms forbid automated access and
   commercial reuse without a written agreement, so no LARA lookup is automated today, and
   whether a manual lookup trips the commercial-use clause is counsel's.
