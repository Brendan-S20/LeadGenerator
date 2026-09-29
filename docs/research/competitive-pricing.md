# Competitive pricing: where the ladder sits, what the wedge is worth, and what it costs to switch

**Prepared 2026-09-21, sprint 2026-09-21-g, task #22. Owner: analyst. Prices verified on the dates
noted. Re-verify anything older than 90 days before it reaches a customer.**

Every figure carries a label:

- **[published]** the vendor states it on its own site and I read the number off the page.
- **[reported]** the vendor does not publish it. The number comes from a secondary source, a review
  site, or a customer account. It is rep-dependent and market-dependent. It must never be stated to
  a prospect as fact.
- **[assumed]** / **(est.)** our own modeling input, not an observation.

---

## 0. The headline, stated first

**Foundation at $149 is not our cheap tier and it is not undercutting anybody. It is above Thryv
Starter at $99 [published] and inside or above the reported range for a Hibu website package,
$99 to $159 per month [reported]. And at Phase 1's own stated support load of 60-plus minutes per
tenant per month, Foundation's gross margin is 61 percent, not 95. Foundation has a labor budget of
roughly 27 minutes a month before it drops under an 80 percent margin. We are currently at more
than double that.**

The consequence for this sprint's output: **Growth at $299 is the tier outbound should sell, and
Foundation should not appear in outbound at all until measured minutes per tenant per month are
under 27.** Keep Foundation on the pricing page as the anchor that makes Growth look correctly
priced. Do not lead with it. Arithmetic in section 2.3.

A second correction, to `docs/00-business-case.md` section 4.3, is in section 6.

---

## 1. The price table

### 1.1 Us

| | Foundation | Growth | Command |
|---|---|---|---|
| Monthly | **$149** | **$299** | **$549** |
| 12 months, monthly billing | $1,788 | $3,588 | $6,588 |
| 12 months, annual prepay (2 months free) | $1,490 | $2,990 | $5,490 |
| Setup fee | $0 | $0 | $0 |
| Contract minimum | none, month to month | none | none |
| Cancellation notice | none | none | none |
| Ownership on exit | domain, site, content, profile are the customer's; exclusive control of the Google Business Profile returns within 7 business days of notice (Google's own third-party rule); the site/content/domain export ships, with no number attached until the export flow exists and is measured | same | same |

