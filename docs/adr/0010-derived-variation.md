# ADR-0010: Bespoke feel through derived variation

- Status: **accepted**. Approved by Brendan 2026-09-20, in writing, recorded in the journal.
- Date: 2026-09-20

## Context

A tenant's presentation is decided today by two things: the theme id the model picks, and the
industry pack's information architecture. A pack allows roughly three of the five themes, so a
vertical has about three presentations. Two roofers in the same town have close to a one in three
chance of receiving what reads as the same site with a different name in it. The preview is the cold
email, so the first phone screen is the entire pitch, and "a template with your name in it" is the
wrong read. Brendan is right that five themes is a ceiling.

The obvious fix is forbidden, and forbidden for a good reason. ADR-0007 gave the model exactly one
design decision because a model-designed page cannot be contrast tested or QA gated before a
stranger's customers see it, and nobody reviews these sites before they go live. A thousand tenants
means a thousand pages nobody looked at. Any answer that widens the model's authority trades a
bounded problem for an unbounded one.

There is a third option that was not on the table in 0007. Variation does not have to be *chosen* by
anyone. It can be *derived*: a pure function of material the tenant already gives us, selecting from
option sets that were hand built and machine verified before they entered the code.

## Decision

**1. Derivation, not choice.** `derivePresentation(seed, themeId)` returns a `Presentation`: a theme
id plus one option id per variation axis. The seed is the tenant's stable identity, the slug in
Phase 1. The function is pure: no model call, no network, no clock, no randomness. The model's
schema surface is unchanged. `SitePlan.theme` stays the only design field the model may emit, and a
pull request that adds a second one is reversing ADR-0007 and this ADR at once.

**2. Selection, never computation.** A derivation function returns option ids. It never returns a
hex value, a pixel, a font stack, a ratio, or markup, and it performs no arithmetic on tokens. When
logo and photo color extraction arrives, extraction picks the nearest member of the pre-tested
accent set. An extracted color is never a rendered color. This single rule is what stops the slide
back into model-designed pages, because every path to the screen still runs through a set a person
built.

**3. Four axes, bounded, and one list of things that are not axes.**

| Axis | Values per theme | Verified by | Status |
|---|---|---|---|
| Accent alternate (one accent, several pre-tested ones) | 3 | `checkTheme` over the full cross product, analytic | ship first |
| ~~Type alternate~~ struck 2026-09-21: this row contradicted decision 3 and INV-19, which name the type stack among the nine untouchable signature dimensions. The invariant wins; the heading family is the loudest carrier of theme identity, so a theme in a different face is a new theme owing the seven-of-thirteen rule, not a variant. Queen's resolution, designer's reasoning, recorded in the journal. | | | not an axis |
| Band sequencing (which legal `surface` / `surfaceAlt` rhythm a page takes) | 3 | the existing rhythm rule, analytic, plus one render | ship first |
| Signature element parameter | 2 to 3 | one render per value per theme | after the designer names the per-theme moves |

Not axes, now or later: density, header, hero, list style, section marker, radius, heading case,
type stack and hero inversion. Those nine are theme identity and the subject of the structural
differentiation test. Also not an axis yet: accent duets or triads. `docs/05-design-system.md` says
a theme has exactly one accent because a second halves the value of the first, and nothing here is
a reason to overturn that. Photo-derived and logo-derived selection waits on storage, on EXIF
stripping, and on one compliance answer named below.

**4. Rendezvous selection, so sets can grow.** The option is the one maximizing
`hash(seed + ":" + axisId + ":" + optionId)`, not `hash(seed) % n`. With the modulus, appending a
fourth accent reshuffles every existing tenant's site. With rendezvous, appending moves about one
tenant in four and removing moves only that option's holders. `%` is forbidden for this axis for
that reason, and a golden test pins the derivation for a fixed slug list so any change to the hash
or the sets shows up as a visible diff instead of a silent fleet-wide restyle.

**5. Published selections are pinned.** At publish the resolved presentation is written to the site
record and reused on every regeneration. An unknown option id falls back to the theme default, so
retiring an option needs no migration. A paying customer's site does not change appearance because
we shipped a new accent on a Tuesday.

