# Northlight: the competitive landscape

**Product-level competition, researched 2026-09-21.** This document covers the offer, the pricing,
the contract terms, the funnel and the positioning. Generated-site quality is covered separately in
`docs/10-teardowns.md` and is not repeated here. Buyer-side spend in Metro Detroit is owned by
`docs/research/buyer-side-competition.md` this sprint, so section 3 stays at the level of the agency
business model and does not duplicate that work.

## Evidence labels

Same discipline as the teardowns. Every finding carries one:

- **[published]** the vendor states it on a page they control: pricing page, terms of service, legal
  page, help centre, press release. Safe to rely on. Safe to quote to a customer if it is still true
  on the day we quote it.
- **[reported]** a third party states it: review site, comparison blog, BBB complaint, trade press.
  Directionally useful. **Never quote to a customer as fact.** Much of the pricing in this market is
  only available this way because six of the nine bundle vendors publish no prices at all.
- **[inferred]** my reading of the evidence. Argument, not fact.

A warning about the [reported] tier in this specific market. Search results for "X pricing 2026" are
dominated by affiliate pages run by competitors of X, and several of them now appear to be
AI generated. They agree with each other suspiciously often, which is weak evidence, not strong
evidence, because they are likely copying each other. I have marked the ones I would not build a
claim on.

---

## 0. Three of our own claims are wrong or overstated

Putting this first because it affects copy that is already written. `docs/00-business-case.md`
section 2 and the outbound brief both carry competitive claims that this research does not fully
support.

### 0.1 "Hibu locks you in for twelve months with no year-one exit" is not supported by Hibu's own terms

Hibu's published General Terms say the opposite for the website product:

> "Hibu Websites: Terminable at will, unless a minimum term is specified in your Order."

