# CustomerReady: teardowns of the leaders

**Thirty sites across five verticals, fetched September 2026.** Selection was two-way in every
vertical: companies surfacing at the top of competitive commercial queries, and companies whose
sites the specialist agencies and award programs hold up. Each site was fetched, homepage plus at
least one deeper page, and scored against a fixed schema.

Full per-site teardowns are in the research archive. This document carries what changed the
product.

---

## 1. The finding that matters most

**The leaders publish a number where the buyer hits the question. Almost nobody else does.**

In trades, the two sites that separated from the pack did it on price and nothing else. One
publishes a $25,644 average with seven material tiers at dollars per square foot and a cost
calculator in the hero. One opens its furnace repair page with a $350 low, $500 average, $3,100
high band as the **first section**, before any sales copy. The other four publish nothing, and two
of them raise the subject and then refuse it: a section titled "Pricing Factors" that names no
price.

The same pattern repeats in every vertical:

- **Auto.** Zero of six leaders publish a diagnostic fee. It is the first thing callers ask and the
  most common reason they do not call. That is an unclaimed advantage sitting in the open.
- **Professional services.** The firms that publish a fee structure, a contingency band, a flat fee
  range, are answering the single biggest reason people do not call a lawyer or an accountant.
- **Medical and dental.** Five of six leaders fail to answer insurance acceptance on the homepage,
  which is a hard qualification gate. A patient whose plan is not taken is not a lead at any price.
- **Retail.** Five of six fail to show address and hours without scrolling, on sites whose entire
  conversion action is a physical visit.

**Encoded as:** `requiredData` per pack, plus two gates. A pricing or fees section with no number in
it fails the build. "Financing available" with no figure fails the build. Publish the number or
remove the section.

## 2. What the Metro Detroit sites are missing

The trades teardown looked at three Metro Detroit companies. One, a Farmington Hills plumbing and
HVAC firm, is genuinely top tier and beats most national sites: both Michigan licence numbers on the
service page itself, a priced membership plan, a real repair band. The roofers are the gap.

1. **No published prices.** One has a section named for pricing factors and no number. A Michigan
   homeowner searching for what a roof costs lands on a Nashville roofer's page. That was observed
   in the search results during this research.
2. **Service page copy with no specificity.** "High-quality roofing materials" and "extensive
   knowledge and craftsmanship" where the national leader names products, prices, warranty terms and
   failure modes.
3. **No aggregate review proof on two of three.** One shows eleven manufacturer badges above the
   fold and no star rating and no review count at all.
4. **No structured data on any of the three.** One of them has over sixteen thousand reviews and no
   AggregateRating markup.
5. **No genuine before and after pairs** with material, date and neighbourhood.

**In one sentence: Metro Detroit trades compete on badges and review counts, the national leaders
compete on published price, falsifiable claims and answered questions, and the Detroit templates
have no slot for a number.** That is the pitch, and it is now what CustomerReady generates by default.

## 3. Compliance findings from live sites

These were found on real, currently published sites, which is why they are gates and not notes.

- **Michigan builder licence display.** R 338.1532(1) requires licensed name, licence number and an
  actual street address in all advertising. A website is advertising. Of three Detroit trade sites:
  one fully compliant, one shows the number on the homepage but not on its service page, one shows
  no licence number at all while advertising roofing, which Michigan licenses.
- **R 338.1532(2) prohibited solicitations.** Bonuses contingent on displaying the dwelling or on
  producing referrals are prohibited. In plain terms, **"$500 off if we can put a sign in your yard"
  and "$250 for every neighbour you refer" are illegal solicitations in Michigan**, and both are
  standard roofing offers. A generator that ships a referral module ships customers into a
  violation.
- **Storm damage language.** No Michigan site in the set made the explicit "we pay your deductible"
  offer, but one advertises meeting the adjuster and managing claim paperwork, which edges into
  unlicensed public adjusting. Michigan regulates that separately.
- **Right of rescission.** Contracts solicited at the residence carry a three business day right of
  rescission. No Detroit site discloses it.
- **Legal advertising.** A results component with the disclaimer only in the footer, rather than
  adjacent to the claim, was live on a leading firm's site. So was an undefined "99% success rate".
