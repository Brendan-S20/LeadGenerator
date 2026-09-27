# Funnel copy, canonical

Written by growth, sprint 2026-09-21-e. Re-cut by growth, sprint 2026-09-22-h, task #26, to the
evidence-ranked wedge. Photo ownership lines rewritten by growth, sprint 2026-09-25-q, INV-29
condition S7. Product name reconciled to CustomerReady by growth, sprint 2026-09-27-ee, to match
the 2026-09-26 rename in code; no other word moved. These words are the source of truth for every
money-bearing surface.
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

**Blocking dependency, read before implementing.** Every "registered in your name" line below is
written to the recommended answer to open question #2 in `.claude/hive/STATE.md` (registrant of
record: the customer, always). That question is still open and the ADR is pending Brendan. **No
surface ships a registrant claim until he answers "the customer."** If he answers "The North," the
ownership wedge is gone and this document comes back to growth for a rewrite, not to an implementer
for a word swap. Ownership lines that hold either way are marked "safe now" where they appear.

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
4. **The "you keep ... everything on the site as it stands today" lines stand** (`CANCELED_KEEPS`,
   section 6, and the second answer in 8.6). Keeping is not owning: the export ships the stock
   files inside the site and the customer can take the free licence directly. Those lines are
   withdrawn in the same commit if either fact stops being true.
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

Rules for the pair, enforced in review:

1. They render as two separate sentences, in this order, profile first. Never merged, never joined
   by "and," never summarized as "everything in 7 days."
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

Tier ladder: full three columns, Foundation first in layout, Growth first in DOM order at
phone width, Growth labeled "Our recommendation" (attributed to us, never dressed as a customer
count). No strikethroughs, no fake anchoring. No competitor price appears in or near this ladder.
Every button reads "Choose {Tier}". Footer line: "$0 setup, month to month, cancel anytime, all
three tiers."

Email ask, after a tier is picked:

> Where should we send it?
> [ you@yourbusiness.com ]
> We send one link. No password to make up or remember.
> Button: **Send My Link**

## 3. Magic-link email

[unchanged 2026-09-22. Reviewed against the wedge and left alone: it is a utility message and
selling in it would be the first thing here that behaves like a vendor.]

Subject: **Here's your link**

> Hi,
>
> Tap this to sign in to {business_name}'s CustomerReady account.
>
> [ Sign In ]
>
> This link works once and expires in 15 minutes. Didn't ask for this? Ignore it, nothing
> happens.
>
> CustomerReady, a product of The North.

## 4. Fake checkout page

[changed 2026-09-22: one ownership line added above the button. Nothing else moved, and the TEST
MODE banner and both disclosure constants are untouched. Reason: this is the moment the buyer
expects the terms to change on him.]

Full-width TEST MODE banner, above the fold:

> TEST MODE. No real card is charged. This confirms your plan and starts your site.

Order summary: {Tier} plan, then `DISCLOSURE_FEE`, then `DISCLOSURE_GBP`.
Line directly above the button: "When this goes live, the domain is registered in your name."
(Safe-now fallback if open question #2 is open: "The site and its content are yours." Retired, and
false under INV-29 once stock renders. Never revive as written; see the photo rule, item 6.)
Button: **Start My Site, Test Mode**
If card fields render for visual completeness they are disabled with: "Card fields are
disabled in test mode."

## 5. Receipt email

[changed 2026-09-22: one ownership sentence added after the cancel line. Both disclosure constants
render verbatim and in the same order as before.]

Subject: **Your CustomerReady receipt**

> Hi,
>
> Thanks. Here's your receipt.
>
> [DISCLOSURE_FEE] Billed today in test mode, no real card was charged. Renews on the {day} of
> each month.
>
> [DISCLOSURE_GBP]
>
> Cancel any time from your account page. No fee, no notice period.
>
> The domain is in your name. It stays that way whether you stay or not.
>
> [ View Your Site ]   [ Manage Account ]
>
> CustomerReady, a product of The North.

## 6. Account page states

[changed 2026-09-22: the canceled state's "we'll send it within seven business days" is replaced by
the 0.1 pair, profile first. This was the clearest instance of the merged-export defect, and it sat
on the one screen where the buyer is already deciding whether we lied to him.]

Active:
> Plan: {Tier}, ${price}/mo. Next charge: {date}.
> Site: {status, e.g. "built, going live when your domain is ready"}
> [ Manage Plan ]   [ Cancel Plan ]

Past due:
> Your last payment didn't go through. {reason if known} Update your card and we'll try
> again. Nothing on your site changes while we retry.
> [ Update Card ]

Canceled:
> Canceled as of {date}. We've stopped writing, posting, and watching your profile.
> You keep the domain, the Google Business Profile, and everything on the site as it stands today.
>
> [EXPORT_PROFILE]
> [EXPORT_SITE]

Published but not live yet:
> Billed in test mode. Your site is built and paid for. It goes live at {domain} once we
> finish connecting domains, no action needed from you.

## 7. Cancel confirmation

[changed 2026-09-22: the export pair added, because this is the screen where the buyer finds out
whether leaving costs him anything.]

> Canceled, effective {date}. No fee, no notice period. You're welcome to come back any time.
>
> [EXPORT_PROFILE]
> [EXPORT_SITE]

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

Safe-now fallback for step 3 while open question #2 is open: "goes live under your name."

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

**What if I cancel?** You keep the domain, the Google Business Profile, and everything on the site
as it stands that day. No fee, no notice period. [EXPORT_PROFILE] [EXPORT_SITE]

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

**[PENDING COMPLIANCE REVIEW, INV-1. This is the `site_photos` grant's evidence text. Recorded
verbatim as rendered, with `{business_name}` filled, plus a wording version.]**

**(wording version 2, pending compliance approval)** Version 1, approved by compliance 2026-09-25,
named "Northlight" where version 2 names "CustomerReady." No other word differs. Until the office
rules on version 2 and the platform applies it, the code renders version 1.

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