The twelve month term and the early termination fees attach to the **Design** service when it is
paid monthly, not to the website subscription: "$99" Starter, "$299" Basic, "$399" Premium, "$449"
Pro. Search Marketing PPC carries its own minimums of 12, 6 or 3 months depending on tier.
[published, https://hibu.com/legal/general-terms]

The "you cannot cancel in year one" line traces to review blogs, not to Hibu.
[reported, https://www.top10.com/website-builders/reviews/hibu and
https://www.flashcrafter.ai/blog/hibu-review-2026]

**Do not use the twelve month claim in outbound.** It is attackable, and Hibu has a legal team and
we do not.

### 0.2 There is a far better Hibu fact, and it is on their own legal page

> "The Domain Name we provide you for your website will be registered to us."

[published, https://hibu.com/legal/general-terms]

That is the ownership claim, published by the vendor, in one sentence, about the single asset a
trades owner cannot afford to lose. The related clause is that on cancellation Hibu grants the
customer a licence to their own written copy rather than assigning it: "we grant you a
non-exclusive, worldwide and perpetual right to use, copy, store, modify and publish any written
copy that we have created for You."

A licence to use your own words is not ownership. This is the strongest single piece of competitive
evidence found this sprint and it replaces the contract-length line entirely.

### 0.3 "Wix does nothing for your Google profile" is false

Google and Wix announced a partnership in 2021 that lets Wix users create and manage a Business
Profile from the Wix dashboard, including hours, photos, posts, review replies and Q&A.
[published, https://www.prnewswire.com/news-releases/google-and-wix-partner-to-make-it-easier-for-wix-users-to-manage-their-business-profile-on-google-301254867.html
and https://support.wix.com/en/article/adding-and-managing-your-google-business-profile]

Squarespace is a different story. I found no native Business Profile management in Squarespace. Its
Google integration is Google Workspace for email. Owners are directed to manage the profile at
Google directly or through a third party.
[published, https://support.squarespace.com/hc/en-us/articles/206542057-Using-Google-Workspace-with-Squarespace]

The accurate and still strong version of the line: **Wix hands you a button. Nobody presses it.** A
dashboard panel where you can post to your profile is not the same product as somebody posting to
your profile every week. That distinction is honest, survives a fact check, and is the actual
difference between a tool and an operator. [inferred]

### 0.4 One claim held up exactly

Birdeye's ninety day notice requirement is real and is on Birdeye's own terms page:

> "written notice of non-renewal is provided to BirdEye at least 90 days prior to the date of
> renewal"

with auto-renewal for the same period as the initial term, and an Innovation Fee that "shall apply
automatically upon any auto renewal." [published, https://birdeye.com/terms/]

Note that Birdeye's public cancellation-policy page does not state the notice period. It says to
"find the complete terms of cancellation on the original contract you signed."
[published, https://birdeye.com/cancellation-policy/] The number lives in the terms, one click away
from where a customer would look for it. That gap is itself the story.

---

## 1. National SaaS selling the bundle to local service businesses

### 1.1 The field

| Vendor | What they actually sell | Price | Term | Owns the domain | Sales motion |
|---|---|---|---|---|---|
| Thryv | CRM plus AI website builder, listings to 60+ directories, review management, tracked numbers | Starter $99, Signature $399, Custom quoted [published] | Not stated on the pricing page [published] | Not stated | Self-serve with a free trial on the lower tiers, sales call for Custom [published] |
| Hibu | Website, SEO, Google Ads, LSAs, social ads, reputation, sold as a local rep relationship | Not published. Reported $55 to $10,000/mo, commonly $1,100 to $1,500/mo plus ad spend [reported] | Website terminable at will; Design 12 months if paid monthly, ETF $99 to $449 [published] | **Hibu, explicitly** [published] | Local rep, in person or phone, quote only |
| Scorpion | Full agency: site, SEO, ads, LSAs, their own tech platform, mostly trades and legal | Not published. Reported $3,000 to $7,000+/mo management plus ad spend [reported] | Reported 12 months for platform and SEO, ads month to month; 12 to 24 months with ETFs [reported] | Scorpion's own FAQ says "All the assets, domains, content, and imagery, are yours" at term end [published, https://www.scorpion.co/faq/]; the CMS does not transfer, so a departing client holds static files [reported]. The blanket "client does not own the site" claim from affiliate blogs contradicts the primary source and is never used | Sales call, custom quote |
| LocaliQ (Gannett) | Ads management, listings, website, lead inbox | Not published, quote based on ad spend [reported] | One BBB complaint cites a 12 month term at $114.64/mo, which is one dispute and not a rate card [reported] | Not established | Sales call |
| Podium | Messaging, webchat, AI receptionist, reviews, payments. No website. | Core $399, Pro $599, Signature custom [published, https://www.podium.com/pricing/ embedded price data, confirmed 2026-09-21; the $459/$689 in review blogs is the same page's CAD secondary currency, not a US increase]; effective $450 to $600 with add-ons [reported] | Reported 12 month auto-renewing [reported] | N/A, no website product | Sales call required for all tiers [reported] |
| Birdeye | Reviews, listings, messaging, surveys, social. No website. | Not published. Reported ~$299 to $449 per location [reported] | **90 days written notice or it auto-renews** [published] | N/A | Sales call |
| Broadly | One "AI Workforce Package": AI receptionist (calls, chat, SMS), reviews, listings to 70+ directories including Google and Apple Business, AI social posts, email and SMS campaigns, and a custom-built website "live in <7 days", all set up by Broadly's team. | **$799/mo, the only visible price; "No, Broadly has no setup fees, hidden charges, or per-user fees"** [published, https://broadly.com/pricing-ai-workforce/ read 2026-09-29]. Corrected 2026-09-29, was Standard $399, Pro $699, Premium $999 plus a $350 setup fee per the same URL read 2026-09-20 (`sources.md`); those three cards and their $350 line are still in the page markup but inside a `hide-mobile hide-tablet hide-desktop` wrapper, `display:none` at every breakpoint, so they are no longer published. Annual prepay discount offered through the account executive, unpublished | **"No long-term contract. You're billed month to month and can cancel anytime."** [published, same page 2026-09-29]; annual plan keeps cancel anytime with a prorated refund [published] | Not stated | Every price CTA is "Book a demo" [published]; whether a demo is required is not established |
| NiceJob | Review automation, referrals, widgets, a basic website add-on | Reported $75 Reviews, $125 Pro [reported]. Their pricing page returned 503 during this research and the numbers are not confirmed at source | Reported month to month [reported] | Website is an add-on product | Self-serve |
| Signpost | Gone as an independent product. Hibu acquired its marketing technology platform, announced 2023-09-11. Its terms now live at hibu.com. | Folded into Hibu | See Hibu | See Hibu | See Hibu |

Sources for the [published] cells: https://www.thryv.com/pricing/ , https://hibu.com/legal/general-terms ,
https://broadly.com/pricing-ai-workforce/ , https://birdeye.com/terms/ ,
https://hibu.com/legal/signpost-software , https://hibu.com/blog/news/hibu-has-acquired-the-marketing-automation-software-business-of-signpost-inc

### 1.2 What the table actually says

**Six of nine publish no price.** Thryv and Broadly publish. NiceJob publishes but was down when I
checked. Hibu, Scorpion, LocaliQ, Podium and Birdeye all require a conversation to learn the number.
This is the single most consistent fact in the category and it is the reason a $0.45 preview with a
price on the page is a structurally different product experience, not a cheaper one. [inferred]

**Only two of nine sell a real website as the core of the bundle.** Thryv and Hibu. Podium, Birdeye
and NiceJob are reputation and messaging companies. Broadly was in that list; corrected 2026-09-29:
its only visible package now includes a custom-built website live in under seven days plus listings
and reviews, at $799, so it sells the site, the listings and the reviews together, with an AI
receptionist on top. [published, https://broadly.com/pricing-ai-workforce/ read 2026-09-29] Scorpion and LocaliQ are agencies with
software attached. The business case claim that nobody owns both the site and the profile holds up,
with the correction that Thryv's Signature tier at $399 does claim "hands-on Google Business Profile
help" alongside an SEO website. [published, https://www.thryv.com/pricing/] Thryv Signature is the
closest single competitor to Growth at $299, and it is $100 more expensive.

**The no-contract wedge is real against Hibu, Scorpion, Podium, Birdeye and LocaliQ. It is not a
wedge against Broadly.** Broadly publishes month to month and cancel anytime on its own pricing
page. Our advantage over Broadly is price: $299 or $549 against $799 [published 2026-09-29].
Corrected 2026-09-29, was "$299 against $399 plus a $350 setup fee" and "they do not build the
website" per the 2026-09-20 read; Broadly no longer publishes a $399 tier or a setup fee, and its
$799 package now builds a website. Scope is not like for like: Broadly's price includes a voice and
chat AI receptionist we do not sell, so never frame the gap as the same thing for less. Do not write outbound copy that implies every competitor
contracts you. One of them does not, and the owner may have been pitched by them. [inferred]

**Setup fees are alive, but not at Broadly.** Broadly now publishes "no setup fees, hidden charges,
or per-user fees" [published, https://broadly.com/pricing-ai-workforce/ read 2026-09-29]; corrected
2026-09-29, was "$350 on every tier" per the same URL read 2026-09-20. Hibu Design carries a
setup fee in the reported range of $599 [reported]. Birdeye setup is reported at $500 to $2,000 for
integrations [reported]. Our $0 setup fee is a real line item difference, not a rhetorical one.

**The cancellation experience is where this category earns its reputation.** The BBB has logged
around 108 complaints against Birdeye in three years, dominated by billing and cancellation
[reported, https://www.bbb.org/us/ca/palo-alto/profile/internet-marketing-services/birdeye-inc-1216-416252/complaints].
Hibu complaints repeat the same theme, including phone-only cancellation and billing continuing
after written notice [reported, https://www.bbb.org/us/ia/cedar-rapids/profile/digital-marketing/hibu-inc-0664-32057924/complaints
and https://www.consumeraffairs.com/business/hibu.html]. This is the emotional core of the buyer's
objection and we should assume the owner we are emailing has either lived it or heard it from
someone at the supply house.

### 1.3 Strongest marketing claims in the category

Worth knowing because our copy has to survive next to them.

- Thryv: one platform replaces your stack, plus a free trial and a waived onboarding fee on
  Signature. [published]
- Hibu: "100% Satisfaction Guarantee, your money back if you don't love your site," with the refund
  window at 7 days from the go-live email. [reported on the window,
  https://www.consumeraffairs.com/business/hibu.html and vendor marketing]
- Broadly: an "AI workforce," receptionist metaphor, one flat $799 package, no contract, no setup
  fee. [published, read 2026-09-29]
- Scorpion: results and revenue framing for trades, with named client outcomes. [reported]
- Podium: speed to lead, and an explicit anti-gating stance in its own content. [reported,
  https://fervorstudio.ca/news/podium-vs-birdeye/]

---

## 2. AI website builders

| Vendor | What they sell | Entry price | Preview before payment | Google Business Profile | Sales motion |
|---|---|---|---|---|---|
| Durable | AI site in about 30 seconds, plus invoicing and a light CRM | Free, Launch $25/mo ($22 billed yearly), Grow $49/mo ($41 billed yearly) [published, https://durable.com/pricing read 2026-09-29]. Corrected 2026-09-29, was "roughly $12 to $22/mo" [reported] | **Yes. Build and preview with no signup and no card. Private preview on a durable.site subdomain. Pay to publish and to connect a domain.** [reported, https://www.websiteplanet.com/website-builders/durable/ and https://www.tooltester.com/en/reviews/durable/] | Self-serve, not managed: paid plans list "Google Business Profile", 4 to 10+ directory listings and email review requests; the app strings describe an agent that, once the owner connects Google, monitors reviews and drafts responses [published, same page read 2026-09-29]. Corrected 2026-09-29, was "No" | Pure self-serve |
| B12 | AI draft plus a human "experts do it for you" track for professional services | Free draft; b12.io's own pricing page publishes $24 Website / $78 Website + Client Engagement, confirmed current 2026-09-21 by live fetch [published, https://www.b12.io/pricing/]. Capterra reports $49/$199/$399 plus a $1,999 setup, which conflicts with the primary source and is [reported] only | Yes, but only after a signup form | No | Self-serve with an expert upsell |
| Wix | Full builder, AI onboarding, apps marketplace | Reported $16 to $17/mo entry [reported] | Yes, build free, pay to connect a domain and remove branding | **Yes, create and manage from the Wix dashboard via a Google partnership** [published] | Self-serve |
| GoDaddy Airo | Domain-led AI setup: site, logo, email, social, generated from the domain and business type | $9.99 Basic, $20.99 Commerce, Airo Plus add-on ~$59.88 first year then ~$95.88 [reported, https://hostadvice.com/hosting-company/godaddy-reviews/airo-pricing/] | **Yes. A ready-to-publish placeholder site is generated from your domain before you commit, 7 day trial with no card, 50 free AI credits/mo** [reported] | Partial, via their marketing tools | Self-serve |
| 10Web | AI generates a real WordPress site, hosted on Google Cloud, PageSpeed guarantee | From ~$10/mo, agency plans $24 to $60 [reported] | Yes | No | Self-serve |
| Mixo | One-page idea validation sites with a waitlist | From ~$9/mo [reported] | Yes | No | Self-serve |

### 2.1 The finding that matters: our funnel is Durable's funnel

Durable already runs the exact mechanic in ADR-0002. Generate free, no card, private preview on a
vendor subdomain, and put the paywall precisely at publish plus custom domain. GoDaddy Airo runs a
variant seeded from the domain purchase. So **preview-first is not our invention and it is not a
moat.** [inferred]

What is different, and what the positioning has to carry:

1. **Theirs is inbound, ours is outbound.** Durable's preview exists because the owner arrived and
   typed. Ours exists before the owner has heard of us, at $0.45, sitting at a URL in a cold email.
   Nobody found in this research is generating finished sites speculatively for named businesses at
   scale and leading with the link.
2. **Theirs is a website, ours is a presence.** None of the six builders manage the Business
   Profile as a service, run a review program, or sync listings. Wix gets closest and it is still a
   panel in a dashboard, not a service. A website with nobody working the profile does not move the
   phone for a Metro Detroit roofer, and the phone is the only metric this buyer has. [inferred]
3. **Their quality floor is a template with words in it.** Our QA gate is the differentiator that is
   hardest to copy and hardest to explain. Reading grade, word budget, banned superlatives, the
   industry pack that dictates section order and required proof, the rule that a pricing section
   with no number in it fails the build. The teardowns say the leaders win on published numbers and
   falsifiable claims. A 30 second generator produces "high-quality roofing materials." [inferred,
   grounded in `docs/10-teardowns.md` sections 1 and 2]

### 2.2 The cottage industry below all of them

There is a visible layer of operators and course-sellers running exactly our acquisition motion by
hand: scrape local businesses, build a demo in Lovable or similar, cold email the demo, sell at
roughly $500 per site plus a maintenance retainer. There is even a prospecting tool, TheWebLead,
that scores local businesses on whether their current site is bad enough to pitch.
[reported, https://www.builtwithagents.ai/strategy/500-dollar-lovable-websites-local-businesses ,
https://theaiimplementationmethod.com/2026/05/28/sell-ai-websites-to-local-businesses/ ,
https://www.g2.com/sellers/theweblead]

Two consequences. First, the motion is validated by people making money with it today. Second, by
the time we send our first hundred emails, some Metro Detroit owners will already have received a
worse version of our email from someone who will disappear in four months. Our email has to survive
being the second one. That argues for the link doing the work and the copy doing almost nothing,
which is what the acquisition brief already says. [inferred]

---

## 3. The local agency model

The $2,000 to $5,000 build plus a $100 to $500 monthly retainer. Buyer-side numbers for Metro
Detroit are owned by the industry-analyst this sprint; what follows is the model and its failure
modes.

**What they promise.** A custom site, local SEO, a named human who answers the phone, and knowledge
of the specific market. For roofing specifically, reported campaign budgets sit at $1,500 to $5,000
per month, and at least one Metro Detroit specialist publishes a top retainer of $697 per month,
which is unusual in this market because it is published at all.
[reported, https://builtrightdigital.com/roofing-seo-cost/ and
https://greatnorthaipartners.com/local/detroit-metro-mi]

**Where they fail owners.** Three failure modes recur.

1. **Hostage assets.** Domain registered to the agency, site on the agency's hosting, no access to
   the files, release conditioned on continued payment or on a fee. The pattern is common enough
   that there is a small body of legal writing about it.
   [reported, https://www.southronfirm.com/blog/2026/web-developer-holding-website/ and
   https://websults.com/domain-website-held-hostage/]
2. **The retainer decays into nothing.** Month one is a build. Month nine is a report. The owner
   cannot name a thing that happened in month nine. A useful diagnostic from that literature: if you
   cannot swap a photo or change a phone number yourself, something is wrong.
3. **Single point of failure.** One person doing the work means the work stops when that person gets
   busy, and the owner has no visibility into whether it stopped.

**What they beat us at, and we should be honest about it internally.** The local agency has a human
who will pick up the phone at 7am, can meet at the shop, and can handle the thing that is not in any
product: the owner's brother-in-law who "does computers," the trade association listing, the truck
wrap. Our answer is not to pretend we do that. It is to be so clearly better at the four things we
do that the owner keeps the agency for nothing, or drops them. [inferred]

---

## 4. What to copy

Concrete, sourced, and ordered by how much I think each one is worth.

1. **Put the paywall exactly where Durable puts it.** Publish and custom domain. Not features, not
   page count, not a timer. Everything works in the preview, which means the owner experiences the
   finished product, and the only missing thing is the one thing they cannot fake for themselves.
   [Durable, reported]. We already have this in ADR-0002. The copy implication is that the preview
   must not feel crippled, so the watermark and the noindex are the only restrictions we should ever
   add.
2. **Seed the preview from something the owner already owns.** GoDaddy Airo generates a placeholder
   site from the domain you just bought, so the artifact feels like theirs before they have done
   anything. [reported] Our equivalent is the business name and the trade in the subject line and
   the URL slug. Ship the preview at a URL that contains their business name.
3. **Publish the number.** Thryv and Broadly publish a price (Broadly now publishes one package,
   $799, read 2026-09-29). Six competitors do not. This
   already agrees with the teardowns finding that leaders publish prices and everyone else says
   "pricing factors." Our pricing page should read like a rate card, not like a pitch.
   [published, https://www.thryv.com/pricing/ and https://broadly.com/pricing-ai-workforce/]
4. **Beat Hibu's guarantee out loud.** Hibu's satisfaction guarantee window is reported at 7 days
   from the go-live email. [reported] The business case already recommends 30 days money back at the
   publish step. Say the number next to theirs if we ever build a comparison page, and say it
   plainly on the checkout screen either way.
5. **Withdrawn 2026-09-29: do not name Broadly on setup fees.** This item said Broadly's $350 setup
   fee was published on every tier and recommended "$0 setup, which is $350 less than Broadly
   charges before they start." Corrected 2026-09-29, was $350 per
   https://broadly.com/pricing-ai-workforce/ read 2026-09-20: the same page now says "No, Broadly
   has no setup fees, hidden charges, or per-user fees" and the $350 line survives only in markup
   hidden at every breakpoint. The line is false today and must never ship. "No setup fee" stays
   true of us and needs no competitor named. The quarterly re-verify warning in the original item is
   what caught this, nine days in, so a named price comparison needs a re-read before every use.
6. **Copy Thryv's tier naming discipline, not their ladder.** Their middle tier is labelled
   Recommended on the page and the jump from $99 to $399 is wide enough that the middle tier is the
   only sane choice for a real business. [published] We already highlight Growth per business case
   4.3. Our ladder is tighter, which is better for this buyer.
7. **Copy Broadly's answer, verbatim in structure, on the contract question.** "No, Broadly has no
   long-term contract. You're billed month to month and can cancel anytime." [published] It is a
   direct answer to a question in the customer's words, placed in an FAQ on the pricing page. Ours
   should be in the same place and be equally blunt, and ours goes further because we add export and
   ownership.
8. **Take the local agency's one good move: a named human.** Not a sales call. An operator name on
   the account page and on the monthly report, so the owner knows who to email. Cheap, and it
   removes the biggest objection to a vendor with no phone number.
9. **Measure and report in calls.** Every vendor in this category reports impressions and rankings.
   The buyer counts phone calls. Our monthly report already leads with calls and clicks per business
   case 4.3. That is correct and should be the first line of the email, not a footnote.

---

## 5. What to counter

Positioning lines, each backed by a fact we can defend. These are raw material for the growth copy,
not finished copy.

1. **Ownership.** Hibu's own terms say "The Domain Name we provide you for your website will be
   registered to us," and their cancellation clause grants a licence to the copy rather than
   assigning it. [published] Ours: the domain, the site and the profile are in the owner's name.
   On exit, two separate sentences, never merged (compliance correction 2026-09-21): exclusive
   control of the Google Business Profile returns within 7 business days of the customer's notice,
   which is Google's own rule for any third-party manager and covers the profile only; and the
   site, content and domain are the customer's and we export them, with no promised window until
   the export flow (roadmap: not started) ships and is measured.
2. **Exit.** Birdeye requires 90 days written notice before renewal or the contract auto-renews at a
   term equal to the original, with an Innovation Fee applied on renewal. [published] Ours: cancel
   in the account page, this month, no notice period, no phone call.
3. **The price is on the page.** Six of the nine bundle vendors will not tell you what it costs
   without a call. [inferred from the table above] Ours: $149, $299, $549, published, no quote, no
   call.
4. **No setup fee.** Ours is $0. Corrected 2026-09-29, was "Broadly charges $350 before anything
   happens" per https://broadly.com/pricing-ai-workforce/ read 2026-09-20; Broadly now publishes no
   setup fee, so this line names no competitor. Hibu's setup figures are [reported] only and are not
   usable as fact either.
5. **Nobody else does both halves.** Wix and the AI builders build a site and leave the profile to
   you. Podium, Birdeye and NiceJob work the reviews and build no site. Thryv and Hibu do both, at
   $399 and up, and Hibu keeps the domain. Added 2026-09-29: Broadly now does both too, at $799
   [published], and Durable's $25 and $49 plans now list a Google Business Profile connection,
   directory listings and review requests [published, https://durable.com/pricing read 2026-09-29],
   so "nobody else" needs the operator qualifier from item 6 or it is false. [published across the sources above]
6. **The button versus the operator.** Wix lets you manage your Business Profile from their
   dashboard. It has been sitting there since 2021. Ask the owner when they last posted.
   [published for the feature, inferred for the argument]
7. **The fee disclosure as a weapon.** Google requires third party managers to disclose that a
   Business Profile is free to create and to itemise the management fee. Almost nobody in this
   category leads with it. We should say it in the first email, on the pricing page and on every
   invoice. It is a compliance duty that reads as candour, and against a buyer who has been burned
   it is the most disarming sentence available.
   [published, https://support.google.com/business/answer/7353941]
8. **No sales call, stated as a feature.** Podium requires a call for all three tiers. [reported]
   Hibu, Scorpion, LocaliQ and Birdeye are quote-only. Ours: you never speak to anyone unless you
   want to.

Two lines we must not write:

- Any guarantee of rankings or of call volume. Hibu is careful not to guarantee leads and we should
  be at least as careful. Our QA gate already forbids unsourced claims on customer sites and the
  same standard applies to our own marketing.
- Anything implying a Google partnership, certification or preferred status. Wix has an actual
  announced partnership with Google and we do not. This is an explicit violation of Google's third
  party rules and it is what the worst vendors in this market do.

---

## 6. What we do not copy, and why

Documented as refusals. None of these are proposals.

1. **Review gating and sentiment routing.** Ask the customer for a star rating or an NPS score
   first, send the happy ones to Google and route the unhappy ones to a private form. Birdeye's
   Customer Experience template is reported to collect a rating first with display logic that can
   make the public review ask conditional on the score.
   [reported, https://fervorstudio.ca/news/podium-vs-birdeye/] Podium states publicly that it does
   not gate. [reported, same source] The FTC's Rule on Consumer Reviews and Testimonials carries
   penalties up to $53,088 per violation and sent its first warning letters to ten companies on
   2025-12-22 [reported, https://localreviewclub.com/ftc-review-rule ; the rule itself is
   [published] at https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-465]. Google's
   contribution policy separately prohibits selectively soliciting positive reviews. **INV-4. We
   send the same request in the same words to every customer and offer the private feedback channel
   to everyone alongside the public link.** This removes a feature competitors sell. That is
   deliberate and it is not revisitable.

2. **Incentivised reviews.** Discounts, entries into a drawing, or anything of value in exchange for
   a review. Widely sold as "review campaigns." Same rule, same penalty, same refusal. INV-4.

3. **Building a listings database out of third-party APIs.** The listings-sync vendors in this
   category hold large caches of business data. Google Places terms permit storing the place ID and
   essentially nothing else, Yelp caps caching at 24 hours and forbids building a derivative
   listings database, and creating content from Google Maps Content is separately forbidden.
   ADR-0011, INV-21, INV-22. Places is an identity resolver shown live with attribution. Previews
   seed from the prospect's own site, operator research, or what the prospect typed; registries
   only once INV-24's allowlist admits one (INV-24 bars automated registry queries outright and
   holds even manual LARA lookups pending counsel). **This is the single
   biggest constraint the outbound motion operates under and the preview generator must never be
   "fixed" by relaxing it.**

4. **Pre-filling the confirmation form from an API response.** Competitors do this and it is better
   UX. ADR-0003 and ADR-0011 forbid it. The owner types or explicitly adopts their own facts, and
   the record they create is the only thing we render.

5. **Auto-renewing annual terms with a notice window.** Birdeye's 90 day rule is legal and it is
   lucrative. It is also the specific injury this buyer carries. We would be building the objection
   we exist to answer.

6. **Registering the customer's domain in our own name.** Hibu does this and publishes that it does
   this. Open question 2 in `.claude/hive/STATE.md` is still open on registrant of record and the
   recommendation there is the customer. This section is one more reason to close it that way.

7. **Automating profile actions without a recorded consent grant.** Google's Business Profile API
   policy forbids automating listing edits, review replies or Q&A without prior specific express
   consent and requires notice within 48 hours of a change. `action_log.consent_grant_id` is NOT
   NULL for this reason. ADR-0004, INV-1. Every "fully automated, zero touch" claim in this category
   is either false or non-compliant.

8. **SMS review requests at launch.** Podium's entire wedge is texting, and the reported $5 per
   location per month 10DLC fee shows they carry the compliance load. A2P 10DLC requires per-client
   brand registration with a ceiling of five standard brands per Tax ID, so we cannot register
   customers under The North's EIN. INV-7 defers SMS past Phase 3. We will lose some deals to Podium
   on this and that is the correct trade for now.

---

## 7. What I could not verify, and what I would check next

- **NiceJob's published pricing.** https://www.nicejob.com/pricing returned HTTP 503. The $75 and
  $125 figures are [reported] only. Re-check before any comparison.
- **Birdeye and Podium list prices.** Neither publishes. Every number in circulation is third party
  and several of those pages are likely AI generated and copying each other. Treat the whole
  $299 to $599 band as soft.
- **Scorpion's ownership terms.** The "you do not own the website or code" claim is [reported] from
  a single comparison blog. It is plausible given the model but it is not sourced well enough to
  use. Scorpion's own FAQ at https://www.scorpion.co/faq/ is the place to check.
- **Hibu's current website pricing and whether the Order form routinely specifies a minimum term.**
  The General Terms say "unless a minimum term is specified in your Order," which means the real
  answer lives in a document we cannot see. An owner-operator who has been pitched by Hibu has that
  document. **Asking a prospect to forward their Hibu order form would settle this and would be a
  genuinely good first conversation.** [inferred] Compliance conditions on that ask, 2026-09-21:
  the Order form is likely confidential to the prospect, so its contents are never republished,
  "Hibu's Order Form says X" is never claimed publicly on the strength of one customer's copy,
  and forwarding it is never a condition of anything.
- **Whether Thryv Signature's "hands-on Google Business Profile help" is managed service or
  guided self-serve.** This determines whether Thryv is our only true bundle competitor at $399 or
  merely adjacent. Worth a trial signup.
- **LocaliQ's actual rate card.** One BBB complaint is not evidence of a price.
- **B12's setup fee.** The reported $1,999 on the Professional tier is from Capterra, not from B12.
  Resolved 2026-09-21 during verification: a live fetch of https://www.b12.io/pricing/ confirms
  $24/$78 as B12's current published prices, so the Capterra figures conflict with the primary
  source and are not used. What the Capterra tiers refer to (an "experts build it" track, or stale
  data) remains unestablished.

---

## 8. Source list

Primary, vendor-controlled:

- https://hibu.com/legal/general-terms
- https://hibu.com/legal/signpost-software
- https://hibu.com/blog/news/hibu-has-acquired-the-marketing-automation-software-business-of-signpost-inc
- https://birdeye.com/terms/
- https://birdeye.com/cancellation-policy/
- https://www.thryv.com/pricing/
- https://broadly.com/pricing-ai-workforce/
- https://durable.com/pricing
- https://www.b12.io/pricing/
- https://support.wix.com/en/article/adding-and-managing-your-google-business-profile
- https://www.prnewswire.com/news-releases/google-and-wix-partner-to-make-it-easier-for-wix-users-to-manage-their-business-profile-on-google-301254867.html
- https://support.squarespace.com/hc/en-us/articles/206542057-Using-Google-Workspace-with-Squarespace
- https://help.yext.com/hc/en-us/articles/360000557506-Cancel-Your-Yext-Subscription
- https://www.yext.com/platform/features/duplicate-suppression
- https://support.google.com/business/answer/7353941
- https://www.ecfr.gov/current/title-16/chapter-I/subchapter-D/part-465
- https://www.scorpion.co/faq/

Third party, treat as [reported]:

- https://www.bbb.org/us/ca/palo-alto/profile/internet-marketing-services/birdeye-inc-1216-416252/complaints
- https://www.bbb.org/us/ia/cedar-rapids/profile/digital-marketing/hibu-inc-0664-32057924/complaints
- https://www.consumeraffairs.com/business/hibu.html
- https://www.trustpilot.com/review/birdeye.com
- https://www.capterra.com/p/172544/B12/pricing/
- https://www.capterra.com/p/207701/Hibu/pricing/
- https://www.g2.com/products/nicejob/pricing
- https://www.websiteplanet.com/website-builders/durable/
- https://www.tooltester.com/en/reviews/durable/
- https://hostadvice.com/hosting-company/godaddy-reviews/airo-pricing/
- https://mybrandingagency.com/blog/scorpion-marketing-reviews/
- https://mybrandingagency.com/blog/localiq-reviews/
- https://fervorstudio.ca/news/podium-vs-birdeye/
- https://wiserreview.com/blog/birdeye-pricing/
- https://builtrightdigital.com/roofing-seo-cost/
- https://greatnorthaipartners.com/local/detroit-metro-mi
- https://www.southronfirm.com/blog/2026/web-developer-holding-website/
- https://www.builtwithagents.ai/strategy/500-dollar-lovable-websites-local-businesses
- https://theaiimplementationmethod.com/2026/05/28/sell-ai-websites-to-local-businesses/

### Yext, for completeness

Yext is not a direct competitor because it does not build sites, but its cancellation behaviour is
quoted in the business case and it survived checking, with one correction. Yext's own help centre
confirms that when a subscription ends, Yext stops sending data to publishers and listings revert
toward their pre-Yext state. But suppressed duplicates stay suppressed: "Yext will not revert any
past clean up when a customer's subscription has ended," and new duplicates simply go unsuppressed
after that. [published, https://help.yext.com/hc/en-us/articles/360000557506-Cancel-Your-Yext-Subscription
and https://www.yext.com/platform/features/duplicate-suppression]

So "your listings degrade when you stop paying" is accurate as a summary of the data sync and
overstated if applied to duplicate suppression. Use the accurate version: **stop paying Yext and
your listings stop being updated anywhere.**
