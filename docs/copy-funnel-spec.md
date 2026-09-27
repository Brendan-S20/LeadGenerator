# Funnel copy, canonical

Written by growth, sprint 2026-09-21-e. Re-cut by growth, sprint 2026-09-22-h, task #26, to the
evidence-ranked wedge. Photo ownership lines rewritten by growth, sprint 2026-09-25-q, INV-29
condition S7. Product name reconciled to CustomerReady by growth, sprint 2026-09-27-ee, to match
the 2026-09-26 rename in code; no other word moved. Reconciled with the shipped code and the
compliance rulings of 2026-09-27 by growth, sprint 2026-09-27-gg: sections 3, 5 and 7 now carry the
approved, pinned notices; section 0.1 gains `EXPORT_SITE_NO_DOMAIN`; section 6 carries the account
lines compliance ruled; section 4's checkout line is re-cut, pending compliance review. These words
are the source of truth for every money-bearing surface, except that for the pinned notices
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
  claim page (section 2), the landing page (section 8). The domain clause describes ADR-0013's
  mechanism and may stand there.
- **Tenant surfaces** describe one customer's current state: the account page (section 6), the
  cancel confirmation (section 7), the receipt (section 5), and every lifecycle notice. The domain
  word appears there only when this tenant has a domain registered through us with him as registrant
  of record, read from the domain record. Today no tenant has one.
- **The checkout (section 4) sits between the two.** It is the moment of purchase, so it must be
  true for every buyer, including one who later brings his own domain or never gets one. That is why
  its old line was re-cut.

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

- **The domain** goes in their name (INV-26, unchanged).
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
4. **The "you keep ... everything on the site" lines. Status 2026-09-27: one withdrawn, one held.**
   This item used to let them stand, on two conditions: the export ships the stock files inside the
   site, and the customer can take the free licence directly. Compliance ruled on 2026-09-27 (INV-26
   ruling, and the INV-29 amendment "`CANCELED_KEEPS` withdrawn") that the first condition is not
   true. Export is "ask" with no flow and no credits file. `CANCELED_KEEPS` (section 6) is withdrawn,
   with nothing in its place, and is gone from the code. The landing FAQ's second answer (8.6) says
   the same thing about the offer and still ships at `src/app/control/page.tsx:239-240`. The INV-29
   amendment records that line as "no longer exists in the tree". That is wrong: it moved from line
   180 to line 239. It is held in 8.6 with a proposed replacement, pending compliance.
5. **Coupling, the INV-26 way.** The photo line rests on the `site_photos` consent wording taking a
   permission and never ownership. That wording is ADR-0019 decision 4, which is **proposed, not
   accepted**. The coupling binds whatever consent wording ships, and compliance reviews that
   wording before a real owner sees it. Two more things make the claim true and are part of what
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
  is for the site, the writing, and the ongoing work, not for the profile itself."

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

- **Offer surfaces** (sections 1, 2, 8): `EXPORT_SITE`, verbatim, and `EXPORT_PROFILE` beside it
  where the pair runs.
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

## 1. Owner block (end of a preview home page, previewBanner only)

[changed 2026-09-22: opens on ownership instead of on the preview, adds the no-call line, and
removes "we send you a full copy within seven business days," which merged the export pair. Reason:
wedge rank, and the 0.1 constants.]

**[S7 CHANGED 2026-09-25, approved, compliance 2026-09-25]** The second line was "The domain goes
in your name, not ours. So does the site and everything on it." "Everything on it" includes any
stock photo on the page the prospect is looking at. Now:

> This is yours the day you say yes.
>
> The domain goes in your name, not ours. The site and the writing are yours too, and every photo
> you send us stays yours.
>
> We built this from what is public about {business_name}. No one else has this link, and no one
> here is going to call you.
>
> Plans start at $149/mo. Month to month. Cancel from your account, no notice period.
>
> [EXPORT_SITE]
>
> [DISCLOSURE_GBP]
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

> The domain goes in your name. The site and the writing are yours, and every photo you send us
> stays yours. Your Google Business Profile stays yours the whole time, and we work on it as your
> manager, which is how Google requires anyone who works on your profile to do it.
>
> There is no sales call. What this page says is the deal. There is no rep whose promises land
> somewhere different from the agreement, because there is no rep.
>
> No contract. No setup fee. Cancel from your account any time, no notice period.
>
> [EXPORT_PROFILE]
> [EXPORT_SITE]

