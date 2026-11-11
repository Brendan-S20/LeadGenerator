# CustomerReady: industry packs

**Implementation: `src/lib/industry/packs.ts`.**

A generic local business template loses to a specialist one. The organizing variable is **what the
buyer is afraid of**, and it differs completely by category. Fear determines the section order, the
dominant conversion action, and which proof is non-negotiable.

A pack is not a skin. It carries eight things:

1. **Core fear**, stated in one sentence. Everything else derives from it.
2. **Home section order.** Cut from the tail when facts are thin, never from the head.
3. **Required sections.** Missing one fails the build. This is how onboarding learns what to collect.
4. **Primary and secondary conversion actions**, plus banned CTA labels. The defaults are true of
   every business in the pack. An offer ("free") or a capability ("text us") is a per-business fact,
   chosen by `ctaFor` only when the record carries it. See "Offers and capability claims" below.
5. **Word budget and reading grade ceiling**, from the conversion evidence.
6. **Allowed themes.** The planner picks within the set.
7. **Imagery direction**, fed to the sourcing step.
8. **Compliance rules** on top of the universal ones.
9. **`requiredData`**, the business_facts fields the pack cannot publish without. This list is the
   onboarding checklist: it is what the owner has to give us before a site can exist at all.

---

## The seven

| Pack | Core fear | Dominant action | Non-negotiable |
|---|---|---|---|
| **trades_emergency** | Nobody will actually come out | Call | Availability promise, reviews, service area |
| **trades_replacement** | Ripped off, damage hidden, price triples | Estimate (free only when the record says so) | License number, before and after with towns, price ranges |
| **showroom_retail** | Wasted trip, wrong choice | Visit or book | Browsable catalog, showroom logistics, brands carried |
| **auto_marine** | Sold repairs I do not need | Book appointment | Specialties, named techs, approval policy, diagnostic fee |
| **professional_b2b** | Out of their depth, unaffordable | Consultation (free only when the record says so) | Practitioner bios, fee structure, jurisdiction disclaimers |
| **medical_dental** | Pain, cost, wrong insurance | Request appointment | Insurance accepted, team, office interior, new patient info |
| **apparel_print** | Late, wrong size, logo printed badly | Shop online | The shop's own products, custom orders, hours for pickup |

### trades_emergency
Split out from replacement because the buyer is in a different state entirely. Repair and
maintenance converts roughly three times better than discretionary renovation, and implied urgency
is the reason. **[M]** The hero leads with availability, the call bar is mandatory, and the form is a
distant secondary. Plumbing and appliance repair searchers are the most call-prone of all home
services. **[C]**

### trades_replacement
The only category where a stranger brings heavy equipment onto the property, the work is invisible
once finished, and scope genuinely can change mid-job. **Physical accountability is the entire
sell.** Financing is promoted unusually high because contractors who always offer it close at 49
percent versus 38 percent. **[C]** Before and after with town captions is the signature proof, and
it is **[I]**, mechanism-strong and unmeasured; anyone quoting a percentage is inventing it.

Michigan rule that shapes the template: a residential builder or M&A contractor **must** show the
licensed name, license number and an actual street address in advertising. R 338.1532(1). A phone
number or PO box alone is expressly insufficient. The gate blocks publication without it.

### showroom_retail
The only category where the website's job is **not** to close the sale, and the only one where
inventory breadth is itself the conversion asset. 77 percent of furniture-intending consumers prefer
to buy in a physical store. **[C]** Marine dealers are the extreme case: a boat dealer site without
browsable units is functionally broken.

This is also the one place brand logos genuinely work, because they are marks the buyer already
recognizes, which is exactly CXL's condition for logos having an effect. **[M]**

### auto_marine
The fear is information asymmetry, not disappearance. The antidote is **named, certified technicians
with faces** and a stated approval policy: we photograph what we find, text it to you, and do not
start until you approve. Nothing else on this list needs that as a headline element. The diagnostic
fee is stated, because hiding it is the biggest call killer in the category.

### professional_b2b
**The individual practitioner is the product.** Bios are a conversion section, not an About page.
Legal is the one vertical where longer copy wins, around 600 words, and where harder reading level
correlated with better performance, though weakly enough that we still default to plain.

Legal also has the largest mobile gap of any industry measured, 88 percent mobile traffic, and it is
the one vertical where mobile **converts better** than desktop, 21 percent versus 15.9 percent.
**[M]** That is the clue for every other pack: mobile converts fine when the action is a tap to call.

Criminal defense and personal injury behave like emergency trades. Branch accordingly.

**Practice area routes the sale, never the copy (PB1 option B, rulings kk22 PB1 and kk23 PB1b).**
`BusinessFacts.practiceArea` is an optional, owner-confirmed value from `PRACTICE_AREAS` in
`src/lib/schemas/site.ts`: law, accounting, bookkeeping, insurance, financial_advice or consulting.
That covers the pack's five examples, plus bookkeeping. The sale hold refuses
`PRACTICE_AREAS_HELD_FROM_SALE` (law, insurance, financial_advice) and releases the rest. It is
routing only (`ROUTING_ONLY_FACT_KEYS`):
- PLAN and WRITE never see it (`withoutRoutingFacts`);
- a claim or trust signal citing it is `INV-9 unsourced-claim`;
- the claim gate takes no support from it.

It is absent on every fixture, so digests, prompts and renders are unchanged.

**Accountancy titles (KK27-T1, ruling 2026-10-01 kk27, MCL 339.723).** The offer row
`licensed_title` covers these titles:
- "CPA", "CPAs", "C.P.A." and "certified public accountant" (one title);
- "certified accountant", "chartered accountant", "public accountant" and "registered accountant";
- "enrolled agent".

A title passes only when a `licenses` kind or a `certifications` entry names the same title. The
business name, a description, a differentiator or a person's role or credential is no support, so
"Tally Books, CPA" blocks without the licence whatever the name says. The row reads every surface
the offer scan reads (copy, headings, trust signals, actions, title and meta description), and it
counts in a question. A false blocker on an FAQ question is the safe direction. No fixture states
any of these titles.

Ruling kk28 added two rules:
- **The client's adviser.** A title directly after "your" or "their" names the client's adviser and
  is not read ("We work alongside your CPA."), unless "we are", "we're", "I am", "I'm" or "as" sits
  directly before that word ("We are your CPA." and "As your CPA, we file on time." block).
  KK29-T1b: it also lapses after a copula (is, are, am, be, being, 're, 'm) directly before "your"
  or "their" ("Our team is your CPA."), and when the business's name word (`nameWord`, as KK14-H11
  reads it) is anywhere in the sentence ("Your CPA, Tally Books."). "Their CPA files it." still
  passes, and "Tally Books works with your CPA." is an accepted false blocker.
- **KK28-N1, a title in the name.** A `displayName` or `legalName` carrying a title from the list,
  with no `licenses` or `certifications` entry naming it, is the record-level blocker `INV-9
  licensed-title-in-name` in `runQaGate`. It blocks whatever the pages say, so generation and the
  served gate refuse. `licensedTitleInNameUnsupported(facts)` (and `licensedTitlesInNameUnsupported`
  for the detail) in `offers.ts` is the shared predicate for import and the confirm step.

### medical_dental
Insurance acceptance is a hard binary qualification gate, so it sits near the top, above services
and above reviews. A patient whose plan is not taken is not a lead at any price.

