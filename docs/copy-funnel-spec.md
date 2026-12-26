# Funnel copy, canonical

Written by growth, sprint 2026-09-21-e. Re-cut by growth, sprint 2026-09-22-h, task #26, to the
evidence-ranked wedge. Photo ownership lines rewritten by growth, sprint 2026-09-25-q, INV-29
condition S7. Product name reconciled to CustomerReady by growth, sprint 2026-09-27-ee, to match
the 2026-09-26 rename in code; no other word moved. Reconciled with the shipped code and the
compliance rulings of 2026-09-27 by growth, sprint 2026-09-27-gg: sections 3, 5 and 7 now carry the
approved, pinned notices; section 0.1 gains `EXPORT_SITE_NO_DOMAIN`; section 6 carries the account
lines compliance ruled. Aligned by growth, same sprint, with the compliance office's "Ruling
2026-09-27 (sprint gg)" (`docs/03-compliance.md`, INV-28, items 1 to 9, hereafter "the gg ruling"):
every line it approved is recorded here as approved, with its item number, and every line it
retired is marked retired. Compliance's later review, "Status 2026-09-27, the sprint gg copy and
wave A reviewed before push", approved 8.2's panel title and 8.3's first cell and ruled the GG-P1
lines (0, 1.1, 6). Those are recorded here too. 8.6's third answer re-cut is approved too (proposal
A, same review). Sprint 2026-09-27-hh added growth's drafts of the live-mode lines (4.1, 6.1, L10-gg4)
and the past-due card control (6.2, L10-gg5). Sprint 2026-09-28-jj added section 11, growth's draft
of the INV-29 P3 stock photo notice. Sprint 2026-09-29-kk added section 12, growth's draft of the
landing page v2, with the privacy and terms drafts in `docs/legal/`. Those five sections are the only
lines pending compliance review. These words are the source of truth for every money-bearing surface, except that for the pinned notices
`docs/03-compliance.md` is the source and the copies here are for reading.
Implementers wire them; nobody paraphrases them. The two disclosure constants are defined once in
code and filled only from the subscription record.

## What changed in the 2026-09-22 re-cut, and why

The wedge is ranked by evidence, not by how it sounds
(`docs/research/buyer-side-competition.md` section 4, `docs/research/competitive-landscape.md`
section 5). Every surface below now argues in this order:

1. **Ownership.** The only claim that answers a pain documented in a competitor's own contract, and
   the only one the buyer can check himself at a registrar in two minutes.
2. **No sales call, framed as integrity.** Nearly every contract complaint in the record is a gap
   between what a rep said and what the agreement said. Removing the rep removes the gap at the
   source. It is not a time saving. What the page says is the deal.
3. **No contract, no setup fee, no notice period.**
4. **The preview, as proof.** Buyers do not complain that they could not see a site before buying.
   They complain about terms, billing and exit. The preview earns the reading of the terms. It is
   not the argument.

Rules that bind every line in this document:

- **No competitor is named on any customer-facing surface.** The ownership wedge is always expressed
  as what we do, never as an accusation about someone else. "Your domain, registered to you, from
  day one," not "unlike them."
- **The Hibu twelve-month claim is banned outright** (refuted by Hibu's own General Terms, sprint-g
  ruling in `.claude/hive/STATE.md`). It does not appear here and must not be reintroduced.
- **No competitor prices appear on any page.** If a tier-ladder comparison is ever needed, unpublished
  competitor prices are written "owners report" and nothing else. The better answer, used here, is no
  competitor numbers at all.
- **Never guarantee rankings or call volume. Never imply a Google partnership, certification or
  preferred status.** Both are explicit violations of Google's third-party rules and both are what
  the vendors this buyer distrusts do.
- No em dashes. No AI tells.

**The registrant question, answered.** Every "registered in your name" line below was written to
the recommended answer to open question #2 in `.claude/hive/STATE.md`. Brendan answered it in
writing on 2026-09-23: the customer buys or brings his own domain, registered to him (ADR-0013,
accepted). The safe-now fallbacks are retired. If that answer is ever reversed, the ownership wedge
is gone and this document comes back to growth for a rewrite, not to an implementer for a word swap.