Implementation note, recorded 2026-09-22: `tier-ladder.tsx` renders `DISCLOSURE_GBP` inside the
component itself, so every surface reusing the ladder gets the disclosure without naming it; this
section not repeating the constant is deliberate, not an omission. Do not "deduplicate" it out of
the component.

Tier ladder: full three columns, Foundation first in layout, Growth first at phone width, Growth
labeled "Our recommendation" (attributed to us, never dressed as a customer count). [clarified
2026-09-27: this said "Growth first in DOM order at phone width." The shipped ladder,
`src/app/control/_components/tier-ladder.tsx`, keeps Foundation first in the markup and moves Growth
first on a phone with CSS `order`. A phone reader sees Growth first, and a screen reader hears
Foundation first. Growth accepts that. The visual order is what the rule was for.] No strikethroughs, no fake anchoring. No competitor price appears in or near this ladder. The
one-line summary on each card is section 10 (pending compliance review).
Every button reads "Choose {Tier}". Footer line: "$0 setup, month to month, cancel anytime, all
three tiers."

Email ask, after a tier is picked:

> Where should we send it?
> [ you@yourbusiness.com ]
> We send one link. No password to make up or remember.
> Button: **Send My Link**

After the email is sent (`?sent=1`). [recorded 2026-09-27. This state shipped with no line in this
spec, at `src/app/control/claim/[slug]/page.tsx:103-109`.] Shipped:

> **Check your email**
> We sent a one-time link to sign in. It works once and expires in 15 minutes. No link yet? Check
> spam, or ask again below.

Two problems, and the code is not changed here. First, "works once" is true since single use landed
(migration 0015). But compliance ruled that "It works once" returns only as an approved `magic_link`
version 2, and "no surface says the link works once" until then. No version 2 exists. Second, "15"
is typed by hand, where the email reads it from `MAGIC_LINK_TTL_SECONDS`. **Proposed, pending
compliance review:**

> **Check your email**
> We sent you a link to sign in. It expires in {ttl_minutes} minutes. No link yet? Check spam, or
> ask again below.

`{ttl_minutes}` comes from `MAGIC_LINK_TTL_SECONDS / 60`, as in section 3. If compliance approves a
`magic_link` version 2 with "It works once," this line may take the same words in the same commit.

## 3. Magic-link email

