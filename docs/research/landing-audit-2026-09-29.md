# Landing page audit, 2026-09-29

Written by growth. Audit and proposal only: no code, no spec line and no shipped string changes
here. Brendan, 2026-09-29: "I'd like this to be more consumer/B2B ready, I feel like the home site
is NOT that, it's lacking a lot."

Read: the live page at https://customerready.app (fetched 2026-09-29), `src/app/control/page.tsx`,
`_components/landing-copy.ts`, `_components/tier-ladder.tsx`, `src/app/api/interest/route.ts`,
`docs/copy-funnel-spec.md` sections 0, 8 and 10, the standing rulings in `.claude/hive/STATE.md`,
`docs/research/buyer-side-competition.md`, `docs/research/competitive-landscape.md`,
`docs/06-conversion-standard.md`, `docs/07-industry-packs.md`, and the north-voice skill.

Evidence labels follow `docs/06-conversion-standard.md`: [M] measured, [C] credible correlation,
[I] consensus or inferred. Anything marked **draft, pending compliance** makes a claim and has not
been reviewed. Nothing in this file is approved copy.

---

## 1. The finding under all the others

Brendan is right that the page is thin. The reason is mostly not the copy. The priced-surface rule
(PS1 to PS7) forces the page to state only what a buyer has the day he pays, and today that is a
site at a private link that nobody can find, the same thing at three prices. The page tells that
truth. It tells it in terms and disclaimers instead of in plain words about what he gets.

Clearer copy will make the page read better. It will also make the thin offer easier to see. Two
decisions that are Brendan's, and not copy, move the page further than any rewrite:

1. **One price on the page until a second tier ships something.** Show Growth and Command as "Not
   open yet", or take them off the landing page (spec 10.4, items 2 and 3, already recommended).
   Two cards reading "Everything in Foundation. Nothing more is included yet." make a first-time
   visitor wonder what is going on.
2. **A clickable sample site, public, labeled as a sample.** For a product with zero customers this
   is the strongest trust signal we can truthfully show. It needs platform work (preview hosting is
   token-gated, ADR-0008) and a compliance ruling on the sample's invented reviews (see F2).

## 2. Findings, worst first

### Truth problems (fix before any traffic is sent here)

**F1. The form promises a link that has no path to the visitor.** The page says "We'll build your
site and send you the link" and, after submit, "We'll send the link when your site is built."
`/api/interest` writes one record and does nothing else: no generation, no email. The transactional
sender is parked, the live model call has never run, and the sprint-g standing ruling says any mail
to an unsigned prospect is cold and waits on the outbound stack (INV-8), which does not exist.
**Compliance question:** is a link the visitor asked for on this form transactional or cold? Until
that is ruled and a sender exists, the promise is kept only by Brendan by hand, from a mailbox
nobody has ruled on, with no stated time. Options: rule it and wire it, or re-cut the two lines to
"We'll email you when your site is ready to look at," with a named inbox, once one exists.

**F2. The product shot reads as a real customer.** The hero shows "Vandenberg Roofing" in a browser
frame at `vandenberg-roofing.customerready.app`, alt text "A finished CustomerReady site for a
roofing business." It is a composite demo fixture (docs/03, ruling 2026-09-21b) with a (313) phone
number and a Michigan builder license number. A reader takes it as a customer. **Compliance
questions:** (a) does the shot need a visible "Sample site. This business is made up." label (my
recommendation: yes); (b) are (313) 884-0142 and #2102214887 anyone's real number and license?
If either is, the shot comes down until the fixture is changed.

**F3. No terms page and no privacy page.** The subhead says "What this page says is the deal," but
the deal is not written anywhere a buyer can keep. "No copy of my contract" is a top complaint in
the record (buyer research 2.3, [reported]). The form collects an email with no privacy notice.
**To verify:** Google's OAuth app verification asks for a homepage and a privacy policy link, which
the Business Profile API application (the critical path item) will need anyway.

### Clarity problems

**F4. No one-line offer, and no "who it's for."** The headline is about ownership. A roofer on a
phone reads it and still does not know this is a website service for local businesses at $149 a
month. "Clear and complete information" is the top contact-decision factor at 32 percent [C]; 57
percent of viewing time is above the fold [M]. No trade, no place, no product noun sits above the
fold at 390.

