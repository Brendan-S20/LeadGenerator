# ADR-0026: Age, warranty, honor and rating claims render from facts through fixed templates

- Status: **Accepted** by Brendan on 2026-09-30, in this session's chat. Asked for by compliance in
  ruling 2026-09-30 (sprint kk15), before the measured live run.
- Date: 2026-09-30
- Related: INV-9, INV-21, INV-22, ADR-0007, ADR-0009, ADR-0011 (supersedes ADR-0003), KK15-P1 to
  P3, docs/07 "Offers and capability claims".

## Context
The INV-9 gate in `src/lib/industry/offers.ts` asks of every sentence the model writes whether the
record supports it. For four families that question is expensive: tenure (span arithmetic on a
real clock), warranty and guarantee terms (count matching against free text), honors (finalist
versus winner) and ratings. Five rulings on one day, kk11 to kk15, each closed what it named, and
each probe found about as many new wordings. KK15-P1 to P3 are being built as a structural
backstop, but they still judge support for claims the model is invited to write.

Two of the four already render the other way. `proofStrip` in `src/lib/render/html.ts` draws the
founding year and the attributed rating straight from data, and `heroMark` draws "Est. {year}".
The model then writes the same facts again in prose and trust signals (thornquay: "2012 / the year
we opened"; vandenberg: "1,412 / roofs since 1998"). That second copy is the one the gate guesses at.

## Decision
**1. Four families are template-owned.** Model copy never states them. The renderer draws them from
the record through fixed sentences. `TEMPLATE_OWNED_FIELDS = ["yearFounded", "warranty", "honors"]`,
plus the ProofFeed aggregates, which are model-free already (P3, REVIEW_PROVENANCE_RULE).

| Family | Source | Template (text pinned by compliance) | Where |
|---|---|---|---|
| Tenure | `yearFounded` | "{year}" / "Established"; "Est. {year}"; "Founded in {year}." | proof strip, hero mark (exist); trust bar cell; first line of `about` |
| Warranty, guarantee | `warranty` | "Warranty" / `{warranty}` verbatim, only when it fits the 50 character label, never cut; `{warranty}` verbatim as the `warranty` section body | trust bar; `warranty` section |
| Honors | `honors` (new, deferred) | "{name}, {year}" when won; "Finalist, {name}, {year}" when a finalist | trust bar; `about` |
| Ratings | ProofFeed | unchanged, the attributed proof strip cell | proof strip |

No span template: "Founded in 1998" is a fact, "27 years" is arithmetic on a clock, and the clock is
where the rounds kept finding holes. A guarantee with a term goes in `warranty`, which the confirm
form labels "Warranty or guarantee". `honors` is `{ name, year?, status: "won" | "finalist" }[]`,
optional with no default so `factsDigest` holds, and ships with the owner confirm step. Until then
no honor renders and none may be written.

**2. Where the text lives.** One module, `src/lib/industry/fact-templates.ts`, holds
`TEMPLATE_OWNED_FIELDS` and each template as a function of `BusinessFacts`. The prompt, the gate and
the renderer import it, so they cannot drift. The "Established" and "Est." strings in html.ts move
there. Industry-analyst writes it; compliance approves each sentence as an "Approved:" quote in
docs/03, and a test pins it character for character, as consent wordings are. The designer decides
only how a cell looks inside the existing proof and trust components, which are already AA tested.
Packs are unchanged: they still decide section order, required sections and `requiredData`, and a
template renders where the pack already puts its section. One sentence set serves every pack in v1,
because per-pack wording multiplies what compliance must pin.

**3. What the model still writes.** Everything else, including trust signals from fields that are
not template-owned (`jobsCompleted`, licences, response times), under P1 and the existing rows. It
may say a warranty exists when one is on record and nothing about its terms. A `warranty` section
takes a heading and eyebrow only, as `reviews` does. PLAN still sees the full record, because theme
choice reads tenure. WRITE sees template-owned fields as presence only ("RENDERED BY THE SITE, DO NOT
RESTATE: founding year, warranty"), with no values, and OFFER_RULE's heritage sentence becomes that
ban. This is ADR-0007's move applied to claims: the model cannot restate a value it is not given.

**4. The gate checks the rule the model was given.** A generation records `claimsContract`. Under 2:
a Claim or TrustSignal whose `sourceField` is template-owned blocks, as a field check; P1's
supporting numbers exclude every number in a template-owned field and every span from `yearFounded`;
the `tenure` and `award` rows and P2's lexicon lose their record-support path, so a hit describing
the business blocks unless it sits inside a verbatim `certifications` or `licenses` entry ("GAF
Master Elite"); a warranty term in model copy blocks. P3 is unchanged. Template output is not model
copy; the rendered-site gate still reads it, and it passes by construction.

**5. INV-9 and ADR-0011.** A template renders only a present field, verbatim or in a frame compliance
approved as true of every record carrying it. It reads the render's source set: `fact_candidates`
for a preview, `business_facts` alone at publish.

## Migration
- **Contract 1 is today, byte for byte.** Absent `claimsContract` means 1, in `StoredSiteInputs`
  (optional, so the strict parse holds) and in a fixture's `handoff.json`. It renders as now and is
  gated as now plus P1 to P3. The six samples, bare-listing and the served vandenberg change nothing:
  no re-record, no handoff session, no model call. Proof: every fixture's HTML in five themes,
  byte-compared before and after.
- **Contract 2 is every new write:** the API channel (which refuses to write 1), new handoff
  recordings, regenerates. A promote rebuilds at the contract it was stored with.
- Order: compliance pins the sentences; analyst lands the module; designer renders the contract 2
  cells, screenshot at 390 and 1280 on samples forced to 2; pipeline-engineer lands the WRITE mask,
  OFFER_RULE and the contract 2 branch red first (samples forced to 2 must block, proving the barred
  set bites); platform adds the stored field. All before the measured live run, so it measures the
  prompt that ships. P1 to P3 keep their kk15 deadline regardless.
- A sample moves to 2 only when re-recorded for its own reason. When no contract 1 page remains, the
  support logic of the tenure and award rows (span arithmetic, nomination parsing) is deleted.

## Consequences
- **Cost: $0.00 per tenant per month at 100 and at 1000.** String functions at render and one
  integer per stored version. The WRITE prompt stays about the same length.
- **Operator minutes: zero added.** No new owner field in v1. Fewer generations should end
  `qa_failed`, each a runbook clear today (docs/11); the rate is unmeasured until the live run.
- **Paid:** the founding story in the model's voice is gone; `about` opens with the pinned line.
  Warranties over 50 characters stay off the trust bar. An owner's award waits for `honors`.
- **Cost of not doing it:** the three hardest checks stay in offers.ts and keep growing. Each of the
  five rounds cost an engineer pass and a compliance probe of 101 to 471 sentences and left
  residuals. On a real business every false blocker is a `qa_failed` an operator clears, and every
  miss is an invented claim on the owner's site under their name (MCL 445.903).
- **Reversible.** Contract 2 is strictly tighter, so a revert leaves every contract 2 page valid.
  Only `honors` gets sticky once owners fill it, and it is deferred.
- **Out of scope:** ownership claims (family, veteran, woman, minority owned) stay model-writable
  under their rows. If real output shows the same residual pattern there, they follow this route.