- **Health sites.** A direct primary care practice runs a tag manager on its enrollment page under a
  promise that it never shares data. Assume the other five do the same; that is the category default.

**Encoded as:** `PROHIBITED_OFFERS` in the packs, checked by the gate for trades packs, plus the
existing INV-11 licence requirement.

## 4. The other rules this produced

Each of these was a live defect on a site that ranks or wins awards.

| Rule | What it caught |
|---|---|
| `copy default-heading` | "Our Services", "Why Choose Us", "About Us". The leaders write headings as the reader's question: "How much does it cost to hire a car accident attorney in Austin?" |
| `copy faq-not-a-question` | FAQ blocks written as keyword slugs rather than the words a customer would use |
| `copy abstract-value-prop` | "Quality / Reliability / Honesty" triads. Unfalsifiable, therefore ignored. Six of six trade sites had a triad; the top two were checkable commitments, the rest were abstract nouns |
| `proof hand-typed-review-count` | Stale counts that cannot be verified. Counts render from the live feed or not at all |
| `link internal-404` | **Three of six leading trade sites 404 on their own primary conversion path.** Two auto sites have booking buttons with no reachable destination |
| `pack missing-required-data` | The onboarding checklist, derived per vertical |

## 5. What the leaders do that we have not built yet

Ranked by value, and now in the backlog.

1. ~~A named, branded methodology that propagates.~~ **Built.** `business_facts.methodology` carries
   a name, a promise and three to six steps. The gate blocks publication if the name does not appear
   on the home page and on every service page, which is exactly the defect its Michigan originator
   shipped: the best single idea on any site in this study, present once and missing from the
   service page.
2. ~~A question-architecture service page.~~ **Built.** Every service page needs at least three real
   customer questions and at least one whose honest answer could send the reader elsewhere, flagged
   `honest: true`. A takeaways block answers the page in the first viewport and is the shape a model
   quotes when summarizing. The gate enforces all three.
3. **A learning centre, distinct from a blog.** A blog is chronological company news. A learning
   centre is a permanent answer library keyed to cost, process, materials and hiring. One Nashville
   roofer outranks local companies in other states on this alone.
4. **The inspection artifact, shown rather than described.** Auto shops describe digital inspections;
   none show a sample report with real photos. It is the category's core fear answered directly.
5. **A catalog and inventory data model with three shapes.** Unit inventory, SKU catalog and
   supplier-fed style catalog, with graceful degradation to none. Retail is a data problem before it
   is a design problem, and availability needs to be a browsable field rather than a boolean.
6. **Per-vertical facet libraries.** Fit width and fuel type for appliances, wear layer and pet
   rating for flooring, hull type and engine configuration for marine. A generic category, price and
   colour facet set is the tell that a retail site was generated.
7. **A self-qualification tool.** The most transferable idea found: a short branching quiz that tells
   a visitor whether this practice fits them and routes them to the right path. For medical it must
   never become clinical triage.
8. **New patient logistics.** First visit duration, what to bring, forms, named parking garages with
   prices. Five of six medical leaders ship nothing here and it is the largest uncontested
   differentiator in that category.
9. **Freshness rules.** An award badge dated 2019 to 2025 rendering in September 2026, an expired
   coupon presented as current, a "55 Years" string that has not been recomputed since it was typed.
   Compute from a founding date, auto-unpublish on expiry, flag anything over eighteen months.

## 6. Method notes and limits

- Raw HTML could not be fetched directly; everything came through a markdown conversion that strips
  script tags. **Structured data findings are therefore unconfirmed rather than evidence of
  absence**, and tracking pixel findings are limited to what leaked into extracted content.
- Organic ranking was inferred from live search results, not from rank tracker data. Directory
  results dominate page one for most of these terms, which is itself a finding.
- Several booking flows are JavaScript applications that returned no fields to a fetcher. Where a
  booking flow could not be enumerated at all, that is reported as the finding.
- One Michigan marine dealer's domain now redirects to an unrelated parked domain and appears
  compromised. One Michigan dealer site returns an empty document without JavaScript.