Source: `docs/00-business-case.md` section 4.3. Compliance correction 2026-09-21: Google's
7-business-day rule (https://support.google.com/business/answer/7353941) covers profile control
only, nothing about a website, content, or a domain, and its clock starts at the customer's
notice. The two claims must stay separate sentences everywhere: (1) profile control back in 7
business days, Google's rule, hold any vendor to it; (2) site, content and domain are yours and
we export them, no promised window until the export flow (roadmap: not started) ships and is
measured end to end.

### 1.2 The bundles: site plus Google Business Profile plus reviews in one subscription

This is the only genuinely comparable set. These vendors sell something a customer could buy
instead of us, not alongside us.

| Vendor | Entry price | Label | Setup | Contract minimum | What the entry price actually includes |
|---|---|---|---|---|---|
| Thryv Starter | $99/mo | [published] https://www.thryv.com/pricing/ (verified 2026-09-20, `sources.md`; site returns 403 to non-browser clients) | not stated | initial 6-month subscription, then month to month, 30-day cancellation notice [reported] https://www.thryv.com/thryv-ba-terms/ , https://www.thryv.com/faqs/ | CRM, messaging, scheduling. No site build of our scope, no managed GBP program |
| Thryv Signature | $399/mo | [published] same page | not stated | same | the above plus marketing modules |
| Hibu, website package | $99 to $159/mo | [reported] https://www.websitebuilderexpert.com/designing-websites/hibu-review/ | up to $499 one time [reported] same | owners report a 12-month minimum on some Order forms [reported] same; Hibu's published terms say terminable at will unless the Order specifies one [published] https://hibu.com/legal/general-terms | built site, hosting, support. Ads and SEO are separate line items |
| Hibu, standard local bundle | $1,100 to $1,500/mo | [reported, single secondary source, low confidence] https://mybrandingagency.com/blog/hibu-reviews/ | [reported] varies | 12 months [reported] | site plus SEO plus managed Google and Facebook ads. Ad spend is inside the number |
| Scorpion, home services | $500 to $2,500+/mo | [reported] https://gorillawebtactics.com/scorpion-marketing-pricing/ | [reported] varies | "typically requires a 12-month contract" per Scorpion's own FAQ [published] https://www.scorpion.co/faq/ ; the secondary "12 to 24 months with ETFs" is [reported] only and never asserted at a prospect | site on a proprietary CMS, SEO, PPC management, content. Management fee scales as a percentage of ad budget [reported] |
| Scorpion, target client | $3,000+/mo management fee before ad spend | [reported] same | [reported] | 12 months per Scorpion's FAQ [published]; longer terms [reported] only | same, larger scope |
| LocaliQ, listings only | $9.99 and $14.99/mo | [reported] https://www.trustradius.com/products/localiq/pricing | none stated | none stated | directory listings sync only |
| LocaliQ, managed | quote only, "low thousands" per month | [reported] https://mybrandingagency.com/blog/localiq-reviews/ | [reported] | 12 months; one BBB complaint documents a 12-month term at $114.64/mo [reported] same | managed campaigns; minimum ad spend commitment |
| Podium Core | **$399/mo per location** | [published] https://www.podium.com/pricing/ , read from the page's own price data 2026-09-21 | not stated | not stated on the page | reviews, webchat, messaging, payments. **No website** |
| Podium Pro | **$599/mo per location** | [published] same | not stated | not stated | the above plus AI features, up to 5 locations. **No website** |
| Birdeye Standard | $299/mo per location, billed annually; month-to-month billing reported at $349 (re-checked 2026-09-29) | [reported; birdeye.com/pricing is client-rendered and returns no price to a fetch] https://wiserreview.com/blog/birdeye-pricing/ , https://www.replifast.com/blog/birdeye-pricing-2026 | not stated | **12 months, auto-renew, 90 days written non-renewal notice** [published] https://birdeye.com/terms/ , https://birdeye.com/cancellation-policy/ | reviews, listings, messaging, surveys. **No website** |
| Birdeye Professional | $449/mo per location, billed annually | [reported] same | not stated | same | the above plus more automation |
| Broadly AI Workforce Package | **$799/mo**, the only visible price | [published] https://broadly.com/pricing-ai-workforce/ read 2026-09-29 | **none**: "No, Broadly has no setup fees, hidden charges, or per-user fees" [published] same page. Corrected 2026-09-29, was $350 onboarding and setup per the same URL read 2026-09-20 | month to month, cancel anytime [published]; annual prepay discount through the account executive, unpublished, with prorated refund on cancel [published] | AI receptionist (calls, chat, SMS), reviews, listings to 70+ directories, social posts, campaigns, and a custom-built website live in under 7 days. **Builds a website** |
| Broadly Standard / Pro / Premium | $399 / $699 / $999 per month, **no longer published** | corrected 2026-09-29, was [published] per the same URL read 2026-09-20; the cards and their "$350 onboarding & setup" line remain in the markup inside a wrapper hidden at every breakpoint (`display:none`), so a buyer cannot see them | was $350 | | do not quote any of these |

### 1.3 The builders: a site and nothing on Google

| Vendor | Price | Label | Contract | Google Business Profile | Reviews | Listings |
|---|---|---|---|---|---|---|
| Durable Launch | $25/mo, $22/mo annual | [published] https://durable.com/pricing , read 2026-09-21, unchanged on re-read 2026-09-29 | none | self-serve connect, see note | email review requests | 4 basic directories |
| Durable Grow | $49/mo, $41/mo billed yearly | [published] https://durable.com/pricing read 2026-09-29; corrected 2026-09-29, was $99/mo and $85/mo annual per the same URL read 2026-09-21 | none | self-serve connect, see note | email review requests | 10+ directories |
| B12 | $24 and $78/mo | [published] https://www.b12.io/pricing/ , read 2026-09-21 | none | no | no | no |
| Wix Light / Core / Business | $17 / $29 / $39 per month billed annually | [reported; wix.com/plans is client-rendered] https://www.websitebuilderexpert.com/website-builders/wix-pricing/ . Monthly billing runs up to about 41 percent higher [reported] | annual for those rates | no | no | no |
| GoDaddy Website + Marketing | Basic renews $16.99, Premium $29.99, Commerce $34.99 per month; year one discounted | [reported] https://www.websitebuilderexpert.com/web-hosting/godaddy-hosting-costs/ | annual for the discount | listing creation assist, not managed | no | no |
| GoDaddy Airo, full stack | to $99.99/mo | [reported] https://hostadvice.com/hosting-company/godaddy-reviews/airo-pricing/ | | | | |

Note, added 2026-09-29: Durable's paid plans now list a Google Business Profile row, directory
listings and email review requests [published, https://durable.com/pricing read 2026-09-29]. It is a
self-serve agent the owner connects to Google, not a managed service, so the "a site and nothing on
Google" heading no longer fits Durable literally; the operator distinction is the defensible one.

### 1.4 The human alternative: a local agency

| Scope | Price | Label | Source |
|---|---|---|---|
| Local package: local SEO, GBP, reputation, listings, light site maintenance | $1,000 to $5,000/mo | [reported] | https://clicksgeek.com/marketing-agency-retainer-cost/ |
| Single-location service business optimizing one city | $1,000 to $3,000/mo | [reported] | same |
| Michigan local SEO consultants | $1,000 to $3,000/mo | [reported] | https://www.omacomp.com/local-seo-cost-michigan-2026/ (`sources.md`) |
| Local SEO, national range | $500 to $3,000/mo; 45 percent of firms with 11 to 50 employees spend $100 to $500 | [reported] | https://www.webfx.com/local-seo/pricing/ (`sources.md`) |
| One-time 5-page build, small agency | $2,500 to $4,000 | [reported] | https://gruffygoat.com/blog/small-business-website-cost |
| One-time 5-page build, 2026 average | $3,500 to $5,000 | [reported] | https://onelittleweb.com/data-studies/website-design-cost/ |

### 1.5 What the table changes about our own market claim

`docs/00-business-case.md` section 2 says the $150 to $500 band is structurally empty and that
"above $399 you hit Thryv Signature, Birdeye, Podium, Broadly, and Hibu."

That is right about the **bundle** and wrong about the **entry price the owner hears**. Thryv's
published floor is $99. Hibu's reported website package starts at $99. LocaliQ has a documented
contract at $114.64. An owner in Metro Detroit who has been sold by any of these will not say
"I pay $399." They will say "I pay $129."

Restated so it survives contact with a prospect:

> Nobody sells website plus managed Google Business Profile plus reviews plus listings as one
> subscription between roughly $160 and $390. But several vendors sell a piece of it below $160,
> and that is the number the owner remembers.

Outbound copy must therefore compare scope columns, never bare monthly numbers. A bare number
comparison at Foundation loses. See section 3.2.

---

## 2. Where each tier sits, and whether it is mispriced

### 2.1 Position

**Foundation, $149.** Above every builder by 4x to 9x (Wix $17 to $39, GoDaddy $17 to $35, Durable
$25, B12 $24 to $78). Above Thryv Starter at $99 [published]. Inside the reported Hibu website band
of $99 to $159. Below the nearest real bundle, Birdeye Standard at $299 [reported], by $150.
So Foundation is the most expensive option in the comparison set the owner reaches for by default
(builders) and the cheapest in the set that actually matches its scope (bundles). That is the
uncomfortable middle.

**Growth, $299.** Exactly equal to Birdeye Standard [reported $299]. $100 under the published $399
floor shared by Thryv Signature and Podium Core (Broadly Standard removed 2026-09-29: no longer
published; Broadly's only visible price is $799, $500 above Growth). Between one third and one tenth
of a local agency retainer for overlapping scope [reported $1,000 to $3,000]. Every direction of
comparison at $299 lands on a bundle rather than a builder, which is the only place our scope story
reads as a value argument instead of a markup.

**Command, $549.** Under Podium Pro at $599 [published], which does not build a website. Over
Birdeye Professional at $449 [reported], which does not build a website. Under Broadly's $799
package [published 2026-09-29], which does build a website and adds an AI receptionist we do not
sell (corrected 2026-09-29, was "Under Broadly Pro at $699 [published]"; that tier is no longer
published). Between one half and one fifth of the reported agency and Scorpion bands for
comparable scope. On deliverable alone, Command is underpriced.

### 2.2 The cost side, per tier

Non-labor cost to serve, using `docs/00-business-case.md` section 4.1 line items and published
Stripe rates (2.9 percent plus $0.30, https://stripe.com/pricing , plus 0.7 percent Billing,
https://stripe.com/billing/pricing , so 3.6 percent plus $0.30):

| | Foundation $149 | Growth $299 | Command $549 |
|---|---|---|---|
| Infrastructure and AI subtotal (est., business case 4.1) | 0.72 | 0.72 | 0.72 |
| Domain, when we register it (est.) | 1.10 | 1.10 | 1.10 |
| Stripe: 3.6% of price plus $0.30 [published rates] | 149 x 0.036 = 5.36, +0.30 = **5.66** | 299 x 0.036 = 10.76, +0.30 = **11.06** | 549 x 0.036 = 19.76, +0.30 = **20.06** |
| **Non-labor COGS** | **7.48** | **12.88** | **21.88** |
| Stripe as a share of non-labor COGS | 75.7% | 85.9% | 91.7% |

Stripe is 76 to 92 percent of cost to serve across the ladder. Infrastructure is a rounding error
and will stay one. This is structural at roughly 3.7 percent of revenue and cannot be engineered
away, so no pricing decision in this document should be justified by an infrastructure saving.

Two standing cautions that apply to every number above:

- **The 4.1 table only holds past roughly 100 tenants.** At 20 tenants the $45 per month of Vercel
  and Supabase is $2.25 per tenant, not $0.35, which moves Foundation's non-labor COGS to about
  $9.38 and its margin by roughly 1.3 points. Below 50 tenants the fixed costs dominate and the
  margin story is not yet true. Nobody quotes a 95 percent margin before 100 tenants.
- **Gemini Flash promotional pricing doubles on 2027-01-01** [published]
  https://ai.google.dev/gemini-api/docs/pricing . This is a dated event, not a surprise. Its effect
  here is immaterial: the AI line is about $0.10 of a $7.48 to $21.88 COGS, so a doubling moves
  Foundation's margin by under 0.1 points. Noted so nobody re-derives it.

### 2.3 The metric that actually decides this: minutes of human attention

The cost missing from the table is time. At a $50 loaded hourly rate, a minute costs $0.833.

**Labor budget per tier before gross margin drops under 80 percent:**

| Tier | 20% of price | minus non-labor COGS | = labor budget | = minutes at $50/hr |
|---|---|---|---|---|
| Foundation $149 | 29.80 | 7.48 | 22.32 | 22.32 / 50 x 60 = **26.8 min** |
| Growth $299 | 59.80 | 12.88 | 46.92 | **56.3 min** |
| Command $549 | 109.80 | 21.88 | 87.92 | **105.5 min** |

**Gross margin at three attention levels:**

| Minutes/tenant/mo | Labor cost | Foundation | Growth | Command |
|---|---|---|---|---|
| 60+, the Phase 1 level stated in business case 4.1 | $50.00 | 149 - 7.48 - 50 = 91.52, **61.4%** | 299 - 12.88 - 50 = 236.12, **79.0%** | 549 - 21.88 - 50 = 477.12, **86.9%** |
| 15, the business case's working figure | $12.50 | 129.02, **86.6%** | 273.62, **91.5%** | 514.62, **93.7%** |
| 10, the level at which the business works | $8.33 | 133.19, **89.4%** | 277.79, **92.9%** | 518.79, **94.5%** |

Everything in this table is (est.) on the labor side. We have never operated a paying tenant. The
15-minute and 60-minute figures come from business case 4.1 and are assumptions, not observations.
**Replace them the moment the first tenant is supervised for a full month.** This is the primary
operating metric for the business and it is the one number that changes the pricing conclusion.

Read across the top row: at today's actual support load, Foundation earns $91.52 a month of gross
profit and Command earns $477.12. Command absorbs poor efficiency; Foundation does not.

### 2.4 Recommendation

**One. Hold all three prices. Change which one we sell.** Foundation stays on the page at $149 and
comes out of outbound until measured minutes are under 27. The reason is arithmetic, not
positioning: at 60 minutes Foundation runs a 61 percent margin, and a tier that cannot survive our
own current efficiency should not be the tier we spend acquisition on. Growth carries the outbound
motion, which is what business case 4.3 already concluded for a different reason.

**Two. Do not discount Growth to undercut Birdeye.** Growth at $299 matches Birdeye Standard to the
dollar [reported]. Matching is the stronger position. If we are $299 and they are $299, the only
remaining variable is what is in the box, and what is in our box is a website they do not build. If
we drop to $249 the conversation becomes about price, which is the one argument where an unpublished
competitor price can always be quietly beaten by a rep with discretion. We have no rep. We cannot
win a negotiation we are not in the room for.

**Three. Leave Command at $549 and revisit at 25 Command tenants with measured minutes.** On
deliverable, Command is underpriced against a $1,000 to $3,000 agency retainer [reported]. But
Command's incremental scope (geo-grid rank tracking, review recovery as defined on the business
case ladder (drafted owner replies and policy-violation flagging only, INV-4), weekly article, quarterly
strategy memo) is the most attention-expensive thing on the ladder and we have delivered zero of it.
Underpricing a tier we have not run once is a cheaper mistake than pricing it for a margin we have
not proven we can produce. The revisit trigger is measured minutes, not a calendar date.

**What this recommendation is sensitive to.** All of it to minutes per tenant per month, and nothing
else materially. If measured attention lands at 10 minutes, Foundation is a fine tier at 89 percent
and the recommendation to bench it reverses. If it lands at 45, Foundation is under 70 percent and
should be repriced upward or cut. The price points themselves are well sourced; the labor input is
an assumption with a 6x plausible range, and it swings Foundation's margin by 28 points.

### 2.5 Mix sensitivity, and what it does to the $249 ARPU assumption

Business case 4.4 assumes $249 blended ARPU. Three mixes at 100 tenants:

| Case | Foundation / Growth / Command | Blended ARPU |
|---|---|---|
| Foundation-heavy | 60 / 30 / 10 | 0.6(149) + 0.3(299) + 0.1(549) = 89.40 + 89.70 + 54.90 = **$234.00** |
| Balanced | 40 / 40 / 20 | 59.60 + 119.60 + 109.80 = **$289.00** |
| Growth-led | 20 / 60 / 20 | 29.80 + 179.40 + 109.80 = **$319.00** |

Solving for the Foundation share that holds $249, with Command fixed at 10 percent:

```
149F + 299(0.90 - F) + 549(0.10) = 249
149F + 269.10 - 299F + 54.90     = 249
-150F                            = -75
F                                = 0.50
```

**The $249 assumption holds only if Foundation stays at or below 50 percent of the base.** Most
sensitive to: the Foundation share, which is completely unobserved. We have zero tenants and have
run zero pricing tests, so no elasticity, no take-rate, and no mix figure in this section is
anything but arithmetic on assumed shares. It tells us the breaking point, not the outcome.

---

## 3. The wedge, quantified over 12 months

### 3.1 Twelve months, like for like where it is like for like

| Twelve months of | Cost | Label | Exit position at month 12 |
|---|---|---|---|
| **Northlight Foundation** | 12 x 149 = **$1,788**, or **$1,490** prepaid | ours | owns domain, site, content, profile; profile control back in 7 business days (Google's rule), export of the rest with no promised window until the flow ships |
| **Northlight Growth** | 12 x 299 = **$3,588**, or **$2,990** prepaid | ours | same |
| **Northlight Command** | 12 x 549 = **$6,588**, or **$5,490** prepaid | ours | same |
| Hibu website package, low | 499 + (12 x 99) = 499 + 1,188 = **$1,687** | [reported] | owners report a 12-month minimum on some Order forms; published terms are terminable at will unless the Order specifies one |
| Hibu website package, mid | 499 + (12 x 129) = 499 + 1,548 = **$2,047** | [reported] | same |
| Hibu website package, high | 499 + (12 x 159) = 499 + 1,908 = **$2,407** | [reported] | same |
| Podium Core | 12 x 399 = **$4,788** | [published] | no website was ever built |
| Podium Pro | 12 x 599 = **$7,188** | [published] | no website was ever built |
| Birdeye Standard | 12 x 299 = **$3,588** | [reported] | no website; auto-renews unless notice served by month 9 [published terms] |
| Birdeye Professional | 12 x 449 = **$5,388** | [reported] | same |
| Broadly AI Workforce Package | 12 x 799 = **$9,588**, no setup fee | [published 2026-09-29] | month to month by its own pricing page; website included. Corrected 2026-09-29, was Broadly Standard 350 + (12 x 399) = $5,138 per the 2026-09-20 read |
| Thryv Signature | 12 x 399 = **$4,788** | [published] | 6-month initial term, then monthly [reported] |
| Thryv Starter | 12 x 99 = **$1,188** | [published] | not a comparable bundle, but the owner will quote it |
| Scorpion-style, low-mid | 12 x 1,000 = **$12,000**, plus unpublished setup | [reported] | proprietary CMS; recoverability disputed, see 3.3 |
| Scorpion-style, mid-high | 12 x 2,500 = **$30,000**, plus setup | [reported] | same |
| Local agency, low end | 12 x 1,000 = **$12,000** | [reported] | varies by agreement |

### 3.2 Where we win the arithmetic and where we do not

**We do not win at Foundation against Hibu's floor.** $1,788 for twelve months of Foundation is
**$101 more** than $1,687 for twelve months of Hibu's low reported package including its $499 build
fee. Annual prepay at $1,490 puts us $197 under it. That is the whole gap. If outbound claims
Foundation is cheaper than Hibu, an owner paying $99 will produce an invoice and we will lose the
conversation and the credibility with it.

The honest Foundation argument is not price. It is: same money, and it includes a managed Google
Business Profile, a review program, listings, monthly content, no 12-month lock, no $499 to start,
and you own the site.

**We win clearly at Growth.**

- Against Podium Core: 4,788 - 3,588 = **$1,200 less per year, and Podium does not build a site.**
- Against Broadly: 9,588 - 3,588 = **$6,000 less**, but not like for like: Broadly's $799 includes
  an AI phone and chat receptionist we do not sell, and its site and listings ship today while our
  Google work is Phase 3. Use the scope columns, never the bare gap. Corrected 2026-09-29, was
  "Against Broadly Standard: 4,788 - 3,588 = $1,200 less" per the 2026-09-20 read; that tier is no
  longer published.
- Against Thryv Signature: 4,788 - 3,588 = **$1,200 less.**
- Against Birdeye Standard: 3,588 - 3,588 = **$0. Identical to the dollar.**

The Birdeye comparison is the strongest line available to outbound precisely because it is not a
discount claim:

> Birdeye Standard and Northlight Growth both cost $3,588 a year. One of them also builds and runs
> your website. One of them requires ninety days written notice in month nine or it renews you for
> another year.

Birdeye's price is [reported] and must be written as "owners report" in any copy. The 90-day notice
term is [published] at https://birdeye.com/terms/ and can be stated as fact with that link. Note
the public https://birdeye.com/cancellation-policy/ page deliberately does not state the number
and tells the customer to read their contract; cite it only as the contrast, never as the source
(compliance correction 2026-09-21).

**We win very large at Command against the agency and Scorpion tier.**

- Against a $1,000/mo commitment: 12,000 - 6,588 = **$5,412 saved**, or 12,000 - 5,490 = **$6,510**
  prepaid. That is a 45.1 to 54.3 percent reduction.
- Against a $2,500/mo commitment: 30,000 - 6,588 = **$23,412 saved.**
- Against Podium Pro: 7,188 - 6,588 = **$600 less, and Podium Pro has no website at all.**

### 3.3 The exit asymmetry, made explicit

At the end of twelve months with us, the owner holds a five to eight page site, the content, the
domain, and an unimpaired Google Business Profile. On exit, profile control returns within 7
business days of notice (Google's rule); the site, content and domain export with no promised
window until the export flow ships and is measured.
Replacement cost if they had to buy that fresh from a small agency: **$2,500 to $4,000** [reported].
Use the conservative end, $2,500.

At the end of twelve months on a proprietary CMS, the position is disputed and should be described
that way, not caricatured. Scorpion's own FAQ states that clients own the site and assets at the end
of the term [published] https://www.scorpion.co/faq/ . Independent reviews and customer accounts
report that the site does not in practice move, because the CMS does not export, and that a
departing client starts over [reported] https://www.onthemap.com/blog/considering-exiting-a-scorpion-contract-heres-what-you-need-to-know/ , https://www.independence-network.com/en/blog/scorpion-vs-wordpress-hidden-cost-proprietary-cms .

**The data cannot support a probability of recovery failure, so do not assign one.** Present it as a
range.

Twelve-month net position, Command versus a $1,000 per month commitment:

```
Northlight Command:   -6,588 cash, +2,500 asset in hand   = net -4,088
                      (prepaid: -5,490 +2,500             = net -2,990)

$1,000/mo commitment: -12,000 cash, asset worth $0 to $2,500 depending on whether export works
                      = net -9,500 (export works) to -12,000 (it does not)

Spread in the owner's favor:   5,412  to  7,912
Spread, if we prepay:          6,510  to  9,010
```

The outbound sentence that falls out of this, and the arithmetic is defensible line by line:

> Twelve months with us costs $6,588 and ends with you owning a site that would cost $2,500 to
> $4,000 to have built. Twelve months on a $1,000-a-month contract costs $12,000 and ends with a
> conversation about whether you can take your website with you.

### 3.4 Annual prepay is not a margin lever

It appears in the tables above, so the correction belongs here. Two months free is a 16.7 percent
discount on the price. The processing saving is eleven fixed 30-cent charges avoided, **$3.30 per
tenant per year**, identical at every tier.

| Tier | Discount given | Fee saved | Net annual cost of the offer | As % of annual revenue |
|---|---|---|---|---|
| Foundation | 2 x 149 = 298.00 | 3.30 | **294.70** | 294.70 / 1,788 = **16.5%** |
| Growth | 2 x 299 = 598.00 | 3.30 | **594.70** | 594.70 / 3,588 = **16.6%** |
| Command | 2 x 549 = 1,098.00 | 3.30 | **1,094.70** | 1,094.70 / 6,588 = **16.6%** |

Buy annual prepay for churn protection and cash timing, which are real and worth having. If anyone
in this project describes it as a margin lever, the number is $3.30 a year and the answer is no.

---

## 4. Switching math: an owner who is mid-contract somewhere else

### 4.1 The general form

An owner with **N months remaining** at competitor monthly **P**, switching to us today at our
monthly **Q**, pays for both during the overlap:

```
incremental cost of switching now   = N x Q
monthly saving once their term ends = P - Q       (only if P > Q)
months of saving needed to repay    = (N x Q) / (P - Q)
total months from today to breakeven = N + (N x Q) / (P - Q)
```

**If P is at or below Q, there is no payback at any N.** The switch has to be argued on deliverable
and ownership, never on price. That is the case in two of the three scenarios below.

### 4.2 Three cases

**Case A. Birdeye Standard, month 6 of 12, P = $299 [reported]. Switching to Growth, Q = $299.**

```
remaining obligation        = 6 x 299 = 1,794
overlap cost                = 6 x 299 = 1,794
total outlay over 6 months  = 3,588   (versus 1,794 staying)
P - Q                       = 0
payback on price            = never
```

There is no price case. But there is a dated one: the contract auto-renews unless written notice
lands 90 days before the renewal date [published, https://birdeye.com/terms/]. On a
12-month term that decision is due in month 9. If the owner would otherwise miss it:

```
cost of missing the window  = another 12 x 299 = 3,588
cost of switching now       = 1,794
net in the owner's favor    = 1,794
```

**Most sensitive to:** whether the owner serves notice on time. That is a calendar fact, not a price
fact, which is why the correct play is section 4.3 rather than an overlap.

**Case B. Hibu, month 4 of 12, P = $129 [reported mid of the $99 to $159 band], assuming this
owner's Order specifies a 12-month minimum, which owners report on some Orders [reported];
Hibu's published terms are otherwise terminable at will, in which case there is no lock to
switch out of. Switching to Foundation, Q = $149.**

```
remaining obligation        = 8 x 129 = 1,032
overlap cost                = 8 x 149 = 1,192
total outlay over 8 months  = 2,224   (versus 1,032 staying)
P - Q                       = 129 - 149 = -20
payback                     = never; we cost $20/month more afterward
```

Switching to Growth instead makes it worse on price: $299 against $129 is $170 per month more.

**Do not run an overlap play against Hibu.** Run the dated start in 4.3 and win on scope, ownership,
and the absence of a second 12-month signature. **Most sensitive to:** Hibu's actual monthly, which
is unpublished and set by the rep. At the reported $159 ceiling our ongoing delta narrows to $10 a
month, and at a bundled $1,100 [reported, low confidence] the case inverts completely and looks like
Case C.

**Case C. Scorpion-style, month 7 of 12, P = $1,200 [reported, mid of the $500 to $2,500 band].
Switching to Command, Q = $549.**

```
remaining obligation        = 5 x 1,200 = 6,000
overlap cost                = 5 x 549   = 2,745
total outlay over 5 months  = 8,745     (versus 6,000 staying)
P - Q                       = 1,200 - 549 = 651
months of saving to repay   = 2,745 / 651 = 4.22
breakeven from today        = 5 + 4.22 = 9.2 months
```

The owner is even at month 9 and saves $651 every month after that. Across 24 months from today:
months 1 through 5 cost 2,745 extra, months 6 through 24 save 651 each, so 19 x 651 = 12,369 saved
less 2,745 spent = **$9,624 ahead**.

At the low end of the reported band, P = $500, the same math fails: remaining 2,500, overlap 2,745,
and we cost $49 per month more forever. **Most sensitive to:** the competitor's actual monthly, which
no vendor in this category publishes. **Payback exists only above roughly $549 per month and only
becomes fast above about $1,000 per month.** The single question that qualifies a switching prospect
is therefore "what are you paying," and the answer decides which play to run.

### 4.3 The play the math actually recommends: a dated start, not an overlap

In two of the three cases above, paying twice is a loss. We have two structural advantages nobody
else in the table has: **no setup fee and no contract minimum.** Together they mean we can take a
commitment today and start billing on a future date at no cost to us.

```
cost to us of holding a prospect with a live preview = one preview, about $0.45 (est., business case 4.2)
cost to the owner of the dated start                 = $0
```

The motion: generate the preview now, the owner sees their finished site at a link, we record the
competitor's renewal date and their notice deadline, we send the notice reminder, and the
subscription starts on their renewal date. The owner pays nothing twice and we carry $0.45 of cost
for as long as it takes.

Compliance boundary (INV-8, ruled 2026-09-21): any reminder or re-send to a prospect who has not
signed is cold mail and routes through the outbound stack, never `providers().email`. That stack
does not exist yet (separate sending domains, STATE.md critical path). Once a prospect has a
claimed account with a scheduled subscription, the dated-start reminder is transactional and may
use the primary domain. The seam is the subscription record, not the sender's intent.

This is also the answer to the acquisition question generally. At a $0.45 preview and a 1 percent
cold conversion rate the hard-cost CAC is roughly $50, which is under one month of revenue at any
tier on the ladder. Acquisition is not the constraint in this business. Delivery quality and minutes
of human attention are, which is the same conclusion section 2.3 reaches from the cost side.

**Product implication for the next build sprint, flagged not decided:** a dated start needs a
scheduled-activation state on the subscription record and a reminder send. Neither exists today.
That belongs to platform-engineer and integrations-engineer, not to this document.

---

## 5. What this data can and cannot support

**Can support, and can be defended to a prospect with a link:**

- Our prices against every published competitor price: Thryv $99 and $399, Podium $399 and $599,
  Broadly $799 with no setup fee, B12 $24 and $78, Durable $25 and $49 (corrected 2026-09-29, was
  Broadly $399 / $699 / $999 and Durable $25 and $99; re-read before every named use).
- All 12-month arithmetic derived from those published numbers.
- Birdeye's 90-day non-renewal notice, as a term, linked to https://birdeye.com/terms/ (the
  public cancellation-policy page deliberately omits the number; cite it only as the contrast).
  The Hibu 12-month claim is NOT on this list: Hibu's published terms say the website service is
  terminable at will unless the Order specifies a minimum, so copy may only say "owners report a
  12-month minimum on some Order forms," never state it as Hibu's term. Compliance ruling
  2026-09-21.
- The per-tier labor budget in minutes, which is arithmetic on our own price and cost lines.
- The mix breakpoint at a 50 percent Foundation share.

**Cannot support, and must not be stated as fact anywhere customer-facing:**

- Any Hibu, Scorpion, LocaliQ, or Birdeye price. None of the four publishes a rate card. Every
  figure for them here is secondary-source, rep-dependent, market-dependent, and in Hibu's case
  spans $99 to $1,500 a month depending on which article you read. Copy says "owners report" with a
  range, or it does not use the number.
- Any probability that a departing customer fails to recover a proprietary-CMS site. Reports
  conflict with the vendor's own published FAQ. Present the range, not a likelihood.
- Any claim about churn, conversion, or take-rate by tier. We have zero paying tenants. The mix
  table in 2.5 shows where assumptions break, not what will happen.
- Any price elasticity claim at all. We have run zero pricing tests. Nothing here says $299 is the
  revenue-maximizing price for Growth; it says $299 is a defensible position against the field.
- Our own margin percentages, until minutes per tenant per month are measured for a full month on a
  real tenant. The labor input has a 6x plausible range and it is the largest single term in the
  gross margin calculation.

**One number, measured once, changes more of this document than all the competitor research
combined: minutes of human attention per tenant per month.** Everything else here is stable.

---

## 6. Corrections owed to `docs/00-business-case.md`

Not my file. Flagged for the queen to route.

1. **Section 4.3, annual prepay.** The document says two months free "costs what it says: roughly 4
   percent of revenue after the small fee saving." Two months free is a 16.7 percent discount and the
   fee saving is $3.30 per tenant per year, which is 0.18 percent of Growth's annual revenue. The net
   cost is **16.5 to 16.6 percent of revenue**, not 4 percent. If the 4 percent figure was meant as a
   blended cost assuming roughly one tenant in four takes the annual option, that assumption is not
   stated and should be, because as written the sentence understates the give by a factor of four.

2. **Section 2, fact 1.** "Below $100 you can buy single-function AI tools" and "above $399 you hit
   Thryv Signature, Birdeye, Podium, Broadly, and Hibu" skips Thryv's published $99 Starter, Hibu's
   reported $99 to $159 website package, and a documented LocaliQ contract at $114.64. The empty-band
   claim is true of the bundle and not of the entry price a prospect quotes. Suggested restatement in
   section 1.5 above.

3. **Section 4.3, positioning paragraph.** It places Foundation "below Thryv Starter at $99," which
   reads as though $149 is below $99. Foundation is above Thryv Starter. The intended point, that
   Thryv Starter does not build a real site, is correct and survives the fix.

4. **Sections 2 and 4.3, Broadly (added 2026-09-29).** Line 17 says Broadly is "$399 plus a $350
   setup fee, and it does not build the site"; line 19 says Broadly "does not build the site" and
   that Thryv, Hibu and Broadly "all three start at $399"; line 109 says Growth "runs $1,200 a year
   under ... Broadly Standard." All three are stale per https://broadly.com/pricing-ai-workforce/
   read 2026-09-29: one visible $799 package, no setup fee, custom website included. Growth is
   $6,000 a year under it on the bare numbers, which is not a like-for-like claim (see 3.2).
   Broadly moving up to $799 leaves the $120 to $390 band emptier, not fuller; what changes is that
   "nobody else builds the site" is no longer true of Broadly.

---

## 7. Sources added by this document

Read or verified 2026-09-21 unless noted.

Published and read directly:
- https://www.podium.com/pricing/ (Core 399 USD, Pro 599 USD, read from the page's own price data.
  Note for anyone re-checking: the $459 and $689 figures circulating in 2026 blog posts are the CAD
  secondary currency on the same page, not a US increase)
- https://durable.com/pricing (Free, Launch $25 / $22 annual, Grow $49 / $41 annual as re-read
  2026-09-29; was Grow $99 / $85 annual on 2026-09-21)
- https://www.b12.io/pricing/ ($24, $78)
- https://birdeye.com/terms/ and https://birdeye.com/cancellation-policy/ (auto-renew, 90-day notice)
- https://www.scorpion.co/faq/ (vendor's ownership claim)
- https://www.thryv.com/thryv-ba-terms/ (initial subscription period and renewal language)

Published but not machine-readable; carried from `sources.md` verified 2026-09-20:
- https://www.thryv.com/pricing/ ($99 Starter, $399 Signature; returns 403 to non-browser clients)
- https://broadly.com/pricing-ai-workforce/ (re-read directly 2026-09-29: one visible $799 package,
  no setup fee, month to month; the $399 / $699 / $999 cards with a $350 setup line carried from
  `sources.md` are now hidden at every breakpoint and no longer published)
- https://www.wix.com/plans (client-rendered, no price in the response body)
- https://stripe.com/pricing , https://stripe.com/billing/pricing
- https://ai.google.dev/gemini-api/docs/pricing (Flash promo doubles 2027-01-01)

Reported, secondary sources:
- https://www.websitebuilderexpert.com/designing-websites/hibu-review/ (Hibu $99 to $159/mo, up to
  $499 build, 12 months, no year-one exit; that last claim is this page's own, contradicted by
  Hibu's published terms, and is never used)
- https://mybrandingagency.com/blog/hibu-reviews/ (Hibu standard local bundle $1,100 to $1,500/mo)
- https://gorillawebtactics.com/scorpion-marketing-pricing/ (Scorpion $500 to $2,500+/mo, 12 months)
- https://www.flashcrafter.ai/blog/scorpion-review-2026 (Scorpion $3,000 to $10,000+/mo, 12 to 24
  month contracts, setup fees)
- https://www.onthemap.com/blog/considering-exiting-a-scorpion-contract-heres-what-you-need-to-know/
- https://www.independence-network.com/en/blog/scorpion-vs-wordpress-hidden-cost-proprietary-cms
- https://www.trustradius.com/products/localiq/pricing (LocaliQ listings $9.99 and $14.99)
- https://mybrandingagency.com/blog/localiq-reviews/ (LocaliQ quote-only; BBB complaint at $114.64
  on a 12-month term)
- https://wiserreview.com/blog/birdeye-pricing/ and https://www.replifast.com/blog/birdeye-pricing-2026
  (Birdeye Standard $299, Professional $449, billed annually, per location)
- https://www.websitebuilderexpert.com/website-builders/wix-pricing/ (Wix $17 / $29 / $39 annual)
- https://www.websitebuilderexpert.com/web-hosting/godaddy-hosting-costs/ (GoDaddy renewal rates)
- https://hostadvice.com/hosting-company/godaddy-reviews/airo-pricing/ (GoDaddy Airo to $99.99/mo)
- https://clicksgeek.com/marketing-agency-retainer-cost/ (local packages $1,000 to $5,000/mo)
- https://gruffygoat.com/blog/small-business-website-cost (5-page build $2,500 to $4,000)
- https://onelittleweb.com/data-studies/website-design-cost/ (5-page build $3,500 to $5,000)