**6. Verification is linear, not combinatorial.** Analytic axes carry the combinatorics, because
checking every color tuple is a pure function over a few hundred combinations and costs
milliseconds. Axes that need a rendered page are capped at two or three values, so renders needed
are `themes x sum(values of render-verified axes)`, about 40, plus a fixed sample of 20 seeds per
fixture at 390 and 1280. This is sound only while render-verified axes do not interact. Where two
would interact, for example a signature element and a density, they merge into one axis of
pre-composed pairs rather than becoming a product.

**7. The structural differentiation test extends by staying where it is.** Because no axis touches
the nine dimensions, the "every theme pair differs in at least three" rule holds unchanged and keeps
its meaning. What is added: the contrast and single-family assertions iterate over presentations
rather than themes, a type-level guard makes a variation axis unable to name a signature dimension,
and a distribution test over a few thousand synthetic slugs asserts no option takes less than half
or more than double its fair share. Be honest about what this buys. Within one theme, two variants
will never differ as much as two themes do. The target is not "a hundred themes", it is order
`10^2` presentation tuples per pack and roughly 30 to 40 that read as distinct on the first phone
screen, against three today.

**8. The DOM skeleton does not vary. Class name salting and markup alternates are cargo cult [X].**
Nobody has shown Google penalizing a shared skeleton, and the platforms that host millions of sites
on one skeleton rank fine. The 2024 scaled content policy is about content, not markup. Salting also
destroys the property that makes this renderer verifiable at all: identical markup across every
theme, with only the class changing. The fingerprint that does carry real risk is a site-wide
followed footer link from hundreds of customer domains back to ours, which is a link scheme and not
a skeleton problem. That belongs to the seo-engineer, and the fix is one `rel` attribute. If a
manual action or a measured fleet indexation gap ever appears, reopen this paragraph with evidence.

## Invariants

- **INV-17.** A derivation function reads only the tenant's stable identity, `business_facts`, and
  owner-confirmed media. It never calls a model and never reads model output other than the theme
  id. It is pure and deterministic.
- **INV-18.** A derivation function returns option ids from version controlled sets in
  `src/lib/design/`. Every option was hand built, contrast tested, and rendered at 390 and 1280
  before merge. No option arrives from a database, a config file, an environment variable, or a
  model response at runtime.
- **INV-19.** Variation never touches the nine structural signature dimensions. Those are theme
  identity, and the three-dimension separation rule depends on them staying theme level.
- **INV-20.** A published site's presentation is pinned, not recomputed.

These four are proposed additions to the register in `docs/03-compliance.md`, which is not mine to
edit. The compliance officer also owns one open question before any photo-derived selection ships:
whether an option index derived from Google-supplied media is itself Google-derived data under
INV-6's thirty day rule. Until that is answered, extraction reads owner-uploaded material only, and
slug seeding stays the default path permanently rather than as a stopgap, because the median
outbound prospect has four facts and no photos at the moment the preview is generated.

## Consequences

- Operator minutes per tenant per month: **zero**, unchanged. That is the point of deriving rather
  than choosing. The alternative shape of this feature, letting the model design and having a human
  approve, costs five to ten minutes per tenant, which is 80 to 160 hours a month at 1000 tenants
  and ends the business.
- Infrastructure cost per tenant: **$0.00 at 100 tenants and $0.00 at 1000**. A pure function adds
  no request, no storage beyond a few bytes on the site row, and no token spend. The cost is CI
  minutes, roughly 40 extra renders per build, flat in tenant count.
- Same town, same pack collision probability falls from roughly one in three to under one in thirty
  on the first screen, before content and photography are counted.
- Adding an axis is cheap and removing one is cheap, since an unknown option id degrades to the
  theme default.
- One way? **Almost none of it.** The mechanism reverts by having every axis return the default.
  The socially one-way part is pinning: once a paying customer has seen their site, changing its
  feel is a customer-visible change we do not get to make quietly, so the fleet-wide restyle that is
  technically free is not actually free.
- Cost paid: more surface to verify, and a permanent temptation for a future agent to add "just one
  small computed value". INV-18 exists to make that a refusal rather than a debate.