[changed 2026-09-27: replaced by the compliance-approved `magic_link`, version 1 (`docs/03-compliance.md`,
INV-28, "Ruling 2026-09-27, the transactional notice wording", item 4). It still does not sell. What
moved and why, from `docs/copy/transactional-notices.md` 4.1: the subject names the brand, because
an operator resend arrives unasked and a brandless subject reads like phishing. "This link works
once" is cut; it was false when drafted and may return only as an approved version 2. The button is
a plain link, because these are plain-text emails. The TTL is read from the constant, never typed.
The operator's "resend sign-in link" control sends this same notice.]

Shipped in `src/app/_lib/accounts/notices.ts` `MAGIC_LINK_NOTICE`. Test-pinned byte for byte to
docs/03, pin `800901619e3f8b7b8acad89d4676c3337781d4cf4c3bcb7e6614f6588ae07bbd`. Copy for reading:

```text
subject = Your CustomerReady sign-in link
body.1 = Hi,
body.2 = Tap this link to sign in to {business_name}'s CustomerReady account:
body.3 = {link_url}
body.4 = It expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens.
body.5 = CustomerReady, a product of The North.
```

A wording change is a new version: a new block and pin in docs/03 first, then code, then this copy.

## 4. Fake checkout page

[changed 2026-09-22: one ownership line added above the button. Nothing else moved, and the TEST
MODE banner and both disclosure constants are untouched. Reason: this is the moment the buyer
expects the terms to change on him.]

Full-width TEST MODE banner, above the fold:

> TEST MODE. No real card is charged. This confirms your plan and starts your site.

Order summary: {Tier} plan, then `DISCLOSURE_FEE`, then `DISCLOSURE_GBP`.

Line directly above the button. **[RE-CUT 2026-09-27, PENDING COMPLIANCE REVIEW. The code is not
changed.]**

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

Alternates, not recommended:

- B: "Any domain we register for you goes in your name, not ours." Same claim, two words shorter,
  but a second phrasing of an approved sentence is a second thing to review, and it could drift.
- C: "If we register a domain for you, it goes in your name, not ours. If you bring your own, it
  stays where it is." True, since the second sentence is the receipt's `domain_line.brought`
  claim, but it doubles the line above the button. The receipt carries the brought case once it
  applies.

Implementation note for the platform-engineer, once compliance approves: import the sentence from
the receipt's approved entries, or from one exported constant both read. Do not retype it. The
receipt entry itself is pinned and does not change.

**Where the live code carries the retired line (read 2026-09-27, working tree):**

- `src/app/control/checkout/fake/[sessionId]/page.tsx:58`, the rendered line, typed inline in a
  `<p className="np-body ownership-line">`, not imported from a copy module.
- `src/app/control/checkout/fake/[sessionId]/page.tsx:53-56`, the comment above it, which calls it
  "the primary gated line, per ADR-0013". Update the comment in the same commit.
- `docs/copy/transactional-notices.md:321`, the receipt draft's no-domain branch, quoting the line
  "verbatim". This is superseded, not live: the approved receipt shipped `domain_line.none` in its
  place (`src/app/_lib/accounts/notices.ts:81`).
- No test pins the retired line, and no other file in `src/` or `scripts/` carries it.

**The same shape on offer surfaces, for compliance to rule; not re-cut here.** The ruling allows
the domain clause on offer surfaces as a description of ADR-0013's mechanism. Two lines go further
and tie a registration to going live: 8.6 answer 1, "It is registered in your name from the day your site goes live"
(`src/app/control/page.tsx:230`), and 8.5 step 3, "it goes live under your name on a domain
registered to you" (`page.tsx:208-209`). A buyer who stays on a subdomain goes live with no domain
registered to him. Growth's reading is that these describe the offer, not a promise to a customer,
and may stand. If compliance reads them as the checkout's defect, growth re-cuts them to the same
conditional.

Button: **Start My Site, Test Mode**
If card fields render for visual completeness they are disabled with: "Card fields are
disabled in test mode."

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

`domain_line.none` is also the proposed checkout line (section 4). `registered` renders only for a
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

Claimed, no plan yet (state line, shipped, no spec line until now):
> Pick a plan to publish your site.

Active (state line, shipped):
> Billed in test mode. Your site is built and paid for.

Then the published panel, in order: the panel line below, `DISCLOSURE_FEE`, "Next renewal
(synthetic, test mode): {date}" (hidden while paused or when the pause read fails), then "Your
site: {link}". Then the cancel control: button **Cancel subscription**, and under it "Immediate.
Month to month, no retention offer, no fee for canceling. Billing stops the moment you confirm."
The spec's old "Plan: {Tier}, ${price}/mo. Next charge: {date}." line and its **Manage Plan**
button were never built. `DISCLOSURE_FEE` carries the price, so nothing is lost.

**Before live billing:** the active line, the renewal line and the receipts list all say test mode
in fixed text. Each needs a live branch before `BILLING_LIVE_ENABLED` is first set, or it becomes
false for the first paying customer. The receipts list also shows the tier price (`view.tsx:103`),
where the approved receipt shows the amount actually paid.

Published panel line. **[PENDING COMPLIANCE REVIEW; the code is not changed.]** Shipped at
`src/app/control/account/view.tsx:126-129`:

> It goes live at your own domain once we finish connecting domains, no action needed from you;
> until then it's reachable at the preview link below.

This has the checkout line's defect on a tenant surface, twice. "Your own domain" tells a tenant he
will have a domain, and today none has one. "No action needed from you" is false under ADR-0013:
the customer buys or brings his own domain, and both are his actions. Proposed:

> For now your site is at the private link below. Only people with the link can see it.

Both sentences are true today: the link is the share-token preview, noindex and 404 without the
token (ADR-0008). It promises no domain and no date. When the domain flow ships, this line gets a
branch per domain record, the same way the receipt's `domain_line` does.

Paused (state line, compliance's wording, shipped). It replaces the active line while collection is
paused:
> Your plan is paused. You won't be charged for the time it's paused, and your site stays up.

Past due (state line, shipped):
> Your last payment didn't go through. Update your card and we'll try again. Nothing on your site
> changes while we retry.

Diverges from the old spec, which had "{reason if known}" and an **Update Card** button. Neither was
built. The page tells the customer to update his card and gives him no control to do it with. Before
live billing, either the button ships or the line stops asking for an action the page does not
offer. Growth drafts that when the platform says which one it will be.

Canceled (state line, compliance's wording, shipped):
> Your plan is canceled. You won't be charged again.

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
state line plus the published panel above, and its "It goes live at {domain}" sentence is the one
now pending review.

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

**Panel title and aria-label: RE-CUT 2026-09-27, PENDING COMPLIANCE REVIEW. The code is not
changed.** The ruling left the title to growth, "now that its Domain row is conditional." "Yours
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

Resulting panel, if A is approved:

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

**Cell one: RE-CUT 2026-09-27, PENDING COMPLIANCE REVIEW. The code is not changed.** Shipped at
`src/app/control/page.tsx:157-160`: "In your name" over "The domain is registered to you, not to
us." Compliance's sprint gg ruling (INV-28, item 8) left it to growth. It states as present a domain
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

Resulting strip, if A is approved:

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
anchor, Growth stays the highlighted recommendation, and the three prices are unchanged. No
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
**3. It goes live when you say so.** Like it, pick a plan, and it goes live under your name on a
domain registered to you. Don't like it, close the tab. Nothing happens either way.

Safe-now fallback for step 3 while open question #2 is open: "goes live under your name." [Retired
2026-09-27: question #2 was answered 2026-09-23. See section 4's note on this step's date.]

## 8.6 Three questions

[changed 2026-09-22: was "Two questions." The twelve-month question is replaced by an ownership
question, and a third question is added carrying the one true thing no incumbent has an incentive to
explain (`docs/research/buyer-side-competition.md` section 4.7). Reason: the old question 2 put the
words "twelve-month contract" on the page, which is the refuted claim wearing a question mark, and
answering a question nobody asked in this market is weaker than answering the one everybody asks.]

**[S7 CHANGED 2026-09-25, approved, compliance 2026-09-25]** The last sentence of the first
answer was "The site, the writing and the photos are yours too." Now "The site and the writing are
yours too, and every photo you send us stays yours." This is the shipping text:

**Who owns the domain?** You do. It is registered in your name from the day your site goes live,
and you can check that at the registrar yourself. The site and the writing are yours too, and every
photo you send us stays yours.

**Held, not an option: compliance ruling 2026-09-25.** Growth proposed a further sentence for this
answer (quoted in `docs/03-compliance.md`, INV-29, "Amendment 2026-09-25, S7 reviewed"). It is
held because it states as a guarantee what INV-29 bounds 1 and 3 enforce only by per-pack human
attestation, and its nouns are wider than bound 3's. It does not ship, and it is not a designer's
choice. It may return only as its own commit, reviewed by the compliance office, after S4 and S5
are merged and green.

**What if I cancel?** **[HELD 2026-09-27, PENDING COMPLIANCE REVIEW; still shipping at
`src/app/control/page.tsx:236-244`. The code is not changed.]** Current text:

> You keep the domain, the Google Business Profile, and everything on the site as it stands that
> day. No fee, no notice period. [EXPORT_PROFILE] [EXPORT_SITE]

Its first sentence is `CANCELED_KEEPS` in offer form, and compliance withdrew `CANCELED_KEEPS` on
2026-09-27. "Everything on the site" sweeps in the stock photos. It was allowed to stand only if the
export shipped the stock files and a credits file, and export is still "ask" with no flow. The
ruling covered the tenant line only, because the INV-29 amendment believed this one was gone. It is
not (photo rule, item 4). Its domain and profile clauses are the offer describing ADR-0013 and
INV-5, and the pair after it says both, so deleting the sentence loses nothing true.

Proposed, A (recommended):

> Cancel from your account. No fee, no notice period. [EXPORT_PROFILE] [EXPORT_SITE]

Alternate, B:

> Cancel from your account. No fee, no notice period. If your site is ever going to come down
> after that, we email you the date first. [EXPORT_PROFILE] [EXPORT_SITE]

Send A. It claims strictly less than the shipped line (compliance F2's rule for any fallback), and
the pair already answers the question the buyer is asking, which is what he keeps. B answers the
question he asks next, and it is true today. The INV-28 ruling of 2026-09-27, item 3, binds us: no
canceled tenant's site comes down, or gets a takedown date, until a reviewed notice naming the date
has gone out. But on an offer surface that becomes a public promise resting on an internal rule.
Compliance should decide whether it wants that rule quoted to buyers before it ships.

**Will I lose my rankings if I switch to you?** Your Google Business Profile keeps its reviews and
its history when the manager changes, because the profile belongs to your business and not to
whoever works on it. That is Google's rule. A website is different: moving a site can cost you
search position, and anybody who promises you otherwise is guessing. We keep your existing pages and
their addresses where we can, and point the old addresses at the new ones where we cannot. If you
are mid-term with someone else, the cheapest month to switch is usually the month your term ends.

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

**[PENDING COMPLIANCE REVIEW, INV-1 and INV-14. Every line in section 9 is a draft. No real owner
sees any of it until the compliance office signs it. The consent wording in 9.2 is the text a
`site_photos` grant records as evidence, so once a real owner has agreed to it, it is a one-way door
(ADR-0019, Consequences): narrower is free, broader needs a new grant.]**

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

**[PENDING COMPLIANCE REVIEW]**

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

**[PENDING COMPLIANCE REVIEW]**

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

**[PENDING COMPLIANCE REVIEW]**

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
| Business full (60 waiting or live) | Your site already has 60 photos, the most we hold. Tell us which ones to take down and we'll make room. |
| Same photo sent twice | You already sent this one. It's in. |
| Our side failed | Something went wrong on our end. Try again in a minute. |

No refusal line blames the owner or uses a technical word he has to look up. The HEIC case gets
the same line as any other type on purpose: with JavaScript the browser converts it before upload,
so the owner only sees this on the fallback path, and a format name there would not help him.

## 9.5 The I'm done tap and the done state

**[PENDING COMPLIANCE REVIEW]**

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

**[PENDING COMPLIANCE REVIEW]**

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

**[PENDING COMPLIANCE REVIEW]**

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

**[PENDING COMPLIANCE REVIEW. Nothing in section 10 ships until the compliance office signs it,
and Brendan decides the pricing questions at the end of this section. The code is not changed.]**

The one line under each price on the tier ladder. The ladder renders on the claim page (section 2),
the landing page (8.4) and the account page's plan picker, so this is a priced surface three times
over. Today the lines are a placeholder in `src/app/_lib/billing/copy.ts` `TIER_SUMMARIES`, marked
"Replace at growth's close pass", condensed from `docs/00-business-case.md` 4.3:

- Foundation: "5 pages, hosted, SSL, custom domain. Google Business Profile setup and one post a
  week."
- Growth: "8 pages plus 2 new service pages a quarter. Photo program, drafted review replies, 60+
  directories synced."
- Command: "Unlimited pages and landing pages, geo-grid rank tracking, weekly articles, up to 5
  locations."

**All three are retired.** Almost every clause sells something that does not ship. Profile setup,
weekly posts and drafted review replies are Phase 3, which is blocked on the Google Business Profile
API application, still not submitted. No listings sync is built and no provider has been chosen. No
rank tracking, articles, new service pages or landing pages exist. The generator builds one
location, so "up to 5 locations" is Phase 4. No custom domain can be connected or bought, because
ADR-0013's flow is unbuilt and no registrar is selected. "5 pages" and "8 pages" are not tier
settings: page count comes from the pack and the services the owner confirms, the same for every
tier. "Unlimited" is a superlative with nothing behind it.

## 10.1 The rule for these lines

1. **A card states only what a buyer gets the moment he pays.** Anything planned is left out, or
   put in a separate line that starts "Coming, not included yet:". It is never implied by the
   ship line.
2. **A "Coming" line names features, never a number, a time or a cadence.** No "60+", no "within
   24 hours", no "weekly". Those figures came from the business case before anything was built or
   measured. Put on a price card, a figure is a promise we have never kept once. This is the
   export rule from section 0.1, applied to features.
3. **A "Coming" line never carries a date,** for the same reason.
4. **The two lines render as separate elements.** The "Coming" line is visibly secondary, and it is
   never merged into the ship line. `TIER_SUMMARIES` is one string per tier today, so it gains a
   second field. That is the platform's shape to choose, not this document's.
5. **No word here implies a Google partnership, and none promises a ranking.** "Where you show up in
   map searches" describes a report. It does not describe an outcome.

## 10.2 What ships at purchase today, for every tier

Read from the code and STATE on 2026-09-27. Every tier gets exactly the same thing:

- A site generated from the business's industry pack, from facts the owner confirmed (ADR-0003).
- Hosting by us. **But until the product domain and a customer domain exist, a paid site stays at a
  private share link, noindex, and 404 without the token** (ADR-0008; STATE: "sites stay noindex
  behind tokens until domains exist"). No member of the public can find it.
- Owner photo upload, from the phone. It is not tier-gated. A real owner cannot get a link until U2
  and U7 are met (`REAL_OWNER_LINK_CONDITIONS` in `src/app/_lib/photos/copy.ts`, both false today),
  and the operator mints each link by hand. The owner cannot yet ask for one from his account.
- Export on request (`EXPORT_SITE`), a manual act with no flow. This already renders beside the
  ladder, so the cards do not repeat it.
- Month to month, no setup fee, cancel from the account. This is the ladder footer, not repeated.

## 10.3 The cards

**Ladder-level line, required while it is true.** It renders once, above the three cards, and it
comes off the page in the commit that makes a paid site public:

> Every plan, today: your site stays at a private link that only you can share. Coming, not included
> yet: your own domain, and your site public on it.

**Foundation, $149/mo**

> A site written for your business from the facts you confirm. We host it. We send you a link to add
> your own photos from your phone.
>
> Coming, not included yet: your Google Business Profile kept current and posted to, review
> requests to your customers, and a report of your calls and clicks.

Condition on the ship line: "We send you a link to add your own photos from your phone" is true to
a paying owner only once U2 and U7 are met. If billing goes live first, that sentence is cut, not
softened.

Internal note, not rendered: from business case 4.3, Foundation later adds profile setup and upkeep
with posts (Phase 3, blocked on the API application), review request emails and monitoring (Phase 3;
INV-4: identical wording to every customer, no gating), a monthly site refresh (run loop, not
built), the monthly calls-and-clicks report (Phase 3; needs the profile performance data), and the
custom domain (ADR-0013 flow, not built).

**Growth, $299/mo**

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

**Command, $549/mo**

> Everything in Foundation. Nothing more is included yet.
>
> Coming, not included yet: sites for more than one location, more articles, and a report of where
> you show up in map searches around town.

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

1. **No tier is justified while a paid site stays private.** This buyer measures marketing in phone
   calls. A noindex site at a share link earns none. At $149 to $549 a month, he pays for a site
   nobody can find. The ladder-level line keeps us honest. It does not make the purchase worth
   making. Recommendation: billing does not go live until a paid site is public on a domain.
2. **Growth at $299 charges $150 a month more than Foundation for nothing that ships.** It is also
   labeled "Our recommendation." Recommending the tier with the most unbuilt scope is the
   rep-promise pattern the whole funnel sells against. Recommendation: until at least one Growth
   feature ships, Growth is shown and not purchasable ("Not open yet," no Choose button), and the
   recommendation label moves or goes. `docs/research/competitive-pricing.md` 2.4 recommends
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

## 10.5 Other priced lines this rule reaches, flagged, not re-cut here

The rule "a priced page states only what ships" also reaches three shipped lines that describe
Google Business Profile work as present. Each sits on a page that shows a price:

- Landing hero headline A: "You own the domain, the site and the Google profile. We do the work."
  (`src/app/control/page.tsx:71`).
- The "Yours from day one" panel: "Google profile: Stays yours. We work on it as your manager."
  (`page.tsx:97-98`).
- The claim pitch: "we work on it as your manager, which is how Google requires anyone who works on
  your profile to do it." (`src/app/_lib/accounts/copy.ts:28`).

The ownership halves are true today. "We do the work" and "we work on it as your manager" describe
Phase 3. Growth will re-cut them if compliance agrees the rule reaches them. The likely shape keeps
the ownership claim whole and moves the profile work to "Coming".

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