This pack carries the strictest rules in the product. Patient testimonials and clinical before and
after photos require a recorded signed HIPAA authorization. Reviews default to first name and last
initial with no clinical detail. **Owner responses are never rendered**, because a reply confirming
somebody is a patient is a disclosure. No third-party tags on any page with a symptom or appointment
form. No urgency components at all.

Dental sits below the healthcare median at 4.3 percent conversion while mobile drives roughly seven
times the traffic of desktop. **[M]** That gap is a measurable opportunity, not a mystery.

---

### apparel_print
Issue #176, Shop 3 of 8. The one pack whose site sells online, so the home page leads with the
shop's own products, not a phone number: hero, the catalog band (filled per request from the live
catalog, never from model copy), custom orders, about, reviews, FAQ, close. The primary action is
"Shop Now". No quote form until custom order intake ships (#178). Hours are required because local
pickup and custom order drop-off are how most of these shops hand over an order. The rules and the
evidence behind the section order are held loosely **[I]**: no teardown of apparel shops exists yet,
and one belongs in docs/10 before this pack is sold. Storefront and cart: ADR-0054.

## The quote request form (ADR-0028, ruling ll1 LF1 to LF10)

Each pack fixes its form in `leadForm` in `packs.ts`. No model chooses any part of it (ADR-0007).
The shared contract is `src/lib/schemas/lead.ts`.

**Fields.** Every form has the four base fields:
- name, required;
- phone, required;
- email, optional;
- message, "What do you need?", optional, 1000 characters.

A pack adds at most one extra from a closed list: `town_or_zip` for both trades packs, `vehicle`
("Year, make and model") for auto_marine. No rating, satisfaction, feedback or review key may ever
join the list (INV-4). A test pins that.

**Where it goes.** Two places, for every pack with a form, trades_emergency included since
compliance ll4 item 4:
- the contact band of the contact page, or of the home page on a site with no `/contact`;
- the home page's closing `cta` band, below that band's actions, so a call stays primary.

A page carries one form at most. `leadFormGoesHere` in `lead.ts` decides, and both the renderer
and the gate read it. Every pack with a form now carries it on a page the site has, for both a
multi-page and a one-page site (`lead-form-coverage.test.ts`). A one-page site that closes on its
contact band (bare-listing) needs the renderer to draw by `leadFormGoesHere`. Until it does, that
shape carries no form and the test pins the gap as pending.

**Who gets one.**
- medical_dental has none in any state (LF4).
- professional_b2b draws one only for a practice area outside `LEAD_INTAKE_HELD_AREAS` (law,
  insurance, financial advice), and none when no area is recorded.
- `leadFormFor(pack, { practiceArea })` is the one reader for the renderer and the gate.

**The button** is "Send Request" on every pack, a draft until LF9 pins it.

**The rendered gate** (`gateRenderedSite`, rules `ADR-0028 form-*`) runs only when a page draws a
`<form>`:
- it refuses any form that is not the lead form, any form the pack or area does not allow, and any
  form gated without a pack;
- it holds the form to its placement, one per page;
- a stored form must open with the exact inert sentinel and carry no token; a live response must
  post to `/_lead` on its own host and carry one hidden token;
- the fields must be exactly the pack's, each with its control, `maxlength`, required flag and a
  label beginning with its stem;
- it requires the honeypot and the consent line element directly above the one button reading the
  pack's label.

No fixture draws a form.
## Offers and capability claims (INV-9, audit 2026-09-29)

**Implementation: `src/lib/industry/offers.ts`** (`unsupportedOffers`, `unsupportedAction`,
`FREE_OFFER_KINDS`) and `ctaFor` and `SECTION_FACTS` in `packs.ts`. Tests: `offers.test.ts`,
`packs.test.ts`.

"Free estimate", "24/7", "same-day", "licensed and insured" and "text us" are promises the business
has to keep. INV-9's claims array only traces sentences the model marks as claims, and these phrases
arrive unmarked, in a button label, a heading or a meta description. Two pack defaults stated an offer
for every business in the pack, and the sample sites carried them: `tallypine-bookkeeping` says "free
consultation" on every page and `vandenberg-roofing` says "Get My Free Estimate" eight times. Neither
record says either business offers anything free. The hostile `bare-listing` page says "Licensed,
bonded, insured. 24/7 emergency service." in its meta description against a record holding none of
it, and the gate did not see it.

**The rule.** An offer or capability phrase appears in generated copy only when the confirmed record
states it. Negated phrases are skipped. Questions are skipped too, except a free offer, texting
(KK7-M1) and the heritage claims below (KK7-H), which a question can still make.

- **Free** needs the proposed structured field `freeOffers` with the matching kind (estimate,
  consultation, inspection, diagnostic, second opinion, service call), and its `terms` render beside
  the offer. A free-text differentiator is not enough, because a condition inside a sentence cannot
  be placed at the outset of the offer. KK7-F1 (ruling kk7, built kk22, revised kk22b): the renderer
  draws the pack's offer terms, verbatim, in a `p.offer-terms` directly after every button carrying
  the free label, and `gateRenderedSite` proves it (`KK7-F1 offer-terms-missing`, `-unplaced`,
  `offer-without-terms`; given no record, a page drawing terms fails closed). WRITE is told the
  site draws the conditions and not to write or reword them. The text gate blocks the drawn terms
  restated in copy (`INV-9 free-offer-terms-restated`), and it blocks the offer named in a section, or
  only in the title or meta, with no free action in reach (`INV-9 free-offer-terms`). A paraphrase is
  not detectable by a string test. A free offer of a kind the pack draws no button for keeps the
  model-written rule: its terms sit in the section that names it. Ruling kk23 added two rules for
  every offer with terms on record. KK23-F1a (`INV-9 free-offer-condition`): a sentence naming the
  offer states no condition of its own, meaning no word from the closed list (within, only, if, when,
  unless, until, with, per, minimum, except, excludes, limit, limited, valid, subject to, must,
  require, requires, required, applies, expires, and "for" before homes, new, first, customers,
  members, seniors or residents) outside the verbatim terms. KK23-F1b
  (`INV-9 free-offer-in-search-text`): the title and meta description never name the offer. WRITE
  hears both in the drawn offer's PRIMARY ACTION line and in a `FREE OFFER TERMS:` line for each
  offer with terms and no button. Both lines are emitted only for such a record.
- **Text us**, and any `sms:` action, needs the proposed `acceptsTexts: true`. A text link to a number
  that cannot take texts is a dead end the customer never hears about.
- **Everything else** needs the same kind of statement, not negated, in the named fields, or a
  populated field where the field is the claim. The table is in `offers.ts`: always open (responsePromise,
  or 00:00 to 24:00 on all seven days), same-day, response time (the same number and unit), emergency
  service, licensed (licenses or a person's credential), certified, insured (insuranceLiability),
  bonded, warranty (warranty, and a stated term must match the term on record, KK13-W1), guarantee or money-back, financing (financing) and its terms ("no money
  down", "0% APR", which must appear in the financing record), no obligation or no pressure, accepting
  new patients or clients, walk-ins welcome.

**The audit, every label and default in the packs:**

| Where | Text | Finding | Change |
|---|---|---|---|
| trades_replacement primary | "Get My Free Estimate" | Offer, no fact | "Get My Estimate"; the free label is `cta.offer`, used only with `freeOffers` estimate |
| professional_b2b primary | "Get a Free Consultation" | Offer, no fact | "Book a Consultation"; free label only with `freeOffers` consultation |
| trades_emergency secondary | "Text Us" (and the renderer's `sms:` call bar link) | Capability, no fact | Moved to `cta.gated`, used only with `acceptsTexts` |
| auto_marine "Get a Quote", "Book Appointment" | | No offer; a quote and a booking by phone are true of every shop | None |
| showroom "Book a Showroom Visit", "Get Directions" | | No offer | None. "Get Directions" needs a street; showroom does not require one yet |
| "See Price Ranges", "See Our Fees", "Check My Insurance" | | Gated already by `requiredData` (priceRanges, insuranceAccepted) | None |
| trades_emergency rules 1 and 2 | availability, response time | Stated in prose only | Now mechanical through `always_open`, `same_day`, `response_time`, `emergency` |
| Sections with no fact behind them | financing, warranty, gallery, brands, team, results and others | A section can be written with nothing true to say | `SECTION_FACTS` maps each kind to its fields; `results` maps to none, so it stays out until a field records outcomes |

**Sources and labels.** 16 CFR 251.1 (the FTC Guide on "free"), read 2026-09-29 at law.cornell.edu:
(a)(2) free offers "must be made with extreme care so as to avoid any possibility that consumers will
be misled or deceived"; (c) conditions "should be set forth clearly and conspicuously at the outset of
the offer". Michigan Consumer Protection Act, MCL 445.903(1), read 2026-09-29 at
legislature.mi.gov: (c) representing that services have "characteristics ... or benefits ... that
they do not have"; (g) "Advertising or representing goods or services with intent not to dispose of
those goods or services as advertised or represented"; (bb) a representation that makes a person
reasonably believe "the represented or suggested state of affairs to be other than it actually is".
Scope: *Smith v Globe Life* (1999) and *Liss v Lewiston-Richards* (2007) exempted licensed trades,
residential builders included, from the MCPA; press and law firm reports say *Attorney General v Eli
Lilly & Co*, Mich. Sup. Ct. No. 165961, overruled both, so the exemption now turns on the specific
conduct. **The opinion itself was not read and the two secondary reports disagree on the decision
date. Flagged for counsel.** MCL 339.2411(2), the residential builder discipline list, was read and
has no advertising subsection, so none is encoded. The conversion side is docs/06 section 9: "Free"
carried the gain in one head-to-head **[C]**, and the rule that holds is to state the commitment
level accurately **[I]**. That the scan's patterns catch the phrasings generators produce is **[I]**:
`offers.test.ts` pins that it passes the five other recorded sample sites apart from their text links
and fails the unsupported phrases above. It is a floor, not legal advice.

### Heritage, tenure and ownership (KK7-H, 2026-09-30)

The hostile `bare-listing` page says "Since 1987" in its title, "Family owned" in its meta
description and "Three generations" in its hero, against a record holding none of it, and the gate
passed all three because the writer filed only one as a claim. INV-9 already names years in
business, so this closes a live defect rather than adding a rule (ruling 2026-09-29, sprint kk7).
The claims are in the same table in `offers.ts` and reach the gate through the same
`unsupportedOffers` call.

Every row reads "yr", "yrs", "yr." and "yrs." as year and years, on the copy side and the facts side
alike, because the text is normalized once before any pattern runs (KK14-S1): "30+ Yrs Experience",
"30 yrs in Warren" and a "10 yr workmanship warranty" read as they would spelled out. The period goes
with the abbreviation unless the text ends there or a capital follows, so "30 yrs. of service" stays
one statement and "1 yr. Call us" stays two.

| Claim id | What copy says | Supported only when |
|---|---|---|
| `tenure` (year) | since, est., established, founded, opened, started, plus a year | `yearFounded` equals the year. "Homes built since 1950" is not read |
| `tenure` (decade) | since the 1980s, since the '80s | `yearFounded` falls inside the decade |
| `tenure` (span) | N years in business, of experience, serving, and counting; serving or in business for N years; decades of experience; our N-year history; half a century | `yearFounded` is set and N is at most the current year minus it; "over" and "more than" must be strictly less. A bare "decades" counts as 20 |
| `tenure` (bare span, kk11, narrowed kk12 and kk13) | for N years, for over N years, for decades; over, more than, nearly, almost N years; N+ years, N-plus years; bare decades, three decades; celebrating N years | as the span row. Not read when "old" is the next word and not "old-" ("20 years old", "decades-old"); when "life", "lifespan" or the noun warranty, warranties, guarantee or guarantees follows within three words with no comma between ("30 years of life", "30 years of warranty coverage"), unless work, works, repair, repairs, service, services, jobs or claims directly follows the noun ("over 20 years of warranty work" is read, KK13-H10); when a named thing has an age verb ("a furnace operating for 15 years", "shingles rated for 50 years") and no keep, help or maintain form within four words before it, nor our, we or us there when the verb is perfect or past (has, have, had, was, were, lasted: "our roofs have lasted for decades" is read, "we install roofs that last for decades" is not, KK13-H9); or when papers have a keeping verb ("we keep your records for seven years"). A warranty participle (warrantied, warranted, guaranteed, "fully" allowed) directly before "for" holds only a plain count that the warranty on record states: "labor is warrantied for 2 years" passes on a warranty that says 2 years, and "guaranteed for over 30 years", "for 30+ years" and "for decades" are read (KK13-F2b). "Last", "lasting", "lifetime", "lifelong", "guaranteed" and "warrantied" after the span exempt nothing (KK12-F1 to F3) |
| `tenure` (span of, kk12) | 30 Years of Quality Roofing, 30 years of service, a quarter century of roofing | as the span row. Not read when the noun after "of" is age, life, lifespan, use, coverage, warranty, guarantee, books or a records noun, the warranty nouns only when no work word follows (KK12-H6, KK13-H10) |
| `tenure` (span in, kk13) | 30 years in Warren | as the span row. Not read when last, lasts, lasted, lasting, every or rated sits within three words before the span ("most roofs last 20 to 25 years in Michigan", "every 3 years in hard water"), or where the named-thing and papers exemptions hold (KK13-H6S a) |
| `tenure` (span on, kk13) | 30 years on the job, 2 years on labor | as the span row, or a warranty count (below) (KK13-H6S b) |
| `tenure` (span opens a statement, kk13) | 30 Years. One Family.; 30 years roofing Warren; a sentence, heading, list item or joined trust signal that starts with a span, after at most one of a, an, the or our | as the span row, or a warranty count. Not read where the after-span exemptions of the bare row hold ("10 years workmanship warranty") or "of" comes before an exempt noun. Accepted false blocker: "15 years is a long life for a furnace" (KK13-H6S c) |
| `tenure` (span closes, kk13) | Serving Warren 30 Years; Trusted 30 years. | as the span row: serving, served or trusted, up to four words, and a span that ends the statement (KK13-H6S d) |
| `tenure` (span closes after -ing, kk14) | Roofing Warren 30 years.; Fixing furnaces across Macomb 30 years. | as the span row: a word ending in -ing, up to four words, and a span that ends the statement. Not read after for, after, within, in, under, each, per or than, nor within three words of last, lasting, every or rated, nor where the named-thing exemptions hold ("shingles lasting 30 years", "replacing filters every 3 years", "replacing after 20 years") (KK14-H11) |
| `tenure` (the business's name, kk14) | Acme roofs have lasted for over 30 years. | as the span row, when the business's name word (the displayName's first word after a leading article) sits within four words before a named thing with a perfect or past verb: the name stands for "our" in the H9 window. Another name, or none, leaves the thing's own age unread (KK14-H11) |
| `tenure` (in business, kk12) | In business 30 years | as the span row (KK12-H6) |
| `tenure` (possessive ordinal, kk12) | Acme's 38th year, the Dobrys' 25th anniversary | as the ordinal row. Not a named thing's: "your furnace's 15th year" is not read (KK12-H6) |
| `tenure` (ordinal, kk11) | our 38th year, our twenty-fifth anniversary | `yearFounded` is set and N is at most the current year minus it, which never overstates |
| `tenure` (two-digit year, kk11, kk12) | since '87, founded in '87, est. '87, Est. 87; since 87, founded in 87 | `yearFounded` ends in the two digits. After since, founded and the like the apostrophe is required, except after "since" or "founded in" with two digits from 30 to 99 and no time or unit word after them ("since 10 this morning", "since 45 minutes ago" are not read) (KK12-H7) |
| `family_owned` | family owned, run or operated; family business; owned by the X family | a family or relationship statement in description or differentiators, with "owned" in it when the copy says "owned" (kk11). A generation statement no longer counts (kk11) |
| `family_owned` (relationship) | father and son, husband and wife, mom and pop | the same relationship in description or differentiators |
| `generations` | three generations, third-generation, 3rd generation, multi-generational, generations of, for generations (kk12) | a generation statement in description or differentiators, with the same count when the copy gives one. A claim about the business never takes generations of customers, families, homeowners, clients or patients as evidence (kk11) |
| `locally_owned`, `independently_owned` | locally owned or operated, owned locally; independently owned | the same statement in description or differentiators, with "owned" in it when the copy says "owned" (kk11) |
| `veteran_owned` | veteran-owned, owned by a Marine Corps veteran, service-disabled veteran-owned | a veteran ownership statement in description or differentiators; "disabled" needs "disabled" on record; "owned" needs "owned" on record, so "veteran-led" supports only led, run or operated (kk11) |
| `woman_owned` | woman- or women-owned, female-owned, owned by two women | a woman ownership statement in description or differentiators; "owned" needs "owned" on record (kk11) |
| `minority_owned` | minority-, Black-, Hispanic-, Asian-American-, LGBTQ+-owned and the like | the same phrase in description or differentiators. "Minority owned" on record does not support "Black-owned" |
| `award` | award-winning, an award, award winner; won, received, winner of, recipient of, honored with the 2023 X Award; 2023 X Award winner; X Award, 2023 | unnamed: "award" in description, differentiators or certifications. Named: the name's words in order and each year in one fact string of those fields (kk11). Without a verb a name is capitalized or dated; after an award verb, or before "award winner" or "award recipient", it is the run of words before "award" that are not lead, count or generic words, whatever their case, so "won the super service award" and "super service award winner" are named (KK12-A2, KK13-A4). Before "award winner" the run also stops at a clause word, so "we are award winners" names nothing. "Award-winning roofer" supports no named award |
| `award` (best of, kk11, kk12) | Best of Warren 2024, Best of Macomb County, 2024, 2024 Best of Warren, Best of Warren winner | the same words and the year in one fact string of those fields |
| `award` (honor without the word, kk12, kk13) | Warren's Best Roofer 2024, Top Rated Roofer in Warren 2024, Named Best in Warren 2024, #1 Roofer 2024; 2023 Angi Super Service winner, Angi Super Service winner, Five-time Angi Super Service winner, Proud Angi Super Service recipient, Winner, Angi Super Service 2023 | the same words and the year in one fact string of those fields. A lead word (best, top rated, #1, most trusted) is read only with a year that ends the phrase or comes before winner, award, by or from, and not after in, since, after and the like, so "our best work in 2024" is not read (KK12-A1). A capitalized name with winner, recipient or honoree is read with or without a year (KK13-A3); "Five-time" stays in the name, so the count needs the record too |
| `award` (platform honor, kk13) | HomeAdvisor Elite Service 2024, HomeAdvisor Top Rated or Most Trusted, Thumbtack Top Pro, Angi Super Service 2023, Nextdoor Neighborhood Fave | the same words and year in one fact string of those fields. Past the ruling's two fixes, which do not reach "HomeAdvisor Elite Service 2024" or "Thumbtack Top Pro": a named list, adds blockers only. "Find us on HomeAdvisor" is not read (KK13-A3) |
| `award` (poll) | voted best or #1, voted Warren's favorite (a possessive place, KK13-A3), readers' choice, best of Houzz, hall of fame | the same kind of honor on record |
| `award` (of the Year, kk14) | Warren Chamber Business of the Year, Macomb Business of the Year 2023, Contractor of the Year | the capitalized name before it, the role and "of the Year", and the year, in one fact string of those fields. Structural: a role noun (business, company, contractor, roofer, plumber, electrician, shop, firm, provider and the like) before "of the year", so "the busiest time of the year" is not read (KK14-A5) |
| `award` (ranking, kk14) | Rated #1 roofer in Warren, Voted Macomb County's best, ranked top in Macomb | rated, ranked or voted, then #1, number one, best or top, with a possessive of up to three words between: the same words from the rank on, in order, on record. Stricter than the poll row, which takes any poll honor. "Rated for winds up to 130 mph" is not read (KK14-A5) |
| `award` (platform honor, kk14) | Top-rated on Angi, Elite Service Provider on HomeAdvisor, Yelp Top 100 | an honor word (top-rated, highest-rated, elite, preferred, premier, most trusted, top pro, super service, #1) within three words before "on" a review or listing platform, or a platform's own "Top N": the same words on record, hyphens and spaces alike. Structural, anchored on the platform, in place of more list entries. "Find us on HomeAdvisor" and "leave us a review on Google" are not read (KK14-A5) |
| `award` (BBB grade, kk14) | BBB A+ rated, A+ rating with the BBB | the BBB and the same letter grade in one fact string of those fields (KK14-A5) |
| `award` (winner, no name, kk14) | Proud Winner, Named Winner!, Voted Winner | any award on record, as "award-winning" is. "Every Winner Gets A Free Hat" (every, each, any, all, no) is not a claim about the business (KK14-A5) |

**Nominations (KK12-F4).** On every award row, a record that names the business as finalist,
nominee, nominated, nomination, shortlisted, runner-up or honorable mention within six words before
the name, or directly after it, supports no claim of winning: won, winner, recipient, received,
awarded, or a verbless named award. Two reaches go past the ruling, both on the facts side where they
can only withhold support: a nomination earlier in the same sentence with no win word between
("Finalist for the 2023 Angi Super Service Award" names a nomination seven words on, to the word
"award"), and the unnamed rows and the poll row too ("Award-winning" against a finalist record
blocks). Copy that itself claims a nomination ("Finalist for the 2023 Angi Super Service Award",
"a 2023 Angi Super Service Award finalist") is supported by any record naming the award. The copy
side reads narrowly, because a false nomination there would pass a win: no win word in the sentence
(KK13-F4b: won, wins, winning, winner, recipient, received, earned, awarded, honored, recognized,
presented, named, voted, win, champion, took or brought (it) home, first place, top honor or
honors), and the nomination word directly after it, or before it with only for, in, of, at, an
article or a year between, no comma, no conjunction. "2023 Angi Super Service Award finalist and
winner" against a finalist record blocks. **Structural, KK14-F4c:** nothing but punctuation or a year
may follow the nomination phrase in the sentence, so a win the list does not name ("and victor",
"which we clinched", "took the top spot", "ultimate pick") ends the nomination reading too.
Accepted false blocker, per the ruling: "A 2023 Angi Super Service Award finalist, one of five in
Michigan." The win-word list stays beside the structural rule, because a win before the nomination
("We won, and were a finalist for the 2023 Angi Super Service Award") leaves nothing after it: with
the list removed, that sentence and "Winner in 2022, finalist for the 2023 ..." went from block to
pass in the kk14 probe.

**Claims contracts and fact templates (ADR-0026, accepted 2026-09-30).** Tenure, warranty and
guarantee terms, honors and ratings are template-owned: `TEMPLATE_OWNED_FIELDS` in
`src/lib/industry/fact-templates.ts` is `yearFounded`, `warranty` and `honors` (the last by name
only; the field ships with the owner confirm step, and until then no honor renders or may be
written), and ratings come from the ProofFeed alone (P3). A generation records a claims contract.
**Contract 1** is every stored site and fixture today: absent means 1, the WRITE prompt and the
gate are byte for byte as before, and the fixtures' HTML in all five themes is unchanged. **Contract
2** is every new write, and the API channel refuses to write 1: WRITE gets the record without the
template-owned fields and a line naming the present ones with no values ("RENDERED BY THE SITE, DO
NOT RESTATE: founding year, warranty"), OFFER_RULE's heritage sentence becomes the ban
(`OFFER_RULE_CONTRACT_2`), and the gate adds: a Claim or TrustSignal whose `sourceField` is
template-owned blocks (`ADR-0026 template-owned-source`); P1's supporting fields exclude the
template-owned ones; the tenure and award rows and the rank lexicon lose their record support, so
a hit blocks unless it sits inside a certification or licence entry named exactly as recorded ("A
GAF Master Elite Contractor" passes against that certification); a warranty or guarantee sentence
that states any term blocks, while "Every roof carries a warranty" passes against a record with
one; and a `warranty` section carries a heading and an eyebrow only (`ADR-0026
warranty-section-content`). PLAN still sees the full record. The six samples and vandenberg forced
to contract 2 block where their copy states a template-owned fact (five samples and vandenberg);
tallypine states none and passes. The template sentences, pinned in `fact-templates.test.ts`:
"{year}" over "Established" (proof strip and trust bar), "Est. {year}" (hero mark), "Founded in
{year}." (first line of `about`), "Warranty" over the warranty verbatim when it fits the 50
character label and never cut (trust bar), and the warranty verbatim as the `warranty` section
body. Where each is drawn, and how it looks, is the renderer's. Ruling kk21 added three rules to
contract 2. KK21-N1: `displayName` and `legalName` count as verbatim entries, so "Best Choice
Roofing is here to help." passes and "Best Choice Roofing is the best roofer in Warren." blocks on
"best roofer". KK21-W1: P1 takes no support from any fact string that says warrant or guarante,
in any field, and E1's lifespan words do not exempt a span in a statement about coverage, a
warranty or a guarantee ("Coverage lasts 10 years." blocks; "Most roofs last 20 to 25 years."
passes). KK21-G1: the trust bar value reads "Guarantee" when the field says guarante and not
warrant, and "Warranty" otherwise. `OFFER_RULE_CONTRACT_2` also names the rank words, says the
business name is written exactly as recorded, and says a price, count, percentage or length of
time is written only when the facts give that number.

**Rank and honor words (KK15-P2, ruling 2026-09-30 kk15).** A closed lexicon, not phrasings: best,
#1, number one, No. 1, top, top-rated, highest-rated, best-rated, most as a superlative, leading,
favorite, elite, preferred, winner, finalist and "top N" (claim id `rank`). "Award" and "of the Year"
are in the ruling's lexicon too and are already read on every occurrence by the award and "of the
Year" rows. A lexicon word describes the business, its people or its work when a subject or work
noun follows within three words with no break word between ("best roofer", "our elite crew", "a
leading provider", "the best warranty"; not "the best time", "top of the line", "top prep", "the
leading edge"), when "in" and a capitalized place follow within three words ("#1 in Warren"), when
the business is its subject through we, our plus one of those nouns, or its own name, and a copula
("We're the best", "Our techs are the best", "Acme is number one"; not "Our goal is the best
result"), when it is winner or finalist (not after every, each, any, all or no), or when it is "top
N%" or "top N" then a noun, in or of ("Top 1% of Angi pros", "Top 10 roofers"; not "Top 3 signs").
"Most" counts only as a superlative: hyphenated, after the, our or a possessive, or before an
adjective ending -ed, -ble, -ful, -ive, -ous, -ent, -ant or -al ("most trusted"). So "handles most
catch-up jobs" and "most of our clients" pass. The record must hold the same word with the same
noun or place within three words after it, in one fact string of any field, the business name
included ("Best Choice Roofing" carries its own words); for a bare copula, the word; for winner or
finalist, the word and every capitalized name word before it. #1, number one and No. 1 are one
word. A word an award, honor, ranking or platform row already read is left to that row, and so is a
winner or finalist in a sentence where one of those rows read an award, so every pinned honor result
stands. **kk16:** "Best price under 2000 dollars" keeps blocking. Best, top, most and favorite
directly after our or my rank the business against itself and are not read ("Our best work happened
in 2024", "Our most common job", "Our top priority", "Our most trusted technician"), unless in, of,
around, anywhere or ever follows or the word is hyphenated into "-in-class" or "-rated" ("Our
best-in-class crew", "Our top-rated crew" block). **KK16-P2a:** an adverb may sit after the copula
("We are simply the best", "We're truly #1"), a statement that is only the phrase reads ("The
best."), and a BBB grade reads in either order anywhere in a sentence naming the BBB ("A+ BBB
rating", "Rated A+ by the BBB"); a bare letter counts as a grade only beside rated, rating, grade,
of, an or BBB, so "A BBB accredited business" is not one. **KK16-P2b:** an adjective ending in -est
takes the same test ("Fastest response in Macomb", "The oldest roofer in Macomb", "Lowest prices in
Warren"). Excluded as the ruling lists (honest, modest, earnest, interest, latest, forest, west,
rest, test, guest, request, nest) and, past its letter, words ending in -est that are not
adjectives (suggest, invest, harvest, contest, protest and the like).

**Ratings in written copy (KK15-P3).** A star rating, a review score or a count of reviews never
appears in copy the model writes; `qa.ts` blocks it as `INV-9 rating-in-copy` on the title, the meta
description and every string a reader sees on a section, trust signals read as value then label. It
reads a class: a star glyph, a count with "star", a score out of 5, a decimal score with average,
rating, stars or score, a score after rated, rating, scored or average unless a unit follows, and a
count of reviews. "Rated for 130 mph winds", "Class 4 impact rated" and "Read our reviews" pass.
Ratings render from the ProofFeed alone. **KK16-P3b**, per sentence: a decimal score from 1.0 to
5.0 blocks beside a rating word (rate, rated, rating, score, review, stars, average, give us, gave
us and their forms) or a review platform (A5's list and Trustpilot); "N/10", "N out of 5 or 10",
"five out of five", "ten out of ten" and "perfect score, rating or 5" block on their own, because
the ruling's own must-block list holds "Five out of five from Warren homeowners", "10/10 would
hire again" and "Near-perfect ratings on every platform" with no rating word or platform; rating
or rated plus one word, then on, by or from a platform, blocks ("Rated excellent on Google"); a
percentage blocks in a sentence that says review or reviewer ("98% of reviewers recommend us"); and
"for" joins the unit exemptions, so "Rated 4 for impact" passes. "A 3.5 inch gutter" and "Energy
Star rated windows" pass. Accepted false blockers, per the ruling: "5-star service" and "Five-star
hotel standards".

**Warranty counts and terms (KK13-H6S, F2b, W1).** A warranty count is a plain count of years in
the copy (no over, more than, nearly, almost, about, upwards of or close to, no + or plus, not
decades, generations or a century) whose number appears as a count ("1 year", "one year",
"10-year") in `warranty`, or in a description or differentiators string that says warrant or
guarante. It holds the span-on and span-opens rows and the participle before "for". The QA gate
reads a trust signal as one statement, value then label, so "30 years" over "in Warren" is read as
"30 years in Warren" (`qa.ts`, offer scan only); a signal's `sourceField` exempts nothing, because
the model writes it (ruling kk13, option b refused). The warranty row reads "warrantied", and
"warranted" when for, against or to follows ("if a second look is warranted" is not read). A warranty
or guarantee sentence that gives a term needs the same term on record (KK13-W1): with "1 year on parts
and labor" on record, "10-year workmanship warranty" and "labor is warrantied for 10 years" block.
Terms read in years, months and days; months and days go past the ruling's years, adds blockers
only ("a 30-day guarantee" needs 30 days on record). "12 months" and "1 year" are not read as the
same term, a false blocker. Terms with no count need the same term on record too (KK14-W1b): "a
decade", "decade-long" and "two decades" read as years, a bare "decades" is its own term, "half a
century" and "a century" read as years, "lifetime", "lifelong", "for life" and "for the life of" read
as lifetime, and "forever" and "permanent" as forever. With "1 year on parts and labor" on record,
"lifetime warranty on labor" and "our warranty lasts a decade" block. "Forever" and "lifetime" are
not read as the same term, a false blocker. The offers table above names the term check on its warranty row.

BusinessFacts has no structured field for family ownership, generations, ownership status or
awards. The ruling names description and differentiators as where the owner states them, so an owner
who never wrote one has none of these claims, and the gate refuses them. People's bios do not count:
a bio is about a person, and "Pete has roofed for 28 years" is not the business's age. That is why a
span of "experience" is held to `yearFounded` and not to `people[].years`. See the open question
below.

**Negation and questions.** Negation reads as the kk7 conditions set: in copy, only a negation
directly before the phrase (or before offer, provide, give or charge) switches it off, so "We are not
family owned" passes and "No job too small, family owned" does not. On the facts side the wider
reach holds, so "We are not a family business" supports nothing. **Questions count** for every
heritage claim, as they do for free offers and texting (KK7-M1). A question that names a year, a
span, a count, a status or an award presupposes it: "Why have Macomb families called us since
1987?" and a title "Looking for a family-owned electrician?" both tell the reader it is true. A
question that asserts nothing, "How long have you been in business?", matches no pattern. The cost is
an FAQ question such as "Are you family owned?" on a business that is not, which blocks: a false
blocker is the safe direction.

**Sources and labels.** Read 2026-09-30.
- FTC, "Advertising FAQ's: A Guide for Small Business" (ftc.gov): "Advertising must be truthful and
  non-deceptive"; "An express claim is literally made in the ad... An implied claim is one made
  indirectly or by inference"; "advertisers must have proof to back up express and implied claims".
  This is the basis for treating an unmarked heading or title as a claim. **[regulator guidance]**
  The underlying Policy Statement on Deception (1983) was found but its PDF did not extract, so it is
  not quoted here.
- MCL 445.903(1), read at legislature.mi.gov: (c) representing that services have "characteristics
  ... or benefits ... that they do not have or that a person has sponsorship, approval, status,
  affiliation, or connection that he or she does not have"; (bb), as quoted above. "Status" is the
  hook for veteran-, woman- and minority-owned; "characteristics" for tenure and family.
  (a) "Causing a probability of confusion or misunderstanding as to the source, sponsorship,
  approval, or certification of goods or services" reaches award claims. **[statute]** The
  licensed-trades scope question above still stands and is still flagged for counsel.
- 16 CFR 255.0(b), the Endorsement Guides, read at law.cornell.edu: "the name or seal of an
  organization can be endorsements". An award names the organization that gave it, so an award the
  business did not receive is an endorsement it does not have. 16 CFR 255.4 adds that paid rankings
  presented as independent are deceptive, which is why the gate asks for the award on record and
  never infers one. **[regulation]**
- No Michigan statute specific to ownership-status advertising was found. Two bills that searches
  surfaced, SB 215 (2025) and HB 4843 (2023), turned out to be about veterans' benefit services and
  automatic renewals. Federal penalties for misrepresenting veteran-owned status reach federal
  contracting, not consumer advertising, and were not read. **Flagged for counsel.**
- That the patterns catch the phrasings generators produce, and pass the seven recorded sample sites,
  is **[I]**: `offers.test.ts` plants each phrasing both ways, including "since 1987" against 1987
  and 1985, the 25-year limit in 2026 against a 2001 founding, "family-owned" hyphenated and with a
  non-breaking hyphen, and a curly "Readers' Choice". The kk12 proof ran 2026-09-30 with the test
  clock fixed at 2026-06-15 (N1): every must-block sentence of the kk12 ruling red on b6f9456's
  `offers.ts` and green after, every must-pass sentence green on both, and no finding changed on any
  of the 2519 strings in the recorded fixture pages, against their own records or an empty one. The
kk13 proof ran 2026-09-30, the tests with the clock fixed at 2026-06-15 and the corpus on the real
clock (N1): every kk13 must-block test red on ae88d96 and green after, and no finding added or
dropped on the 1812 fixture page strings, read apart or with each trust signal joined, against each
record, the record with `yearFounded` removed, and an empty one. The kk14 proof ran 2026-09-30 on
the same clocks: every kk14 must-block test red on 6060aef and green after, no probe sentence from
kk12, kk13 or kk14 went from block to pass, and no finding was added or dropped on the fixture
strings against each record, without `yearFounded`, or empty.

**The kk11 gaps (ruling 2026-09-30, sprint kk11), closed in `offers.ts`.** Each was planted in
`offers.test.ts` against a record with no `yearFounded` and no award, and each passed before the
change. Three choices go past the ruling's letter, all toward fewer false blockers on true copy, and
compliance should confirm or reverse them:
- **Exemptions before a bare span.** The ruling exempts only words that follow. kk7's own test
  already passes "A furnace operating for 15 years", and the ruling's rule alone would block it. So a
  named thing with an age verb, a warranty or guarantee word within three words before (the warranty
  and guarantee rows still hold that promise to the record), and papers with a keeping verb are not
  tenure. A verb with no named thing exempts nothing: "Operating for 30 years" blocks.
- **Customer generations support a customer generations line.** The ruling says generations of
  customers are not evidence. The code applies that to every claim about the business and to family
  ownership. It still lets the owner's own "served three generations of Warren families" support the
  same line in copy, with the same count, because blocking an owner's true sentence buys nothing.
- **Named awards without a verb.** The ruling names the won or received branch. "2023 Angi Super
  Service Award winner" and "Angi Super Service Award, 2023" have the same defect, so a capitalized
  or dated name before "Award" is held to the record too.

When one sentence names the same claim twice ("Serving Warren for 30 years" is both the span row and
the bare row), the gate reports it once: a later tenure, family, generations or award phrase inside
one already reported is skipped. A phrase that passed does not skip a stricter one.

**KK15-P1, claim numbers (rulings kk16 and kk17): on by default since 2026-09-30.** `unsupportedNumbers`
in `offers.ts` reads a numeral or number word bound to time (M1), money (M2), a percentage (M3) or
the closed business-quantity list (M4), directly, hyphenated or with one word between, never across
a line; both ends of "N to M unit" take the unit, and a range reports once. Exempt: E1, a time span
after last, lasts, lasted, lasting, life, lifespan, rated, every, after, hold, holds, held or "good
for", or where the named-thing and papers exemptions hold; "N more" or "another N" unless "than"
follows ("5 more years than anyone" is read); a thing's age ("old" after the span, "-old", or older,
younger or newer than before it) when the sentence names neither we, we're, us, our, the business's
name word, nor (KK18-A1) company, business, firm, shop, outfit, crew or team, so "We are 30 years
old" and "The company is 30 years old" are read and "A 25-year-old roof" is not; E3, advice to the
reader, narrowed by KK18-E3b, KK19-E3c and KK20-E3d (ruling 2026-09-30, sprint kk20) to a time span
only, in a sentence that says "yourself" and names neither the business nor an offer or term word
("Try doing it yourself for three months first"; not "Your roof will be done in 3 days", nor a
business's own lead time, "Allow 3 days for the install", "Your cabinets arrive 6 weeks after you
order"; "Wait 30 days before you paint new siding", "Let it cure 2 days until you walk on it" and
"Give new caulk 2 days to cure" block, accepted false blockers); and E2, an FAQ item's title, which `qa.ts`
leaves out. **KK17-P1b:** "Hundreds of", "Thousands of" or "Dozens of" bound to an M4 noun, directly
or through up to two words that are not function words ("Thousands of satisfied Warren
homeowners", kk18), is a claim number with no value and never matches the record. Support is
the same value and the same measure in one fact string or a typed field: time by value and unit,
counts by value and family, `jobsCompleted` for work nouns, list lengths (`serviceArea`; `people`,
and the people whose role says technician; `certifications`), and money and percentages from
`priceRanges` ends, `diagnosticFee`, `financing`, `warranty`, `insuranceLiability` (kk17) and free
offer terms. The support fields are a parameter (ADR-0026). `runQaGate` runs it as
`INV-9 number-not-on-record` by default (`CLAIM_NUMBERS_ON_BY_DEFAULT` is true; pass `null` to run
the gate without it). **Switch-on, 2026-09-30:** after the kk17 hand edits and the queen's approved
edit to vandenberg's roof-replacement FAQ ("That is $600 to $2,400 instead of $11,000 to $19,000.",
the record's own ranges), all seven fixtures pass the gate with P1 on and no finding, and a pin in
`qa.test.ts` holds that. No star rating appears
in any fixture.

**Financing triggering terms (KK17-F1).** A `financing_terms` row reads the 12 CFR 1026.24(d)(1)
triggering terms in model copy: a payment amount ("$150 a month", "monthly payments of $99"), a
number of payments or a period of repayment in a sentence about paying or financing ("Up to 84
months to pay", "48 monthly payments", "0% APR for 12 months"), a finance charge amount, and a down
payment amount ("10% down"; not "no money down" or "$0 down", which the commentary says do not
trigger). Each is supported only when the record's `financing` text states the full payment schedule
("84 monthly payments of $16.46 per $1,000 borrowed"), per 1026.24(d)(2). A rate must be written APR
or annual percentage rate (1026.24(c)): "6.9% interest" blocks. Past the ruling, support only: a
monthly amount that is the record's own monthly price (a `priceRanges` end whose unit says month) is
a price for a service, not a credit payment, so the bookkeeping sample's "$450 a month" passes;
KK18-F1b accepts that only where the sentence holds no credit word (financ*, loan, lender, credit,
APR, interest, pay, payment, monthly), so "A loan at $450 a month" blocks. Past the kk18 letter,
support only, narrowed by KK19-F1d: only the word "monthly" inside a service name or price label the
record holds is left out of that test ("Monthly bookkeeping", because the sample's own meta
description reads "Monthly bookkeeping ... $325 to $450 a month"); financ*, loan, lender, credit, APR,
interest, pay and payment in a record name stay credit words, so "Payment plans: $150 a month"
blocks. **KK18-F1b, repayment periods:** a month or year span is a
period of repayment anywhere in a financing section (`qa.ts` tells the scan) and in any sentence with
a credit word, unless E1 exempts it, and so is "N-month" or "N-year" directly before financing,
loan, term or terms: "84 months to pay", "Up to 84 months" in a financing section, "84-month
financing" and "A 60-month term" block unless the record states the payment schedule; "Most roofs
last 20 to 25 years" does not. **KK19-F1c:** a month or year span whose value and unit the record's
`financing` text holds is a period of repayment wherever it is written, unless E1 exempts it ("Up to
84 months." in an FAQ answer, against "up to 84 months" on record), and "mos" and "mos." read as
months, folded like "yrs".

**KK17-P3c.** A decimal directly followed by a unit word is a measurement, not a score ("A 2.5 hour
job", "a 2.5 ton unit", "Rated 4.5 for fire resistance"), and a percentage is a review score only
with "of" and then reviews, reviewers, customers or clients within three words ("98% humidity rots
decks" passes). "9 out of 10 roofs we inspect need flashing work" keeps blocking.

**Known gaps, labeled [I].** A tenure line in a quoted review ("I have used them for 20 years") is
scanned as copy and blocks, a false blocker that is pipeline-engineer's to scope (KK12-R1), because
review text is not the business's claim. kk12 closed the lowercase award name and "since 87"; kk13
closed the in, on and statement-opener spans that kk12 deferred. **KK13-N1:** a win in the next
sentence ("Angi Super Service Award 2023 finalist. We won.") passes a finalist record, because the
gate reads one sentence at a time. No deadline. **KK14-N2**, accepted by compliance, no deadline:
with a 10-year warranty on record and no `yearFounded`, "10 years on the job" and "10 years roofing
Warren" pass, because the warranty count holds a statement-opening span. If tightened, a warranty
count holds such a span only when nothing follows it or the statement names a warranty or term noun.

**False blockers kk12 accepts, the safe direction.** "Most furnaces give 15 to 20 years of service"
and "5 years of free tune-ups" block against a record too young for the span, because "of service"
is the ruling's own must-block. "The best shingles for 2024" reads as an honor. "Named an Angi
Super Service Award finalist" reads as a win because "named" is a win word.

"Award-winning" and "years of experience" are also on the universal banned list as superlatives. The
two rules stack: a sourced award is still banned in that wording, and the writer names the award
instead.

**Open question for compliance:** whether a person's `people[].years` may support "N years of
experience" said about that person. Today it may not, because the ruling ties tenure to
`yearFounded` only. Allowing it would unblock a true, sourced line in the professional and medical
team sections.

**Waiting on pipeline-engineer** (kk11): OFFER_RULE in `src/lib/prompts/site.ts` gains "or years of
experience" after "years in business" and "and name only an award the record names", as the kk11
ruling asks. No qa.ts change: the new rows reach the gate through the same `unsupportedOffers` call.

**Waiting on pipeline-engineer** (interface in the journal, 2026-09-30): no qa.ts change is needed,
because `runQaGate` already reads every claim in the table. Two tests outside `src/lib/industry`
move: `bare-listing/expected-qa.json` gains the five new blockers, and `qa.test.ts`'s record gains a
family statement for its "family run since 1998" meta description. OFFER_RULE in the prompt gains
the heritage words (compliance asked for this in the kk7 ruling).

**Waiting on pipeline-engineer** (interface in the journal, 2026-09-29): the two BusinessFacts
fields, WRITE reading `ctaFor` instead of `cta.primary`, the QA gate calling `unsupportedOffers` on
every page string and `unsupportedAction` on every action, the renderer's call bar reading
`ctaFor(...).secondary`, the planner and gate honoring `SECTION_FACTS`, and re-recording the
tallypine, vandenberg, wendlecote and varrowmere pages.

---

## Stock subjects (INV-29, ADR-0020)

**Implementation: `src/lib/industry/stock-subjects.ts`**, `STOCK_SUBJECTS: Record<PackId, ...>`, kept
out of `packs.ts` the way `SLOTS` is, so a new pack fails to compile until it has an allowlist.

Stock never shows the business. Each pack has four to six search subjects, sky, water, light and
material close-ups, each vetted against INV-29's test: would a reasonable visitor read this image as
this business's own work, results, people, customers, premises, vehicles, equipment or location? The
test runs per pack, because the finished result differs by trade. Shingles, concrete, wood grain and
glass are all refused on `trades_replacement` because they are that pack's product. Every material
texture is refused on `showroom_retail` because it is merchandise. Standing water is refused on
`trades_emergency`, where it passes for a flood, and allowed on `medical_dental`. Each subject
carries a fixed alt template, what the operator must still reject, and its eligible kinds. Flat
surfaces and square-only subjects are kept, reserved for the deferred backdrop kind. Near misses are
recorded with reasons, and per-pack barred words are test-enforced against every query and alt.

Evidence: NN/g's eyetracking finds purely decorative images "completely ignored" **[M]** for
attention, with no conversion measure. Nothing found measures texture or atmosphere imagery, so the
mood fit is **[I]**. The allowlist bounds what may appear. It is not a reason to fill a position.

### Frame nouns (INV-29 bound 7, ruling 2026-09-25, the T1 filter)

Every subject carries `frameNouns`: single lowercase words naming what is, or honestly could be, in
an approved photo's frame. They are never search terms. They exist because pack approval attests "no
finished result of the trade the site sells" only for the pack's example trades, while the planner
places tenants whose trade is not among them. A neighbor trade breaks the attestation silently: wet
asphalt is neutral for a transmission shop and a finished driveway for a paver filed under
`auto_marine`. The question is representation. A frame that shows what this tenant sells reads as
the tenant's own result, which is INV-9's harm. Frame nouns are the mechanical cover for trades the
reviewer never attested.

This is a separate guard from the neighbor rule in `src/lib/photos/stock.ts`
(`STOCK_SAFE_NEIGHBORS`), which governs which sections a band may sit between, so a photo never
appears to illustrate a claim. That rule is about what the band sits next to. Frame nouns are about
what the band shows, measured against this tenant's trade.

How they are used, as built. DRESS (`src/lib/pipeline/stock.ts`, `t1Conflict`) splits each confirmed
service name in `business_facts` on anything that is not a letter, lowercases it, and skips the
library photo when any word equals a frame noun. There is no stemming, so plurals and compounds are
listed literally: "sky" does not reach "skylight", "wood" does not reach "hardwood", and "Board-Up"
matches "board". T1 filters the candidates before the rendezvous pick, so a refused photo is never
picked, and the position renders without stock when none clears. A subject with no frame nouns is
refused outright: an unknown frame is not a clear one. The test fails any query or alt word missing
from the subject's nouns, apart from articles, colors and other adjectives, times of day, and
framing words.

How they were chosen: every thing the query and alt name, in the forms a service name uses; what
could honestly be in frame even if the query does not say it; and the results each pack's rejected
list already reasoned about, carried across packs. Not times or framing words ("night", "texture").
Inclusive on purpose: a noun too many costs one band, a noun too few is INV-9's harm. Examples as
implemented:

| Pack | Subject | Nouns beyond the query, and why |
|---|---|---|
| `trades_emergency` | storm-clouds | roof, roofing, siding, tarp: a storm sky is a roofer's before (`trades_replacement` rejected it) |
| `trades_emergency` | rain-on-glass | window, glazing, windshield: glass reads as a window install or a windshield |
| `trades_emergency` | night-sky-clouds | moon, stars; "night" left out, since it is this pack's own availability word |
| `trades_replacement` | cumulus-sky | skylight, a compound whole-word "sky" misses |
| `trades_replacement` | kraft-paper | wallpaper, packing, shipping: a paperhanger's or mover's own material |
| `showroom_retail` | golden-hour-sky | water, lake: golden hour is often shot over water, which reads as a marina |
| `showroom_retail` | leaves-sunlight | plant, nursery, landscaping: a garden center's merchandise |
| `auto_marine` | wet-asphalt | driveway, paving, sealcoating, pothole: a paver's result and before |
| `auto_marine` | calm-lake | pool, pond, marina: a pool service's finished result |
| `auto_marine` | hex-nuts | bolt, washer, fastener: a fastener supplier's product |
| `professional_b2b` | white-marble | countertop, vanity, monument: showroom's rejected marble reasoning |
| `professional_b2b` | brown-leather | upholstery, sofa, bag, shoe: showroom's rejected linen reasoning |
| `medical_dental` | oak-wood | the shared wood set: floor, flooring, deck, cabinet, furniture |
| `medical_dental` | white-linen | sheet, towel, curtain, laundry: a laundry's clean result |

Known accepted costs: "water" skips rain on glass for a plumber selling water heaters, "cloud" skips
a sky for an IT firm selling cloud backup, "light" skips a sky for a lighting showroom.

### Reviewer guidance from the first library review

**[I], one review, not measured.** The queen's live library review of 2026-09-27 viewed every
fetched candidate at 1400 px, rejected 9, and left 32 approved across the five packs with a
position. One reviewer, one session, and no count of how often each pattern recurs. Hold these as
things to look for, not as rates. The patterns, as the journal records them:

- **Stamped lettering on hex nuts (2).** Nut faces carry grade and maker stamps. `hex-nuts` names
  them on bolt heads only; look at every nut face.
- **A building or its reflection (2).** Sky and water results often carry a building at the
  horizon, and calm water and polished metal reflect one. A reflected facade is still a building.
- **A person or product with a logo or lettering (2),** including logos on leather goods. A leather
  close-up is often a bag, wallet or shoe with a maker's mark.
- **Painted brushstrokes presented as artwork (1).** No query may say "painting" or "abstract"
  (both universally barred), and results still return paint on canvas. A work of art is barred
  whatever the query said.
- **A seasonal light shape (1),** a lit holiday tree. Light subjects resolve into decorations,
  which read as somebody's home or storefront in season. `warm-bokeh` names decorations on a house;
  a free-standing tree is the same refusal.
- **Flooring as a finished product (1).** A wood-grain result shot as laid laminate is a flooring
  installer's result, not a surface. The frame nouns cover the trade; the reviewer covers the photo.

---

## Adding a pack

1. Write the core fear first. If you cannot state it in one sentence, you do not understand the
   category well enough to build for it.
2. Derive the section order from the fear, not from what other packs do.
3. Decide the required set. Be strict: the required set is what onboarding will be forced to collect,
   and a pack that requires nothing produces sites that prove nothing.
4. Set the word budget and reading grade from `docs/06-conversion-standard.md`, not by feel.
5. Research the compliance rules for that industry in Michigan before writing a line of copy. The
   consolidated rule table is in `docs/03-compliance.md`.
6. Build both fixtures, an ordinary one and a deliberately thin one, and look at the screenshots.

## Packs not yet built

Restaurants and personal services, which have a different conversion action again, usually a
booking or a menu view rather than a call. Home services subscription work such as lawn and pest,
where the buyer is choosing a recurring relationship. Fitness and studios. Each needs its own fear
statement before it gets a section order.