**Two kinds of surface, compliance ruling 2026-09-27 (`docs/03-compliance.md`, INV-26, "Ruling
2026-09-27, the export sentence on a tenant's own surfaces").** An answer to the registrant question
does not mean every customer has a domain. A customer may bring his own, whose registrant we never
verify, or stay on a customerready.app subdomain, which is ours.

- **Offer surfaces** describe the deal before purchase: the preview owner block (section 1), the
  claim page (section 2), the landing page (section 8). **Amended by the gg ruling, item 8:** every
  offer surface also shows the tier ladder or a price, and the ladder labels "your own domain"
  Coming. So no offer surface states the domain as present. The domain clause is the conditional
  `DOMAIN_IF_WE_REGISTER`, "If we register a domain for you, it goes in your name, not ours."
  (single-sourced in `src/lib/render/html.ts`, imported, never typed). The export pair's site
  sentence is `OFFER_EXPORT_SITE`, which is `EXPORT_SITE_NO_DOMAIN` until a buyer's purchase includes
  the domain flow (section 0.1).
- **Tenant surfaces** describe one customer's current state: the account page (section 6), the
  cancel confirmation (section 7), the receipt (section 5), and every lifecycle notice. The domain
  word appears there only when this tenant has a domain registered through us with him as registrant
  of record, read from the domain record. Today no tenant has one.
- **The checkout (section 4) sits between the two.** It is the moment of purchase, so it must be
  true for every buyer, including one who later brings his own domain or never gets one. It carries
  `DOMAIN_IF_WE_REGISTER` too (gg ruling, item 1).

**The priced-surface rule, gg ruling item 7.** Every surface that shows a price or leads to a charge,
and the receipt, states as included only what a buyer has the day he pays (PS1). Planned features
are labeled "Coming, not included yet:" and never implied (PS2, PS3). A page never contradicts its
own card (PS6). The full rule, PS1 to PS7, is in section 10.1. It reaches every section of this
document that shows a price.

### The photo rule, INV-29 S7 (added 2026-09-25, APPROVED WITH CHANGES, compliance ruling 2026-09-25)

The wording below is the compliance-approved text (`docs/03-compliance.md`, INV-29, "Amendment
2026-09-25, S7 reviewed"). The designer applies it verbatim in wave 2; nothing here is paraphrased
into code.

Stock photos are coming to generated sites. A stock photo is not the customer's and not ours, so
five shipped lines that said "the photos are yours," "everything on it" or "its content are yours"
become false the day the first one renders. The rule, from `docs/03-compliance.md` INV-29, "The
ownership claim, coupled the INV-26 way": **no surface says or implies the customer owns a photo
they do not own.**

The fix is precision, not retreat. Every surface now claims the same three things, in the same
words, so a reviewer checks one phrase and not five paraphrases:

- **The domain** goes in their name (INV-26). Since the gg ruling item 8, every offer surface
  says it conditionally, "If we register a domain for you, it goes in your name, not ours."
- **The site and the writing** are theirs (unchanged; the photo word is lifted out of this list).
- **Every photo you send us stays yours.** This is the only photo claim any surface makes. It
  describes what we do, not a title we warrant: ADR-0019's proposed consent wording takes a
  permission to store, resize, crop and show, and nothing more, so we never become the owner of a
  photo the customer sends (rule 5 below). "Stays" is deliberate. ADR-0019 lets an owner send a
  photo he has permission to use rather than one he holds the copyright in, and "is yours" would
  warrant a title we cannot see. "Stays yours" promises only that we take nothing.

Why "every photo you send us" and not "your photos": on a preview the prospect is looking at
photos on what we just called his site, and "your photos" reads as "the photos on your site." The
longer phrase cannot be read that way. It also matches the owner-slot plate the renderer already
shows ("These frames are waiting on your photos"), where the photos meant are the ones he sends.

Rules for these lines, enforced in review:

1. **No surface says "the photos," "your photos" alone, "your own photos," "everything on it,"
   "its content" or "content" inside an ownership claim.** The photo claim is always, word for
   word, "every photo you send us stays yours." No surface has an exception.
2. **Funnel copy never names the photo source and never uses the word "stock."** This rule is
   limited to the funnel surfaces in this document. It does not reach INV-29 bound 6's on-page
   credit line ("Photo by {photographer} on Pexels") or the export credits file, both of which
   name Pexels by rule. It never bars a truthful answer to a customer who asks where a photo came
   from. The funnel does not need to name the source, because it no longer claims anything the
   credit line or the credits file contradicts.
3. **No hedge, no asterisk, no "some images may."** A hedge on the ownership line would tell a
   burned owner we are hiding something, and we are not.
4. **The "you keep ... everything on the site" lines. Status 2026-09-27: both withdrawn.** This
   item used to let them stand, on two conditions: the export ships the stock files inside the
   site, and the customer can take the free licence directly. Compliance ruled on 2026-09-27 that
   the first condition is not true, because export is "ask" with no flow and no credits file.
   `CANCELED_KEEPS` (section 6) was withdrawn under INV-26 with nothing in its place. The landing
   FAQ's second answer (8.6) was withdrawn by the gg ruling item 2, which also corrected the INV-29
   amendment that had recorded it as gone. Its replacement, growth's proposal A, is approved and
   shipped. Neither sweep returns until INV-29 P2 and the export flow exist and compliance reviews
   it again.
5. **Coupling, the INV-26 way.** The photo line rests on the `site_photos` consent wording taking a
   permission and never ownership. That wording is ADR-0019 decision 4 (ADR-0019 accepted by Brendan
   in writing 2026-09-25). Compliance approved it as wording version 1 on 2026-09-25 and version 2
   on 2026-09-27 (INV-14), and version 2 is live (section 9.2). The coupling binds whatever consent
   version ships. Two more things make the claim true and are part of what
   it rests on: takedown on request (we take any photo down when the owner asks), and the export
   listing owner photos separately, as the customer's (INV-29, "What the export carries"). If the
   consent wording ever takes more (an assignment, an exclusive licence, a right to keep a photo
   after the customer asks for it down), or either of those two stops being true, every "photo you
   send us" line is withdrawn in the same commit. A withdrawn claim's photo clause is **deleted,
   not paraphrased**: the line keeps its domain, site and writing claims and loses the photo clause
   entirely, rather than trading it for softer words that claim the same thing. B is held; see
   compliance ruling 2026-09-25.
6. **The retired safe-now fallbacks in sections 1, 4, 8.2, 8.3, 8.5 and 8.6 predate this rule.**
   Five of them claim "everything on it," "the photos" or "its content": section 1 ("The site and
   its content are yours, and we export them when you ask."), section 4 ("The site and its content
   are yours."), 8.2 ("You own the site and everything on it."), 8.3 ("The site and its content
   are yours.") and 8.6 ("The site, the writing and the photos are yours"). All stay retired and
   are never revived as written; any revival goes through growth and compliance.
7. **Resolved by compliance ruling 2026-09-25: `EXPORT_SITE` is in scope.** "Its content," read
   the way a buyer reads it, includes every image on the site. The constant changes in section 0.1
   below to "The site, the writing and the domain are yours. Ask and we export them to you." Its
   domain gating (INV-26 on ADR-0013 decisions 1, 2 and 5), the no-time-window rule and the INV-27
   flag on "Ask" are untouched.

The changed lines are marked in place with **[S7 CHANGED 2026-09-25, approved, compliance
2026-09-25]**: section 0.1 (`EXPORT_SITE`, `src/lib/render/html.ts:130`), section 1 (owner block,
`src/lib/render/html.ts:712`), section 2 (claim pitch, `src/app/_lib/accounts/copy.ts:29`),
section 8.2 (the "Yours from day one" panel, `src/app/control/page.tsx:64-74`: aria-label, the
middle row's term and description; the panel had no spec source until now), and section 8.6 (first
answer, `src/app/control/page.tsx:172`). The designer applies all of them verbatim in one wave-2
commit. Two places repeat the old owner-block line and change in that same commit: the pin at
`src/lib/render/html.test.ts:305`, which becomes an assertion that the retired string is absent,
and the quote at `docs/05-design-system.md:541`.

## 0. Disclosure constants, verbatim everywhere money is shown

- `DISCLOSURE_FEE`: "CustomerReady fee: ${price}/mo, {tier} plan. Month to month. Cancel anytime."
- `DISCLOSURE_GBP`: "A Google Business Profile is free to create and manage yourself. This fee
  is for the site, the writing, and the hosting, not for the profile itself."

**[CHANGED 2026-09-27, APPROVED, compliance condition GG-P1** (`docs/03-compliance.md`, INV-28, "Status
2026-09-27, the sprint gg copy and wave A reviewed before push"), **owed in code before L10, joining
L10-gg1.]** The second sentence was "This fee is for the site, the writing, and the ongoing work, not
for the profile itself." It renders beside a card that labels profile work Coming, and in the one
sentence about the profile, "the ongoing work" reads as that work (PS6 by adjacency). The first
sentence, which carries the INV-5 disclosure, stays byte for byte. "The ongoing work" returns,
reviewed by compliance, in the commit that ships the first Google item off a Coming line.

The constant is single-sourced in `src/lib/render/html.ts` and imported everywhere, so it changes
in one place. The receipt's pinned block carries it as the `{disclosure_gbp}` slot, not as text, so
the receipt pin is unaffected. `docs/copy/transactional-notices.md` quotes the old sentence in its
constants list. That draft is superseded, and the quote is not a source.

### 0.1 Exit constants, two sentences, never merged

[changed 2026-09-22: added the two exit constants below. The two disclosure constants above are
byte-identical to the previous revision and were not touched. Reason: four surfaces in the previous
revision attached "seven business days" to the site and content export, which is a compliance
defect, not a style preference. The number is Google's rule for profile control only.]

- `EXPORT_PROFILE`: "Exclusive control of your Google Business Profile comes back to you within 7
  business days of your notice. That is Google's rule for anyone who manages a profile for a
  business, not a favor from us."
- `EXPORT_SITE`: "The site, the writing and the domain are yours. Ask and we export them to you."

**[S7 CHANGED 2026-09-25, approved, compliance 2026-09-25]** `EXPORT_SITE` was "The site, its
content and the domain are yours. Ask and we export them to you." "Its content" includes every
image on the site, stock included, so it becomes "the writing" (photo rule, item 7). Only those two
words moved. The domain gating notes below are untouched.

[decided 2026-09-23, Brendan in writing: the customer buys or brings their own domain, registered
to them, through a streamlined flow; the registrar is chosen to include a revenue share (ADR-0013,
accepted). The domain word is restored here and the safe-now fallbacks below are retired: use the
primary gated lines everywhere. Compliance F2's rule stands for any future open question: a
fallback must claim less than the gated line, never the same thing in other words.]

- `EXPORT_SITE_NO_DOMAIN`: "The site and the writing are yours. Ask and we export them to you."

[added 2026-09-27, compliance ruling 2026-09-27, INV-26. Single-sourced in
`src/lib/render/html.ts` beside `EXPORT_SITE`; the choice between them is `exportSiteSentence` in
`src/app/_lib/accounts/notices.ts`.] It is `EXPORT_SITE` with the domain clause cut and nothing else
changed. Which sentence runs where:

- **Offer surfaces** (sections 1, 2, 8): `OFFER_EXPORT_SITE`, and `EXPORT_PROFILE` beside it where
  the pair runs. **Approved, gg ruling item 8, amending the INV-26 ruling of the same day; shipped.**
  `OFFER_EXPORT_SITE` in `src/lib/render/html.ts` is `EXPORT_SITE_NO_DOMAIN` today. It becomes
  `EXPORT_SITE` in one commit, the day a buyer's purchase includes the domain flow: ADR-0013 built, a
  registrar selected under the INV-26 revenue-share ruling, and INV-27 items 1 to 4 in place. One
  switch, read in one place, so no offer surface says "the domain ... are yours" while its ladder
  labels the domain Coming (PS6). Every offer surface imports the switch and never chooses between
  the two sentences itself.
- **Tenant surfaces** (sections 5, 6, 7 and every lifecycle notice): `EXPORT_SITE` only when this
  tenant has a domain registered through us naming him as registrant of record. Every other tenant
  gets `EXPORT_SITE_NO_DOMAIN`, and that includes a tenant who brought his own domain. Today that is
  every tenant. `EXPORT_PROFILE` renders on a tenant surface only when we hold manager access to his
  Google Business Profile. Today that is no tenant, so the site sentence runs alone, which rule 3
  below allows.

Rules for the pair, enforced in review:

1. They render as two separate sentences, in this order, profile first. Never merged, never joined
   by "and," never summarized as "everything in 7 days." `EXPORT_SITE_NO_DOMAIN` is the site
   sentence of the pair, so every rule for `EXPORT_SITE` here binds it too.
2. **No time window is ever attached to `EXPORT_SITE`.** Not seven days, not any number, until the
   export flow ships and someone measures it. A number here is a promise we have never kept once.
3. Where only one line fits, `EXPORT_SITE` runs alone. `EXPORT_PROFILE` never runs alone, because
   the seven-day number without the site sentence beside it reads as the whole export policy.

### 0.2 The domain sentence

- `DOMAIN_IF_WE_REGISTER`: "If we register a domain for you, it goes in your name, not ours."

**Approved, gg ruling items 1, 5 and 8; shipped.** It is the receipt's `domain_line.none`, and it is
single-sourced in `src/lib/render/html.ts`. It is the only domain claim on an offer surface or the
checkout until the domain flow ships:

- the checkout (section 4)
- the owner block (section 1)
- the claim pitch (section 2)
- the landing panel's Domain row (8.2)
- 8.5 step 3
- 8.6 answer 1

It is coupled the INV-26 way: it describes ADR-0013 decisions 1, 2 and 5, and it changes in the same
commit as any of them.

## 1. Owner block (end of a preview home page, previewBanner only)

[changed 2026-09-22: opens on ownership instead of on the preview, adds the no-call line, and
removes "we send you a full copy within seven business days," which merged the export pair. Reason:
wedge rank, and the 0.1 constants.]

**[S7 CHANGED 2026-09-25, approved, compliance 2026-09-25]** The second line was "The domain goes
in your name, not ours. So does the site and everything on it." "Everything on it" includes any
stock photo on the page the prospect is looking at.

**[CHANGED 2026-09-27, approved, gg ruling item 8; shipped at `src/lib/render/html.ts:979-983`.]** The
block shows a price, so the priced-surface rule binds it. Its domain clause was "The domain goes in
your name, not ours." That states a domain as present while the ladder labels "your own domain"
Coming (PS6), so it is now `DOMAIN_IF_WE_REGISTER`. The site sentence is `OFFER_EXPORT_SITE`
(section 0.1). The block now reads:

> This is yours the day you say yes.
>
> [DOMAIN_IF_WE_REGISTER] The site and the writing are yours too, and every photo you send us stays
> yours.
>
> We built this from what is public about {business_name}. No one else has this link, and no one
> here is going to call you.
>
> Plans start at $149/mo. Month to month. Cancel from your account, no notice period.
>
> [OFFER_EXPORT_SITE]
>
> [DISCLOSURE_GBP]

Retired, never to return as written while a domain is Coming: "The domain goes in your name, not
ours."

"This is yours the day you say yes" was not ruled on in item 8. It stands because the two things it
points at are true at purchase: the site and the writing are his, and so is every photo he sends. It
comes off with the ownership line if either of them does.
>
> Button: **Claim This Site** (links `/claim/{slug}`)
> Small line under the button: "Something wrong above? Tell us before you claim it."

Roughly 86 words, up from 78. Still needs the QA word-budget exclusion decision
(pipeline-engineer) before the render lands. Foundation's $149 is the number shown here; the full
ladder lives on the claim page.

S7 word count: the line goes from 16 words to 24, so the block is roughly 94. It stays outside the
QA word budget by construction (it is not a `Section`). "In your name" is registrar language, and
the line keeps it on the domain, where it is literally true, and uses plain "yours" for the rest.
No alternate is approved.

Safe-now fallback for the first two lines, if open question #2 is still open on the day this ships:
"This is yours the day you say yes. The site and its content are yours, and we export them when
you ask." Ship that rather than delaying the block. [Retired, and false under INV-29 once stock
renders. Never revive as written; see the photo rule, item 6.]

## 1.1 Preview banner (top of every preview page, previewBanner only)

**[APPROVED, compliance condition GG-P1** (`docs/03-compliance.md`, INV-28, "Status 2026-09-27, the
sprint gg copy and wave A reviewed before push"), **owed in code before L10, joining L10-gg1.]**
This banner had no spec line until now. Shipped at `src/lib/render/html.ts:2092`:

> **CustomerReady Preview** Not live yet. It goes live when you say so.

Approved replacement for the second part:

> **CustomerReady Preview** Not public. Only people with the link can see it.

Why: the preview is a priced surface, because the owner block on the same page carries the price.
The gg ruling item 9(c) bars any line there saying the site goes live at purchase. And to a paid
tenant on the private link, "It goes live when you say so" is false today: he said so, and it did
not go live. "Only people with the link can see it." is `PRIVATE_LINK_ONLY`. It moves to
`src/lib/render/html.ts` and is re-exported by billing copy, as `DISCLOSURE_GBP` is, so the banner,
the ladder line and the account panel line are one sentence in one place.

"Goes live" returns to this banner, reviewed by compliance, in the commit that makes a paid site
public at purchase, the same commit as 8.5 step 3.

Retired: "Not live yet. It goes live when you say so."

## 2. Claim page (`/claim/{slug}`)

Headline: **Make {business_name} yours.**

[changed 2026-09-22: the pitch paragraph is now three short paragraphs in wedge order, ownership,
then integrity, then terms, and the merged seven-day sentence is replaced by the 0.1 pair. Reason:
the previous paragraph led with the bundle and buried ownership in the fourth sentence.]

Pitch, three paragraphs, in this order:

**[S7 CHANGED 2026-09-25, approved, compliance 2026-09-25]** The second sentence of paragraph one
was "The site, the writing and the photos are yours." Now "The site and the writing are yours, and every photo
you send us stays yours." Nothing else in the pitch moved. The paragraph now says "yours," "stays
yours," then the unchanged profile sentence's "stays yours." The repetition is on purpose: this is
the ownership paragraph, and read aloud it sounds like a person insisting. The profile sentence is
not S7's to edit.

**[CHANGED 2026-09-27, approved, gg ruling item 8; shipped as `CLAIM_PITCH` in
`src/app/_lib/accounts/copy.ts`.]** The claim page shows the tier ladder, so PS6 binds its first
paragraph. "The domain goes in your name" stated a domain as present, and "we work on it as your
manager" stated profile work as present, while the ladder labels both Coming. The compliance
office's replacement for paragraph one keeps the manager-not-owner point, which INV-5 makes true
today, and states no work as present:

> [DOMAIN_IF_WE_REGISTER] The site and the writing are yours, and every photo you send us stays
> yours. Your Google Business Profile stays yours the whole time. Any work we do on it, we do as your
> manager and never as its owner, which is how Google requires anyone who works on your profile to
> do it.
>
> There is no sales call. What this page says is the deal. There is no rep whose promises land
> somewhere different from the agreement, because there is no rep.
>
> No contract. No setup fee. Cancel from your account any time, no notice period.
>
> [EXPORT_PROFILE]
> [OFFER_EXPORT_SITE]

Retired from paragraph one: "The domain goes in your name." and "and we work on it as your manager".

Implementation note, recorded 2026-09-22: `tier-ladder.tsx` renders `DISCLOSURE_GBP` inside the
component itself, so every surface reusing the ladder gets the disclosure without naming it; this
section not repeating the constant is deliberate, not an omission. Do not "deduplicate" it out of
the component.

Tier ladder: full three columns, Foundation first in layout, Growth first at phone width. [clarified
2026-09-27: this said "Growth first in DOM order at phone width." The shipped ladder,
`src/app/control/_components/tier-ladder.tsx`, keeps Foundation first in the markup and moves Growth
first on a phone with CSS `order`. A phone reader sees Growth first, and a screen reader hears
Foundation first. Growth accepts that. The visual order is what the rule was for.] No
strikethroughs, no fake anchoring. No competitor price appears in or near this ladder. Every button
reads "Choose {Tier}". Footer line: "$0 setup, month to month, cancel anytime, all three tiers."

The ladder line above the cards and the ship and Coming lines on each card are section 10,
approved by the gg ruling item 7 and shipped.

**"Our recommendation" is off every tier today (gg ruling, PS5; shipped).** It was Growth's label,
attributed to us and never dressed as a customer count. PS5 bars any mark singling out a tier whose
ship line is "Everything in Foundation. Nothing more is included yet." Today that is Growth and
Command both. `mayRecommend` in `src/app/_lib/billing/copy.ts` decides this, and it allows no tier
today. The label returns to Growth, in these words, the day Growth's ship line adds something real.
Item 9(a) requires it off before L10 in any case.

Email ask, after a tier is picked:

> Where should we send it?
> [ you@yourbusiness.com ]
> We send one link. No password to make up or remember.
> Button: **Send My Link**

After the email is sent (`?sent=1`). **[APPROVED, gg ruling item 4, with `magic_link` version 2;
shipped as `claimSentLine` in `src/app/_lib/accounts/copy.ts`.]**

> **Check your email**
> We sent you a link to sign in. It works once and expires in {ttl_minutes} minutes. No link yet?
> Check spam, or ask again below.

`{ttl_minutes}` is `MAGIC_LINK_TTL_SECONDS / 60`, through the same helper the email composer uses
(`magicLinkWorksOnceLine` in `src/app/_lib/accounts/notices.ts`). The helper throws on a part
minute, and the number is never typed. "It works once" is here only because the email says it too:
`magic_link` version 2 is wired (section 3). The page and the email never disagree about it. If the
email ever goes back to version 1, this sentence goes back in the same commit to "It expires in
{ttl_minutes} minutes." That version is approved too, in the same item. "Ask again below" is true:
the email form renders under the sent state.

Retired: "We sent a one-time link to sign in. It works once and expires in 15 minutes." This was
shipped before any spec line existed. It had the minutes typed by hand, and it said "works once"
before version 2 was approved.

## 3. Magic-link email

[changed 2026-09-27: replaced by the compliance-approved `magic_link`, version 1 (`docs/03-compliance.md`,
INV-28, "Ruling 2026-09-27, the transactional notice wording", item 4), then version 2 (the gg
ruling, item 4). It still does not sell. What moved and why, from `docs/copy/transactional-notices.md`
4.1: the subject names the brand, because an operator resend arrives unasked and a brandless subject
reads like phishing. "This link works once" was cut from version 1 because it was false when drafted.
It came back as version 2 once single use was built. The button is
a plain link, because these are plain-text emails. The TTL is read from the constant, never typed.
The operator's "resend sign-in link" control sends this same notice.]

**Version 2 is wired.** It was approved by the gg ruling item 4, "It works once" is approved as
`magic_link` version 2, and it shipped as `MAGIC_LINK_NOTICE_V2`, the value of
`MAGIC_LINK_NOTICE_WIRED`, in `src/app/_lib/accounts/notices.ts`. Its pin is
`6ba41739a6615e2d5ceef865130c48263eb5b8199a7dbec7a4ee252c066fbb44`. Version 2 is version 1 with "It
works once and " before "expires", and nothing else. It is true because single use is built:
migration 0015 records the first use before any session exists, a second use signs nobody in, and
postgres fails closed without the store. Copy for reading:

```text
subject = Your CustomerReady sign-in link
body.1 = Hi,
body.2 = Tap this link to sign in to {business_name}'s CustomerReady account:
body.3 = {link_url}
body.4 = It works once and expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens.
body.5 = CustomerReady, a product of The North.
```

Version 1 stays approved and true. It is kept as the record, and it is the fallback if single use
is ever removed. It is `MAGIC_LINK_NOTICE` in the same file, with pin
`800901619e3f8b7b8acad89d4676c3337781d4cf4c3bcb7e6614f6588ae07bbd`:

```text
subject = Your CustomerReady sign-in link
body.1 = Hi,
body.2 = Tap this link to sign in to {business_name}'s CustomerReady account:
body.3 = {link_url}
body.4 = It expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens.
body.5 = CustomerReady, a product of The North.
```

The claim page's sent state (section 2) follows whichever version is wired. A wording change is a
new version: a new block and pin in docs/03 first, then code, then this copy.

## 4. Fake checkout page

[changed 2026-09-22: one ownership line added above the button. Nothing else moved, and the TEST
MODE banner and both disclosure constants are untouched. Reason: this is the moment the buyer
expects the terms to change on him.]

Full-width TEST MODE banner, above the fold:

> TEST MODE. No real card is charged. This confirms your plan and starts your site.

The banner's live version is owed before L10 (gg ruling, L10-gg4). So are live versions of the
button label and the disabled-card line, and they come with the real checkout path. "This confirms
your plan and starts your site" must meet PS1 on the live path, or it goes. Drafted in section 4.1,
pending compliance review.

Order summary, in this order. **[CHANGED 2026-09-27, approved, gg ruling item 7, PS7; shipped.]**

1. {Tier} plan.
2. The chosen tier's card terms, as two separate elements: its ship line, then its Coming line if it
   has one (section 10.3, `tierSummary`, with Foundation's photo sentence cut under the same
   condition as on the ladder).
3. The ladder line's two elements, while the ladder renders them.
4. `DISCLOSURE_FEE`.
5. `DISCLOSURE_GBP`.

PS7 puts the terms here before any billing information is taken, because the checkout repeats what
the buyer agreed to. Every string is imported from the constants the ladder reads, never retyped.

Line directly above the button. **[APPROVED, gg ruling item 1; shipped as `DOMAIN_IF_WE_REGISTER`,
imported, at `src/app/control/checkout/fake/[sessionId]/page.tsx`.]**

> If we register a domain for you, it goes in your name, not ours.

Retired: "When this goes live, the domain is registered in your name." Compliance found the defect
while ruling on the receipt (INV-28 ruling 2026-09-27, item 5): the line promises every buyer a
domain registration. A buyer who brings his own domain never gets one from us. A buyer who stays on
a customerready.app subdomain never gets one at all. "When this goes live" also sets a date we do not
control, because going live waits on the domain flow, which is not built.

Why this line, and not a new one:

- **It is true for every buyer.** It claims only what we do if we register the domain, which is
  ADR-0013's mechanism. It says nothing about when, or whether, that happens.
- **It is already approved text.** It is the receipt's `domain_line.none`, word for word, in the
  pinned `receipt` block. The buyer reads the same sentence above the button and again on his first
  receipt. That matters here: section 4 is the moment he expects the terms to change on him, and the
  receipt is where he checks. It also gives the reviewer one sentence to check, not two.
- **It keeps the ownership wedge.** "In your name, not ours" is the sentence that answers the
  vendor who registered his last domain to itself.

Growth's alternates B ("Any domain we register for you goes in your name, not ours.") and C (the
line plus "If you bring your own, it stays where it is.") were not approved and are not used.

The sentence is `DOMAIN_IF_WE_REGISTER` (section 0.2), the constant the receipt's `domain_line.none`
also reads. The receipt block and its pin did not change. The retired line is gone from `src/`, and
a test asserts it absent. Its one remaining copy is the superseded receipt draft at
`docs/copy/transactional-notices.md:321`, which never shipped.

The same defect on the landing page, a registration tied to going live, was ruled on in the same
item set. 8.5 step 3 and 8.6 answer 1 were re-cut to the same conditional (gg ruling item 5; see
8.5 and 8.6).

Button: **Start My Site, Test Mode**
If card fields render for visual completeness they are disabled with: "Card fields are
disabled in test mode."

## 4.1 Live-mode checkout lines (L10-gg4)

**[DRAFTED 2026-09-27 by growth, sprint hh. PENDING COMPLIANCE REVIEW. Nothing here is wired.]** The
test-mode lines above do not change. A test session keeps rendering them, byte for byte, even after
live billing is on.

**The key.** Each line below is chosen by the checkout session's own live or test flag: the
`livemode` Stripe returns on the session it creates. The fake's sessions are always test. Never
`BILLING_LIVE_ENABLED`, the key prefix, `NODE_ENV` or the host. A session whose flag cannot be read
renders neither version and cannot be submitted.

**The shape these lines assume.** Stripe Checkout, hosted, as `docs/01-prd.md` names it: our page
shows the order summary and one button, and the button sends the buyer to Stripe's checkout page.
He enters his card there and confirms there. Our page takes no card detail and charges nothing. If
the platform builds embedded checkout instead, the banner and the button come back to growth,
because both say where the card goes.

Unchanged in live mode: the order summary in the PS7 order above, the domain line above the button,
and the error line.

**Banner.** The test banner is a warning. In live mode there is nothing to warn about, and its
second sentence fails PS1 on the live path twice. The click on our page confirms nothing, because
the buyer confirms on Stripe's page. Nothing starts either: the site is already built, and it stays
at a private link (the ladder line). "Starts your site" goes.

- **A (recommended).** A plain line in the banner's place, in body colors, not the warning colors:
  "Next, you enter your card on Stripe's checkout page. Nothing is charged until you confirm there."
- **B.** No banner in live mode. The summary and `DISCLOSURE_FEE` carry the terms.

Send A. The buyer is one tap from a different web address. Telling him first where his card goes,
and when the money moves, is the uncomfortable-thing-first rule, and ROSCA (1) wants the terms before
any billing information anyway. B is honest, but it lets `checkout.stripe.com` in the address bar be
his first news that Stripe exists. Both sentences of A are true only for hosted Checkout: the card
is entered on Stripe's page, and the first charge happens when he confirms there.

**Button.**

- **A (recommended): Continue to Payment**
- **B: Continue to Card Details**

Not "Start My Site": nothing starts (PS1). Not "Pay" or "Subscribe": this click charges nothing, and
the button that charges is Stripe's. Title case, like **Send My Link**.

**Card-fields line.** No live version. Our page renders no card fields in either mode. (The fake page
renders none today, so the test line does not render either.) The card goes on Stripe's page.

**Back from Stripe without paying, optional.** When the buyer leaves Stripe's page without paying
and lands back on ours (the session's cancel return), one line in the error slot:

> You left the payment page. Nothing was charged.

It renders only when the provider says the session is not complete, never from a URL parameter
alone, because anyone can type one.

For compliance: Stripe's own page (its button, and any consent sentence it prints under it) is
Stripe's text, not ours. ROSCA (2), express informed consent before charging, rests on that page and
on our summary together. Growth has not read Stripe's live page and does not rule on it here.

## 5. Receipt email

[changed 2026-09-27: replaced by the compliance-approved `receipt`, version 1 (INV-28 ruling
2026-09-27, item 5). Both disclosures still render, imported, in the same order. What moved and why:
"Renews on the {day} of each month" is false in February for a billing day of 29 to 31, so it is
now the provider's next charge date, and it is dropped when no charge is scheduled. The paid line
states the amount actually paid, never the tier price. The ownership sentence was unconditional,
"The domain is in your name," which is false for every customer today. It is now a branch read from
the domain record. The buttons became plain links.]

Shipped in `src/app/_lib/accounts/notices.ts` `RECEIPT_NOTICE`. Test-pinned byte for byte to docs/03,
pin `ac4692039291530812de58ece5461416e1c679d378f141135821b68cd8be6b2d`. A test-mode receipt gets
`[TEST] ` before the subject, added by the provider. Copy for reading:

```text
subject = Your CustomerReady receipt
body.1 = Hi,
body.2 = Thanks. Here's your receipt.
body.3 = {disclosure_fee}
body.4 = {paid_line}
body.5 = {next_charge_line}
body.6 = {disclosure_gbp}
body.7 = Cancel any time from your account page. No fee, no notice period.
body.8 = {account_url}
body.9 = {domain_line}
body.10 = Your site:
body.11 = {site_url}
body.12 = CustomerReady, a product of The North.
paid_line.live = Paid {amount_paid} on {paid_on}.
paid_line.test = Billed {paid_on} in test mode. No real card was charged.
next_charge_line.scheduled = Next charge: {next_charge_on}.
domain_line.registered = The domain is in your name. It stays that way whether you stay or not.
domain_line.brought = The domain you brought stays where it is. We never hold it.
domain_line.none = If we register a domain for you, it goes in your name, not ours.
```

`domain_line.none` is `DOMAIN_IF_WE_REGISTER` (section 0.2). The same sentence is the approved
checkout line (section 4, gg ruling item 1). `registered` renders only for a
domain registered through us naming the customer as registrant of record, which INV-27 holds back
until its items 1 to 4 exist.

## 6. Account page states

[changed 2026-09-22: the canceled state's "we'll send it within seven business days" is replaced by
the 0.1 pair, profile first. This was the clearest instance of the merged-export defect, and it sat
on the one screen where the buyer is already deciding whether we lied to him.]

[changed 2026-09-27: reconciled to the code and to compliance's account-page ruling (INV-28 ruling
2026-09-27, "The account page lines in `src/app/_lib/accounts/copy.ts`", and the INV-26 ruling of the
same date). This is a tenant surface: section 0.1's tenant rule binds every line. The state line is
`ACCOUNT_STATE_COPY` in `src/app/_lib/accounts/copy.ts`, rendered by
`src/app/control/account/status.tsx`. The rest of the card is `src/app/control/account/view.tsx`.]

Claimed, no plan yet (state line). **[CHANGED 2026-09-27, APPROVED, compliance condition GG-P1
(`docs/03-compliance.md`, INV-28, "Status 2026-09-27, the sprint gg copy and wave A reviewed before
push"), owed in code before L10, joining L10-gg1.]**
> Pick a plan below when you're ready.

Retired: "Pick a plan to publish your site." It sits over the ladder, whose line says every plan
stays at a private link, so "publish" promised what the next element on the page takes back (PS6).
Shipped until the code change as `ACCOUNT_STATE_COPY.claimed` in `src/app/_lib/accounts/copy.ts`.

Active (state line, shipped):
> Billed in test mode. Your site is built and paid for.

Then the published panel, in order: the panel line below, `DISCLOSURE_FEE`, "Next renewal
(synthetic, test mode): {date}" (hidden while paused or when the pause read fails), then "Your
site: {link}". Then the cancel control: button **Cancel subscription**, and under it "Immediate.
Month to month, no retention offer, no fee for canceling. Billing stops the moment you confirm."
The spec's old "Plan: {Tier}, ${price}/mo. Next charge: {date}." line and its **Manage Plan**
button were never built. `DISCLOSURE_FEE` carries the price, so nothing is lost.

**Owed before L10, gg ruling L10-gg4 and L10-gg6.** Each of these lines needs a live version before
`BILLING_LIVE_ENABLED` is first set, keyed on the billing record's own live or test flag and never
on an environment guess. Compliance reviews each one. The live words for the first three are
drafted in section 6.1, pending compliance review.

- **The active state line**, "Billed in test mode. Your site is built and paid for."
  (`src/app/_lib/accounts/copy.ts`). It needs a live version.
- **"Next renewal (synthetic, test mode): {date}".** It becomes the provider's next scheduled
  charge, and it drops when there is none, as the receipt's `next_charge_line` does.
- **The receipts list** (`view.tsx`). Its `TEST` marker and tier price become the amount actually
  paid, as the receipt's `paid_line` does.
- **"Billing stops the moment you confirm."** It is true on the first live charge only if the
  customer's own cancel, `cancelAction`, stops the subscription through the same adapter and gate
  the live key uses, proven in Stripe test mode (L10-gg6, ROSCA's simple-stop mechanism). No wording
  change is drafted: the words are right once the proof exists.

Published panel line. **[APPROVED with one condition, gg ruling item 3; shipped as
`ACCOUNT_PRIVATE_LINK_LINE` in `src/app/_lib/accounts/copy.ts`, rendered in
`src/app/control/account/view.tsx`.]**

> For now your site is at the private link below. Only people with the link can see it.

Both sentences are true today. The link is the ADR-0008 share-token preview, noindex and 404 without
the token. The second sentence is `PRIVATE_LINK_ONLY`, shared with the ladder line (section 10.3), so
the two surfaces agree word for word. **Condition:** the line renders only when the preview link is
non-null. Without it, "the link below" points at nothing. When a paid site becomes public, this line
gains branches read from the domain record, reviewed by compliance, as the receipt's `domain_line`
did.

Retired: "It goes live at your own domain once we finish connecting domains, no action needed from
you; until then it's reachable at the preview link below." "Your own domain" promised every tenant a
domain, and "no action needed" was false under ADR-0013, which has the customer buy or bring his own.

Paused (state line, compliance's wording, shipped). It replaces the active line while collection is
paused:
> Your plan is paused. You won't be charged for the time it's paused, and your site stays up.

Past due (state line, shipped):
> Your last payment didn't go through. Update your card and we'll try again. Nothing on your site
> changes while we retry.

Diverges from the old spec, which had "{reason if known}" and an **Update Card** button. Neither was
built. The page tells the customer to update his card and gives him no control to do it with.
**Owed before L10, gg ruling L10-gg5.** Either a working update-card control ships, proven in Stripe
test mode, or growth re-cuts the line so it asks for nothing the page cannot do, reviewed by
compliance. The queen chose the control (sprint hh). Its words are drafted in section 6.2, pending
compliance review. "Nothing on your site changes while we retry." stays only while nothing keyed on
`past_due` touches the served site (INV-27).

Canceled (state line, compliance's wording, shipped):
> Your plan is canceled and will not renew. If you have an unpaid bill, we still charge your card for it.

Then, in order, each its own paragraph:

1. The site line. It is one of the three approved `site_line` branches of the cancel notices
   (section 7.1), keyed on the platform's own record. Today no takedown exists, so it is always
   `up`: "Your site is still up. If that changes, we'll email you first."
2. `EXPORT_PROFILE`, only when we hold manager access to his Google Business Profile. Today, never.
3. `EXPORT_SITE` for a tenant with a domain registered through us naming him as registrant, else
   `EXPORT_SITE_NO_DOMAIN`. Today, always `EXPORT_SITE_NO_DOMAIN`.

Then the tier ladder under the heading "Resubscribe".

Retired 2026-09-27, never to return as written:

- "Canceled as of {date}. We've stopped writing, posting, and watching your profile." False. No
  posting or profile work exists before Phase 3, and none was ever done for any tenant. A line
  naming stopped work returns only when that work exists, reviewed by compliance first.
- `CANCELED_KEEPS`, "You keep the domain, the Google Business Profile, and everything on the site
  as it stands today." Withdrawn by compliance under INV-26. Nothing replaces its sweep.
- The unconditional `[EXPORT_PROFILE]` `[EXPORT_SITE]` pair. On this page the sentences are chosen
  per tenant, as above.

Published but not live yet: this was a separate state in the old spec. It shipped as the active
state line plus the published panel above. Its "It goes live at {domain}" sentence is retired, and the
approved private-link line replaces it.

## 6.1 Live-mode account lines (L10-gg4)

**[DRAFTED 2026-09-27 by growth, sprint hh. PENDING COMPLIANCE REVIEW. Nothing here is wired.]** The
test versions do not change and keep rendering for a test record.

**The key.** The account lines are chosen by the subscription record's own live or test flag,
mirroring Stripe's `livemode` on the subscription, the way `test` does in
`src/lib/providers/billing/events.ts`. Each receipt row is chosen by that receipt's own flag, so a
tenant with test history and a live plan sees each row truthfully. Never `BILLING_LIVE_ENABLED`, the
key prefix, `NODE_ENV` or the host. The record carries no such flag today (`SubscriptionRecord` has
none, and `ReceiptLine.test` is the literal `true`), so the platform adds one first. A record or
receipt whose flag is missing renders neither version: the line is left out, as the `unknown` state
already leaves out the state line. A test line shown to a paying customer is false, and so is a live
line shown to a test one.

**Active state line.**

- Test, unchanged: "Billed in test mode. Your site is built and paid for."
- **Live A (recommended):** "Your plan is active. Your site is built and paid for."
- Live B: "Your plan is active, and your last payment went through."

Send A. It replaces only the test sentence and keeps the one compliance already passed. "Paid for"
rests on `active` being reached only through a paid invoice. Stripe also moves a past-due plan to
`active` when an invoice is marked uncollectible. No path of ours does that today. If an operator
control ever does, this line comes back here.

**Renewal line.**

- Test, unchanged: "Next renewal (synthetic, test mode): {date}"
- **Live:** "Next charge: {next_charge_on}."

It is the receipt's `next_charge_line.scheduled` byte for byte, with the same date source and format
(`noticeDate`, America/Detroit), so the page and his receipt never disagree. `{next_charge_on}` is
the provider's next scheduled charge for this subscription, read from Stripe. It is never computed
from `billingAnchorDay` or `currentPeriodEnd`. The provider read (`inspect`) does not carry it today,
so integrations adds it. The line drops, with nothing in its place, when no charge is scheduled,
when collection is paused, when a cancel is scheduled, when the plan is past due (section 6.2 owns
the date then), and when the read fails. No amount on this line: the receipt's line has none, and
`DISCLOSURE_FEE` states the price one line above it.

**Receipts list.** One row per paid invoice, renewals included, not only the first checkout. A list
that stops at month one is not false, but it is not the list he checks against his bank.

- Test, unchanged: "TEST {date}, {Tier} plan, ${price}.00"
- **Live A (recommended):** "Paid {amount_paid} on {paid_on}, {tier_name} plan."
- Live B: "{paid_on}: {tier_name} plan, {amount_paid}."

Send A. It is the receipt email's `paid_line.live` plus the plan name, so the row and the email say
the same thing in the same words. No marker in live. `{amount_paid}` is that invoice's amount
actually paid, filled the way `paid_line` fills it, never `tierById(...).priceUsd`. `{paid_on}` is the
date that invoice was paid, through `noticeDate`. The heading "Receipts" and `DISCLOSURE_GBP` under
the list do not change. Refunds get no row because no refund path exists. If one is built, its row
comes here first.

## 6.2 Past due, with the update-card control (L10-gg5)

**[DRAFTED 2026-09-27 by growth, sprint hh. PENDING COMPLIANCE REVIEW. Nothing here is wired.]** The
control is a button under the state line, past due only. It opens the provider's card-update page, a
Stripe billing portal session limited to updating the payment method (integrations builds it this
sprint, behind the same live gate as the lifecycle). The words are the same in test and live mode.

**State line, three branches, read from the provider:**

- **A retry date is scheduled (recommended primary):** "Your last payment didn't go through. Update
  your card and we'll try again on {next_try_on}. Nothing on your site changes while we retry."
- **The read failed:** the shipped line, unchanged. "Your last payment didn't go through. Update your
  card and we'll try again. Nothing on your site changes while we retry."
- **The provider says no retry is scheduled:** "Your last payment didn't go through." Nothing after
  it. The button still shows.

**Button:** **Update your card**. Sentence case, like **Cancel subscription** on the same page.

**Under the button, recommended:** "This opens a page run by Stripe, which handles our card
payments." Same reason as the checkout line in 4.1: he learns about the new address before he
lands on it, not after.

**If the card page cannot be opened** (the session is refused, not configured, behind the live gate,
or the provider errors or times out), the account page reloads with this alert:

- **A (recommended):** "We couldn't open the card update page. Nothing was changed. Try again later."
- B: "The card update page didn't open. Your card on file is the same. Try again later."

Send A. It follows the pattern of the photo page's unavailable line ("Nothing was sent. Try this link
again later."), and it says the one thing he needs: nothing happened to his card or his plan.

**What makes each line true, for compliance:**

- `{next_try_on}` is the open invoice's `next_payment_attempt` from Stripe, through `noticeDate`.
  "Update your card and we'll try again on {date}" is right for both kinds of decline. On a soft
  decline, Stripe retries on the date either way. On a hard decline (a lost or stolen card, for
  example), Stripe keeps the retry scheduled but runs it only after a new payment method appears
  (docs.stripe.com/billing/revenue-recovery/smart-retries, read 2026-09-27).
- **No immediate retry is claimed, on purpose.** Stripe documents an immediate retry on update only
  for the Customers API's legacy `source` parameter (docs.stripe.com/api/customers/update, read
  2026-09-27), not for a portal card update. So the line names the scheduled date, and the page shows
  no "card updated" message on the way back from the portal: coming back from it does not prove the
  card was changed. The state line moves when the retry succeeds and the webhook lands.
- The retry charges the new card only if the portal writes it where the retry reads. Stripe tries the
  subscription's default payment method first, then the customer's (same smart-retries page). Proof,
  in Stripe test mode: fail a renewal, update the card in the portal, advance a test clock to the
  retry, and see the new card charged and the plan go active.
- **The dateless fallback is true only while a retry remains.** Stripe: `past_due` "doesn't guarantee
  another payment attempt" (docs.stripe.com/billing/subscriptions/overview, read 2026-09-27). So it
  renders only on a failed read, never when the read says no retry is scheduled. Even then it is safe
  only under the cancel setting recommended below, where a plan still past due always has a retry
  left. Under "left past due" a failed read can hide an exhausted plan, and the fallback drops to the
  one-sentence branch.
- The portal allows the card update and nothing else. A cancel inside the portal would be a second
  cancel path that skips our confirmation and the `subscription_canceled` email.

**For Brendan, not a copy decision.** After Stripe's last retry, the plan goes where the Stripe
dashboard's failed-payment setting sends it: canceled, unpaid, or left past due. Whichever he picks
needs its own words, reviewed by compliance. **Cancel** lands on the canceled state and its site line.
It also needs its own email, because `subscription_canceled` covers only the customer's own cancel.
**Unpaid** is a state our record does not have. **Left past due** makes the no-retry branch above
long-lived, and one sentence is too thin for that. Growth recommends cancel: no invoice keeps piling
up on a card that stopped working, which is the surprise this buyer expects from a vendor.

## 6.3 Signed out (`/account`, no session)

[added 2026-10-28, issue #85. Wired in `src/app/_lib/accounts/copy.ts`, rendered by
`src/app/control/account/page.tsx`. Owed compliance review before merge (docs/03, INV-28, "The
signed-out `/account` sign-in link form").]

Heading, unchanged:
> **Not signed in**

Line (replaces "Use the link from your claim email, or claim your site again to get a fresh one."):
> Enter the email you claimed your site with. We'll send you a link to sign in.

Field label: **Your email**. Button: **Send me a sign-in link**.

After every request, whatever the address:
> If that email owns a CustomerReady site, a sign-in link is on its way. It works once and expires
> in {ttl_minutes} minutes.

The second sentence is the wired `magic_link` version 2's works-once sentence, through
`magicLinkWorksOnceLine`, as on the claim page. The line never says whether the address owns a site,
how many, or that the request was throttled. The existing error lines (`errorMessage`) still render
above the form.

## 7. Cancel confirmation

[changed 2026-09-22: the export pair added, because this is the screen where the buyer finds out
whether leaving costs him anything.]

> Canceled, effective {date}. No fee, no notice period. You're welcome to come back any time.

[changed 2026-09-27: the line above is unchanged and shipped (`cancelConfirmation` in
`src/app/_lib/accounts/copy.ts`, rendered at `src/app/control/account/view.tsx:55-58`). The export
sentences under it are no longer the fixed pair. This screen is a tenant surface. The confirmation
renders above the canceled status card, and the card carries the site line and the export sentences
chosen per tenant, exactly as section 6's canceled state. The confirmation itself adds no export
sentence, so the customer reads each one once.]

`{date}` renders today with the server's `toLocaleDateString()`, not the notices' "Sunday, September
27" in America/Detroit. On a server running in UTC, a cancel late in a Detroit evening shows
tomorrow's date. The platform should render it with `noticeDate` (`src/app/_lib/accounts/notices.ts`).
No wording change.

## 7.1 Cancel email (`subscription_canceled`, the customer's own cancel)

[added 2026-09-27: the compliance-approved `subscription_canceled`, version 1 (INV-28 ruling
2026-09-27, item 6). It sends only from the customer's own cancel on the account page, never from a
billing webhook, and it carries the watched reply-to because it tells him to reply. "You're welcome
to come back any time" stays on the screen and out of the email: in a mail whose only job is to
confirm a cancel, it is the one line that reads as a pitch, and it adds no fact.]

Shipped in `src/app/_lib/accounts/notices.ts` `SUBSCRIPTION_CANCELED_NOTICE`. Test-pinned byte for
byte to docs/03, pin `9dc2bd93fc4e7513440d1e46f0357708b147812c0053b298416be14381c93862`. Copy for
reading:

```text
subject = Your CustomerReady plan is canceled
body.1 = Hi,
body.2 = You canceled {business_name}'s {tier_name} plan on {canceled_on}. No fee, no notice period.
body.3 = {ends_line}
body.4 = {site_line}
body.5 = {export_profile}
body.6 = {export_site}
body.7 = To get your export, reply to this email.
body.8 = {test_line}
body.9 = CustomerReady, a product of The North.
ends_line.immediately = Your plan has ended. You won't be charged again.
ends_line.at_period_end = Your plan ends on {plan_ends_on}. You won't be charged after that.
site_line.takedown_scheduled = Your site stays up until {site_off_on}.
site_line.up = Your site is still up. If that changes, we'll email you first.
site_line.offline = Your site is offline now.
test_line.test = This is a test. No real card was ever charged.
```

`{export_profile}` and `{export_site}` follow section 0.1's tenant rule. The operator-sent notices
(`subscription_paused_by_operator`, `subscription_canceled_by_operator`, `site_rebuilt`) are not
funnel copy and are not repeated here; their approved text and pins live only in docs/03.

# 8. Front-house landing page (control host root, `/`)

Written by growth, sprint 2026-09-21-f. Re-cut 2026-09-22-h. Audience: a curious prospect with no
preview link, a claimer poking around before paying, or anyone who lands on the product's own
domain. This page never assumes the visitor has been sent a link. It sells the offer cold and asks
for an email in return for a preview, the only self-serve path that exists (DISCOVER is not
shipped).

The test for the first screen: a Metro Detroit owner who has been burned by a web vendor should read
it and think "this is the opposite of the thing that burned me," before a single feature is named.

## 8.1 Header

[unchanged 2026-09-22.]

Left: wordmark "CustomerReady". Right: single link, **Sign in** (routes to the existing magic-link
entry point, not a password form). No dropdown, no second nav item.

## 8.2 Hero

[changed 2026-09-22: headline leads with ownership, was the bundle; subhead leads with no-sales-call
framed as integrity, was "no twelve-month contract, no sales call." Reason: wedge rank, and the
twelve-month framing invited the banned Hibu claim back in through the side door.]

Headline options, all three written, one recommended.

- **A (recommended): "You own the domain, the site and the Google profile. We do the work."**
- B: "Your domain, in your name, from day one."
- C: "The domain is registered to you, not to us."

[All three retired 2026-09-27 by the gg ruling item 8. Each states a domain, or profile work, as
present on a page whose ladder labels both Coming. The approved, shipped headline is below.]

Send A. It carries both halves of the positioning in one line: ownership first, then one company
doing the whole local presence. B and C are sharper but they only claim the domain, which makes the
bundle a surprise later instead of a promise up front, and C is phrased against an unnamed someone
else, which is the accusation posture we do not use.

Subhead options, two written, one recommended.

- **A (recommended): "No sales call. What this page says is the deal. Month to month, and you can
  leave from your account."**
- B: "Nobody from here will call you. The page is the whole agreement, and the plan is month to
  month."

Send A. It states the integrity claim in four words and then proves it with the thing the buyer can
verify on this very page, which is that the price is printed. B is warmer and one beat slower, and
this buyer reads the first line and decides.

CTA button: **See Yours First** (anchors to `#get-started`). Alternate, if the analytics ever
disagree: "Build Mine Free." The previous "Get My Free Preview" is retired because it sells the
preview as the offer, and the preview is proof of the offer.

Hero panel, "Yours from day one" (`aside.own-card`, shipped by the designer in sprint i without a
line in this spec; this is now its source). Accessible label, title and three rows, term then
description:

**[S7 CHANGED 2026-09-25, approved, compliance 2026-09-25]** Three changes, all the compliance
office's wording. The panel's aria-label was "What you own" and is now "What is yours". The middle
row's term was "Site and content" and is now "Site" (photo rule, item 1: "content" is barred
inside an ownership claim). Its description was "The pages, the writing, the photos." and is now
"The pages and the writing. Every photo you send us stays yours." The title and the other two rows
are unchanged. No alternate is approved.

> aria-label: "What is yours"
>
> **Yours from day one**
>
> Domain: Registered in your name, not ours.
>
> Site: The pages and the writing. Every photo you send us stays yours.
>
> Google profile: Stays yours. We work on it as your manager.

**[CHANGED 2026-09-27, compliance ruling 2026-09-27 (sprint gg), INV-28, item 8: approved, and
shipped in `src/app/control/page.tsx`.]** The priced-surface rule (PS6) bars a page from stating as
present what its own ladder labels Coming. The ladder now labels "your own domain" and the profile
work as Coming, so the hero headline and two panel rows changed to the office's wording:

- Headline, replacing A above: "The site is yours, and so is your Google profile. We build the site
  and host it."
- Domain row: "If we register a domain for you, it goes in your name, not ours." This is
  `DOMAIN_IF_WE_REGISTER`, the checkout's approved sentence, imported and never typed.
- Google profile row: "Stays yours. We never ask to own it." INV-5 makes this true today and
  permanently: we ask for manager access, never ownership.
- Site row: unchanged.

**Panel title and aria-label: APPROVED verbatim, option A, "What we never own"** (`docs/03-compliance.md`,
INV-28, "Status 2026-09-27, the sprint gg copy and wave A reviewed before push", "Growth's two re-cuts
(copy-funnel-spec 8.2 and 8.3), approved verbatim, option A each"). Compliance's reasoning: it is
true of every row as worded, and for stock photos "never own" is exactly INV-29's position. Growth's
coupling binds as written. **Owed in code:** the shipped title "Yours from day one" and aria-label
"What is yours" at `src/app/control/page.tsx:92-93` change to "What we never own", in the same
commit as 8.3's cell one. Until both land, the landing page says the domain is registered to the
buyer and also says the domain is Coming. Compliance ruled that the page is not served outside The
North until then. Options B and C below were not approved and are kept as the record.

Growth's case for the re-cut, as submitted: the ruling left the title to growth, "now that its
Domain row is conditional." "Yours
from day one" says all three rows belong to the buyer the day he pays. The Domain row now says a
domain goes in his name only if we register one, and no domain flow exists. The title claims what
its first row takes back. The shipped title sits at `src/app/control/page.tsx:93`, and the
aria-label "What is yours" at `:92` carries the same defect in the same form.

Options:

- **A (recommended): "What we never own"**, with the aria-label the same.
- B: "What stays yours", with the aria-label the same.
- C: "What is yours". This keeps the approved S7 aria-label and makes the title match it.

Send A. It is the only one of the three that is true of every row as each row is now worded, today
and later:

- We never own the domain: one we register goes in his name, and one he brings we never hold.
- We never own the site or the writing.
- We never own a photo he sends us, because the consent takes a permission, not a title.
- We never own his Google profile, because INV-5 limits us to manager access.

A also says the uncomfortable thing first, in the words this buyer uses about the last vendor who
held his domain, without naming that vendor. B and C are both claims of present ownership placed over
a conditional row. That is the defect we are removing, with softer words on it. C is cheaper to
review, because its words are already approved, but it is the weakest fix.

The approved panel:

> aria-label: "What we never own"
>
> **What we never own**
>
> Domain: If we register a domain for you, it goes in your name, not ours.
>
> Site: The pages and the writing. Every photo you send us stays yours.
>
> Google profile: Stays yours. We never ask to own it.

Coupling: the title rests on the four facts above. If the consent wording ever takes more than a
permission, or INV-5 ever lets us take ownership of a profile, or any domain is ever registered to
The North, the title is withdrawn in the same commit.

Safe-now fallback for headline A while open question #2 is open: "You own the site and everything
on it. We do the work." [Retired, and false under INV-29 once stock renders. Never revive as
written; see the photo rule, item 6.]

## 8.3 Proof strip

[changed 2026-09-22: reordered to wedge rank, price moved from first cell to last, and the "7
business days / full export" cell is deleted. Reason: that cell attached the seven-day number to the
site export, which 0.1 forbids. The number now lives in 8.6 beside its own sentence.]

| Stat | Caption |
|---|---|
| In your name | The domain is registered to you, not to us. |
| No sales call | You never have to talk to anyone. |
| Cancel anytime | No notice period, no penalty. |
| $149/mo | to start. No setup fee. |

Directly under the strip: [DISCLOSURE_GBP], imported from html.ts, never retyped.

**Cell one: APPROVED verbatim, option A, "Yours, not ours" over "The site and the writing are yours.
We never ask to own your Google profile."** (`docs/03-compliance.md`, INV-28, "Status 2026-09-27, the
sprint gg copy and wave A reviewed before push", "Growth's two re-cuts ... approved verbatim, option
A each"). Compliance's reasoning: there is no domain word, and both claims are true today
(`EXPORT_SITE_NO_DOMAIN`'s clause, and INV-5). Growth's coupling binds as written. **Owed in code:**
the shipped cell at `src/app/control/page.tsx:157-160`, "In your name" over "The domain is
registered to you, not to us.", changes in the same commit as 8.2's panel title. The page is not
served outside The North until then. Options B and C below were not approved and are kept as the
record.

Growth's case for the re-cut, as submitted: the shipped cell was "In your name" over "The domain is
registered to you, not to us." Compliance's sprint gg ruling (INV-28, item 8) left it to growth. It states as present a domain
the same page's ladder labels "Coming, not included yet" (PS6), and no customer has a domain
registered to him today. Cell one still carries the wedge's first rank, so the fix keeps it on
ownership and moves it to what is true today.

- **A (recommended):** "Yours, not ours" over "The site and the writing are yours. We never ask to
  own your Google profile."
- B: "Yours, not ours" over "The site and the writing are yours. So is your Google profile."
- C: "We never own it" over "Not your site, not your writing, not your Google profile."

Send A. "Yours, not ours" keeps the old cell's shape and its last two words, and it no longer names
the domain. The caption makes two claims that are true today. The second is a concrete act the buyer
can hold us to later, when we ask for access to his profile and he sees the role we asked for. B
repeats the hero headline nearly word for word one screen down. That is cheaper to review but reads
as filler. C doubles the panel title if the panel takes its option A, and it opens on "never," which
is two negatives in a row on the first screen.

No cell or caption names the domain. The panel's Domain row carries the conditional sentence once on
this page, which is enough. The caption says nothing about photos, so S7 has nothing to check here.

The approved strip:

| Stat | Caption |
|---|---|
| Yours, not ours | The site and the writing are yours. We never ask to own your Google profile. |
| No sales call | You never have to talk to anyone. |
| Cancel anytime | No notice period, no penalty. |
| $149/mo | to start. No setup fee. |

Coupling: the caption's first sentence is `EXPORT_SITE_NO_DOMAIN`'s ownership clause, and its second
rests on INV-5. If either changes, the cell is withdrawn in the same commit. When a buyer's purchase
includes the domain flow (the item 8 switch that returns `EXPORT_SITE` to offer surfaces), cell one
may take a domain claim back, re-cut by growth and reviewed by compliance in that commit.

Safe-now fallback for cell one while open question #2 is open: "You own it | The site and its
content are yours." [Retired, and false under INV-29 once stock renders. Never revive as written;
see the photo rule, item 6.]

## 8.4 Tier ladder

[changed 2026-09-22: no price and no tier moved. One sentence added about what may not appear near
the ladder.]

Reuse the claim page's tier presentation exactly (section 2). Foundation stays on the page as the
anchor, and the three prices are unchanged. [changed 2026-09-27: "Growth stays the highlighted
recommendation" is suspended under the gg ruling, PS5. No tier carries "Our recommendation" while
Growth's ship line is "Everything in Foundation. Nothing more is included yet." (section 2). The
ladder line and the card terms are section 10.3, approved and shipped.] No
competitor price, competitor name, or "compare to" framing appears in or near this ladder, ever.
Routing, settled by the queen: anonymous visitors' "Choose {Tier}" buttons scroll to `#get-started`;
a signed-in-claimer override to /claim/{slug} is a later nicety, not v1. Footer line verbatim from
section 2, then [DISCLOSURE_GBP] again since three prices just rendered.

## 8.5 How it works

[changed 2026-09-22: step 2 now says what the preview is for, and step 3 carries the registrant
line. Reason: the preview is proof, so the page should say what it proves.]

**1. We build it first.** We put together a real site for your business, before anyone talks to you.
**2. You look at the work.** You get a private link. Nothing about it is public, nothing is charged.
You are judging a finished site, not a proposal and not a promise about one.
**3. It's yours when you say so.** Like it, pick a plan, and it's yours. [DOMAIN_IF_WE_REGISTER]
Don't like it, close the tab. Nothing happens either way.

**[CHANGED 2026-09-27, approved, gg ruling item 5; shipped at `src/app/control/page.tsx`.]** Step 3
was "**It goes live when you say so.** Like it, pick a plan, and it goes live under your name on a
domain registered to you." That had two defects. It tied a registration in the buyer's name to going
live, which a buyer who brings his own domain or stays on a subdomain never gets. And under PS1,
"pick a plan, and it goes live" is false while a paid site stays at a private link. "Goes live"
returns to this step, reviewed by compliance, in the commit that makes a paid site public at
purchase.

Retired: the old step 3 above, and its safe-now fallback "goes live under your name." (question #2
was answered 2026-09-23).

Step 2's "Nothing about it is public" is untouched. It describes the preview, and it is true.

## 8.6 Three questions

[changed 2026-09-22: was "Two questions." The twelve-month question is replaced by an ownership
question, and a third question is added carrying the one true thing no incumbent has an incentive to
explain (`docs/research/buyer-side-competition.md` section 4.7). Reason: the old question 2 put the
words "twelve-month contract" on the page, which is the refuted claim wearing a question mark, and
answering a question nobody asked in this market is weaker than answering the one everybody asks.]

**[S7 CHANGED 2026-09-25, approved, compliance 2026-09-25]** The last sentence of the first
answer was "The site, the writing and the photos are yours too." Now "The site and the writing are
yours too, and every photo you send us stays yours."

**[CHANGED 2026-09-27, approved, gg ruling item 5; shipped at `src/app/control/page.tsx`.]** The
answer began "You do. It is registered in your name from the day your site goes live". That tied a
registration to an event every buyer reaches, which the checkout ruling (item 1) found false for a
buyer who brings his own domain or stays on a subdomain. The question is unchanged. The approved
answer:

**Who owns the domain?** [DOMAIN_IF_WE_REGISTER] You can check that at the registrar yourself. If
you bring your own, it stays where it is. We never hold it. The site and the writing are yours too,
and every photo you send us stays yours.

"If you bring your own, it stays where it is. We never hold it." makes the same claim as the
receipt's approved `domain_line.brought`, put as a condition for a buyer who has not bought yet. It is
true under ADR-0013 decision 4.

Retired: "You do. It is registered in your name from the day your site goes live, and you can check
that at the registrar yourself."

**Held, not an option: compliance ruling 2026-09-25.** Growth proposed a further sentence for this
answer (quoted in `docs/03-compliance.md`, INV-29, "Amendment 2026-09-25, S7 reviewed"). It is
held because it states as a guarantee what INV-29 bounds 1 and 3 enforce only by per-pack human
attestation, and its nouns are wider than bound 3's. It does not ship, and it is not a designer's
choice. It may return only as its own commit, reviewed by the compliance office, after S4 and S5
are merged and green.

**What if I cancel?** **[APPROVED, gg ruling item 2, growth's proposal A; shipped at
`src/app/control/page.tsx`, three paragraphs.]**

> Cancel from your account. No fee, no notice period.
>
> [EXPORT_PROFILE]
>
> [OFFER_EXPORT_SITE]

It claims strictly less than the line it replaced, and nothing untrue. The customer's own cancel is
on the account page, with no fee and no notice period. A test asserts "everything on the site as it
stands" absent from `src/`.

Retired: "You keep the domain, the Google Business Profile, and everything on the site as it stands
that day." It was `CANCELED_KEEPS` in offer form, and the S7 condition it rested on was never met
(photo rule, item 4). The sweep does not return until INV-29 P2 and the export flow exist and
compliance reviews it again.

Not approved: growth's proposal B, "If your site is ever going to come down after that, we email
you the date first." Compliance ruled it a promise with no content on a buyer surface. No minimum
lead time exists, so a notice sent a minute before a takedown would satisfy "first", while the buyer
hears weeks. It returns only with a decided lead time, reviewed together with the takedown notice it
needs anyway.

**Will I lose my rankings if I switch to you?** Your Google Business Profile keeps its reviews and
its history when the manager changes, because the profile belongs to your business and not to
whoever works on it. That is Google's rule. A website is different: moving a site can cost you
search position, and anybody who promises you otherwise is guessing. We keep your existing pages and
their addresses where we can, and point the old addresses at the new ones where we cannot. If you
are mid-term with someone else, the cheapest month to switch is usually the month your term ends.

**[Fourth sentence RE-CUT 2026-09-27. APPROVED, option A verbatim, compliance 2026-09-27
(`docs/03-compliance.md`, INV-28, "The landing FAQ rankings answer"). Shipped in
`src/app/control/_components/landing-copy.ts`, pinned in `src/app/control/page.test.ts`. The history
below is kept as the record.]** Compliance
found it in the GG-P1 pass (`docs/03-compliance.md`, INV-28, "Status 2026-09-27, the sprint gg copy
and wave A reviewed before push"). It still ships at `src/app/control/page.tsx:267-269`:

> We keep your existing pages and their addresses where we can, and point the old addresses at the
> new ones where we cannot.

It fails twice.

- **PS6.** Keeping his addresses and redirecting the old ones describes moving the site onto the
  buyer's own domain, and the ladder on the same page labels that Coming.
- **PS1.** It states a capability that does not exist: nothing in the code carries a customer's old
  URLs over or writes a redirect.

Options:

- **A (recommended): replace it with two sentences.** "Today, signing up moves nothing. We don't
  change anything on your current site, and the site we build for you stays at a private link."
- B: delete the sentence and put nothing in its place.

Send A. The buyer's question is whether he loses his rankings by signing up. Today the true answer is
no, and it is the best answer we have: nothing search engines see changes when he pays. His current
site stays where it is, and ours stays at the private link the ladder line already names.

B is true, but it leaves "moving a site can cost you search position" as the last thing he reads
about us. He would take that as what happens when he signs up, and today it is not.

Both sentences in A are true:

- "We don't change anything on your current site": no feature writes to a prospect's or customer's
  site. DISCOVER reads public pages under INV-23 and changes nothing. "Change" is chosen over "touch"
  for that reason, because we do read the site.
- "Stays at a private link": this is the ladder line's claim (section 10.3).

A says no date and no "yet", and it does not describe the move.

A's full answer, with no other word moved:

> Your Google Business Profile keeps its reviews and its history when the manager changes, because
> the profile belongs to your business and not to whoever works on it. That is Google's rule.
>
> A website is different: moving a site can cost you search position, and anybody who promises you
> otherwise is guessing. Today, signing up moves nothing. We don't change anything on your current
> site, and the site we build for you stays at a private link. If you are mid-term with someone else,
> the cheapest month to switch is usually the month your term ends.

Coupling: A comes off in the commit that makes a paid site public, the same commit as the ladder
line. The retired sentence may return then, only if carrying old addresses and writing redirects are
built. It is reviewed by compliance in that commit.

The first paragraph is unchanged. "When the manager changes" states Google's rule about a profile.
It does not claim we manage one, so PS6 does not reach it.

No competitor is named, per north-voice. The third answer states no ranking outcome, promises no
lift, and deliberately includes the part that argues against switching today, which is the part that
makes the first two answers believable.

Safe-now fallback for answer one while open question #2 is open: cut the first two sentences and run
"The site, the writing and the photos are yours, and we export them when you ask." [Retired, and
false under INV-29 once stock renders. Never revive as written; see the photo rule, item 6.]

## 8.7 The single call to action (`id="get-started"`)

[changed 2026-09-22: small print leads with no-call instead of no-card, and the post-submit register
is now signed off rather than pending. Reason: the open thread from sprint f, and the integrity
wedge.]

Heading: **Want to see yours?**
Body: "We'll build your site and send you the link. Free to look."
Instruction: "Tell us your business name and where to send it."
Fields: Business name (placeholder "e.g. Vandenberg Roofing"), Email address, City (optional,
marked optional in the label).
Button: **Build My Site**
Small print: "Nobody will call you. No card, no contract. We only use this to send you the link."
Second line: "Already claimed your site? [Sign in]"

Post-submit register (`?sent=1`), growth sign-off, replaces "Got it. Watch your inbox.":

> Got it. We'll send the link when your site is built. Nobody will call you.

## 8.8 Footer

[unchanged 2026-09-22.]

One line: "CustomerReady, a product of The North." Nothing else.

# 9. Owner photo upload (`/u/<token>`, control host)

Written by growth, sprint 2026-09-25-r, for ADR-0019 slice A (decisions 1, 2 and 4).

**[APPROVED, all but one line. Recorded 2026-09-27 from the gg ruling item 6, which lists every
ruling that approved section 9.]** Each subsection carries its own marker and citation. The one line
still held is the hand-sent text message in 9.7, under INV-7. Implemented in
`src/app/_lib/photos/copy.ts`, which compliance found matches this section word for word. The consent
wording in 9.2 is the text a `site_photos` grant records as evidence, so once a real owner has agreed
to it, it is a one-way door (ADR-0019, Consequences): narrower is free, broader needs a new grant. No
real owner gets a link until U2 and U7 are met (`REAL_OWNER_LINK_CONDITIONS`, both false today).
That is a ship condition on the links, not on these words.

Audience: an owner who has already claimed his site (ADR-0019 decision 1 mints links for claimed
tenants only, so this is never a cold message). He opens the link on his phone, often standing next
to a truck, and has been burned by a vendor that kept his content when he left. The first thing he
wants to know is whether we are taking his photos. The first thing the page tells him is that we
are not.

Rules for section 9, enforced in review:

1. **The consent's first sentence is the S7 line, word for word: "Every photo you send us stays
   yours."** One phrase across the funnel and the consent, so a reviewer checks one string. The
   photo rule, item 5, couples every S7 line to this wording: if review widens it (an assignment,
   an exclusive licence, a right to keep a photo after the owner asks for it down), the S7 lines are
   withdrawn in the same commit.
2. **"Nowhere else" binds us, not only the product.** No owner photo appears in CustomerReady's own
   marketing, in outbound, in a sample on the landing page, on a Google Business Profile (that is
   INV-1's separate `media` class), or embedded in an email. The "your photos are up" email links to
   the site. It never carries the photo.
3. **The page never uses the word "stock"** (photo rule, item 2) and never says a time the
   owner will spend until the slice C timed walkthrough measures it. The draft page's "about two
   minutes" is retired for that reason. The ADR's two minutes is a design target, and a number we
   have not measured is a promise we have not kept.
4. **The takedown promise needs a channel before it ships.** "Ask, and we take any photo down" is
   true only if asking reaches a person. Until the account page gets a withdraw control (slice C),
   the channel is a reply to the email the link arrived in. That email's reply-to must be a watched
   inbox before any real owner gets a link. This is a ship condition, not a copy note.
5. The expired-link page is the same page for a dead link, a revoked link and a link that never
   existed. It names no business and no reason specific to one link, so a forwarded or guessed link
   learns nothing (ADR-0019 decision 1, ADR-0008's plain-words 404).

## 9.1 Screen 1: title and explainer

**[APPROVED as drafted, gg ruling item 6.]**

> Browser tab: Photos for {business_name}
>
> Kicker: **{business_name}**
>
> Title: **{required_count} photos for your site**
>
> Explainer: CustomerReady sent you this link so the empty photo frames on your site can show your
> real work. No account or password needed.

`{required_count}` is the pack's required slot count (six for `trades_replacement`, three for
`trades_emergency`, and so on, from `slotsFor`). Alternate title, if a pack's count ever reads as a
chore: **Photos for your site**. Send the count. It is exact, it is small, and a number tells this
reader how long he is in for without us guessing at minutes.

"The empty photo frames" points at what he already saw: the owner-slot plates on his preview say
"These frames are waiting on your photos." The explainer answers who sent the link (CustomerReady) and
why (those frames), in one line. It does not name Brendan, because slice C moves minting to the
owner's own account page and the line would go false.

## 9.2 Screen 1: the consent moment

**[APPROVED, INV-1 and INV-14; see the version note below. This is the `site_photos` grant's
evidence text. Recorded verbatim as rendered, with `{business_name}` filled, plus a wording
version.]**

**(wording version 2, approved by compliance 2026-09-27, and applied)** The consent text below is
approved verbatim as `site_photos` wording version 2 (`docs/03-compliance.md`, INV-14, "Ruling
2026-09-27, the owner photo consent, wording version 2"). It is live in code:
`PHOTO_CONSENT_WORDING_VERSION = 2` in `src/app/_lib/photos/copy.ts`. Version 1, approved
2026-09-25, used the product's pre-rename name where version 2 says "CustomerReady." No other word
differs. Version 1 is retired for new grants, and its block in docs/03 stays as the record.

> **Before you send anything**
>
> Every photo you send us stays yours. Tapping Agree gives CustomerReady permission to keep copies,
> sized and cropped to fit, and show them on {business_name}'s website and its private preview.
> Nowhere else. Ask, and we take any photo down.
>
> Only send photos you took or have the right to share. A photo a customer or a photographer took
> is theirs, even when it shows your work, so ask them first. Anyone you can recognize in a photo
> has to be OK with being on your site. Tapping Agree tells us both are true.
>
> Button: **Agree and add photos**
>
> Small line under the button: "No photo leaves your phone until you pick it."

93 words, two paragraphs, about 25 seconds read aloud. Why each piece is there:

- **Ownership first.** It answers the question he opened the link with. The uncomfortable thing
  from our side, that we keep copies, is the second sentence, not the fine print.
- **The permission names what we do and where.** Keep copies (storage), sized and cropped to fit
  (the re-encode, the variants, the cover crop in ADR-0019 decision 7), show them on the website
  and its private preview. "Nowhere else" closes the list. No "license," no "perpetual," no
  "exclusive," no "royalty-free," no "irrevocable." Nothing here reads as a transfer.
- **Takedown in four words.** "Ask, and we take any photo down." No time window, because the flow
  is not built or measured (the same rule as `EXPORT_SITE`).
- **INV-14's reason, said plainly.** "A photo a customer or a photographer took is theirs, even when
  it shows your work." That is the copyright point in the words an owner uses, aimed at the two
  places a contractor's job photos actually come from when they are not his. "Ask them first" is
  the fix, and it is true: permission is what makes a photo his to share. The line deliberately
  says nothing about photos a crew member took. Whether those are the business's to share is the
  counsel question ADR-0019 names, and the copy should not answer it either way.
- **Recognizable people.** Kept from ADR-0019's draft. A crew member's face or a customer standing
  in a driveway is the case review cannot reliably catch.
- **"Tapping Agree tells us both are true"** makes the two confirmations part of the express tap,
  not a paragraph of advice he could say he never agreed to.

Moved out of the consent, on purpose, to keep it short enough to be read: "We remove location data"
goes to the upload screen's small print (9.3), and "we look at every photo before it goes up" goes
to the done state (9.5) and the link email (9.7). Both are true by design and neither is part of
the permission. Compliance may move either back in.

Reopening a live link after the grant exists skips this screen and shows 9.3 with "Welcome back.
What you already sent is marked below." If the wording version has changed since that grant was
recorded, this screen shows again and a new grant is written.

## 9.3 Screen 2: the photo ask

**[APPROVED as drafted, gg ruling item 6, the six pack lines included. `medical_dental`'s "No
patients in any photo." stays under INV-12. The location small print was approved earlier: INV-14,
ruling 2026-09-25, "Growth's two moves are accepted".]**

> **What helps most**
>
> Photos only you have: {pack_line} Straight from your camera roll is fine.
>
> Start with the {required_count} marked required. The rest are optional.

`{pack_line}`, one per pack. These are the owner slots' subjects, which are exactly what the stock
bars forbid: the business's own people, work, trucks and premises.

| Pack | `{pack_line}` |
|---|---|
| `trades_replacement` | Jobs you finished, your crew at work, your truck, and you. |
| `trades_emergency` | Your truck with the name on it, your crew mid-job, and you. |
| `auto_marine` | Your bays, your techs, the front of the shop, and you. |
| `showroom_retail` | The showroom floor, the front door, and you. |
| `professional_b2b` | The people clients meet, and the room where you meet them. |
| `medical_dental` | The doctor, the team, and the rooms patients see. No patients in any photo. |

The `medical_dental` line's last sentence is INV-12's: a patient in frame is a disclosure. The slot
coaching already says it for reception; this says it once for the whole page.

Each row below uses the existing ask and coaching line from `src/lib/photos/slots.ts` unchanged,
with "optional" on the rows that are. Row controls:

> Button on an empty row: **Choose photo**
> Button on a row with one or two photos: **Add another**
> Button on the no-JavaScript fallback, one per row: **Send this photo**

Small print, under the list:

> We remove the location data from every photo before we keep it.

Retired from the current `page.tsx`: "Straight from your camera roll. They go on your site and
nowhere else, and you can swap any of them later." Swapping is not built (withdrawal is slice C),
and "nowhere else" now lives in the consent where it binds. Also retired: "Send only photos you took
or have permission to use," which the consent replaces, and the single "Send these photos" form.

## 9.4 Progress and error lines

**[APPROVED with one change, gg ruling item 6: the "Business full" line, below. Shipped in
`src/app/_lib/photos/copy.ts`.]**

Progress, per row, announced in a polite live region:

| State | Line |
|---|---|
| Sending | Sending, {percent}% |
| First failure, automatic retry | Signal dropped. Trying again. |
| Failed after the retry | That one didn't send. Button: **Try again** |
| Sent, room for more | Sent. |
| Sent, row full (3) | Sent. That's the most for this one. |

Overall, sticky at the top of the list:

> {filled} of {required_count} required photos sent.

When every required row is filled:

> All {required_count} sent. Add more if you like, or tap I'm done.

Refusals. The platform-engineer maps its boundary codes (ADR-0019 decision 3) to these lines; the
left column names the case, not a code.

| Case | Line |
|---|---|
| Not JPEG, PNG or WebP (SVG, GIF, TIFF, PDF, HEIC, anything else) | That file isn't a photo we can use. Pick one from your camera roll. |
| Body over 4 MB (no-JavaScript path) | That photo is too big to send from this page. Try a different one. |
| Short edge under 720 px | That photo is too small to look sharp on your site. Try the original from your camera roll. Photos saved from a text or a website are usually shrunk. |
| Over 40 megapixels | That image is too large for us to use. Try a regular photo from your phone. |
| Slot full (3) | That spot already has 3 photos, the most it takes. |
| Link full (24) | That's 24 photos, the most one link takes. Tap I'm done, and ask us for a new link if you have more. |
| Business full (60 waiting or live) | We already have {n} photos for your site, the most we hold. Tell us which ones to remove and we'll make room. |
| Same photo sent twice | You already sent this one. It's in. |
| Our side failed | Something went wrong on our end. Try again in a minute. |

"Business full", changed by the gg ruling item 6. The old line was "Your site already has 60 photos,
the most we hold. Tell us which ones to take down and we'll make room." The count includes photos
still waiting for review, so "your site already has" was false while any photo waited, and "take
down" does not fit a photo that was never up. `{n}` is `LIVE_OWNER_PHOTOS_PER_TENANT`, never typed.

Two platform lines outside this table were approved as shipped in the same item:

- `no_file`: "Pick a photo first, then tap Send this photo."
- The unavailable page: "Photo uploads are not switched on yet." and "Nothing was sent. Try this
  link again later."

No refusal line blames the owner or uses a technical word he has to look up. The HEIC case gets
the same line as any other type on purpose: with JavaScript the browser converts it before upload,
so the owner only sees this on the fallback path, and a format name there would not help him.

## 9.5 The I'm done tap and the done state

**[APPROVED as drafted, gg ruling item 6. The review sentence and "We'll email you when they're up"
were approved earlier: INV-14, ruling 2026-09-25, and the slice B condition. "Reply to the email this
link came in" and "ask us for a new link" rest on U2 and U7, which already gate every real owner
link.]**

The button, sticky at the bottom: **I'm done**. Under it: "This closes the link."

If a required row is still empty when he taps it:

> {filled} of {required_count} sent. The frames without a photo stay as they are until you send
> one. Finish anyway?
>
> Buttons: **Finish anyway** / **Keep going**

Done state:

> **That's it.**
>
> We look at every photo before it goes on your site, and we may not use all of them. We'll email
> you when they're up.
>
> Want a photo taken down, now or later? Reply to the email this link came in, and it comes down.
>
> This link is closed now. If you find more photos, ask us for a new link.

"We may not use all of them" is said first because it is the part he would otherwise find out by
looking: review rejects some, and approved extras beyond the pack's positions wait unrendered
(ADR-0019 decisions 6 and 7).

**Ship condition:** "We'll email you when they're up" is the slice B "your photos are up" email. If
slice A reaches a real owner before that email exists, cut the sentence. Do not soften it into
something vaguer.

## 9.6 The expired-link state (404)

**[APPROVED with one changed line, INV-14, ruling 2026-09-25, "One line changes, in 9.6"; shipped as
changed. Recorded in the gg ruling item 6.]** The changed line is already in the text below.
"Anything you already sent is still with us, and still yours." became "Closing a link doesn't
delete anything you already sent, and it's all still yours." The retired line promised we would
keep his photos indefinitely. Takedown on request, and ADR-0019's sweep of rejected photos, make
that false.

> Browser tab: Link not working
>
> **This link doesn't work anymore.**
>
> Photo links only work for a while, {link_days} days at most, and they close once you tap I'm
> done. Closing a link doesn't delete anything you already sent, and it's all still yours.
>
> For a new link, reply to the email this one came in. If you typed it in, check it against the
> email.

`{link_days}` comes from the expiry constant (14 in ADR-0019), never typed. No business name, no
count of photos sent, no reason specific to this link (rule 5 above). "Still yours" is the S7 claim
restated for a reader who may be worried the dead link lost his photos. It claims nothing the
consent does not already give.

## 9.7 The message that carries the link

**[The recommended variant is APPROVED: INV-14, ruling 2026-09-25, condition U7, restated under B5
("The link email is already approved (9.7)"), and recorded in the gg ruling item 6. The alternate is
not sent. The hand-sent text at the end stays HELD under INV-7 and is not ruled.]**

This is transactional mail to the account's own address through the transactional provider
(ADR-0019 decision 1, INV-8). The recipient has claimed his site, so it is not cold and is not
governed by the "Out of scope" note below. It is a utility message. Like section 3, it does not
sell.

Subject: **Photos for your site**

Recommended, 31 words:

> Hi, here's the link to send photos for {business_name}'s site from your phone:
>
> {link}
>
> Every photo you send us stays yours, and nothing goes up until I've looked at it.
>
> Brendan
>
> CustomerReady, a product of The North.

Alternate, 24 words:

> Hi, this link fills the empty photo frames on {business_name}'s site. Open it on your phone and
> pick from your camera roll:
>
> {link}
>
> Brendan
>
> CustomerReady, a product of The North.

Send the first. The question he has before he taps is what happens to his photos, and the first
answers it in the S7 words before he reaches the consent screen, so the email and the page say the
same thing. The alternate is plainer and says nothing about ownership, which leaves the consent
screen to do all the reassuring. "I've looked at it" is true in Phase 1, where Brendan is the
operator who approves by CLI. When anyone else reviews, it becomes "we've." The link sits on its own
line so a thumb can hit it. The footer line is outside the word count, as in section 3.

**Held, INV-7.** The same words as a text from Brendan's own phone ("Brendan from CustomerReady here.
Here's the link to send photos for {business_name}'s site from your phone: {link} Every photo you
send us stays yours.") are drafted and not approved. ADR-0019 decision 1 puts a hand-sent text
outside the product and requires a compliance ruling under INV-7 before the first one.

# 10. Tier card summaries (`TIER_SUMMARIES`)

Written by growth, sprint 2026-09-27-gg, after the section 0 to 9 reconciliation.

**[APPROVED, gg ruling item 7, with changes to the ladder line, Foundation and Command. The approved
text is below. Shipped in `src/app/_lib/billing/copy.ts` (`LADDER_LINE`, `TIER_SUMMARIES`,
`tierSummary`, `mayRecommend`) and rendered by `src/app/control/_components/tier-ladder.tsx`.
Compliance reviewed it before push, PASS WITH CONDITIONS ("Status 2026-09-27, the sprint gg copy and
wave A reviewed before push"). Prices, and whether Growth and Command can be bought, remain
Brendan's (10.4).]**

The terms on each tier card, under the price. The ladder renders on the claim page (section 2), the
landing page (8.4), the account page's plan picker and, by PS7, the checkout summary (section 4), so
this is a priced surface four times over. Until 2026-09-27 the lines were a placeholder in
`TIER_SUMMARIES`, marked "Replace at growth's close pass", condensed from
`docs/00-business-case.md` 4.3:

- Foundation: "5 pages, hosted, SSL, custom domain. Google Business Profile setup and one post a
  week."
- Growth: "8 pages plus 2 new service pages a quarter. Photo program, drafted review replies, 60+
  directories synced."
- Command: "Unlimited pages and landing pages, geo-grid rank tracking, weekly articles, up to 5
  locations."

**All three are retired, and a test asserts them absent from `src/` (gg ruling item 7).** Almost
every clause sells something that does not ship. Profile setup,
weekly posts and drafted review replies are Phase 3, which is blocked on the Google Business Profile
API application, still not submitted. No listings sync is built and no provider has been chosen. No
rank tracking, articles, new service pages or landing pages exist. The generator builds one
location, so "up to 5 locations" is Phase 4. No custom domain can be connected or bought, because
ADR-0013's flow is unbuilt and no registrar is selected. "5 pages" and "8 pages" are not tier
settings: page count comes from the pack and the services the owner confirms, the same for every
tier. "Unlimited" is a superlative with nothing behind it.

## 10.1 The rule for these lines: the priced-surface rule, PS1 to PS7

Growth drafted rules 1 to 5 in this section. The gg ruling item 7 accepted them as PS1 to PS3,
added PS4 to PS7, and made the rule bind every surface that shows a price or leads to a charge: the
ladder wherever it renders, the claim page, the landing page, the preview owner block, the checkout
and the account plan picker, plus the receipt. The rule as ruled, in growth's words where they were
kept:

- **PS1, only what ships at purchase.** A priced surface states as included only what a buyer of
  that tier has on the day he pays, from code live in production that day. The test is the buyer's:
  if he paid now, would he have it now.
- **PS2, later features are labeled, never implied.** Anything planned is left out, or named in a
  separate element beginning "Coming, not included yet:". It is visibly secondary to the ship line
  and never merged into it (`COMING_PREFIX`).
- **PS3, a Coming line names features and nothing else.** No number, quantity, cadence, date or
  "soon". No "60+", no "within 24 hours", no "weekly": those figures came from the business case
  before anything was built or measured, and on a price card a figure is a promise we have never
  kept once. This is the export rule from section 0.1, applied to features. A Coming line names only
  a feature on `docs/04-roadmap.md` whose path compliance has ruled or can rule. It comes off in the
  commit that drops the feature or turns its blocker into a refusal. A refused Google Business Profile
  API application removes every Google item from every card.
- **PS4, a higher price names what it adds.** A tier whose ship line adds nothing to a cheaper
  tier's says so, verbatim: "Everything in Foundation. Nothing more is included yet."
  (`NOTHING_MORE_YET`).
- **PS5, no recommendation on nothing.** "Our recommendation", or any mark singling out a tier, never
  sits on a tier whose ship line is PS4's (`mayRecommend`; today no tier).
- **PS6, the page never contradicts its own card.** No line on a priced surface states as present
  what a card or the ladder line on that surface labels Coming. This is what re-cut the domain and
  profile lines in sections 1, 2, 8.2, 8.3, 8.5 and 8.6.
- **PS7, the checkout repeats the terms.** The checkout's order summary carries the chosen tier's
  ship line and Coming line, and the ladder line, before any billing information is taken
  (section 4).

Two of growth's drafting rules stand beside these:

- No word on a card implies a Google partnership, and none promises a ranking.
- "Review recovery" never reaches a customer surface under that name (binding, gg ruling item 7).

## 10.2 What ships at purchase today, for every tier

Read from the code and STATE on 2026-09-27. Every tier gets exactly the same thing:

- A site generated from the business's industry pack, from facts the owner confirmed (ADR-0003).
- Hosting by us. **But until the product domain and a customer domain exist, a paid site stays at a
  private share link, noindex, and 404 without the token** (ADR-0008; STATE: "sites stay noindex
  behind tokens until domains exist"). No member of the public can find it.
- Owner photo upload, from the phone. It is not tier-gated. A real owner cannot get a link until U2
  and U7 are met (`REAL_OWNER_LINK_CONDITIONS` in `src/app/_lib/photos/copy.ts`, both false today),
  and the operator mints each link by hand. The owner cannot yet ask for one from his account.
- Export on request (`OFFER_EXPORT_SITE` on offer surfaces), a manual act with no flow. It already
  renders near the ladder, so the cards do not repeat it.
- Month to month, no setup fee, cancel from the account. This is the ladder footer, not repeated.

## 10.3 The cards

**Ladder line. [APPROVED with a change, as two elements, gg ruling item 7; shipped as
`LADDER_LINE`.]** It renders once, above the three cards, and on the checkout (PS7). It comes off in
the commit that makes a paid site public, which re-rules the domain lines with it.

> Every plan, today: your site stays at a private link. Only people with the link can see it.
>
> Coming, not included yet: your own domain, and your site public on it.

The change: growth's "that only you can share" was not true, because anyone with the link can
forward it, and we hold it. The replacement is `PRIVATE_LINK_ONLY`, the second sentence of the
account page's approved panel line (section 6), so the two surfaces agree.

**Foundation, $149/mo. [APPROVED with a change, gg ruling item 7.]**

> A site written for your business from the facts you confirm. We host it. We send you a link so you
> can add photos from your phone.
>
> Coming, not included yet: your Google Business Profile kept current and posted to, review
> requests to your customers, and a report of your calls and clicks.

The change: growth's "your own photos" went. The consent takes photos the owner has the right to
share, not only photos he owns, and S7 keeps ownership words out of photo lines except its one
phrase. The Coming line was approved as drafted. Review requests, when built, are INV-4's: identical
wording to every customer, no pre-screen, no incentive, and no SMS before INV-7.

Condition, binding (L10-gg2): the photo sentence (`FOUNDATION_PHOTO_SENTENCE`) is true to a paying
owner only once U2 and U7 are met. If billing goes live first, it is cut, not softened. `tierSummary`
cuts it mechanically when billing is live and the conditions are unmet.

Internal note, not rendered: from business case 4.3, Foundation later adds profile setup and upkeep
with posts (Phase 3, blocked on the API application), review request emails and monitoring (Phase 3;
INV-4: identical wording to every customer, no gating), a monthly site refresh (run loop, not
built), the monthly calls-and-clicks report (Phase 3; needs the profile performance data), and the
custom domain (ADR-0013 flow, not built).

**Growth, $299/mo. [APPROVED as drafted, gg ruling item 7.]** No "Our recommendation" label (PS5).

> Everything in Foundation. Nothing more is included yet.
>
> Coming, not included yet: new service pages, drafted replies to your Google reviews, your
> business listed the same way on other directories, and articles for your site.

Internal note: Growth later adds new service pages each quarter, drafted review replies (Phase 3),
listings sync (not started, no provider), a monthly article, AI search visibility tracking, a second
location (Phase 4) and a dashboard. Two business-case items are left out on purpose. The "photo
program" no longer tells Growth apart from Foundation, since owner upload serves every tier. "Q&A
seeding" should be checked against Google's current Business Profile features before any surface
names it; growth has not verified that the feature still exists.

**Command, $549/mo. [APPROVED with a change, gg ruling item 7.]**

> Everything in Foundation. Nothing more is included yet.
>
> Coming, not included yet: sites for more than one location, and more articles.

The change: "a report of where you show up in map searches around town" was struck under PS3. No
data source for it is ruled, and the obvious ones are barred or unread:

- Scraping Google search or Maps results is barred by the Google terms INV-6 rests on.
- Places is an identity resolver only (INV-21).
- A grid vendor's data derives from Google, under terms nobody has read.

It returns when compliance rules a source.

Internal note: Command later adds more pages and landing pages for ads, geo-grid rank tracking,
review recovery, duplicate listing suppression, weekly articles and seasonal campaigns, AI search
optimization, up to 5 locations (Phase 4) and a quarterly memo. "Review recovery" never appears on
a customer surface under that name. To this buyer it reads as getting bad reviews removed, which is
the thing INV-4 forbids. The business case's own definition is narrower: drafted owner replies,
plus flagging policy-violating reviews for the owner to report. When it ships, it is described that
way.

Why "Nothing more is included yet" is said out loud: the alternative is a card with only a "Coming"
line, and a buyer would read that as what he is paying for. Saying the uncomfortable thing first is
the house voice, and it is the only version of this card that stays true.

## 10.4 For Brendan, not a copy decision: the prices against what ships

Growth's rule is that a priced page states only what ships. Once the cards obey it, the ladder
shows three prices for one product. None of these can be fixed with wording.

**What compliance ruled on this section (gg ruling item 9).** Prices, and whether Growth and Command
can be bought, are Brendan's. Four points touch compliance:

- (a) PS5: "Our recommendation" comes off Growth before L10. Done in code.
- (b) PS4 and PS7: any tier left purchasable at a higher price for nothing more carries the PS4 line
  on its card and on the checkout. With (a) and (b), three prices for one product is a pricing
  decision and not a deception.
- (c) Billing going live before a paid site is public is not barred. The condition is that the
  ladder line and the account panel line render, and that nothing on a priced surface says the site
  goes live or public at purchase. Growth's view below, that it is a poor deal, is a business case
  and is Brendan's to weigh.
- (d) Foundation's price: nothing to rule.

1. **No tier is justified while a paid site stays private.** This buyer measures marketing in phone
   calls. A noindex site at a share link earns none. At $149 to $549 a month, he pays for a site
   nobody can find. The ladder-level line keeps us honest. It does not make the purchase worth
   making. Recommendation: billing does not go live until a paid site is public on a domain.
2. **Growth at $299 charges $150 a month more than Foundation for nothing that ships.** It carried
   "Our recommendation" until PS5 took the label off. Recommending the tier with the most unbuilt
   scope is the rep-promise pattern the whole funnel sells against. Recommendation: until at least
   one Growth feature ships, Growth is shown and not purchasable ("Not open yet," no Choose button). `docs/research/competitive-pricing.md` 2.4 recommends
   selling Growth in outbound. That conclusion assumed Growth's scope ships, and today it does not.
3. **Command at $549 charges $400 a month more for nothing that ships,** and its headline scope,
   up to 5 locations, is Phase 4. The same recommendation as Growth.
4. **Foundation at $149 is hard to justify even once the site is public,** until Phase 3 ships.
   Until then Foundation is a site with no Google work. The site-only products in the research sell
   for $17 to $99 a month (Wix, GoDaddy, Durable, B12; competitive-pricing 1.3). The business case
   says Foundation is sold on "scope, terms, and ownership." Terms and ownership are real today.
   Scope is not. The options are Brendan's: a site-only price until Phase 3, charging nothing until
   Phase 3, or holding $149 and stating plainly what it buys. Growth does not recommend holding
   $149 with the "Coming" line doing the selling.

## 10.5 Other priced lines the rule reached: resolved

Growth flagged three shipped lines that described Google Business Profile work as present on a
priced page:

- the landing hero headline, "You own the domain, the site and the Google profile. We do the work.";
- the panel's profile row, "Stays yours. We work on it as your manager.";
- the claim pitch's "we work on it as your manager".

The gg ruling item 8 found that PS6 reaches all three, and their domain halves too. It approved
replacements, and all of them shipped: the hero headline and panel rows in 8.2, the claim pitch in
section 2, and the owner block in section 1. Compliance also left two lines to growth, the panel
title (8.2) and proof strip cell one (8.3). Its GG-P1 condition added three more, recorded in 8.2,
section 6 and section 0, and found one more, recorded in 8.6.

# 11. Stock photo taken off a site (`stock_photo_removed`, INV-29 P3)

**[DRAFT, PENDING COMPLIANCE. Written by growth, sprint 2026-09-28-jj. Nothing here is approved,
pinned or wired.]** The integrations-engineer builds the template in wave B from the text compliance
approves, never from this draft. Once approved, the pinned block and its pin live in docs/03 and the
copy here is for reading, as with `site_rebuilt` (section 7.1 note).

INV-29 P3 owes each affected customer "a transactional email saying which photo came down and why"
when a stock photo is withdrawn from sites that use it. W2 (docs/03, INV-28) restates it: a
withdrawal that takes a placed photo off a live site owes the customer notice and a re-dress. This
is that notice.

**Who gets it.** The account address of a claimed tenant whose served site carried the withdrawn
photo, sent once, after that tenant's re-dress promotes. An unclaimed prospect gets nothing, because
there is no customer (INV-10), the same line G1 draws. It is transactional (INV-8): it goes to a
person with an account, about his own site, and it carries nothing promotional. Reply-To is
`NORTHLIGHT_REPLY_TO`, because the body tells him to reply. From-name exactly `CustomerReady`. Plain
text, footer `EMAIL_FOOTER`, no personal sign-off. The template name is a proposal; adding it to the
closed union needs an INV-8 amendment, as `site_rebuilt` did.

**Sends only on the re-dress's `promoted` outcome for that tenant.** Never on a refusal, a QA failure,
a byte-equal version or an unclaimed tenant. Every sentence describes the site as it is at send time.

## 11.1 The draft block

In the pinnable shape of docs/03 ("How the approved text is pinned"): `key = value`, `body.N` in
order joined by one blank line, a `body.N` that is a single `{slot}` filled by exactly one branch.

```text
subject = We took a photo off your website
body.1 = Hi,
body.2 = We took a photo off {business_name}'s website on {withdrawn_on}.
body.3 = {position_line}
body.4 = It was a stock photo we added, not one you sent us.
body.5 = {reason_line}
body.6 = {outcome_line}
body.7 = Your site:
body.8 = {site_url}
body.9 = Your plan and your bill did not change. You don't need to do anything.
body.10 = If you have a question, reply to this email.
body.11 = CustomerReady, a product of The North.
position_line.home_after_faq = It was the wide photo near the bottom of your home page.
reason_line.broke_photo_rules = We looked at it again, and it broke one of our rules for photos on customer sites.
reason_line.rights_request = We got a request about the rights to it, so we took it down.
reason_line.source_removed = The photo library we got it from took it down, so we did too.
outcome_line.removed = We did not put another photo in its place.
outcome_line.replaced = We put a different stock photo in its place.
```

About 85 words with the longest branches, footer excluded. About grade 3 by a hand Flesch-Kincaid
count, under every notice in `docs/copy/transactional-notices.md` (grade 4 to 8). Not measured by
the gate; the notices are not pack copy.

## 11.2 The two variants P3 needs

**`removed`, the one to ship.** `outcome_line.removed`. The re-dress drops the photo and puts nothing
in its place. This already leaves no gap: docs/05 section 12's skip rule makes a band with no photo
render nothing, and the page is byte for byte what it would be without stock (test-pinned). So "no
gap on a live site" is met without a swap.

**`replaced`, drafted because the brief asked, and HELD.** `outcome_line.replaced`. INV-29 bound 8
says adding or swapping stock on a published site "is a change to a live customer site made by us",
that the path "is not built in v1", and that when designed it records the customer's agreement as a
consent class with an `action_log` row, reviewed by compliance. ADR-0020 decision 3 says the same in
build terms: "a re-dress carries stock forward or removes it, never adds or swaps." A takedown
removes something we put there; a swap puts something new on his site without asking. This branch
is sendable only if compliance rules that a P3 re-dress may swap without bound 8's consent class, or
once that class is built. Growth recommends `removed` only.

## 11.3 Payload versus fixed copy

Fixed copy, reviewed here and pinned in docs/03: the subject, every `body.N` line and every branch
line above. No sentence is typed by an operator, a caller or a model.

The payload carries identifiers and system facts only, the way the operator notices carry a reason
code rather than a reason:

| Field | What it is | Source |
|---|---|---|
| `tenantSlug` | identifier | the tenant row |
| `stockPhotoId` | identifier, never rendered | the withdrawn `stock_photos` row |
| `positionId` | identifier, selects `position_line` | the placed image's `positionId` (`STOCK_POSITIONS`) |
| `reason` | closed code, selects `reason_line` | recorded with the withdraw (see gap below) |
| `outcome` | `removed` or `replaced`, selects `outcome_line` | the re-dress result for this tenant |
| `withdrawnAt` | date, fills `{withdrawn_on}` | the library row's `withdrawnAt` |
| `businessName` | system fact, fills `{business_name}` | confirmed `business_facts` |
| `siteUrl` | link, fills `{site_url}` | the served home URL, must pass `isSiteLinkOnly` |

The provider receives the composed `subject` and `text` beside these, as `SiteRebuiltEmailData`
does, so the provider tree holds no customer-facing sentence.

**Nothing from the photo record reaches the email.** No image, no alt text, no photographer, no
Pexels URL, no provider id, no media path. The alt text was considered for "which photo" and
refused: it is written as alt, not as a sentence, and it is not fixed copy reviewed here. The
position line identifies the photo, because a site carries at most one band today.

**How each branch is chosen, and when the composer throws (nothing sends):**

- `position_line`: every id in today's `STOCK_POSITIONS` (`te-home-faq`, `tr-home-faq`,
  `am-home-faq`, `pb-home-faq`, `md-home-faq`) sits on page `/` after `faq`, and maps to
  `home_after_faq`. Any position with no branch throws, so a new position can never send an
  unreviewed location. More than one withdrawn photo for one tenant in one send throws until a
  plural version is reviewed.
- `reason_line`: from a closed code. **Gap, for the platform-engineer:** `withdrawStockPhotos`
  records `withdrawnBy` and `withdrawnAt` only, so "why" is not a system fact today. The withdraw
  (CLI and console) needs a required reason from exactly `broke_photo_rules`, `rights_request`,
  `source_removed`, refused when missing or outside the list, with no free-text field anywhere, per
  the 2026-09-27 closed-reasons ruling. Compliance may cut or add codes; each code is one line here.
- `outcome_line`: `removed` when the promoted version has no stock at that position; `replaced` only
  when it places a different approved library row there, and only if the hold above is lifted.
- `{withdrawn_on}`: rule 6 of the notices, "Sunday, September 27" in America/Detroit, year only
  when not the current one.
- `{site_url}`: the G1 link rule. Never a sign-in link, a `/u/` link or any link to the photo.

## 11.4 Why each sentence is true in every case

- **"We took a photo off ... on {withdrawn_on}."** The withdraw stops the photo serving at once
  (`resolveStockVariant` refuses a withdrawn row), so the date of the withdraw is the day it came off.
  "We" is accurate: an operator did it. Active voice on purpose; this reader distrusts a vendor that
  hides who acted.
- **"It was the wide photo near the bottom of your home page."** The only stock position is a
  full-bleed band on the home page after the questions section and before the closing section
  (docs/05 section 12).
- **"It was a stock photo we added, not one you sent us."** Stock enters at generation, by us, and
  never fills an owner slot (bound 1). True for a customer who never sent a photo too. Without this
  line an owner who sent photos reads "we took a photo off" as one of his, which is the worse
  misreading.
- **Reason lines.** Each is true when its code is chosen and claims nothing past the code.
  `broke_photo_rules` does not say which rule, because bound 3 lists several and a named example
  would be false for the others.
- **"Your plan and your bill did not change. You don't need to do anything."** Verbatim from the
  approved `site_rebuilt`. True if the re-dress, like the promote, writes site rows and never calls
  the billing provider; the platform-engineer confirms that before this is approved.
- **Not said, on purpose.** No "nothing else on your site changed": the re-dress rebuilds the site
  and may finish other pending work in the same promote. No "sorry", no "to keep your site looking
  its best", no promise that a photo will come back, no statement about fault or liability.

## 11.5 Options, and which to send

Subject lines:

1. **"We took a photo off your website"** (recommended). Says who acted and what happened, true in
   both variants, fits a phone preview, and parallels the approved "We rebuilt your website".
2. "A photo is off your website". Shorter, but passive: it hides who took it off.
3. "About a photo on your website". Vague, and a vague subject from a vendor reads like phishing.

Openers (`body.2`):

1. **"We took a photo off {business_name}'s website on {withdrawn_on}."** (recommended, same reason
   as subject 1).
2. "One photo is off {business_name}'s website as of {withdrawn_on}." Softer, and passive again.

**The word "stock", for compliance.** The photo rule's item 2 above says funnel copy never uses the
word "stock". This is a tenant notice, not funnel copy, and item 2's own text "never bars a truthful
answer." P3 requires saying which photo came down, and "stock photo" is the plain word this owner
already knows. If compliance keeps item 2 strict here, the fallback `body.4` is: "It was a photo we
picked for your site, not one you sent us." It is true and says less.

# 12. Landing v2 (sprint kk), draft pending compliance

**[DRAFT, PENDING COMPLIANCE. Written by growth, sprint 2026-09-29-kk. Nothing here is approved,
pinned or wired. Where section 8 holds approved text, this section reuses it word for word and says
so. Everything else is new and is a claim until the compliance office rules on it.]**

Brendan's decisions, in writing, 2026-09-29 (`.claude/hive/STATE.md`, sprint kk): keep three prices;
a gallery of six to eight sample sites, each labeled as a sample and not a real customer; his name
and a short founder note; cancel anytime only, with no money-back guarantee. The audit this answers is
`docs/research/landing-audit-2026-09-29.md` (F1 to F9), with the designer's audit in `out/audit-kk/`.

Rules that bind this section, beyond the ones at the top of this document:

- **PS1 to PS7 bind the whole page.** It shows three prices, so every line states as present only
  what a buyer has the day he pays. The approved constants (`DISCLOSURE_GBP`, `LADDER_LINE`,
  `TIER_SUMMARIES`, `DOMAIN_IF_WE_REGISTER`, `EXPORT_PROFILE`, `OFFER_EXPORT_SITE`, `PRIVATE_LINK_ONLY`)
  are imported, never retyped. Brackets like [DISCLOSURE_GBP] below mean the constant.
- **Nothing about Brendan is invented.** Every fact in the founder note, the footer and the legal
  pages that is his is a blank in capitals: [LIKE THIS]. A blank ships only when he fills it.
- **No competitor is named, and the Hibu twelve-month claim stays banned.** The brief that launched
  this agent repeated that claim. It is refuted by Hibu's own terms (STATE, sprint-g ruling; business
  case section 2), so it is not used here, not even unnamed.
- **Reading grade.** Target fifth to seventh grade (`docs/06-conversion-standard.md`, [M]). Sentences
  are mostly under 15 words. The long FAQ answers are the exception and can move to `/faq`.
- **Word budget.** About 900 words on the page with every FAQ answer open. The audit's 850 target
  holds if answers 8 to 10 move to `/faq`.
- **No line depends on a sample showing a street address.** The queen is taking the made-up streets
  off the samples. Nothing in this section quotes, shows or needs a sample's address. The only
  address in section 12 is The North's own, in the footer (12.12), and it is Brendan's to fill.

Each subsection below carries a status line, re-checked 2026-09-29 against the standing rulings
(STATE, sprint g and sprint kk) and the kk rulings in `docs/03-compliance.md` (Q3 and SG1 to SG9, F2
and FX1 to FX3, F1 and R1 to R8, PS8 to PS11, PV1 to PV10). "Ready for compliance" means growth has
nothing more to add and the office can rule. "Waits on Brendan" names the fact or decision that is
his. The one-page summary is in 12.13.

## 12.1 Page order

**Status: ready for compliance.** No claim of its own. The Samples row renders only when
`SAMPLES_GALLERY_APPROVED` is on (G1 to G5).

| # | Section | Anchor |
|---|---|---|
| 1 | Header and nav | |
| 2 | Hero, with the price by the button | |
| 3 | Sample sites | `#samples` |
| 4 | What you get the day you pay | `#what-you-get` |
| 5 | How it works | `#how-it-works` |
| 6 | Pricing | `#pricing` |
| 7 | What we will not do | |
| 8 | Who is behind it | `#about` |
| 9 | Questions | `#questions` |
| 10 | The form | `#get-started` |
| 11 | Footer | |

The approved "What we never own" panel (8.2) and the approved proof strip (8.3) stay as shipped. The
panel sits beside the hero. The strip sits between the hero and the samples. Neither changes here.

## 12.2 Header and nav

**Status: waits on Brendan (sign-off on the 8.1 nav change).** The office has said the labels are not
claims and need no ruling (INV-10 status, sprint kk). The Samples link shows only while the gallery
serves, as platform built it.

Left: the logo, linked to `/`. Right, in this order:

| Label | Goes to |
|---|---|
| Samples | `#samples` |
| Pricing | `#pricing` |
| Questions | `#questions` |
| Sign in | `/account` |

At 390, the three page links fold into a menu button labeled **Menu**. **Sign in** stays visible.
No button in the header. The hero button is one scroll away, and a second "See Yours First" in the
header is a second ask on a page this buyer already reads as a pitch.

Section 8.1 says "single link, Sign in," and a change needs sign-off. This is that change.

## 12.3 Hero

**Status: ready for compliance** (eyebrow, headline, subhead, the price line, the interim button).
The eyebrow is settled (below). The product shot waits on
FX2, which needs a servable sample (G1 to G4).

Eyebrow, approved 2026-10-17 (Brendan's decision, issue #35, ADR-0033: we serve local trade
businesses anywhere in the US; recorded as amended under K3-H1 in docs/03):

- **"For local businesses across the US"** (amended 2026-11-16, issue #240: /start takes any local
  business through its "Other business" choice, reviewed by hand; recorded under K3-H1 in docs/03)

Retired 2026-11-16 by issue #240: "For contractors and repair shops across the US" (issue #218: no
showroom trade could sign up at /start, and the only shops it accepted were auto repair and marine
service; the "local shops" eyebrow was retired then).

The headline below it does not repeat "across the US". The earlier options ("For contractors and
local shops across the US", "For contractors and local shops in Metro Detroit", and "For contractors and local shops") are retired, and the eyebrow
no longer waits on Brendan's town.

Headline options:

- **A (recommended): "See your finished website before you pay for it."**
- B: "Your website, built and hosted for $149 a month. The site and the writing are yours."
- C: "We build your website first. You decide if it's worth paying for."

Send A. It leads with the result he gets, a finished site he can look at, and it is true of every
purchase: the claim page admits only a visitor holding that site's share token (INV-10, security
H1), so nobody can pay for a site he has not seen. B is the audit's line. It is clear, but it puts
the price in the headline and the thing he gets in the subhead. C says the same as A in the voice of
a process, and "you decide" is a phrase every vendor uses.

Subhead options:

- **A (recommended): "We write it from facts you confirm, and we host it. No setup fee. No contract. No sales call."**
- B: "No sales call. What this page says is the deal. Month to month, and you can leave from your account."

Send A. It names the product under the headline in 18 words and keeps the three terms this buyer
checks first. B is the shipped subhead, approved, and it is the fallback if A is refused.

Button: **See Yours First** (approved, 8.2; anchors to `#get-started`), **once R1 to R8 hold** and
the form can lead to a preview. While the form runs the approved interim pair (12.11), the button
sends a visitor to a form that says "We're not building sites from this form yet." The platform
journal flagged the mismatch. Interim button: **Ask for Yours**. It asks for nothing the form does
not do. "See Yours First" returns in the commit that ships version L.

Directly under the button, the price, then the disclosure:

> Plans start at $149/mo. Month to month. Cancel anytime.
>
> [DISCLOSURE_GBP]

"Plans start at $149/mo." is the owner block's approved wording (section 1). The price is read from
`tierById("foundation")`, never typed.

The product shot is ruled (F2). The Vandenberg shot is off the page (FX1, platform hotfix), and the
hero renders no shot until a replacement meets FX2: a screenshot of a servable sample with the SG4(a)
bar in frame at both sizes, a visible caption under the frame reading `SAMPLE_LABEL` ("Sample site.
The business and everything about it are made up."), the address bar showing
`customerready.app/samples/<slug>`, and alt text "A sample CustomerReady site for a made-up {trade}
business, on a laptop." Growth adds no words of its own to the shot. The trade is whichever sample
the designer shoots; nothing here assumes roofing and nothing here needs the sample's street.

## 12.4 Sample sites

**Status: ready for compliance** (the new intro, G3). Everything else in this subsection is now
ruled by Q3 (SG1 to SG9) and is imported, not written. The gallery serves only after G1 to G5.

Heading: **Sample sites**

Intro. The first draft's middle sentence, "We built each site the way we build a real one", is
**struck** (G3): the six READMEs say the words were written in an agent's working session, not by
the production channel, so the line is untrue as recorded. Two replacements:

- **A (recommended):**

  > Every business below is made up. Each site uses the designs and page order we use for that
  > trade. The words were written for this gallery. Each site passed the same checks a site must pass
  > before its owner sees it. Tap one to look around.

- B:

  > Every business below is made up. Each site uses the designs and page order we use for that
  > trade, and passed the same checks a site must pass before its owner sees it. Tap one to look
  > around.

Send A. B makes no claim about the words, so it is true, but a gallery on a priced page reads as
"this is what the software writes for you", and for these six that is not what happened. The live
model run has not been made yet, so nobody knows how close its writing comes to these samples. A
says so in seven words, which is the uncomfortable thing first, and this buyer trusts that more than
anything polished. A also says nothing about who wrote the words, so it cannot be read as "written by
hand" or "written by our software", neither of which is exactly true. If the office finds A's third
sentence unnecessary under SG7, B is the fallback, and it is A minus that sentence.

What each clause of A rests on, checked in the code on 2026-09-29:

1. **"Made up"**: SG1. Every sample's `facts.json` carries `sample: true`, and every README opens "A
   made-up business."
2. **"The designs ... we use for that trade"**: `buildSample` (`src/app/control/samples/_lib/build.ts`)
   renders through `renderFromInputs`, the stored-site renderer a real preview uses, with
   `derivePresentation(slug, plan.theme, plan.pack)`: one of the five production themes, with the
   pack's accent filter. Plan fit (`checkPlanFit`, inside `gateServedBytes`) fails a theme the pack does not
   allow. The six samples use all five themes.
3. **"Page order we use for that trade"**: each sample's plan names its pack
   (`trades_replacement`, `trades_emergency` twice, `auto_marine`, `showroom_retail`,
   `professional_b2b`), the pack sets section order and required sections (hard rule 6), and the text
   gate blocks a missing required section.
4. **"The words were written for this gallery"**: the READMEs, line 9 of each: "authored by
   pipeline-engineer in its working session (sprint kk), not in a fresh session as the prompt asks."
5. **"The same checks a site must pass before its owner sees it"**: `buildSample` runs
   `gateServedBytes` on the `preview` surface. Its own header says it runs "The same four calls
   `generateSite` makes": the text gate, plan fit, placed images and the rendered gate. The
   regenerate candidate and the photo promote pass the same function. A sample also passes the
   pipeline's `gateSample` (SG1, SG3, SG7) first, so it passes more checks than a real preview, never
   fewer. A sample that fails any step is refused and not shown. "Before its owner sees it" is the
   preview surface, not the publish surface, and no sample ever reaches publish (SG1).

Not claimed, on purpose: that a sample was built "the way" a real site is (struck), that the words
are what the software writes, anything about photos (a sample has none, as a buyer with none sees
it, SG7), and anything about a sample's address or town.

Per-card label: `SAMPLE_LABEL`, imported from `src/lib/schemas/sample.ts`, never retyped (SG4(c)):

> Sample site. The business and everything about it are made up.

Card, top to bottom: the trade in plain words (for example "Roofing" or "Auto repair"), the made-up
business name, the label, and a link, **Look at this sample**. Thumbnail alt text is SG4(c)'s:
"Sample site for a made-up {trade} business". The card shows no town and no street.

The bar on every sample page is SG4(a)'s, rendered from the flag, with the same sentence. Growth's
first-draft banner ("This business, its reviews and its phone number are made up.") is **withdrawn**:
SG4(a) fixes the words, and SG7 bars reviews on samples, so no sample has a review to warn about.

The first draft's five notes, closed:

1. The struck sentence: replaced above.
2. "Passed the same checks": true, clause 5 above.
3. Phones, emails and licences: ruled, SG3.
4. A medical sample: moot. None of the six is `medical_dental`, and SG7 bars reviews on every sample.
5. `noindex`: ruled, SG5 (meta and header on every sample page, the gallery page itself may index).

## 12.5 What you get the day you pay

**Status: ready for compliance.** Two engineering confirmations ride with it (pages, phone), named
below. The photo bullet carries L10-gg2. PS1 to PS7 hold: every bullet is a Foundation ship item,
true on all three tiers.

Heading: **What you get the day you pay**

> - A website written from facts you confirm. No fact goes on it that you didn't give us. No
>   made-up reviews, awards or licenses.
> - A page for each service you confirm, plus pages about your business and how to reach you, when
>   you give us enough to fill them.
> - Your phone number on every page, and a button to call you on phones.
> - Short pages in plain words. Every page is checked for reading level and length before you see
>   it.
> - Hosting, with a secure connection. You never touch a server.
> - A link to add photos from your phone.
>
> [LADDER_LINE.ship]
>
> [LADDER_LINE.coming]

What each line rests on:

- **Facts you confirm, nothing invented:** ADR-0003 and INV-9. The QA gate refuses an unsourced
  claim.
- **Pages:** page count comes from the pack and the confirmed services (section 10, retired card
  lines), capped at 12 by the plan schema (`src/lib/schemas/site.ts`). A four-fact listing renders a
  home page only (`out/audit-kk/sites/bare-listing-*`). "When you give us enough to fill them" is
  there because of that. The pipeline-engineer confirms the rule before this line ships.
- **Phone:** the renderer writes `tel:` links (`src/lib/render/html.ts`). The designer confirms the
  number is in the header of every page in all five themes, and that a site with no confirmed phone
  cannot be bought.
- **Checked:** reading grade and word budget are QA gates (hard rule 7).
- **Hosting:** ADR-0008 hosting, HTTPS. The private link lines say where.
- **Photo link:** `FOUNDATION_PHOTO_SENTENCE`'s condition binds this bullet word for word. If billing
  goes live before U2 and U7 are met, the bullet is cut, not softened (L10-gg2).

The two ladder lines render here and again above the cards. On this page the repeat is on purpose:
this is the list a buyer reads as "what am I paying for," and the private link is the most important
thing on it.

## 12.6 How it works

**Status: ready for compliance** for steps 1, 2, 3 and 5 as conditioned below. **Step 4 waits on
Brendan** (the email address, confirmed read, and his commitment to make pre-purchase corrections).
**Step 6's cancel sentence waits on Brendan** (cancel timing, see 12.10 answer 7).

Heading: **How it works**

> **1. You ask.** Give us your business name and email at the bottom of this page.
>
> **2. We build it.** We write your site from what is public about your business. Nobody calls you.
>
> **3. You look at the work.** You get a private link. Nothing about it is public, nothing is
> charged. You are judging a finished site, not a proposal and not a promise about one.
>
> **4. You fix what's wrong.** See a wrong fact? Tell us before you pay, and we change it.
>
> **5. You pay, if you want it.** Pick a plan. You enter your card on Stripe's checkout page.
> Nothing is charged until you confirm there.
>
> **6. After you pay.** Your site stays at the private link for now. We send you a link to add
> photos from your phone. You can cancel from your account any time, with no fee and no notice
> period.

Step 3 is the approved 8.5 step 2, word for word. Step 5's last two sentences are the approved live
checkout banner (4.1, `LIVE_CHECKOUT_BANNER`). Conditions:

- **Steps 1 and 2 are false today** for a visitor who uses the form, because `/api/interest` only
  records the request, and the approved interim pair now says so on the form (F1, end of INV-25).
  Until R1 to R8 hold and a path exists from a request to a built preview, steps 1 and 2 become one
  step: "**1. We build it first.** We put together a real site for your business, before anyone
  talks to you." That is the approved 8.5 step 1. It describes the path where we find the business,
  not the form, so it does not contradict the form's "We're not building sites from this form yet."
- **Step 4 needs a channel and a person.** It ships only with the email address from 12.9,
  confirmed as read. "We change it" is kept by an operator correcting the fact and regenerating
  (ADR-0023). If Brendan will not commit to that for every pre-purchase correction, the step ends at
  "Tell us before you pay."
- **Step 5 is live-mode copy.** In test mode, step 5 reads: "**5. You pick a plan.** Billing is in
  test mode today. No card is charged."
- **Step 6's photo sentence** carries the L10-gg2 condition, as in 12.5.
- **Step 6's cancel sentence** makes no claim about when a cancel takes effect or what happens to the
  rest of a paid month. It stays that way until Brendan decides (12.10 answer 7), and then it gains
  exactly one sentence that matches the terms.
- "It's yours when you say so" (8.5 step 3, approved) drops out. Its content now lives in 12.5 and
  step 6. If compliance prefers it kept, it replaces step 5's heading and nothing else.

## 12.7 Pricing

**Status: ready for compliance** (the line above the ladder, re-cut for PS8 on this pass). The ladder
itself is approved and unchanged. **12.7.1 waits on Brendan** (tier extras).

Heading: **Pricing**

Line above the ladder, new:

> Today all three plans include the same thing. Each card also says what is coming to it and not
> included yet.

The first draft said "Each card says what its plan adds." Growth and Command add nothing today, so
"adds" framed them as a step up, which PS8 bars. The new line borrows the cards' own approved words,
"Coming, not included yet."

Then the ladder exactly as approved and shipped (section 10.3): `LADDER_LINE` as two elements, the
three cards' ship and Coming lines from `TIER_SUMMARIES`, no recommendation mark (PS5), buttons
"Choose {Tier}", the footer line "$0 setup, month to month, cancel anytime, all three tiers.", then
[DISCLOSURE_GBP]. For reading, the cards as they render today:

> **Foundation, $149/mo.** A site written for your business from the facts you confirm. We host it.
> We send you a link so you can add photos from your phone.
> Coming, not included yet: your Google Business Profile kept current and posted to, review requests
> to your customers, and a report of your calls and clicks.
>
> **Growth, $299/mo.** Everything in Foundation. Nothing more is included yet.
> Coming, not included yet: new service pages, drafted replies to your Google reviews, your business
> listed the same way on other directories, and articles for your site.
>
> **Command, $549/mo.** Everything in Foundation. Nothing more is included yet.
> Coming, not included yet: sites for more than one location, and more articles.

Why the new line: the cards already say it (PS4), but a buyer reads three prices first and the cards
second. Saying it above the prices is the uncomfortable thing first. It adds no claim the cards do
not make.

### 12.7.1 The three-price problem, for the queen to put to Brendan

**Status: waits on Brendan (tier extras).** Nothing here reaches a card until a candidate ships and
passes T1 to T5 (docs/03, three prices ruling, sprint kk).

Brendan kept three prices. Today Growth and Command include nothing more than Foundation, and no
wording fixes that (10.4). The honest routes are to build something small into each, or to keep the
cards as they are. These are the candidates found in the spec and the code. **Every one needs
Brendan's decision and a build.** None of them may reach a card until it ships (PS1).

| # | Candidate | What exists today | What it needs | Fits |
|---|---|---|---|---|
| 1 | Pages for the towns you serve, one per town, each earning its place | `canPublishCityPage` and `cityPageCap` in `src/lib/seo/index.ts`: four required inputs (a real job there, a review or a photo from there, a detail true of that town, a nav link), capped at the service area or 15 | A pipeline stage that writes city pages (none does today), an owner form for the local inputs, QA and render work. No page publishes without all four inputs, so a buyer who gives us nothing local gets no town pages. The card must say that. | Growth |
| 2 | More pages than Foundation | The plan schema caps every site at 12 pages. Page count comes from the pack and the services, the same for every tier | Either a lower cap on Foundation (it takes something away from a plan already sold, so growth recommends against it) or a higher cap on Growth (schema, nav and QA work). Word budget and reading grade still bind every page | Growth |
| 3 | More photo spots on the site | Owner photo positions are fixed per pack. Every tenant holds up to 60 owner photos (`LIVE_OWNER_PHOTOS_PER_TENANT`), 3 per slot, 24 per link | A photo gallery page or more owner slots per page for the tier (designer and pipeline). Real owner photo links wait on U2 and U7 for every tier first | Growth |
| 4 | A rebuild when your facts change, on request | Regenerate exists behind the ops console, builds a gated candidate and swaps it in (ADR-0023), with the G1 notice | A customer-side request, for example a button on the account page, with a monthly count per tier. **No turnaround time on any card** until the live model run is measured: cost and latency are unmeasured today | Growth or Command |
| 5 | Your choice of look | Five themes, 135 presentations, picked by hash from the tenant's identity (ADR-0010). The model picks nothing (ADR-0007) | An owner-facing picker. A customer choosing is not a model choosing, but the architect should confirm it does not reopen ADR-0007 or ADR-0010 | Growth |
| 6 | A written reply time | No inbox is confirmed read (U2), and nothing is measured | Not a build: Brendan commits in writing and it is measured before any card says it. Tiering support by price is his call | Command |

Not candidates, and why:

- **The site export.** "Ask and we export them to you" is on every offer surface for every buyer.
  Putting it behind a price would break the ownership wedge.
- **A second location.** It is Command's headline Coming item, but the generator builds one location
  and multi-location is Phase 4. It is not a small build.
- **Anything on Google.** Every Google item is Phase 3, blocked on the Business Profile API
  application.

Tier card copy for the current truth is the approved text above, unchanged. If a candidate ships,
growth drafts the new ship line in the same commit, and PS5 lets "Our recommendation" return to
Growth only then.

If Brendan ever reverses "keep three prices," section 10.4's route stands ready: Growth and Command
shown and not purchasable, a card label "Not open yet" and no Choose button.

## 12.8 What we will not do

**Status: ready for compliance.** The domain line is `DOMAIN_IF_WE_REGISTER`, imported, and matches
the constant byte for byte. "We will not charge you to leave" rests on L10-gg6 before live billing,
as the cancel copy does.

Heading: **What we will not do**

> - We will not promise you a ranking or a number of calls.
> - We will not say we work for Google. We are not a Google partner.
> - We will not ask to own your Google profile.
> - If we register a domain for you, it goes in your name, not ours.
> - We will not put a fact on your site that you didn't confirm. No made-up reviews, awards or
>   licenses.
> - We will not show someone else's photo as your work, your crew or your shop.
> - We will not call you to sell you something.
> - We will not charge you to leave.

| Line | Rule it rests on |
|---|---|
| Rankings and calls | north-voice rule 4; INV-5 last bullet; the FTC HomeAdvisor order (buyer research 4.6) |
| Not Google, not a partner | INV-5 last bullet; Google's third-party policy |
| Never own your profile | INV-5; the approved 8.3 caption, "We never ask to own your Google profile." |
| The domain line | `DOMAIN_IF_WE_REGISTER`, imported (INV-26). It is the one line phrased as what we do, because the constant is approved as is |
| Nothing you didn't confirm | INV-9, ADR-0003 |
| Someone else's photo | INV-29: stock is never representational and never in an owner slot. The line never uses the word "stock" (photo rule, item 2) |
| No sales calls | The integrity wedge (section 0 re-cut). The owner block's approved "no one here is going to call you" |
| No charge to leave | The approved cancel copy (section 6, 7): "No fee, no notice period." |

Considered and left out: "We will not pay anyone for a review, or choose which customers get asked"
(INV-4). It is true and it is the rule we are proudest of, but review requests are a Coming line.
A refusal about a feature that does not exist reads like the feature does. It returns in the commit
that ships review requests.

## 12.9 Who is behind it

**Status: v2, draft, pending Brendan's approval and compliance.** Written by growth, 2026-09-29, on
Brendan's message of the same day, in writing: "it's a DBA for The North Consulting; and create the
founder note for me." No bracket is left in either version below, so either can ship once Brendan
approves the words and the office rules on them.

Heading: **Who is behind it**

The hard rule for v2: the note states nothing about Brendan or The North Consulting that is not in
the repo or in his message. No surname (it is not in the repo), no town, no years in business, no
past clients, no story. What it says instead is who runs it, and the product's own rules, each one
an approved line or an imported constant that is true today.

### v2, recommended

> I'm Brendan, and I run CustomerReady at The North Consulting. You see your finished website before
> you pay for it. We will not make up a fact about your business. [OFFER_EXPORT_SITE]
>
> Brendan, The North Consulting

`OFFER_EXPORT_SITE` renders today as "The site and the writing are yours. Ask and we export them to
you." Five sentences, 44 words, about grade 3 (Flesch-Kincaid, counted by hand).

### v2, alternate

> I'm Brendan, and I run CustomerReady at The North Consulting. I hold us to three rules. You see your
> finished website before you pay for it. We will not call you to sell you something. You can cancel
> from your account any time, with no fee and no notice period.
>
> Brendan, The North Consulting

Five sentences, 52 words, about grade 4.

**Send the recommended one.** It carries fewer conditions: nothing in it rests on live billing, and
its ownership sentence is the one this buyer has been burned on (a vendor who registers the domain
to itself and licenses the writing back). The alternate answers a different fear, being chased and
being stuck, and both of its rules already sit on the page in 12.8 and 12.6. Its last sentence
rests on L10-gg6, so before live billing it carries the same condition as 12.6 step 6.

### What each sentence rests on

| Sentence | Source | Coupling |
|---|---|---|
| "I'm Brendan, and I run CustomerReady at The North Consulting." | Brendan's message, 2026-09-29 (the DBA); STATE sprint kk, "his name and a short founder note" | New. First name only, because that is all the repo holds |
| "You see your finished website before you pay for it." | K3-H2, the approved headline, as a statement | K3-H2's: withdrawn in the commit that opens any path to checkout without a built preview |
| "We will not make up a fact about your business." | K3-N4, approved, verbatim | INV-9, ADR-0003 |
| `OFFER_EXPORT_SITE` | Imported, never retyped (0.1). Approved to run alone (kk4, 13.6) | Becomes `EXPORT_SITE` in the same commit as every offer surface. No time window, ever |
| "I hold us to three rules." (alternate) | New | Counts the three sentences after it. Changes if a rule is added or cut |
| "We will not call you to sell you something." (alternate) | K3-N6, approved, verbatim | K3-N6's: nobody at The North places a sales call while it renders |
| "You can cancel from your account any time, with no fee and no notice period." (alternate) | K3-W3, approved, verbatim | L10-gg6 before live billing |

Checked against the rulings: no em dash, no Hibu claim, no competitor named, no ranking or call
promise, no Google association, no "facts you confirm" (refused under K3-H3 and K3-D1), and no line
that says we are local (K3-H1: only 12.9 may make that true, and v2 does not).

### Left out on purpose

- **"I look at every photo you send before it goes on your site."** The mechanism is real: an
  operator approves each owner photo before the promote places it (ADR-0019). But real owner links
  are refused today (`REAL_OWNER_LINK_CONDITIONS`, U2 and U7 both false), and "I" is only true if
  Brendan is the operator who approves. It can join the note when U2 and U7 are met and Brendan
  confirms in writing that he reviews every photo himself.
- **"If you tell us a fact is wrong, I read it and fix it."** The owner fact reports land in the /ops
  "Owner fact reports" group, but `FACT_CONFIRM_STEP_ENABLED` is false and KK6-F1 to F3 and F5 stand.
  It can join when the flag flips and Brendan commits in writing to handling every report.
- **"There is no sales team and no account rep."** v1 said this. It is a fact about the company's
  staff, which the repo does not record. K3-N6 carries the part that matters.
- **Any email address or reply time.** No inbox is confirmed read (U2, PV1). See the optional list.

### Optional, only if Brendan wants the note warmer

Each is his to give, in his words. None is filled by anyone else, and none ships until he writes it
down.

1. **Why he built it.** One sentence, his own, true and checkable. Growth will edit it for grade and
   length only, never for content.
2. **Where to write, and how fast he answers.** "Write to me at [EMAIL ADDRESS]." ships once he
   confirms in writing, in the journal, that he reads that inbox (the U2 standard; the same address
   fills PV1, the footer and the terms). "I answer within [NUMBER] business day(s)." ships only after
   he commits to the number in writing and it has been measured. The address alone also unlocks the
   long form of K3-Q8, 12.6 step 4 and the form's "Questions?" line.

A photo of Brendan stays possible, as v1 said, only if he says yes and picks it.

### v1, superseded

The v1 template ("I'm [FULL NAME]. I build CustomerReady at The North, in [TOWN, STATE]." with a
why line, a no-rep line, an email and a reply time) is replaced by v2. Of its six questions to
Brendan, his message settles one (the company is The North Consulting, and CustomerReady is its DBA).
The name question is handled, not answered: v2 uses his first name only, because the repo holds no
surname, and he may add it. The other four are now the optional list above.

## 12.10 Questions

**Status: ready for compliance** for answers 1, 2, 3, 8, 9 (re-cut for PS10 on this pass) and 10.
**Answer 7 waits on Brendan (cancel timing).** Answers 4 to 6 are approved.

Heading: **Questions**

Ten answers. Answers 1, 2 and 3 are new. Answers 4, 5 and 6 are approved and shipped (8.6). Answers
7 to 10 are new. If the page runs long, 8 to 10 move to `/faq` and the page links there with
**More questions**.

**1. Do you work for Google?**

> No. We are not a Google partner, and we can't promise you a spot on Google. A Google Business
> Profile is free to create and manage yourself.

**2. Will this get me more calls?**

> We can't promise that, and we won't guess. We have no customer results to show you yet.

**3. Who writes the site? Is it AI?**

> Software writes it from facts you confirm. Every page is checked before you see it: plain words,
> short pages, and no fact you didn't give us.

**4. Who owns the domain?** Approved answer, 8.6, verbatim.

**5. What if I cancel?** Approved answer, 8.6, verbatim: the cancel line, then [EXPORT_PROFILE],
then [OFFER_EXPORT_SITE], as three paragraphs. The two export sentences stay two sentences, profile
first, never merged, with no time on the site sentence (0.1).

**6. Will I lose my rankings if I switch to you?** Approved answer, 8.6, verbatim.

**7. Is there a money-back guarantee?**

> No. You see the finished site before you pay anything. After that, you can cancel from your
> account any month, with no fee and no notice period.
>
> [ONE SENTENCE ON CANCEL TIMING, ONLY AFTER BRENDAN DECIDES. For example, if he says a cancel
> takes effect at the end of the month already paid, with no refund for the rest of it: "Your site
> stays up until the end of the month you paid for."]

Brendan's decision needed: when a customer cancels, does the site come down at once or at the end of
the paid month, and is any part of that month refunded? The billing code can do either
(`cancel_at_period_end` in `src/lib/providers/billing/lifecycle.ts`), and the terms draft's section 8
"no partial-month refund" is growth's inference, not his words. Until he answers, answer 7 ships as
its first paragraph only, and nothing on the page states a timing.

**8. How much of my time does it take?**

> You look at your site, and you tell us if a fact is wrong. We haven't timed that with a real
> owner yet, so we won't give you a number.

**9. I have more than one location, or I run an agency. Can I use this?**

> One plan covers one location today, and no plan covers more than one yet. Each business signs up
> for itself, with its own email.

**10. Can I read the terms first?**

> Yes. The terms and the privacy page are linked at the bottom of every page. They say the same
> thing this page does.

Notes for compliance:

- **1** says what north-voice rule 4 forbids implying, in the words the audit drafted. The last
  sentence is `DISCLOSURE_GBP`'s first sentence and must match it byte for byte.
- **2**'s last sentence comes off the day it stops being true.
- **3**: "every page is checked" rests on the QA gate running on every page of every site. The
  pipeline-engineer confirms that before this ships.
- **7** is Brendan's decision (cancel anytime only). No refund path exists (6.1), so no answer may
  hint at one. "Any month" is true because cancel is on the account page for every active plan.
  Before live billing, "with no fee and no notice period" rests on L10-gg6.
- **8** is the photo page's rule 3 applied to the whole funnel: a number we have not measured is a
  promise we have not kept.
- **9** was re-cut on this pass. The first draft pointed a multi-location owner at the Command card,
  and PS10 bars any FAQ answer that pitches a tier whose ship line is PS4's. The new first sentence
  says the same fact without naming a tier. "Each business signs up for itself" is true because a
  claim needs the business's own preview token and its own email (INV-10 link contract; INV-1 in
  Phase 3).
- **10** ships only in the commit that ships `/terms` and `/privacy`. "They say the same thing this
  page does" is a claim the office checks against both drafts.

## 12.11 The form and its confirmation

**Status: ready for compliance** for version T's new words (heading, button, small print). Its two
lead lines are the office's approved interim pair and are not reopened. The "Questions?" line **waits
on Brendan** (12.9's address, confirmed read). Version L is **not for review yet**: it is redrafted
when R1 to R8 hold.

The fields do not change: Business name, Email address, City (optional). The placeholder
"e.g. Vandenberg Roofing" goes (SG2: that name fails, and platform flagged it). **Recommended: no
placeholder.** The visible label already says "Business name", and any ordinary example name
("Lakeside Plumbing" was the first draft's) is likely a real business somewhere in Michigan, so an
example either points at a stranger or at a made-up sample. Neither helps this buyer type his own
name.

Two versions. Version T ships now. Version L waits on R1 to R8 (F1 is ruled: docs/03, end of INV-25).

### Version T, today: the form only records the request

Truth: `/api/interest` validates, throttles, writes one row (`interest_submissions`) and redirects.
It builds nothing and sends nothing. No sender exists.

Before submit:

> **Want to see yours?**
>
> [INTEREST_BEFORE_SUBMIT] ("Leave your business and your email. We're not building sites from this
> form yet. When we are, we'll email you once.")
>
> Button: **Save My Request**
>
> Small print: "Nobody will call you. No card, no contract." Then a link, **Privacy** (R1's link,
> rendered when `PRIVACY_PAGE_APPROVED` is on; no traffic goes to the page before that).

After submit (`?sent=1`):

> **Got it.**
>
> [INTEREST_AFTER_SUBMIT] ("Thanks, we saved your request. Nothing is on its way yet. When we can
> build your site, we'll email you once.")
>
> Questions? Write to [EMAIL ADDRESS].

The two bracketed constants are the office's approved interim pair, already in
`src/app/control/_components/landing-copy.ts`, imported, never retyped. The first draft's own lead
lines are withdrawn in their favour. The first draft's small print, "We use your email only for this
request", is cut: the pair already says what the email is for ("we'll email you once"), and a second
statement of use is a second claim to keep true. The "Questions?" line ships only with 12.9's
address, confirmed read. Without it, the line is cut.

Retired by version T: "We'll build your site and send you the link. Free to look." (8.7 body), the
button **Build My Site**, "We only use this to send you the link." (8.7 small print), and "Got it.
We'll send the link when your site is built. Nobody will call you." (8.7 register). Each promises a
build or a send that has no path (F1).

### Version L, when R1 to R8 hold

**Not for review yet.** F1 is ruled: a link the visitor asked for may ride the transactional stack as
one template, sent once, under R1 to R8. The draft below predates that ruling and breaks it in two
places: it promises "a private link" although R5 lets the one message carry none, and it falls back
to Brendan by hand, which R8 bars. Growth redrafts the pair with the R2 template once R1 to R8 hold,
and the office reviews both together. Kept below for the record only.

The first draft's gate, now replaced by R1 to R8: the office rules that a link the visitor asked for
on this form is transactional (F1); a real transactional sender exists with a watched reply-to (U2);
and a path exists from a request to a built preview, whether the live pipeline or Brendan by hand.

Before submit:

> **Want to see yours?**
>
> We'll build your site and email you a private link. Free to look.
>
> Button: **Build My Site**
>
> Small print: "Nobody will call you. No card, no contract. We use your email only to send you
> the link." Then a link, **Privacy**.

After submit:

> **Got it.**
>
> We'll email you a private link when your site is ready to look at. No card, and nobody will call
> you.
>
> If it doesn't come, check your spam folder, or write to [EMAIL ADDRESS].

No time is named. Build time is unmeasured, and a hand-built preview has no promised date. "When
your site is ready" also covers a request we decide not to build, for example a business outside
the packs. If that happens and we do not tell him, the sentence goes false for him. So version L
also needs a rule for the operator: every request gets either a link or a short note saying we
can't build it. That note is transactional under the same ruling and comes to growth to draft.

## 12.12 Footer

**Status: first line v2 pending compliance; the entity line waits on Brendan (entity type, street
address, town, email).** The Google line is ruled (K3-G1) and may render now. PV1 needs the same
entity, postal address and read inbox, so the privacy page cannot publish without them either.

Brendan, in writing, 2026-09-29: CustomerReady is a DBA of The North Consulting.

> CustomerReady is a service of The North Consulting.
>
> The North Consulting [ENTITY TYPE], doing business as CustomerReady · [STREET ADDRESS] ·
> [TOWN, STATE ZIP]
>
> [EMAIL ADDRESS]
>
> Links: **Sample sites** · **Terms** · **Privacy** · **Sign in**
>
> CustomerReady is not affiliated with Google.

**First line, v2, pending compliance.** "CustomerReady is a service of The North Consulting."
replaces the approved "CustomerReady, a product of The North." on this footer only. It names the
company by the name Brendan gave, so a buyer can look it up. It adds no fact beyond his message.
Until the office rules, the approved line renders. The approved line stays as is on the email
bodies that pin it (sections 3, 5, 7.1, 9.7, 11); changing those is a separate review, because
each is a pinned template.

**Entity line.** "The North Consulting ... doing business as CustomerReady" is the legal form of the
same fact, and it matches the privacy and terms drafts word for word. [ENTITY TYPE] is "LLC" (or
whatever suffix the filing uses) if The North Consulting is an LLC. If it is a sole proprietorship,
the legal party is Brendan himself, by his full legal name, and counsel writes the line. The repo
holds neither the entity type nor his surname, so neither is guessed.

The middle dot is layout, not text. The designer may set each item on its own line at 390. Nothing
here ships with a bracket in it. Until Brendan fills the entity line's brackets, the footer is the
first line, the links and the Google line.

"Not affiliated with Google" is new, and it is true. It is here because this buyer has been told the
opposite by people selling the same thing. Compliance may prefer "CustomerReady is not a Google
partner." Either is fine with growth.

## 12.13 Claims needing compliance review, one list

Re-checked 2026-09-29 against the standing rulings and the sprint kk rulings.

| # | Item | Status |
|---|---|---|
| 1 | Hero headline A, subhead A, the eyebrow, the price line, the interim button "Ask for Yours" (12.3) | Ready for compliance. Eyebrow approved 2026-10-17: "For contractors and local shops across the US" (issue #35), amended 2026-11-16 to "For contractors and repair shops across the US" (issue #218), then to "For local businesses across the US" (issue #240) |
| 2 | The new gallery intro, A recommended, B fallback (12.4, G3). Label, bar, alt text and noindex are ruled (SG4, SG5) and imported | Ready for compliance |
| 3 | Every bullet of 12.5 and the double render of the ladder lines | Ready for compliance |
| 4 | Steps 1, 2, 5 and 6 in 12.6 and their conditions | Ready for compliance. Step 4 waits on Brendan (address, corrections). Step 6's cancel timing waits on Brendan |
| 5 | The re-cut line above the ladder (12.7) | Ready for compliance |
| 5a | Growth and Command extras (12.7.1) | Waits on Brendan (tier extras), then a build and T1 to T5 |
| 6 | The eight refusals in 12.8 | Ready for compliance |
| 7 | The founder note (12.9 v2), recommended and alternate, no brackets | Draft, pending Brendan's approval and compliance. The three optional lines wait on Brendan |
| 8 | FAQ answers 1 to 3, 8, the re-cut 9, and 10 (12.10) | Ready for compliance. 10 ships with `/terms` and `/privacy` |
| 8a | FAQ answer 7's cancel timing sentence | Waits on Brendan (cancel timing) |
| 9 | Form version T's heading, button and small print, and dropping the placeholder (12.11) | Ready for compliance. "Questions?" line waits on Brendan's address. Version L is redrafted under R1 to R8 |
| 10 | The footer line "CustomerReady is not affiliated with Google." (12.12) | Ruled, K3-G1 |
| 10a | Footer first line v2, "CustomerReady is a service of The North Consulting." (12.12) | Pending compliance. The entity line waits on Brendan (entity type, street address, town, email) |
| 11 | `docs/legal/privacy.md` and `docs/legal/terms.md`, both drafts, both marked for counsel | Ready for compliance as drafts. PV1 and terms section 8 wait on Brendan |

Brendan's list, in one place: the 8.1 nav sign-off (12.2); approval of the 12.9 v2 note, and any of
its three optional lines (town, why, a read email and reply time); the entity type of The North
Consulting (LLC or sole proprietorship; if sole, his full legal name for the party line), street
address, town and a read email (12.12, PV1, TM1); whether he makes
every pre-purchase correction (12.6 step 4); a Growth and Command extra, if any (12.7.1); cancel
timing and partial-month refunds (12.6 step 6, 12.10 answer 7, terms section 8).

For the queen, outside this document: `kettlebrook-roofing` is `trades_replacement` with a
"Michigan Residential Builder" licence line. `runQaGate` blocks that pack on a builder licence with
no street (`INV-11 mi-builder-address`, `src/lib/pipeline/qa.ts`), and the pack's `requiredData`
keeps `licenses`, so the line cannot be dropped instead. Taking its street off will get it refused by
`buildSample` unless the pipeline-engineer changes the licence line or the sample. The other five
samples show no licence that needs a street. No line in section 12 names roofing or depends on which
samples serve.

---

# 13. Landing v3 additions (draft pending compliance)

**[DRAFT, PENDING COMPLIANCE. Written by growth, sprint 2026-09-29-kk. Nothing here is approved,
pinned or wired.]** Brendan, 2026-09-29: the landing page "still feels basic and doesn't compete with
competitors." The designer is upgrading visuals with the kk3-pinned copy. This section drafts new
sections that competitor pages carry and that we can show truthfully with zero customers.

What competitor pages have (read in `out/audit-kk/competitors/`, fetched 2026-09-29): an industry grid
(Durable, "Built for your business"), a "What's included" inventory (Durable), a plan comparison table
(Podium), FAQ groups such as "Contracts, Cancellation & Guarantee" (Broadly), and customer counts and
logos ("Over 100,000 businesses trust Podium"). Counts, logos and testimonials are barred to us. The
rest can be done honestly, below.

Rules that bind this section, beyond section 12's:

- Every line is pinned by compliance before it renders (kk3 posture). Brackets mean an approved
  constant, imported, never retyped.
- No invented fact, count, testimonial or logo. Every number cites a file in this repo and a date.
- No named competitor. The Hibu twelve-month claim is banned and is not used, named or unnamed.
- No image of a site renders here unless it is a sample under SG1 to SG9 with the SG4(a) bar in frame,
  after `SAMPLES_GALLERY_APPROVED` flips.
- Reading grade five to seven. Word budget: these sections add about 330 words. With them, answers 8 to
  10 move to `/faq` (12.10) to stay near the audit's 850.

## 13.1 Placement

| After | New section | Why there |
|---|---|---|
| Proof strip | 13.2 Who we build for | Durable puts its industry grid second. "Who it's for" is audit F4 |
| Sample sites, or in their place while the flag is off | 13.3 Five designs | Shows the look without a business in it |
| What you get the day you pay | 13.4 Google listing and website | Explains the profile line the ladder marks Coming |
| How it works | 13.5 Checked before you see it | Proof of the "checked" step |
| What we will not do | 13.6 Questions to ask | Far from the ladder: 8.4 bars "compare to" framing near it |
| 13.6 | 13.7 What our check turns away | Optional; merge into 13.5 if the page runs long |

## 13.2 Who we build for

**Status: ready for compliance.** Source: `src/lib/industry/packs.ts`. Each line names the pack's
`examples` and its `requiredData`, which `runQaGate` blocks on (`src/lib/pipeline/qa.ts`, the
"pack missing-required-data" blocker, every surface).

Heading options: **A (recommended): "Who we build for"**. B: "Trades we build for" (false for a
showroom).

> Each kind of business gets its own page order and its own must-haves.
>
> **Plumbing, drains, emergency heating and cooling, locksmiths.** The site says when you answer, near
> the top. We don't build it without that.
>
> **Roofing, siding, windows, concrete, remodeling.** The site shows your price ranges, your license
> number and your past jobs. We don't build it without them.
>
> **Auto repair, collision, marine service.** The site posts your diagnostic fee, your warranty in
> months and miles, and your techs by name.
>
> **Flooring, furniture, kitchen and bath, lighting.** The site shows your hours and the brands you
> carry.

Evidence: `trades_emergency` home order puts `availability` third, a required section, and
`responsePromise` is required data (both blockers). Not claimed, because only the prompt enforces them:
the "Call Now" label (`src/lib/prompts/site.ts` line 172) and "never an implied 24/7" (no gate check).
`trades_replacement` requires `priceRanges`,
`licenses`, `gallery` ("past jobs", not "photos": the kk renderer draws gallery entries as text job
cards); `auto_marine` requires `diagnosticFee`, `warranty` (months, miles), `people`; `showroom_retail`
requires `brands`, `hours`.

Left off, on purpose: `professional_b2b` (docs/03 pre-launch list: counsel confirms MRPC lettering
"before the professional pack ships"), and `medical_dental` (outside the "contractors and local shops"
eyebrow; its HIPAA rules do not fit one line). Conflict for the queen: the gallery's
`tallypine-bookkeeping` is `professional_b2b`. Either compliance rules the counsel item covers law only
and this line is added, "**Bookkeeping, accounting, insurance.** The site names who does the work and
posts your fees.", or that sample leaves the gallery.

## 13.3 Five designs

**Status: ready for compliance.** Source: `src/lib/design/themes.ts` (`bestFor`, surface, type,
`headingTransform`, list layout), ADR-0007, ADR-0010.

Visual: five swatch cards drawn from each theme's own tokens (surface, ink, heading face, set in the
theme's name). No business name, no screenshot, so no gallery flag. Accent colors are left off: the
accent axis has three options per theme, so one swatch color would be false for two of them.

> **Five designs, made by hand**
>
> The software picks the design that fits your trade. It does not make up colors or layouts. Each
> design comes in 27 versions.
>
> **Ironwood.** A dark page with heavy capitals. For roofing, concrete, auto and marine.
>
> **Harbor.** A warm white page with serif headings. For showrooms and offices.
>
> **Foundry.** A white page with rounded cards. It fits almost any business.
>
> **Heritage.** Warm paper and a centered crest. For family businesses with a long history.
>
> **Dispatch.** Tight type and price tables. For call-out trades, where your hours decide the call.

Coupling: a caption names only kinds of business that 13.2 lists (Harbor loses "offices" if the
bookkeeping line is not added). "27 versions" is ADR-0010's 3 x 3 x 3 and changes with it.

## 13.4 Your Google listing and your website

**Status: ready for compliance.** Mostly approved text, imported. New words: the heading, the two
labels, and one sentence. "We build the site and host it." was the gg-approved 8.2 headline's
second sentence; K3-H2 replaced that headline, so it needs its own pin.

> **Your Google listing and your website are two different things**
>
> **Your Google Business Profile.** [DISCLOSURE_GBP, first sentence] [8.6 rankings answer, paragraph 1,
> verbatim] No plan includes work on your profile today.
>
> **Your website.** We build the site and host it. [8.6 rankings answer, paragraph 2, first three
> sentences, verbatim]
>
> [K3-N1]

The new sentence is PS6: the ladder labels profile work Coming, so this block must not read as if we
manage it. Coupling: it comes off in the commit that ships profile work. If this block ships, FAQ 6 may
shorten to its last sentence.

## 13.5 Checked before you see it

**Status: ready for compliance, with one re-measure owed.** Heading options: **A (recommended):
"Checked before you see it"**. B: "Built to a standard".

| Number | Caption | Source, date |
|---|---|---|
| 100 | Accessibility score on phones, in every test run, all five designs. | `out/fonts-fix/lighthouse/summary.txt`, 18 Lighthouse mobile runs, 2026-09-28 |
| 98 to 100 | Phone speed score, middle of three runs, for each design. | Same file: medians ironwood 100, foundry 100, harbor 99, heritage 98, dispatch 98. One foundry run of 91 is recorded, not dropped |
| 135 of 135 | Versions of our designs that pass the AA contrast test for readable text. | `src/lib/design/variation.test.ts`, "passes WCAG AA on every pair it renders, in every presentation"; 135/135, designer journal 2026-09-29 |
| 0 | Files your site loads from another company's server. | `out/fonts-b6/summary.json`, 22 page loads, offHost 0, 2026-09-28; enforced by the INV-30 B5 gate in `src/lib/pipeline/qa-rendered.ts` and `src/app/site/csp.ts` |
| Grade 7 | The reading level we write your home page to. Past grade 9, it fails. | `src/lib/pipeline/qa.ts` lines 682 to 696; `packs.ts` `readingGrade` 7 for all four 13.2 packs |

> We measured these on a test site we built. We have no customer sites to measure yet.

Conditions: (1) the Lighthouse rows are re-run on the build that ships, all five designs, three runs
each (the F1 rule), because the kk visual work landed after 2026-09-28; the page prints that run's
numbers and date. (2) The "0" row comes off in any commit that adds an outside load, for example call
tracking for the Coming report. (3) Lighthouse is not named on the page, to avoid any Google
association; the source table names it for the office.

**Finding: K3-D4 and K3-Q3 cannot ship as written.** `runQaGate` computes reading grade and word count
on the home page only (`qa.ts` lines 205 to 208). "Every page is checked for reading level and length"
is false today. Either the pipeline extends both checks to every page, or D4 reads "Your home page is
checked for reading level and length before you see it." The row above already says home page.

## 13.6 Questions to ask anyone selling you a website

**Status: ready for compliance.** Recommended over a category table. It makes no claim about any
vendor, so nothing on it goes stale. The buyer checks his own contract.

> **Questions to ask anyone selling you a website**
>
> **Who is the domain registered to?** [DOMAIN_IF_WE_REGISTER]
>
> **How much notice do I give to cancel?** "Cancel from your account. No fee, no notice period." (8.6,
> approved)
>
> **If I leave, do I keep the writing, or a license to use it?** [OFFER_EXPORT_SITE] ("The site and
> the writing are yours. Ask and we export them to you.")
>
> **Can I see the price without a sales call?** Yes. It's on this page.

Why each question (for the office, never rendered), each re-read 2026-09-29: "The Domain Name we
provide you for your website will be registered to us." (https://hibu.com/legal/general-terms);
"written notice of non-renewal is provided to BirdEye at least 90 days prior to the date of renewal"
(https://birdeye.com/terms/, section 2.3, updated May 13, 2026); "we grant you a non-exclusive,
worldwide and perpetual right to use ... any written copy" (Hibu, same page, now "provided you paid for
the Service in full in advance"). Price without a call: six of nine bundle vendors publish none
(`docs/research/competitive-landscape.md` 1.2, 2026-09-21).

Refused, the category table ("typical agency / DIY builder / us"): "typical" has no source; the agency
facts are [reported]; "DIY builders do nothing for your Google profile" is false for Wix (published
partnership, landscape 0.3); and **Broadly's $350 setup fee is gone**. Its page read 2026-09-29 says
"No, Broadly has no setup fees, hidden charges, or per-user fees." Landscape 1.1, 1.2, 4.5 and 5.4
are stale on this; the analyst should correct them, and "$0 setup, $350 less than Broadly" must never
ship.

## 13.7 What our check turns away

**Status: ready for compliance. Optional.** Each line is a blocker in `runQaGate`.

> **What our check turns away**
>
> - A roofing site with no price ranges.
> - An auto shop site with no diagnostic fee on it.
> - A home page over 745 words.
> - Stock lines like "quality workmanship" and "years of experience."
> - A claim we can't trace to a fact about your business.
>
> A site that fails any of these is not shown to you.

Evidence: `packs.ts` `requiredData` (`priceRanges`, `diagnosticFee`), `words.max` 745 and
`bannedCopy`; `qa.ts` blockers "pack missing-required-data", "copy word-budget", "copy banned-phrase"
(every section of every page), "INV-9 unsourced-claim".

---

# 14. Landing v5: lead generation

**[DRAFT, PENDING COMPLIANCE. Written by growth, sprint ll1, 2026-10-01. Nothing new here is approved,
pinned or wired.]** Brendan, in writing: "I'm not the hugest fan of what's going on, there's no base set
designs/styles, and we shouldn't tell them that. Also, we should be oriented towards lead generation for
these websites, we want to prove we can convert without them lifting a muscle." He confirmed two things
to the queen: (1) stop showing the templates (the "Five designs" band, its lead and captions, and every
per-design proof row); (2) the page needs a design system, which the designer owns. This section is
structure and words only.

The buyer's question is "will this get me calls and jobs, with no work from me." The honest answer
today has three parts, and the page is built around them:

1. **What the site does on a phone is true now** and can lead: the number on every page, the call bar,
   the text button, a measured speed score.
2. **Leads reaching him is not true yet, for two reasons.** The quote form (ADR-0028) is not built. And
   every paid site stays at a private link (`LADDER_LINE.ship`), so no customer of his can find it. A
   form on a private site collects nothing. Every line about requests reaching him waits on both.
3. **Results are not measured.** No line says or implies more calls, more leads or a better rate
   (buyer research 4.6, the HomeAdvisor order; K3-N1). The weekly count, when it ships, lets him judge
   for himself. We do not judge it for him.

## 14.0 Conditions used in this section

| Name | True when | Exists today |
|---|---|---|
| `LEAD_CAPTURE_LIVE` | ADR-0028 is accepted, the quote form renders on every generated site, its delivery is built and tested, and this office has ruled on it | No. New flag, false |
| `LEAD_COUNT_LIVE` | The owner can see a weekly count of requests, as ADR-0028 builds it, including weeks with zero | No. New flag, false |
| Site public at purchase | A paid site is public on the owner's domain: the `LADDER_LINE.coming` item ships (today `PURCHASE_INCLUDES_DOMAIN_FLOW`, or whichever flag that commit adds) | No |
| `LEADS_REACH_OWNER` | `LEAD_CAPTURE_LIVE` and site public at purchase, both | No. Derived, never set by hand |
| `PHONE_EVERY_PAGE_CONFIRMED` | As kk3 rules for K3-D3 | Yes, false |
| `SAMPLES_GALLERY_APPROVED`, `CONTACT_INBOX_LIVE`, `ASSUMED_NAME_FILING_RECORDED`, `PRIVACY_PAGE_APPROVED`, `TERMS_PAGE_APPROVED` | As ruled | Yes, all false |
| `FACT_CONFIRM_STEP_ENABLED` | The owner confirm step gates checkout | Yes, **true** since kk25 |
| `LANDING_PROOF_RUN` | C1 and C2 met on the shipping build | Yes, 2026-09-29 |

The word "lead" never appears in customer copy. The page says **"quote request"** or **"request"**,
because that is what the form produces. A request is not a job or a customer, and calling it one is
the claim the HomeAdvisor order punished.

Marks used below: **kept** (an approved line or constant, unchanged), **moved** (approved, new
place), **NEW, needs a pin**, **removed**.

## 14.1 Page order

| # | Section | Anchor | Change |
|---|---|---|---|
| 1 | Header and nav | | kept |
| 2 | Hero, with the ownership panel | | kept today, one gated headline |
| 3 | Proof strip | | kept |
| 4 | What your site does on a customer's phone | `#on-a-phone` | NEW, replaces the "Five designs" band |
| 5 | Sample sites (flag) | `#samples` | intro re-cut |
| 6 | How it works | `#how-it-works` | one new step, one gated step |
| 7 | What you get the day you pay | `#what-you-get` | phone line moved to 4, one gated line |
| 8 | Who we build for | `#who-we-build-for` | lead re-cut |
| 9 | Your Google listing and your website | `#listing` | kept |
| 10 | Checked before you see it | `#checked` | rows moved to 4 or removed; the turns-away list stays |
| 11 | Pricing | `#pricing` | kept; one gated card sentence |
| 12 | What we will not do | `#will-not` | kept; one gated line |
| 13 | Questions to ask anyone selling you a website | `#ask-anyone` | kept |
| 14 | Who is behind it | `#about` | kept |
| 15 | Questions | `#questions` | Q8 re-cut, one gated addition |
| 16 | The form | `#get-started` | kept |
| 17 | Footer | | kept |

Why section 4 moves up to third place: it answers the buyer's question with things that are true
today, and it sits in the slot the template band used to take. Section 13.6 stays away from the ladder
(8.4): "What we will not do" still sits between them.

## 14.2 Header and nav

**Kept.** Samples (only while `SAMPLES_GALLERY_APPROVED`), Pricing, Questions, Sign in. No button in
the header. No "Designs" link exists and none is added.

## 14.3 Hero

**Kept today:**
- Eyebrow: K3-H1, "For local businesses across the US" (amended 2026-10-17, issue #35, 2026-11-16, issue #218, and 2026-11-16, issue #240).
- Headline: K3-H2, "See your finished website before you pay for it."
  Amended 2026-11-16 (issue #240, Product review on PR #241): the headline that ships is "Websites for local
  businesses." (it replaced K3-H2 on issue #26 as "Websites for local trade businesses."). The home title
  ("CustomerReady | Websites for local businesses"), the home description ("Websites for local businesses
  anywhere in the US. Foundation is $149 a month, month to month."), the share image line ("Websites for
  local businesses across the US.") and the system mail signature tagline ("Websites for local businesses")
  follow it, and `/start` labels its select "Type of business" with the refusal "Pick your type of
  business.". Recorded as Approved under K3-H1 in docs/03. Prices, Terms and Privacy are unchanged.
- Subhead: K3-H3.
- Button: K3-H5, "Ask for Yours".
- Price line: K3-H4, then `DISCLOSURE_GBP`.
- The panel: `OWN_PANEL_TITLE`, `DOMAIN_IF_WE_REGISTER`, `PANEL_SITE_ROW`, `PANEL_PROFILE_ROW`.

Headline options:

- **A (recommended today): K3-H2, kept.** It is the only headline that is true for every buyer today,
  and it is the acquisition motion: the preview is the pitch.
- **B, NEW, needs a pin. Only under `LEADS_REACH_OWNER`:** "We build and host your website. Quote
  requests from it go to your email."
- C, NEW, **not recommended**: "We build your website. You answer the phone."

Send A now. Switch to B in the commit that makes `LEADS_REACH_OWNER` true. B describes a mechanism and
promises no number. C is the closest to Brendan's words, and it is the best line of the three. But
"you answer the phone" tells a buyer the phone will ring. That is a call promise, which K3-N1 says on
the same page we will not make. Do not send C.

**Coupling, for platform:** `founderNoteSentences` builds the note's second sentence from
`HERO_HEADLINE` with `asStatement`. If B ships, the founder note must import the K3-H2 string
directly, or it renders "You we build and host your website."

Subhead options: **A (recommended): K3-H3, kept.** No new subhead. A phone line in the subhead
would rest on `PHONE_EVERY_PAGE_CONFIRMED`, which is false. And section 4 says it a scroll later,
with its conditions.

Hero art is the designer's. Note W2 and W3 (kk5). The wireframe can show a phone with a bar on it. If
a word such as "Call" appears in the art, it becomes a product shot, and FX2 applies in full.

## 14.4 What your site does on a customer's phone

**Status: NEW section, ready for compliance.** It replaces 13.3, "Five designs", on the page.

Heading options:
- **A (recommended), NEW, needs a pin:** "What your site does on a customer's phone"
- B, NEW, needs a pin: "Built for the phone call"

Send A. It says where, and it promises nothing. B is shorter, but "built for" is a purpose claim
that a reader can take as a result.

Lead, NEW, needs a pin:

> Here is what a customer finds when they open your site on a phone.

Rows, in this order:

1. **Moved, approved:** `GET_PHONE_EVERY_PAGE` under `PHONE_EVERY_PAGE_CONFIRMED`, else
   `GET_PHONE_IF_ANY`. The line moves here from 12.5.
2. **NEW, needs a pin, under `PHONE_EVERY_PAGE_CONFIRMED`:** "When they scroll, a Call button stays at
   the bottom of the screen."
   **Fallback, NEW, needs a pin:** "If you have a phone number, a Call button stays at the bottom of the
   screen when they scroll."
3. **NEW, needs a pin:** "If your number takes texts, a Text button sits beside it."
4. **The speed figure** from `speedFigure` (today "99 to 100"), under C1 exactly as now. **NEW
   caption, needs a pin:** "Phone speed score out of 100, the middle of three runs."
5. **Moved, approved:** the "0" figure and `CHECKED_OFFHOST`, under C2 exactly as now.
6. **Moved, approved:** `CHECKED_NOTE`, then the run's date (`proofDateLabel`). It follows rows 4
   and 5 and renders only when one of them does.
7. **NEW, needs a pin, under `LEAD_CAPTURE_LIVE`:** "A short quote form on your site asks for their
   name, their number and what they need."
8. **NEW, needs a pin, under `LEADS_REACH_OWNER`:** "Each request goes to your email."
9. **NEW, needs a pin, under `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER`:** "Each week you see how many
   requests came in. It counts form requests, not phone calls."

Today rows 1 to 6 render. With every flag on, this section answers the buyer's whole question in
order: they can reach you, it loads fast, a request comes to you, and you can count the requests.

What each row rests on:

- **Row 2:** `.callbar` in `src/lib/render/html.ts` renders `tel:` on every page that has a phone. It
  is sticky inside `.tail`, so it is held off the first screen and pins when the reader scrolls
  (docs/05 6.1, `src/lib/render/fold.browser.test.ts`). It is hidden at 760px and wider, which is why the row
  says "on a phone". It releases at the end of the content, above the footer. "Stays at the bottom of
  the screen" is true for the whole reading of the page. If compliance reads it as "all the way down",
  use "follows them down the page."
- **The brief's "call and text buttons on the first screen" is not used, because it is false.** The bar
  is kept off the first screen by design and by a standing test. The first screen carries the header
  number and the hero action, and the hero action is a call only when the plan names none (`hero()`,
  the fallback). The Text button lives only in the bar.
- **Row 3:** html.ts line 2509: the bar adds `sms:` only when `ctaFor` lists "Text Us", which needs
  `acceptsTexts === true` (`packs.ts`, `gated`). `acceptsTexts` is a confirmable fact (KK6-M1), so the
  owner sets it at the confirm step. A text button sends nothing from us (kk7: INV-7 not engaged).
- **Row 4:** `LANDING_PROOF_RUN`, 2026-09-29, medians 99 to 100 across the five builds of one test
  site. The caption drops "for each design", and the per-design list under the figure
  (`.chk-designs`, theme names and medians) is removed. Lighthouse stays unnamed (C1 condition 3). The
  C1 rule itself is unchanged: every build passes or the row is off. **ADR-0028 changes the renderer
  on every site, so the commit that ships the form re-runs C1 and C2 or turns rows 4 and 5 off (the
  KK8-R1 pattern).** The form's post must stay on our origin, or row 5 comes off.
- **Rows 7 to 9:** none is true today. Each one's wording must match ADR-0028 as built:
  - Row 7's three fields must be the form's fields exactly. If the form asks for something else, the
    row is re-cut.
  - Row 8 assumes email delivery. **If ADR-0028 sends requests by text message, INV-7 blocks it:**
    no SMS before Phase 4, and none without a per-client 10DLC plan Brendan approves.
  - Row 9's count must count what the owner received: after any spam filter, the same number he
    could count in his inbox. It must show weeks with zero. A count that includes spam is an inflated
    result, which is the exact claim 4.6 forbids.
  - "Not phone calls" stays until call counting ships. Counting calls is the Foundation Coming line, "a
    report of your calls and clicks", and it would add an outside load (C2).

## 14.5 Sample sites

**Status: one re-cut, ready for compliance.** Everything else is unchanged and behind
`SAMPLES_GALLERY_APPROVED` (G1 to G5): `SAMPLE_LABEL`, K3-S2 "Look at this sample", SG4 alt text, SG5
noindex, the card's order.

K3-S1's second sentence, "Each site uses the designs and page order we use for that trade.", tells the
buyer there is a fixed set of designs. It is **removed**. The intro becomes, NEW as a whole, needs a
pin (the other four sentences are K3-S1's, verbatim and in order):

> Every business below is made up. The words were written for this gallery. Each site passed the same
> checks a site must pass before its owner sees it. Tap one to look around.

K3-S1's couplings carry over unchanged: sentence two stays while any sample's words came from outside
the production channel, and sentence three stays while no check is skipped for `sample: true`.

## 14.6 How it works

**Status: step 3 NEW, ready for compliance. The gated last step waits on `LEADS_REACH_OWNER`.**
Heading kept: "How it works".

Today:

> **1. We build it first.** (kept, `STEP_BUILD`)
>
> **2. You look at the work.** (kept, `STEP_LOOK`)
>
> **3. You check the facts.** Before you pay, you check each fact your site is built from. If one is
> wrong, you tell us. Plans stay closed while your report is open.
>
> **4.** `STEP_PAY_LIVE` or `STEP_PAY_TEST`, by the live gate (kept, K3-W1 and K3-W2).
>
> **5. After you pay.** (kept, K3-W3: `STEP_AFTER.stays`, `FOUNDATION_PHOTO_SENTENCE` under L10-gg2,
> `STEP_AFTER.cancel`)

Step 3:
- The title "You check the facts." is NEW and needs a pin.
- "Before you pay, you check each fact your site is built from." is NEW and needs a pin.
- "If one is wrong, you tell us." is NEW and needs a pin.
- "Plans stay closed while your report is open." is the second sentence of `FACTS_HELD_LINE` (kk22,
  approved for /account). It is new to this page, so it needs a landing pin, or it is imported by
  sentence the way `firstSentence` derives others.

Step 3 rests on `FACT_CONFIRM_STEP_ENABLED`, which is true: `chooseTierAction` refuses until the facts
are confirmed, and an open report holds checkout until an operator resolves it. It promises no fix
and no turnaround, like `FACTS_HELD_LINE`. It is withdrawn in any commit that turns the flag off.
This is the "you check the facts" step Brendan asked for, and it is the one step that is work for the
owner. The page says so, and Q8 says so.

Under `LEADS_REACH_OWNER`, step 5 becomes:

> **5. It goes live, and requests come to you.** After you pay, your site goes public on your own
> domain. Each request goes to your email. (`FOUNDATION_PHOTO_SENTENCE` under L10-gg2.)
> `STEP_AFTER.cancel`.

- The title "It goes live, and requests come to you." is NEW and needs a pin.
- "After you pay, your site goes public on your own domain." is NEW and needs a pin. It is re-cut in
  the domain-flow commit to match what ships: who registers the domain, and when the site goes
  public. `STEP_AFTER.stays` is withdrawn in that same commit, with `LADDER_LINE.ship` and
  `RANKINGS_NOTHING_MOVES`, as their couplings already require.
- "Each request goes to your email." is 14.4 row 8, one constant.
- Under `LEAD_COUNT_LIVE` as well, 14.4 row 9 follows, as the same constant.

## 14.7 What you get the day you pay

**Status: one gated line, ready for compliance.** Heading kept. Kept in order: `GET_WEBSITE`;
`GET_PAGES` under `PAGE_SET_RULE_CONFIRMED`; `GET_CHECKED` or `GET_CHECKED_HOME`; `GET_HOSTING`;
`GET_PHOTO_LINK` under L10-gg2; then `LADDER_LINE.ship` and `LADDER_LINE.coming`.

**Moved:** the phone line (K3-D3 or its fallback) goes to 14.4 row 1. It is not printed twice.

**NEW, needs a pin, under `LEAD_CAPTURE_LIVE`:** "A quote form on your site sends each request to your
email."

This line needs only `LEAD_CAPTURE_LIVE`, not public: it is an inventory line (PS1), true of the form
on a private link. It says nothing about who will use the form. The same sentence joins the Foundation
ship line (14.10), so there is one constant and one pin.

## 14.8 Who we build for

**Status: lead re-cut, ready for compliance.** The heading `WHO_HEADING` is kept, and all five
`WHO_ROWS` are kept. The emergency row already leads with "when you answer calls".

Lead options:
- **A (recommended), NEW, needs a pin:** "Each kind of business has its own must-haves."
- B: `WHO_LEAD`, kept: "Each kind of business gets its own page order and its own must-haves."

Send A. "Its own page order" tells the reader there is a fixed layout per trade, which is the template
fact Brendan asked us to stop telling. The rows still carry the must-haves, and each one is a gate
blocker.

## 14.9 Your Google listing and your website

**Kept, unchanged** (13.4, kk4 PASS). It answers the buyer's next question, "will my site get me
found", with the honest split between the profile and the site. If the page runs over budget, this is
the first band to fold into FAQ 6.

## 14.10 Checked before you see it, and pricing

**Checked before you see it.** Heading kept. What stays: `TURNS_AWAY_HEADING`, the four
`TURNS_AWAY` lines and `TURNS_AWAY_CLOSE`. Rows 2 and 4, and the note, moved to 14.4. Row 3 (the
"135 of 135" figure and `CHECKED_CONTRAST`) is **removed**: "versions of our designs" with a count is
the template fact. The test behind it stays in the suite, so only the page line goes.

**Pricing: prices unchanged.** Kept: the heading "Pricing", `PRICING_LINE` (K3-P1), and `TierLadder`
exactly as approved (`TIER_SUMMARIES`, `LADDER_LINE`, the footer line, `DISCLOSURE_GBP`), with no
recommendation mark (PS5).

Under `LEAD_CAPTURE_LIVE`, Foundation's ship line gains the 14.7 sentence at the end, "A quote form on
your site sends each request to your email." It goes in `TIER_SUMMARIES` in `src/app/_lib/billing/copy.ts`,
ruled under PS1 in the commit that ships the form. Growth and Command read "Everything in Foundation",
so `PRICING_LINE` stays true. If the form ships to some tiers and not others, `PRICING_LINE` is
withdrawn in that commit (T3), and the tier extras question (12.7.1) reopens.

## 14.11 What we will not do

**Kept:** the heading, K3-N1 to K3-N3, `DOMAIN_IF_WE_REGISTER`, and K3-N4 to K3-N7. K3-N1, "We will not
promise you a ranking or a number of calls.", is the line that keeps this page honest, and it stays
near the top of the list.

**NEW, needs a pin, under `LEAD_CAPTURE_LIVE`:** "We will not sell your quote requests or send them to
anyone else."

This is the most useful sentence in the section for this buyer, who has paid lead marketplaces for
leads sold to three other contractors. It ships only with a structural guarantee in ADR-0028, and a
test that proves it:
- a request is delivered to the tenant's owner and to no other address;
- it is never written to a prospect, interest or outbound table;
- it is never used in any model context.

**Considered, not added:** "We will not count a request twice or count spam." It is true only if
14.4 row 9's condition holds, so that condition carries it instead.

## 14.12 Questions to ask, and who is behind it

**13.6 kept, unchanged.** Optional, **not recommended** for word budget, NEW, needs a pin, under
`LEAD_CAPTURE_LIVE`: "Who else gets my quote requests?" answered by the 14.11 line. It is a fair
question for this buyer to ask a vendor, but it repeats 14.11 a screen apart.

**12.9 founder note, kept verbatim** (kk10): `FOUNDER_HEADING`, KK10-N1, K3-H2 as a statement,
K3-N4's first sentence, `OFFER_EXPORT_SITE`, and KK10-N2. See the coupling in 14.3 if headline B
ships.

## 14.13 Questions

**Kept:** Q1 (Google, then `DISCLOSURE_GBP`'s first sentence), Q2 as approved, Q4 domain, Q5 cancel (the
cancel line, `EXPORT_PROFILE`, `OFFER_EXPORT_SITE`: three paragraphs, profile first, never merged, no
time on the site sentence), Q6 rankings, Q9 locations, and Q10 terms (only with both page flags). Q3
stays off under `QA_EVERY_PAGE_CONFIRMED`. Q7 stays out: cancel timing is still Brendan's, and "Cancel
anytime" with no money-back guarantee is the rule.

**Q2, an added paragraph.** NEW, needs a pin. Only under `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER`.
It goes after the approved answer, which stays word for word:

> Your site counts its quote requests, and you see the number each week. You can judge it by that.

This is as close to "prove it works" as we can honestly get: we show him the number and let him judge
it. "We have no customer results to show you yet." stays until a result exists and comes here first
(K3-Q2's coupling).

**Q8, re-cut.** The question "How much of my time does it take?" is kept. Answer, NEW, needs a pin:

> You look at your site and check its facts before you pay. After that, we host it, and you don't have
> to touch it. We haven't timed the first part with a real owner yet, so we won't give you a number.

Why:
- The approved short answer leaves out the confirm step, which is now real and required
  (`FACT_CONFIRM_STEP_ENABLED`).
- The long answer waited on a read inbox only to make "tell us if a fact is wrong" true. The confirm
  step's report form is now that channel, with no email needed. The office rules whether that meets
  K3-Q8's condition. If it does not, the approved short answer stays.
- "You don't have to touch it" is true today: hosting runs without any act by the owner, and photos
  are optional.

The sentence leaves out three things on purpose. A fact that changes later, such as new hours, needs
him to tell us. A failed card needs him to update it. And we make no promise to keep the site current
on our own. It must never become "we keep it up to date" until a build does that.

**Optional, not recommended:** "Where do quote requests go?", which repeats 14.4 row 8 and 14.11.

## 14.14 The form and the final call to action

**Kept, unchanged: version T.** `FORM_HEADING` "Want to see yours?", `INTEREST_BEFORE_SUBMIT`,
`FORM_BUTTON` "Save My Request", `FORM_FINE_PRINT`, the Privacy link under `PRIVACY_PAGE_APPROVED`,
and after submit `FORM_SENT_HEADING` and `INTEREST_AFTER_SUBMIT`.

No lead line goes near the form. The form builds nothing today ("We're not building sites from this
form yet."). A line about quote requests beside it would tell a visitor he is signing up for leads
from a form that records his name. The final call to action changes only with version L, under R1
to R8, when "See Yours First" returns.

## 14.15 Footer

**Kept, unchanged.**
- KK10-E1 renders now. KK10-E2 and `FOOTER_SERVICE_LINE` render only under
  `ASSUMED_NAME_FILING_RECORDED`, together, and E1 goes in that same commit.
- K3-G1.
- The links: Sample sites under its flag, Terms and Privacy under theirs, and Sign in.
- The contact address only under `CONTACT_INBOX_LIVE`.
- No address item.

## 14.16 Approved lines removed by v5

Removed from the page. The constants may stay in `landing-copy.ts` until platform removes the
imports, with the pin tests re-pointed to say they are absent.

| Line | Where it was | Why |
|---|---|---|
| "Five designs, made by hand" (`DESIGNS_HEADING`) | 13.3, kk4 | Brendan: do not show the templates |
| "The software picks the design that fits your trade. It does not make up colors or layouts. Each design comes in 27 versions." (`designsLead`) | 13.3, kk4 | Same |
| "A dark page with heavy capitals. For roofing, concrete, auto and marine." | 13.3 caption, ironwood | Same |
| "A warm white page with serif headings. For showrooms and offices." and "A warm white page with serif headings. For showrooms." (`HARBOR_CAPTION_NO_OFFICES`) | 13.3 caption, harbor | Same |
| "A white page with rounded cards. It fits almost any business." | 13.3 caption, foundry | Same |
| "Warm paper and a centered crest. For family businesses with a long history." | 13.3 caption, heritage | Same |
| "Tight type and price tables. For call-out trades, where your hours decide the call." | 13.3 caption, dispatch | Same |
| The five theme names as labels, and the "Aa" specimens (`ThemeShowcase`) | 13.3 band, kk5 S1 | Same. kk5's S1 test ("every `content:` value is exactly Aa") becomes "no `content:` value", or the office re-rules it |
| "Phone speed score, middle of three runs, for each design." (`CHECKED_SPEED`) | 13.5 row 2, kk4 | Replaced by 14.4 row 4's caption |
| The per-design list under the speed figure: five theme names with their medians (`.chk-designs`) | 13.5 row 2 | A per-design proof row |
| "135 of 135" with "Versions of our designs that pass the AA contrast test for readable text." (`CHECKED_CONTRAST`) | 13.5 row 3, kk4 | Counts the design versions |
| "Each site uses the designs and page order we use for that trade." (K3-S1, sentence 2) | 12.4 intro | Names the fixed designs. K3-S1 is replaced as a whole by 14.5 |
| "Each kind of business gets its own page order and its own must-haves." (`WHO_LEAD`) | 13.2 lead | Recommended out (14.8 A). It stays if the office refuses A |
| "You look at your site. We haven't timed that with a real owner yet, so we won't give you a number." (`FAQ_TIME.withoutAddress`) | 12.10 Q8 | Replaced by 14.13. It stays if the new Q8 is refused |
| "Today, your site stays at the private link." (`STEP_AFTER.stays`) | 12.6 step 5 | **Not removed today.** It goes only in the commit that makes a site public at purchase |

Not removed: `GET_PHONE_EVERY_PAGE` and `GET_PHONE_IF_ANY` move to 14.4. `CHECKED_OFFHOST` and
`CHECKED_NOTE` move to 14.4. The turns-away lines stay where they are. "Cancel anytime", the cancel
cell and every export line are untouched.

## 14.17 Every NEW sentence, verbatim, for compliance

Ids are growth's working labels. The office assigns its own.

| Id | Text | Where | Renders |
|---|---|---|---|
| V5-H1 | "We build and host your website. Quote requests from it go to your email." | 14.3, headline B | `LEADS_REACH_OWNER` |
| V5-H2 | "We build your website. You answer the phone." | 14.3, headline C | Never: growth does not recommend it. Listed so the office can rule on it |
| V5-S1 | "Every business below is made up. The words were written for this gallery. Each site passed the same checks a site must pass before its owner sees it. Tap one to look around." | 14.5 | `SAMPLES_GALLERY_APPROVED` |
| V5-P1 | "What your site does on a customer's phone" | 14.4 heading A | Now |
| V5-P1b | "Built for the phone call" | 14.4 heading B | Alternate only |
| V5-P2 | "Here is what a customer finds when they open your site on a phone." | 14.4 lead | Now |
| V5-P3 | "When they scroll, a Call button stays at the bottom of the screen." | 14.4 row 2 | `PHONE_EVERY_PAGE_CONFIRMED` |
| V5-P3b | "If you have a phone number, a Call button stays at the bottom of the screen when they scroll." | 14.4 row 2 fallback | Now, while P3 is off |
| V5-P4 | "If your number takes texts, a Text button sits beside it." | 14.4 row 3 | Now |
| V5-P5 | "Phone speed score out of 100, the middle of three runs." | 14.4 row 4 | C1, as today |
| V5-P6 | "A short quote form on your site asks for their name, their number and what they need." | 14.4 row 7 | `LEAD_CAPTURE_LIVE`. The fields must equal ADR-0028's |
| V5-P7 | "Each request goes to your email." | 14.4 row 8, 14.6 step 5 | `LEADS_REACH_OWNER`. Email only (INV-7) |
| V5-P8 | "Each week you see how many requests came in." | 14.4 row 9, 14.6 step 5 | `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER` |
| V5-P9 | "It counts form requests, not phone calls." | 14.4 row 9 | Same as P8. Withdrawn when calls are counted |
| V5-W1 | "You check the facts." | 14.6 step 3 title | Now (`FACT_CONFIRM_STEP_ENABLED`) |
| V5-W2 | "Before you pay, you check each fact your site is built from." | 14.6 step 3 | Now |
| V5-W3 | "If one is wrong, you tell us." | 14.6 step 3 | Now |
| V5-W4 | "Plans stay closed while your report is open." | 14.6 step 3 | Now. kk22 text, new to this page |
| V5-W5 | "It goes live, and requests come to you." | 14.6 step 5 title | `LEADS_REACH_OWNER` |
| V5-W6 | "After you pay, your site goes public on your own domain." | 14.6 step 5 | Site public at purchase. Re-cut in the domain-flow commit |
| V5-D1 | "A quote form on your site sends each request to your email." | 14.7, and Foundation's ship line (14.10) | `LEAD_CAPTURE_LIVE` |
| V5-B1 | "Each kind of business has its own must-haves." | 14.8 lead A | Now |
| V5-N1 | "We will not sell your quote requests or send them to anyone else." | 14.11 | `LEAD_CAPTURE_LIVE`, with the structural test |
| V5-A1 | "Who else gets my quote requests?" | 14.12, optional | `LEAD_CAPTURE_LIVE`. Not recommended |
| V5-Q2 | "Your site counts its quote requests, and you see the number each week. You can judge it by that." | 14.13, Q2's added paragraph | `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER` |
| V5-Q8 | "You look at your site and check its facts before you pay. After that, we host it, and you don't have to touch it. We haven't timed the first part with a real owner yet, so we won't give you a number." | 14.13, Q8 | Now |
| V5-Q11 | "Where do quote requests go?" | 14.13, optional | `LEADS_REACH_OWNER`. Not recommended |

Rendering today: V5-P1, P2, P3b, P4, P5, W1 to W4, B1 and Q8, about 120 words. They replace about
110 words removed in 14.16, so the page stays near its 900-word budget. With every flag on, add about
80 words.

Checked against the rules: no em or en dash; no Hibu claim, named or unnamed; no competitor named; no
ranking, call or lead-volume promise; no Google association; no "leads" in customer copy; no line
reveals a theme, a theme count or a version count; the two export sentences untouched; and nothing
with a bracket.

For ADR-0028 (the architect's), the questions this copy depends on:
- Which fields the form asks for.
- Delivery by email through `providers().email`. A request to an owner is transactional and never
  touches the outbound stack (INV-8).
- The spam rule, and what the count counts.
- Where the owner sees the count, and that zero weeks show.
- The no-share guarantee and its test.
- The notice on the tenant's form for the person submitting it (PV rules, retention).
- That the request never enters a model context or a prospect table.

---

# 15. Landing v6: modeled on a lead-generation agency page

**[DRAFT, PENDING COMPLIANCE. Written by growth, sprint mm1, 2026-10-01. Nothing new here is approved,
pinned or wired.]** Brendan, in writing: "I want a marketing site similar to
https://designbox.co.uk/lead-generating-websites/. I feel like it includes the visuals and information
necessary." The page was fetched and read on 2026-10-01. This section takes its structure and visual
rhythm and fills it only with what is true for us today, or true once a named flag flips. It is words
and drawing briefs only. The designer owns layout, and the office owns every pin.

Rules that bind this section, on top of sections 12 to 14:

- Every approved line is reused by its constant or pin name, never retyped. A line marked **NEW,
  needs a pin** renders nowhere until the office quotes it as `Approved:`.
- The word "lead" never appears in customer copy (14.0). Designbox says "enquiry". We say "request" or
  "quote request".
- No competitor is named, and that includes designbox. The Hibu twelve-month claim stays banned,
  named or unnamed.
- No number, name, rating, notification or result is drawn unless it is a labeled sample under SG1 to
  SG9 and FX2. The signal motif never shows a count or a caller (ll1, Part 1).
- The brief's "five trade layouts" is **not** used as a phrase or a count. Brendan's ll1 decision
  stands: the page does not reveal a fixed set of designs (14.16). The trades appear only as the five
  `WHO_ROWS`, which name kinds of business and their must-haves.
- Word budget stays near 900 with every answer open. Today v6 adds about 10 rendered words. With every
  flag on, it adds about 110.

## 15.0 Flags used

Every flag below already exists, except one, which is marked proposed.

| Flag | What it gates here | Today |
|---|---|---|
| `LEADS_REACH_OWNER` | Derived: `LEAD_CAPTURE_LIVE && PURCHASE_INCLUDES_DOMAIN_FLOW`. The quote form column, the request timeline band, the requests row in the ownership band, V5-H1 | false |
| `LEAD_CAPTURE_LIVE` | V5-N1 in the refusals | false |
| `LEAD_COUNT_LIVE` | The weekly count lines (V5-P8, V5-P9, V5-Q2), always together with `LEADS_REACH_OWNER` | false |
| `SAMPLES_GALLERY_APPROVED` | The sample row, the hero product shot (FX2), the nav and footer sample links | false (G1 to G5, KK23-PB1b, the tallypine re-record) |
| `TERMS_PAGE_APPROVED` | The requests ownership row, because it rests on T1's role split, which counsel confirms | false |
| `PHONE_EVERY_PAGE_CONFIRMED`, `PAGE_SET_RULE_CONFIRMED`, `QA_EVERY_PAGE_CONFIRMED` | As in 14 | false |
| `FACT_CONFIRM_STEP_ENABLED` | Step 3 of How it works | true |
| `photoLinkShips` (L10-gg2), the live checkout gate | As in 14 | as in 14 |
| `CONTACT_INBOX_LIVE`, `PRIVACY_PAGE_APPROVED`, `ASSUMED_NAME_FILING_RECORDED` | Footer, as in 14.15 | false |
| `FOUNDER_PHOTO_APPROVED` (**proposed**, new) | One photo of Brendan in the founder note. True only when Brendan says yes in writing and picks the photo, and the office rules on it | does not exist |

## 15.1 The mapping: every designbox element, and what we do with it

**ADOPT** means it is true for us, in our approved wording. **ADAPT** means we keep the device and
fill it with our real facts. **GATE** means it is true once the named flag flips. **REFUSE** gives the
reason.

### Header and chrome

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| H1 | Logo | ADOPT | Our logo, linked to `/` |
| H2 | Nav: Strategy, Web design, Marketing, Work, About us, Blog | ADAPT | Samples (under `SAMPLES_GALLERY_APPROVED`), Pricing, Questions, Sign in (14.2). We have no blog and no about page |
| H3 | "Request a quote" button in the header | REFUSE | 12.2: a second ask in the header reads as a pitch to this buyer. The hero button is one scroll away |
| H4 | Phone number in the header | REFUSE | There is no CustomerReady number (Brendan, ll1). A call control on our own page is refused outside the illustration (ll1), and it couples to K3-N6 |
| H5 | Phone and quote bar stuck to the bottom on mobile | REFUSE | Same two reasons as H3 and H4 |
| H6 | Cookie banner | REFUSE, not needed | We load no analytics or ad tag and make 0 off-host requests. The page says nothing about it: a statement about our own tracking belongs on the privacy page (PV) |

### Hero

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 1.1 | Headline "Lead generation websites for service businesses" | ADAPT | K3-H2 now. V5-H1 under `LEADS_REACH_OWNER`. "Lead" is barred (14.0) |
| 1.2 | Subhead: "making the phone ring and the enquiry form fill" | REFUSE | That is a call and volume promise (K3-N1). Ours is K3-H3 |
| 1.3 | Button "Tell us about your project" | ADAPT | K3-H5 "Ask for Yours", then K3-H4 and `DISCLOSURE_GBP` |
| 1.4 | "5.0", "Read our 52 reviews on Google" | REFUSE | We have no reviews of our own on Google. A rating beside the word Google is also an association risk (K3-N2). The price line sits in this slot |
| 1.5 | Eight website mockups | GATE `SAMPLES_GALLERY_APPROVED` + FX2 | One sample, laptop and phone, the SG4(a) bar in frame, `SAMPLE_LABEL` as the caption. Eight is refused: FX2 rules one shot with one caption, and a wall of made-up businesses reads as a client list (SG8). Today: the text-free phone wireframe (W1 to W3) |

### Portfolio carousel

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 2.1 | "Our work" carousel | GATE `SAMPLES_GALLERY_APPROVED` | The sample cards (12.4, V5-S1) |
| 2.2 | An outcome figure on each card ("+66.67% increase in qualified leads") | REFUSE | We have no customers and no measured outcomes (K3-Q2). SG8 bars calling a sample a result or a case study |
| 2.3 | Story lines ("A ten-year partnership") | REFUSE | SG8, and we claim no tenure |
| 2.4 | Tags (industry, services bought) | ADAPT | The trade in plain words, nothing else (12.4). We sell one thing, so there are no service tags |
| 2.5 | "See all our work" | ADAPT | A link labeled "Sample sites" (the footer's existing label) to `/samples`, under the flag |

### Attract, Convert, Respond

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 3.1 | Heading "Turn visitors into enquiries" | REFUSE | A conversion outcome. Ours: V5-P1 and V5-P2 |
| 3.2 | Attract: "Found by the right people", a drawn search result with five stars, "5.0 (47)" | REFUSE | It implies ranking (K3-N1), draws a fake rating and count, puts us beside Google (K3-N2), and no plan includes profile work today (`LISTING_PROFILE.noWork`). The honest "found" answer is the listing band (15.12) |
| 3.3 | Convert: a drawn form (Name, Phone, "What do you need?"), "Send my enquiry", "Thanks Dan, we'll call you within the hour" | GATE `LEADS_REACH_OWNER` | V5-P6, with a text-free form drawing. Refused inside it: a name, a reply time (LF9: the sent page states none), and a confirmation toast |
| 3.4 | Respond: "Every lead answered, instantly", "Instant reply sent to Dan", "Added to your CRM", "Reminder set" | REFUSE | We never message the person who asked (ADR-0028: no autoresponder; LF3: never a copy to the requester). We have no CRM link and no reminders. "Instantly" is false: delivery runs after the request is stored, with retries (ll3, S2's "on its way") |
| 3.5 | "Leads this month 2324" | GATE `LEAD_COUNT_LIVE` + `LEADS_REACH_OWNER`, words only | V5-P8 and V5-P9. A figure is refused in any drawing: an invented count is the outcome claim, and ll1 Part 2 bars a benchmark, trend or value |
| 3.6 | The three-column device | ADAPT | Call and Text buttons (now), the quote form (gated), the measured figures 99 to 100 and 0 (now). Designbox's "Respond" becomes its own band (15.9), because what happens to a request is a sequence, not a column |

### Industries

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 4.1 | Heading "Built around what you do" and its lead | ADAPT | `WHO_HEADING` and V5-B1 |
| 4.2 | Fifteen industry cards | ADAPT | The five `WHO_ROWS`, each with its pack icon. Refused: restaurants, hotels, leisure, venues, recruitment, manufacturing, cleaning, landscaping (no pack, or not named on the landing); clinics and dental (`medical_dental` stays off the landing, and LF4 gives it no form); legal (PB1, the counsel hold); accountants and finance ("Accounting" refused in kk4, "Bookkeeping." only) |
| 4.3 | A photo on each card | REFUSE | No photograph on our own page (landing-system 3.9). Stock is never representational (INV-29). A customer's photo never appears in our marketing (U6) |
| 4.4 | Outcome lines ("nervous searches into appointments") | REFUSE | Ours is each pack's must-have, and each one is a gate blocker |

### Process

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 5.1 | Heading and "you'll always know what's happening" lead | ADAPT | "How it works", kept. No lead line |
| 5.2 | Five stages | ADOPT the device | Our five steps, which are five while `FACT_CONFIRM_STEP_ENABLED` is true |
| 5.3 | Stage bullets: kick-off call; two revisions; staging walkthrough; CMS training and videos; 30 days of support; redirects and SEO migration | REFUSE | No sales call (K3-N6). We offer no revision count, no owner editing tool, no training and no support term, and no inbox is proven read (`CONTACT_INBOX_LIVE` false). Nothing moves and nothing is redirected (`RANKINGS_NOTHING_MOVES`) |
| 5.4 | "You'll see and approve everything before we write a single line of code" | ADAPT | `STEP_LOOK` and V5-W1 to W4: he sees the finished site and checks its facts before he pays |
| 5.5 | An illustration per stage | ADAPT | One text-free drawing per step (15.7) |

### What you get

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 6.1 | Heading "Everything you need to win more work" | REFUSE | An outcome. Ours: `WHAT_YOU_GET_HEADING` |
| 6.2 | Lead: "your hardest-working salesperson", "capture, track and follow up every enquiry" | REFUSE | Tracking and follow-up do not exist, and the line is an outcome |
| 6.3 | Enquiry forms that convert | GATE `LEADS_REACH_OWNER` | V5-D1, `GET_QUOTE_FORM` |
| 6.4 | Click-to-call everywhere | ADOPT | K3-D3 or its fallback, in the phone band. 14.7: not printed twice |
| 6.5 | Live chat and WhatsApp | REFUSE | None. A chat widget is a third-party load (INV-30, C2), and we never message a requester |
| 6.6 | Online booking | REFUSE | None |
| 6.7 | Automatic follow-ups | REFUSE | We never message a requester. A text to one would also engage INV-7 |
| 6.8 | Lead alerts, instantly | GATE `LEADS_REACH_OWNER` | V5-P7 `REQUESTS_TO_EMAIL`. "Instantly" refused (3.4) |
| 6.9 | CRM integration | REFUSE, ADAPT the owner side | No CRM. What is true is the owner's request list with delete and a CSV download (ll4), under `LEADS_REACH_OWNER` (15.9, 15.10) |
| 6.10 | Reviews front and centre, pulled from Google, "5.0 on Google" | REFUSE | Places is identity-only (INV-21, INV-22). SG7 bars a review shape. Review requests are Coming |
| 6.11 | Local SEO built in | REFUSE | A search claim on the page that says K3-N1. It is not in our material list, and it would need the seo-engineer's proof and a pin |
| 6.12 | Service area pages | REFUSE | No pipeline stage writes town pages. INV-15's gate, 12.7.1 candidate 1 only |
| 6.13 | Ad landing pages, A/B tested | REFUSE | None |
| 6.14 | Instant quote tools | REFUSE | None. A calculator states prices that are not in `business_facts` (INV-9) |
| 6.15 | Case studies | REFUSE | None |
| 6.16 | Accreditation badges | REFUSE badges, ADAPT the license | Third-party marks, and INV-9 bars a certification not in `business_facts`. The license line is already in the roofing row of `WHO_ROWS` (INV-11) |
| 6.17 | Offers and seasonal promotions ("SPRING20") | REFUSE | No promotions feature. `freeOffers` waits on KK7-F1 |
| 6.18 | Conversion tracking ("+24%") | REFUSE | None. It would add an outside load (the C2 row comes off) and draw an invented result |
| 6.19 | Repeat work automation | REFUSE | It messages customers. Review requests are Coming, and reminders are nothing |
| 6.20 | Fast and secure, "98" | ADOPT | The speed figure "99 to 100" with V5-P5, in the phone band. `GET_HOSTING` in the grid |
| 6.21 | (ours, no designbox match) | ADOPT | `GET_WEBSITE`, `GET_PAGES` (flag), `GET_CHECKED_HOME`, `GET_PHOTO_LINK` (L10-gg2), `LADDER_LINE.ship` and `.coming` |

### From first click to booked job

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 7.1 | Heading "From first click to booked job", and the "slow replies and lost voicemails" lead | REFUSE wording, GATE the device | "Booked job" is an outcome. Ours, under `LEADS_REACH_OWNER`, is a request's path (15.9) |
| 7.2 | "New enquiry, Dan, boiler service, just now" on a phone notification | ADAPT | Step 1, the form, drawn with no text. Refused: a name, a notification, a time |
| 7.3 | "Auto-reply sent to Dan, we'll call you within the hour" | REFUSE, ADAPT | We never message a requester. What he does see is our sent page (ll3b, LC-S2), described in NEW words |
| 7.4 | "Dan booked, Tuesday 9am, added to your calendar" | REFUSE, ADAPT | No booking or calendar. Ours: the email to the owner and the account list |
| 7.5 | "New 5-star Google review" | REFUSE | No review requests yet, a star shape, and INV-4 discipline |
| 7.6 | "Job done. Next lead incoming." | REFUSE | A volume promise |
| 7.7 | A mid-page "Tell us about your project" button | REFUSE | One ask per page outside the ladder's own buttons, the 12.2 reasoning |

### Owned and marketed

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 8.1 | Heading "Built to be owned, built to be marketed" | ADAPT | `OWN_PANEL_TITLE` "What we never own" becomes the band heading |
| 8.2 | "WordPress, owned by you", with the WordPress logo | ADAPT the claim, REFUSE the logo | The three ledger rows: domain, site, Google profile. A vendor logo implies a partnership, and the owner has no editing tool |
| 8.3 | Hosting named as Google Cloud | REFUSE | Naming a host on the landing reads as a partner mark. The processors are named where the law asks (P10, PV4). `GET_HOSTING` carries hosting |
| 8.4 | "Ready for marketing from day one": tracking, analytics | REFUSE | None built. Our fact is the opposite: 0 files from another company's server (C2), in the phone band |
| 8.5 | "Ownership from day one" | ADAPT | `DOMAIN_IF_WE_REGISTER` (conditional, never "your domain"), `PANEL_SITE_ROW`, `PANEL_PROFILE_ROW`. The export pair stays in FAQ 5 and the Ask band: two sentences, profile first, never merged, no time on the site sentence |
| 8.6 | (ours) the owner's requests | GATE `LEADS_REACH_OWNER` + `TERMS_PAGE_APPROVED` | One NEW row (15.10) |

### Case studies

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 9.1 | "Real websites, real results", before and after screenshots, outcome percentages | REFUSE | No customers and no measured outcomes. "We have no customer results to show you yet." (K3-Q2) stays until a result exists and comes to the office first. SG8 |
| 9.2 | The slot | ADAPT | "Checked before you see it" with "What our check turns away": the one proof we hold that is not a customer's |

### Integrations

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 10.1 | Twenty-four partner logos | REFUSE | Partnerships and integrations we do not have. INV-30 |

### Already have a website

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 11.1 | "Rebuild without losing your rankings" | REFUSE the promise, ADAPT the slot | We have no migration service, and our own approved answer says anybody who promises that is guessing (`FAQ_RANKINGS.before`). The slot takes the listing band with a NEW eyebrow |
| 11.2 | "We rebuild from" Wix, Squarespace, GoDaddy and others | REFUSE | No competitor is named, and we migrate from nothing |
| 11.3 | "What stays protected" checklist | REFUSE | None of it is built |
| 11.4 | "Your current site stays live" | ADAPT | `RANKINGS_NOTHING_MOVES`: "We don't change anything on your current site", approved, already in the band |

### Why us

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 12.1 | Projects, websites launched, clients who stay year on year | REFUSE | No client counts and no retention. ADAPT: the proof strip's four cells are our stat row |
| 12.2 | "Bread and butter", ten years | REFUSE | Tenure. The founder note claims none |
| 12.3 | "You talk to the people doing the work, no account managers" | REFUSE as a staff fact | Not recorded in the repo (12.9, left out). ADAPT: KK10-N1 and K3-N6 |
| 12.4 | "We think beyond the build: SEO, speed, conversion" | ADAPT | The speed figure only |
| 12.5 | "In it for the long haul", retention | REFUSE, ADAPT inverted | K3-N7 "We will not charge you to leave." and the strip's cancel cell |
| 12.6 | Three team photos | REFUSE, one GATE | No team, and no photograph on our page. One photo of Brendan only, under `FOUNDER_PHOTO_APPROVED` (proposed), on his written yes and his pick (12.9). U6 still bars any customer's photo |

### Ask the AI

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 13.1 | "See what AI has to say about us", buttons to four AI products with a pre-filled question | REFUSE | An answer we cannot see becomes a claim made from our page. A model can invent customers, ratings or a Google tie, and one button puts "Google" beside our name. Four outbound links to third parties. ADAPT: "Questions to ask anyone selling you a website" (kk4 13.6), where the buyer checks his own contract, and `FAQ_DOMAIN.rest`'s "You can check that at the registrar yourself." |

### Beyond the build

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 14.1 | Six services: SEO, AI search, Google Ads "managed by a Google Partner", website care, Meta ads, email marketing | REFUSE | We sell none of them, and a Google Partner line is what K3-N2 refuses |
| 14.2 | The device | ADAPT | The pricing ladder, each card with its Coming line verbatim from `TIER_SUMMARIES` (Google profile kept current and posted to, review requests, a report of calls and clicks, new service pages, drafted review replies, directory listings, articles, more locations). No separate band of Coming services with pictures: SG7 and PS6 bar a Coming item shown as working, and a mini visual is exactly that |
| 14.3 | (ours) published prices | ADOPT | `PRICING_LINE`, `TierLadder`, the footer line, `DISCLOSURE_GBP`. Designbox publishes no prices. This is our largest difference from it |

### Questions

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 15.1 | "Questions we're asked most" | ADAPT | "Questions", kept |
| 15.2 | "Ask us anything on a quick call, no obligation" | REFUSE | K3-N6 |
| 15.3 | How much does it cost? | ADAPT, no new question | `ASK_PRICE` and the ladder answer it. A priced answer would also need `DISCLOSURE_GBP` beside it |
| 15.4 | How long does it take to build? | REFUSE | Unmeasured: no live model run yet |
| 15.5 | Will it actually generate leads? | ADOPT | K3-Q2, then V5-Q2 under its two flags |
| 15.6 | What types of businesses? | ADAPT | The who band answers it. No question added |
| 15.7 | What features can I expect? | REFUSE | Its list is mostly things we do not have |
| 15.8 | Will I own my website? | ADOPT | Q4 and Q5, kept |
| 15.9 | Can I update it myself? | REFUSE | No owner editing tool, and no post-purchase channel today. Raised in 15.15 |
| 15.10 | What happens after it goes live? | ADAPT | How it works, the last step |
| 15.11 | Why choose us? | ADAPT | The founder note |
| 15.12 | How should we compare agencies? | ADOPT the device | The Ask band |

### The rest

| # | Designbox element | Verdict | Ours, or why not |
|---|---|---|---|
| 16.1 | A 200-word agency description (tenure, certification, host) | REFUSE | Word budget, tenure, certification |
| 17.1 | "Ready for a website that wins you work?" | REFUSE | An outcome, in a rhetorical question. Ours: K3-F1 "Want to see yours?" with `INTEREST_BEFORE_SUBMIT` and K3-F2 |
| 17.2 | "Honest advice and a realistic figure, usually within one working day" | REFUSE | No reply time (U2, PV1), and the form builds nothing yet (F1) |
| 17.3 | "Call" and a phone number beside the final button | REFUSE | No number |
| 17.4 | Rings behind the final ask | ADOPT | landing-system 3.7, the second large use of the signal |
| 18.1 | Footer: "Let's start a conversation." | REFUSE | A conversation is a call (K3-N6) |
| 18.2 | Email | GATE `CONTACT_INBOX_LIVE` | KK10-C1 |
| 18.3 | Phone | REFUSE | No number |
| 18.4 | Social icons | REFUSE | None exist |
| 18.5 | Partner badges, including Google Partner | REFUSE | K3-N2, and partnerships we do not have. ADOPT K3-G1 "CustomerReady is not affiliated with Google." |
| 18.6 | Office address | REFUSE today | No address item (kk10). PV1 waits on Brendan |
| 18.7 | Company and VAT numbers | ADAPT | KK10-E1 now. KK10-E2 and `FOOTER_SERVICE_LINE` under `ASSUMED_NAME_FILING_RECORDED` |
| 18.8 | Privacy, cookie policy, terms | GATE, one REFUSE | Privacy and Terms under their flags. No cookie policy: there is nothing for one to cover |

## 15.2 Page order

Designbox's order, with our bands in its slots. Two departures, both forced: pricing exists (designbox
has none), and the Ask band may not sit next to the ladder (8.4), so the refusals and the founder note
sit between them.

| # | Section | Designbox slot | Anchor | Renders | Change from v5 |
|---|---|---|---|---|---|
| 1 | Header and nav | Header | | now | kept |
| 2 | Hero | Hero | | now | the ownership panel moves to 10 |
| 3 | Proof strip | Hero rating and why-us stats | | now | kept |
| 4 | Sample sites | Portfolio carousel | `#samples` | `SAMPLES_GALLERY_APPROVED` | kept, a row of cards |
| 5 | What your site does on a customer's phone | Attract, Convert, Respond | `#on-a-phone` | now as two columns, three under `LEADS_REACH_OWNER` | columns; rows 8 and 9 move to 9 |
| 6 | Who we build for | Built around what you do | `#who-we-build-for` | now | moved up, cards |
| 7 | How it works | Five-stage process | `#how-it-works` | now | a drawing per step |
| 8 | What you get the day you pay | Feature grid | `#what-you-get` | now | a drawing per card |
| 9 | What happens when someone sends a request | First click to booked job | `#requests` | `LEADS_REACH_OWNER` | NEW band |
| 10 | What we never own | Built to be owned | `#own` | now | the hero panel, moved, as a band |
| 11 | Checked before you see it | Case studies | `#checked` | now | moved before the listing band |
| 12 | Your Google listing and your website | Already have a website | `#listing` | now | NEW eyebrow |
| 13 | Pricing | Beyond the build | `#pricing` | now | kept |
| 14 | What we will not do | Why us, reasons | `#will-not` | now | kept |
| 15 | Who is behind it | Why us, team | `#about` | now | moved before the Ask band |
| 16 | Questions to ask anyone selling you a website | Ask the AI | `#ask-anyone` | now | kept |
| 17 | Questions | FAQ | `#questions` | now | kept |
| 18 | The form | Final CTA | `#get-started` | now | kept |
| 19 | Footer | Footer | | now | kept |

For the designer, not a copy decision: three ink bands at most (the strip, 11, the form). The two
card-grid bands are 6 and 8. Band 5's columns, band 10's ledger and band 12's two halves are ruled
lists, not boxed cards, to stay inside landing-system 3.6's cap of two card grids.

## 15.3 Header and nav

**Kept (14.2).** Samples (flag), Pricing, Questions, Sign in. No header button and no phone.

## 15.4 Hero

**Kept:** K3-H1, K3-H2 (V5-H1 in its place under `LEADS_REACH_OWNER`, with the 14.3 founder-note
coupling), K3-H3, K3-H5, K3-H4, then `DISCLOSURE_GBP`.

**Moved:** the ownership panel (`OWN_PANEL_TITLE`, its three rows) leaves the hero for band 10. The
strip's lead cell, `PROOF_OWNERSHIP_CELL`, keeps ownership on the first scroll.

**Visual, today.** The phone wireframe as built (`HeroArt`, landing-system 3.8), with the signal rings
behind its call pill. Unchanged.

**Visual, under `SAMPLES_GALLERY_APPROVED`.** FX2 exactly: one sample, a laptop frame and a phone
frame, the SG4(a) bar visible in both at 390 and 1280, the address bar reading
`customerready.app/samples/<slug>`, `SAMPLE_LABEL` as a visible caption directly under the frame, and
FX2's alt text with that sample's trade. The rings stay behind it. The wireframe moves to band 5.

May not show: more than one sample (eight mockups is refused, 1.5), a rating, a review, a "live" or
"launched" tag, a cursor clicking a call button, or any word of ours inside the frame.

## 15.5 Proof strip

**Kept (8.3).** `PROOF_OWNERSHIP_CELL`, `STRIP_CELLS.noCall`, `STRIP_CELLS.cancel`, the price cell
from `tierById("foundation")` with `STRIP_CELLS.priceCaption`, then `DISCLOSURE_GBP`. This is the slot
designbox fills with a Google rating and client counts. Ours are four terms the buyer can hold us to.

No visual. Figures only, set as now.

## 15.6 Sample sites

**Kept, under `SAMPLES_GALLERY_APPROVED`.** Heading "Sample sites", V5-S1, and per card: the trade in
plain words, the made-up name, `SAMPLE_LABEL`, K3-S2 "Look at this sample". Below the row, a link
labeled "Sample sites" to `/samples`. That is the footer's existing label, not a new line.

**Visual.** A horizontal row of thumbnails, CSS scroll-snap, no script, no autoplay, no arrows that
advance on a timer. Each thumbnail is a screenshot of that sample's home page taken with the SG4(a) bar
in frame (SG4(d)), alt text per SG4(c).

May not show: an outcome figure, a tag other than the trade, a town or street, the words customer,
client, launched, live, result or case study (SG8), a before and after pair, or a count of samples.

## 15.7 What your site does on a customer's phone

**Kept:** V5-P1 heading, V5-P2 lead.

Three columns. Each has a short label over its rows.

**Column 1, now.**
- Label, **NEW, needs a pin:** "Call and Text buttons"
- Rows, kept: K3-D3 or its fallback by `PHONE_EVERY_PAGE_CONFIRMED`; V5-P3 or V5-P3b; V5-P4.

**Column 2, under `LEADS_REACH_OWNER` only.**
- Label, **NEW, needs a pin:** "The quote form"
- Row, kept: V5-P6 `PHONE_QUOTE_FORM`.

**Column 3, now.** The measured figures, kept exactly as 14.4 rows 4 to 6: the speed figure with
V5-P5, the "0" with `CHECKED_OFFHOST`, `CHECKED_NOTE` and the run date. C1, C2 and KK8-R1 unchanged.
No label: the figures label themselves.

**Moved out:** V5-P7, V5-P8 and V5-P9 leave this band for band 9. They describe what happens after a
customer sends the form, which the band's lead ("what a customer finds when they open your site")
does not cover. Each still renders once on the page outside How it works, as in v5.

Today the band is columns 1 and 3. Column 2 never renders as an empty or "Coming" column.

**Visuals.**
- Column 1, today: a small phone wireframe in the scrolled state, the call pill at the thumb with the
  signal dot or a phone glyph, and, beside it, a second smaller pill with a speech-bubble glyph for
  Text. While the hero carries the wireframe, this is a cropped detail of the same drawing (the lower
  third of the screen and the bar). Under `SAMPLES_GALLERY_APPROVED`, the full wireframe moves here.
- Column 2, gated: a text-free form. Three field outlines (name, number, what they need, matching
  V5-P6), one wide button bar. No label, no typed value, no cursor.
- Column 3: the figures as set today. No gauge, no dial, no progress ring.

May not show: the signal rings (they stay at the hero and the final ask, 3.7), a word or digit inside
any drawing, a name, a notification, a toast, a tick that reads as "sent", a person, or the Text
bubble with any content in it. The speech-bubble glyph inside the pill is new to the illustration:
the office has accepted a phone glyph there (ll1) and should say whether a second glyph is the same
case.

## 15.8 Who we build for

**Kept:** `WHO_HEADING`, V5-B1, the five `WHO_ROWS` in `WHO_PACKS` order.

**Visual.** Five cards. Each carries its pack icon tile (the trade icon set, as now) and, under the
words, one text-free fragment that shows the must-have the row names, drawn as an empty section of a
page:
- Emergency: a row of seven short day-blocks, some filled, for "when you answer calls". No hours, no
  "24/7", no clock hands.
- Roofing and remodeling: a three-row table of empty price bars, and a small rectangle for the license
  line. No digits, no dollar signs.
- Auto and marine: a short receipt shape for the diagnostic fee and two empty rows for warranty. No
  digits, no shield (it reads as a certification badge).
- Showroom: a week grid for hours and four blank tiles for brands. No logos, no letters.
- Bookkeeping: two rows of a circle-free person card (a rounded rectangle and two lines) and a fee
  table. No face, no silhouette, no digits.

May not show: a photo, stock or otherwise (4.3), any trade mark or brand logo, a star, a review, a
town, or a drawing for a business kind the rows do not name.

## 15.9 What happens when someone sends a request

**NEW band. Renders only under `LEADS_REACH_OWNER`.** It is the honest version of designbox's "from
first click to booked job". It stops where our part stops: at the owner's inbox and account. It says
nothing about jobs, bookings, reviews or speed of reply.

Heading, **NEW, needs a pin:** "What happens when someone sends a request"

Five steps on one drawn line, in the steps pattern (landing-system 3.6):

> **1. They fill in the form.** (title only, NEW, needs a pin)
>
> **2. They see where it went.** (title, NEW, needs a pin) The page they land on says their request is
> on its way to you. (NEW, needs a pin) If you have a phone number, that page shows it too, for
> anything urgent. (NEW, needs a pin)
>
> **3.** `REQUESTS_TO_EMAIL` as the title, "Requests go to your email." (V5-P7, kept). If they gave an
> email address, you can reply from your inbox. (NEW, needs a pin)
>
> **4. It waits in your account.** (title, NEW, needs a pin) Your account lists your requests. You can
> delete one, or download them all as a CSV file. (NEW, needs a pin) Under `LEAD_COUNT_LIVE` as well:
> V5-P8 `REQUESTS_WEEKLY`, then V5-P9 `REQUESTS_NOT_CALLS` (moved from band 5).
>
> **5. You reply.** (title, NEW, needs a pin) We never call, text or email the person who asked. (NEW,
> needs a pin)

What each NEW line rests on:
- **Step 1, title only.** V5-P6 already says what the form asks for, in band 5. It is not printed
  twice.
- **Step 2.** LC-S2 "Your request is on its way to {business}." renders on every sent page (ll3, ll3b).
  LC-S3 "If it's urgent, call {business} at {phone}." renders only when a phone is on record, so the
  sentence opens "If you have a phone number". Neither line promises a reply time (LF9), and these do
  not either.
- **Step 3.** `lead_received` sets Reply-To to the requester's address only when one was given and is
  valid (LF3, ll3). "If they gave an email address" carries that condition.
- **Step 4.** The owner request list with Delete and "Download all as CSV" is built and its labels are
  pinned (ll4, question 1). "Lists your requests", not "every request": requests are deleted at 180
  days (LF1, P12).
- **Step 5.** ADR-0028 has no autoresponder, LF3 bars any copy to the requester, and LF7's fence bars
  `site_leads` from the outbound tree. Coupling: withdrawn in any commit that sends anything to a
  requester. "You reply" is the owner's own act, which T2 describes. It names no channel, so it says
  nothing about the phone ringing.

V5-N1 is **not** repeated here. It stays in band 14, under `LEAD_CAPTURE_LIVE`.

**Visual.** One text-free drawing per step, joined by the steps line:
1. The form outline from band 5 column 2, smaller.
2. A blank page shape with one wide bar and, under it, a small pill with the phone glyph (only the
   glyph; the pill is drawn only when the step 2 phone sentence renders).
3. An envelope. Closed, no unread dot, no badge, no count, no subject line.
4. A ruled list of three empty rows in a page frame, with a small download-arrow glyph at its foot.
   No digits, no dates, no chart.
5. A phone glyph and an envelope glyph side by side, both in outline, neither active.

May not show: a person, face, avatar or name; a notification, toast, banner, badge or unread dot; a
time, date or "just now"; any number; a tick that reads as a booked job; a calendar; a star; the
signal rings; motion. The office ruled that the motif may not show a caller or a notification (ll1,
Part 1). This band is not the motif, but it is the place a reader looks for exactly those things, so
the same bar applies here by this spec.

**Before V5-P8 renders, anywhere:** the landing's existing `count` glyph is four bars that rise left
to right. That reads as a trend, which ll1 Part 2 bars ("no benchmark, trend or value"). The designer
redraws it as equal bars or a week grid in the same commit that turns `LEAD_COUNT_LIVE` on.

## 15.10 What we never own

**Moved, approved:** `OWN_PANEL_TITLE` "What we never own", now the band heading, and the three rows
as shipped: Domain, `DOMAIN_IF_WE_REGISTER`; Site, `PANEL_SITE_ROW`; Google profile,
`PANEL_PROFILE_ROW`. Moving the panel from the hero to its own band changes its place, not its words.
The office confirms the placement. The title's coupling (the four facts in `landing-copy.ts`) travels
with it.

**Fourth row, under `LEADS_REACH_OWNER` and `TERMS_PAGE_APPROVED`:**
- Row label, **NEW, needs a pin:** "Quote requests"
- Row text, **NEW, needs a pin:** "You collect them, not us. Your account lets you download them all."

It rests on T1 ("You collect those requests. We run the form and deliver them to you.", approved as
plain-language terms, ll3b), which counsel still has to confirm, so it waits on the terms page as well
as on the gate. It rests too on the CSV download in the owner list (ll4). It adds the one ownership
fact a buyer of lead services has never been told: the requests his site collects are his.

The export pair is **not** repeated here. `OFFER_EXPORT_SITE` already renders in the founder note, the
Ask band and FAQ 5, and `EXPORT_PROFILE` in FAQ 5. A fourth print adds words and a fourth place where
the two sentences could be merged by accident.

**Visual.** A three-row ledger (four under the gate), each row with its icon tile: globe, site, pin,
and, gated, the form glyph with a small download arrow. No vendor logos, no padlock with a brand, no
key-handover picture, no certificate shape.

## 15.11 Checked before you see it

**Kept (14.10).** `CHECKED_HEADING`, `TURNS_AWAY_HEADING`, the four `TURNS_AWAY` lines,
`TURNS_AWAY_CLOSE`. In designbox's case-study slot, this is the evidence we have: what our own check
refuses, not what a customer earned.

**Visual.** The ruled list with the "no" glyph, as now. No before and after pair, no screenshot of a
refused site, no score.

## 15.12 Your Google listing and your website

**Kept (13.4, 14.9),** with one addition.

Eyebrow, **NEW, needs a pin:** "If you already have a website"

Designbox uses this slot to promise a rebuild that keeps rankings. We cannot. The eyebrow points the
same reader at the honest answer, which the band already gives: the profile keeps its reviews when the
manager changes (Google's rule), moving a site can cost search position, and signing up moves nothing
(`RANKINGS_NOTHING_MOVES`). It is a label, not a question, so it is not a rhetorical opener.

**Visual.** Two halves on a rule, no card boxes: the pin glyph over the profile half, the site glyph
over the website half. No map, no Google colors, no search result, no rank number, no arrow going up.

## 15.13 Pricing, What we will not do, Who is behind it, Questions to ask

**Pricing: kept (14.10).** It sits where designbox puts "Beyond the build". Each card's Coming line is
our honest "beyond the build", already labeled "Coming, not included yet". No mini visual on any Coming
item.

**What we will not do: kept (14.11),** V5-N1 under `LEAD_CAPTURE_LIVE`. In designbox's "why us"
slot, these are our reasons.

**Who is behind it: kept (kk10).** Under `FOUNDER_PHOTO_APPROVED` (proposed): one photo of Brendan,
chosen by him, square, beside the note. Alt text is his to approve. It is never a team picture, never
a stock photo of anyone, and never a photo a customer sent us (U6). Until then, the note stays a quiet
text card with no picture and no placeholder silhouette.

**Questions to ask anyone selling you a website: kept (13.6).** It takes designbox's "ask the AI" slot
with the opposite move: the buyer checks his own contract, not a chatbot. It sits two bands away from
the ladder (8.4).

## 15.14 Questions, the form, and the footer

**Questions: kept (14.13).** No question is added from designbox's list (15.1 rows 15.3 to 15.12).

**The form: kept, version T (14.14).** `FORM_HEADING`, `INTEREST_BEFORE_SUBMIT`, `FORM_BUTTON`,
`FORM_FINE_PRINT`, the Privacy link under its flag; after submit, `FORM_SENT_HEADING` and
`INTEREST_AFTER_SUBMIT`. The signal rings sit behind it (3.7). No phone beside the button, and no reply
time.

**Footer: kept (14.15).**

## 15.15 What this mapping turned up, for the queen

1. **A paying owner has no channel to ask for a change after he pays.** Designbox answers "Can I update
   it myself?" with a CMS and training. We have no owner editing tool, no customer-side rebuild request
   (12.7.1 candidate 4), and no proven inbox (`CONTACT_INBOX_LIVE` false). V5-Q8 is careful never to
   say "we keep it up to date", and that care holds. But the first customer whose hours change has
   nowhere to say so. It is a product gap before live billing, not a copy one.
2. **Most of designbox's persuasion is things we refuse on principle**: ratings, client counts, case
   studies, partner badges, auto-replies, booking, follow-ups. Today, v6 can match its shape only where
   a flag is already true. With every flag off, about half of the bands designbox runs do not render.
   That is correct. The bands that grow when flags flip are 4 (samples), 5 (the form column), 9 (the
   request path) and 10 (the requests row). `SAMPLES_GALLERY_APPROVED` and `LEADS_REACH_OWNER` are the
   two flips that change how the page looks.
3. **The `count` glyph** rises left to right and must be redrawn before any count line renders (15.9).
4. **A proposed flag,** `FOUNDER_PHOTO_APPROVED`, for the only photograph v6 allows.
5. **For the office,** three placement or drawing questions with no new words: the ownership panel
   moving from the hero to its own band (15.10); a speech-bubble glyph inside the illustration's Text
   pill (15.7); and whether the text-free request-path drawings (15.9) fall under W1 to W3 as the hero
   wireframe does.

## 15.16 Every NEW sentence, verbatim, for compliance

Ids are growth's working labels. The office assigns its own.

| Id | Text | Where | Renders |
|---|---|---|---|
| V6-C1 | "Call and Text buttons" | 15.7, column 1 label | Now |
| V6-C2 | "The quote form" | 15.7, column 2 label | `LEADS_REACH_OWNER` |
| V6-R0 | "What happens when someone sends a request" | 15.9, heading | `LEADS_REACH_OWNER` |
| V6-R1 | "They fill in the form." | 15.9, step 1 title | `LEADS_REACH_OWNER` |
| V6-R2 | "They see where it went." | 15.9, step 2 title | `LEADS_REACH_OWNER` |
| V6-R3 | "The page they land on says their request is on its way to you." | 15.9, step 2 | `LEADS_REACH_OWNER`. Rests on LC-S2 |
| V6-R4 | "If you have a phone number, that page shows it too, for anything urgent." | 15.9, step 2 | `LEADS_REACH_OWNER`. Rests on LC-S3 and its phone condition |
| V6-R5 | "If they gave an email address, you can reply from your inbox." | 15.9, step 3 | `LEADS_REACH_OWNER`. Rests on LF3's Reply-To rule |
| V6-R6 | "It waits in your account." | 15.9, step 4 title | `LEADS_REACH_OWNER` |
| V6-R7 | "Your account lists your requests. You can delete one, or download them all as a CSV file." | 15.9, step 4 | `LEADS_REACH_OWNER`. Rests on the owner list (ll4) |
| V6-R8 | "You reply." | 15.9, step 5 title | `LEADS_REACH_OWNER` |
| V6-R9 | "We never call, text or email the person who asked." | 15.9, step 5 | `LEADS_REACH_OWNER`. Withdrawn in any commit that sends anything to a requester |
| V6-O1 | "Quote requests" | 15.10, row label | `LEADS_REACH_OWNER` and `TERMS_PAGE_APPROVED` |
| V6-O2 | "You collect them, not us. Your account lets you download them all." | 15.10, row text | `LEADS_REACH_OWNER` and `TERMS_PAGE_APPROVED`. Rests on T1 and the CSV download |
| V6-L1 | "If you already have a website" | 15.12, eyebrow | Now |

Rendering today: V6-C1 and V6-L1, 10 words. With every flag on, about 110 words more, inside the 900
budget once FAQ answers 8 to 10 move to `/faq` as 12.10 allows.

Approved lines reused by name, not new: K3-H1 to H5, V5-H1, `DISCLOSURE_GBP`, `PROOF_OWNERSHIP_CELL`,
`STRIP_CELLS`, V5-S1, `SAMPLE_LABEL`, K3-S2, V5-P1 to P9, K3-D1 to D6, `GET_CHECKED_HOME`, V5-D1,
`WHO_HEADING`, V5-B1, `WHO_ROWS`, `STEP_BUILD`, `STEP_LOOK`, V5-W1 to W5, K3-W1 to W3,
`OWN_PANEL_TITLE`, `DOMAIN_IF_WE_REGISTER`, `PANEL_SITE_ROW`, `PANEL_PROFILE_ROW`, `CHECKED_HEADING`,
`TURNS_AWAY` and its heading and close, the 13.4 listing lines, K3-P1, the ladder, K3-N1 to N7, V5-N1,
KK10-N1 and N2, the 13.6 Ask lines, the FAQ answers, K3-F1 to F4, the interim pair, K3-G1 and KK10-E1.

Checked against the rules: no em or en dash; no Hibu claim, named or unnamed; no competitor named; no
"lead" in customer copy; no ranking, call, volume or reply-time promise; no Google association; no
template, design count or layout count revealed; the two export sentences untouched and unmerged; no
bracket; no rhetorical question opener; and no drawing that carries a word, a number, a name, a rating
or a notification.

---

## Out of scope for this document

Cold outbound copy (subject lines, openers, the preview link email) is **not** in this spec and must
not be added to it. Any mail to a prospect who has not signed is cold mail: it routes through the
separate outbound stack on separate sending domains, never through `providers().email` (INV-8), and
it is gated on INV-25 being enforced in code, not merely registered: a suppression check inside the
send path, the postal address, advertisement disclosure and unsubscribe assembled structurally
rather than typed into a template, and the tests that prove all of it. When that stack exists and
that gate is cleared, outbound copy gets its own document owned by growth, reviewed by the
compliance officer before a single send.