**F5. No deliverables list.** What he gets is spread over a panel, a proof strip, card text and a
FAQ answer. A buyer should find one list: the pages, the phone button, hosting, the facts rule.

**F6. Nobody is behind it.** The footer says "a product of The North." No person, no town, no
address, no email, no phone. The buyer research ([inferred], 2.3 and 4.2) says the account manager
is the product for many satisfied customers of the incumbents, and that removing the rep is a
strength only if "a support channel that answers" replaces him. "Nobody will call you" appears
three times. "Here is how you reach us" appears zero times.

**F7. How it works stops at the tab.** Three steps end at "It's yours when you say so." Nothing says
what happens after he pays, which today is: the site stays at a private link, and photos come by a
link we send.

**F8. The FAQ answers three of the objections and misses the rest.** Missing: are you Google or a
Google partner; will this get me calls; who writes it, is it AI; how much of my time does it take;
more than one location or an agency; can I read the terms first.

**F9. The B2B reader has nothing to go on.** An agency sees no reseller plan (there is none, and the
consent model needs each business's own grant, INV-1). A franchise office or multi-location owner
finds "sites for more than one location" only on a Command card as Coming. Neither finds an entity
name, terms, privacy, or a contact. Recommendation: do not court agencies on this page (PS1 bars it).
Answer the multi-location question in one FAQ line and give B2B readers the same terms, privacy and
contact every buyer needs.

### What already works, keep it

Price on the page, the fee disclosure and "free to create and manage yourself" (INV-5), cancel from
the account with no notice period, the export pair as two sentences, and the rankings answer that
argues against switching today. These are the most honest lines in the category.

## 3. Trust signals we can truthfully show with zero customers

| Signal | Status | Needs |
|---|---|---|
| A clickable sample site, labeled as made up | Not built | Platform route; compliance on invented reviews on a public page |
| A founder note with a real name, town and photo | Not written | Brendan's consent and his own facts; nothing invented |
| A real email address on the page | None shown | Brendan confirms in writing he reads it (the U2 standard) |
| A response time | None | Only if Brendan commits in writing and it is measured |
| A one-page plain terms page | None | Growth drafts, compliance reviews |
| "Cancel from your account, no fee, no notice period" | Shipped | Nothing |
| The fee and the free-profile disclosure | Shipped | Nothing |
| "What we won't do" list | Not built | Every line maps to an invariant (INV-4, INV-9, rule 4 of north-voice) |
| Money-back term | **Not available.** No refund path exists (spec 6.1). | A built refund flow, then compliance |
| Testimonials, logos, counts, ratings, guarantees | **Never, with zero customers** | Nothing to show |

## 4. Proposed page outline

| # | Section | One line | Evidence for its place |
|---|---|---|---|
| 1 | Header | Logo, Sample site, Pricing, Sign in | [I]; spec 8.1 allows one link, change needs sign-off |
| 2 | Hero | Who it's for, the offer and price, the terms, two buttons | Clear info 32% [C], pricing 29% [C], fold 57% [M] |
| 3 | Sample site | Clickable, labeled "made up" | Preview earns the reading of the terms, research 4.5 [inferred] |
| 4 | What you get today | The deliverables list, then Coming, separate | PS1, PS2; clear info [C] |
| 5 | What we never own, and leaving | Current panel plus the export pair | Ownership ranks first, research 4.1; exit cost 4.3 |
| 6 | How it works | Four steps, the fourth is after you pay | Switching effort, research 3.2 item 5 [inferred] |
| 7 | Pricing | One open plan, or the ladder per Brendan's call | Publish the number, landscape 4.3 [published] |
| 8 | What we won't do | Five refusals | FTC v. HomeAdvisor [published], research 4.6 |
| 9 | Who is behind it | Founder note, email, town | Research 2.3, 4.2 [inferred] |
| 10 | Questions | Six on the page, the rest on /faq | Objections, research 3.2 |
| 11 | The form | Unchanged fields, fixed promise (F1) | Spec 8.7 |
| 12 | Footer | The North, town, email, Terms, Privacy | F3 |

Word budget: the home page runs about 670 words now. The 275 to 745 band [M] is measured on local
service pages, not on a subscription offer, so hold it loosely, but aim near 850 by moving the
long FAQ answers to /faq.

## 5. Draft copy

### Hero, draft, pending compliance

Eyebrow: "Websites for Metro Detroit contractors and local shops"

Headlines, send A:
- **A:** "Your website, built and hosted for $149 a month. The site and the writing are yours."
- B: "We build your website before you pay for it. If you keep it, it's yours."
- C: "The site is yours. Your Google profile stays yours. We build the site and host it."

A says what it is, what it costs and who owns it in 16 words, and its ownership clause is already
approved (`EXPORT_SITE_NO_DOMAIN`). B leads with the preview, which the research ranks fourth. C is
today's line, tightened, and still does not name the product.

Subheads, send A:
- **A:** "No setup fee. No contract. No sales call. What this page says is the deal."
- B: "Month to month. Cancel from your account. Nobody from here will call you."

Buttons: "See Yours First" (primary), "Look at a sample site" (secondary, once 3 exists).

Under the buttons: [DISCLOSURE_GBP], imported.

Claims to review: "$149 a month" beside "built and hosted" (PS1); "Metro Detroit" (confirm it
targets, not implies we are local, unless Brendan confirms The North's town).

### What you get today, draft, pending compliance

> **What you get today**
>
> - A website written from facts you confirm. A home page, a page for each service you list, an
>   about page and a contact page.
> - Your phone number at the top of every page, and a call button on phones.
> - Nothing on it that you didn't tell us. No made-up reviews, awards or licenses.
> - Hosting and a secure connection. We run it; you don't touch a server.
> - A link to add photos from your phone.
>
> Today your site stays at a private link. Only people with the link can see it.
>
> Coming, not included yet: your own domain, and your site public on it. Your Google Business
> Profile kept current and posted to, review requests to your customers, and a report of your calls
> and clicks.

Claims to review: the page list (pack-dependent); the call button (verify every pack ships it);
"nothing you didn't tell us" (INV-9, ruling 10l); the photo line is cut if billing goes live before
U2 and U7 (L10-gg2); the two private-link sentences and the Coming items are approved strings
reused, but merging two Coming lines into one element needs a ruling.

### Who is behind it, draft, pending compliance and Brendan's consent

Every bracket is Brendan's to fill. Nothing here may be invented.

> **Who is behind it**
>
> CustomerReady is made by The North, in [town], Michigan. I'm [full name]. [One true sentence on
> why he built it.]
>
> There is no sales team and no account rep. If you write to [email], I read it.
> [Only if committed in writing and measured: "You'll hear back within one business day."]
>
> [Postal address]

### Questions, the three to add first, draft, pending compliance

> **Do you work for Google?** No. We are not a Google partner and we can't promise you a spot on
> Google. A Google Business Profile is free to create and manage yourself.
>
> **Will this get me more calls?** We can't promise that, and we won't guess. We have no customer
> results to show you yet.
>
> **Who writes the site?** Software writes it from the facts you confirm. Every page is checked
> before you see it: plain words, short pages, and no fact you didn't give us.

Claims to review: "not a Google partner" (true, and says the thing rule 4 forbids implying);
"no customer results" (true today, must come off the day it isn't); "every page is checked" (the QA
gate: reading grade, word budget, unsourced claims; verify all three run on every page).

## 6. Claims needing compliance review, one list

1. The form's two send promises and which infrastructure may send a requested link (F1, INV-8).
2. The product shot: a sample label, and whether its phone and license numbers belong to anyone (F2).
3. A public sample site carrying `invented_composite` reviews (section 3).
4. Hero headline A and its price-plus-deliverable pairing (PS1).
5. "Websites for Metro Detroit contractors and local shops."
6. Every bullet of "What you get today," and one merged Coming element.
7. The founder note, any response time, and the email as a watched inbox.
8. The three FAQ answers.
9. The terms and privacy pages, when drafted.
