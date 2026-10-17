# CustomerReady: Business Case

**A product of The North. Prepared 2026-09-20. Working name, trademark not cleared.**

---

## 1. The one sentence

A month-to-month subscription that gives a local trade business anywhere in the United States a real website, a managed Google Business Profile, and a steady flow of reviews, built and operated by AI, sold without a sales call.

---

## 2. Why this, why now

Three facts from the market scan, each sourced in `docs/research/`:

1. **The $150 to $500 per month band is structurally empty for the bundle, not for entry prices.** Below $100 you can buy single-function AI tools (Localo $39, Merchynt Paige $99, Moz Local $20 to $40), and prospects can also quote real entry prices inside or below our band that are not the bundle: Thryv's published $99 Starter, Hibu's reported $99 website entry, a LocaliQ figure of $114.64 cited in a single BBB complaint, one dispute and not a rate card (precision 2026-09-21, see docs/research/competitive-pricing.md section 1.5). Above $399 you hit Thryv Signature, Birdeye, Podium, and Hibu's fuller packages, all with contract or setup friction, and at $799 Broadly, which has neither: one package, month to month, no setup fee, website included (https://broadly.com/pricing-ai-workforce/ read 2026-09-29; corrected 2026-09-29, was "at $399 plus a $350 setup fee, and it does not build the site" per the same URL read 2026-09-20). Between roughly $120 and $390 no vendor sells website plus Google Business Profile plus reviews as one managed thing (Durable's $25 and $49 plans now list a Google Business Profile agent, directory listings and review requests, but self-serve, not managed, per durable.com/pricing read 2026-09-29, so the band is empty of operators, not of software that touches all three); a prospect waving a $99 invoice is holding one third of the bundle. The buyer has to assemble three subscriptions and be the integrator.

2. **Nobody runs both the site and the profile for you below $399.** (Corrected 2026-09-29, was "Nobody runs both the site and the profile for you"; the body always named three vendors that do.) Squarespace and B12 build the site and touch nothing on Google. Durable now lists a Google Business Profile connection on its $25 and $49 plans that drafts review replies once the owner connects it; like Wix, a tool the owner runs, not an operator (durable.com/pricing read 2026-09-29). Wix exposes profile tools in its dashboard through its Google partnership, but the owner still does all the work themselves; the honest line is that Wix hands you a button and nobody presses it. Yext, Moz Local, BrightLocal, and Localo work the profile and do nothing for the site. Only Thryv, Hibu, and Broadly bundle both: Thryv and Hibu from $399, Broadly at $799 (corrected 2026-09-29, was "all three start at $399"). The friction differs by vendor and the details matter: Hibu's website service is terminable at will unless the customer's Order specifies a minimum term (the widely repeated "twelve months, no year-one exit" traces to review blogs, not Hibu's terms, and must not be used in outbound), but Hibu registers the domain it provides to itself and on exit grants a licence to the site copy rather than ownership, which is the stronger and defensible attack. Broadly is month to month, charges no setup fee, builds and hosts the website, syncs listings including Google Business Profile, and says on the same page that "your website content and domain stay yours" on exit (https://broadly.com/pricing-ai-workforce/ read 2026-09-29). It is the one bundle competitor our terms do not beat. Corrected 2026-09-29, was "with a $350 setup fee, and does not build the site" per the same URL read 2026-09-20. Birdeye requires ninety days notice to cancel, per birdeye.com/terms. Yext listings degrade when you stop paying, though suppressed duplicates stay suppressed. Corrected 2026-09-21 against primary sources; see docs/research/competitive-landscape.md section 0.

3. **Delivery cost has collapsed but pricing has not.** A complete five-page site costs about $0.18 in model tokens to generate and about $0.45 including imagery. Monthly infrastructure per tenant is under $1. The incumbents are still priced as if a human writes every page, because for them a human does.

The wedge is not "cheaper AI websites." It is **one owner for the whole local presence, bought without a sales call, at a price below every managed bundle.** Our terms (month to month, no setup fee, the customer owns the site and domain) beat Hibu, Birdeye, Podium, Scorpion and LocaliQ, and tie Broadly, which publishes all three. Corrected 2026-09-29, was "with terms they cannot match because their revenue depends on lock-in"; Broadly's page read 2026-09-29 shows that is not true of every incumbent.

---

## 3. Three things that must change about the original brief

### 3.1 "Cancel out the communication in between" is achievable for sales, not for consent

Google's Business Profile API policy states, verbatim, that a third party "must not automate or trigger review replies, Q&As, listing creations, listing edits, or other actions without the user's prior specific and express consent," and requires notice to the client within 48 hours of any change made. Separately, a client must personally verify their profile and personally grant manager access. Verification cannot be automated, and bulk verification is for one business with ten or more of its own locations, not an agency batching ten unrelated clients.

So the honest version of the promise is:

> **Zero sales calls. Zero project management. Zero "can you send me your logo" email chains. Two consent moments, both under sixty seconds, both in the product.**

Those two moments are: granting CustomerReady manager access on their Google profile, and approving the standing consent scope for what CustomerReady may publish on their behalf. Everything else is genuinely hands-off. This is still a radically better experience than any competitor, and it is the version that does not get the Google Cloud project disabled without warning.

### 3.2 Review gating is illegal and must not be built

Google's user contribution policy prohibits merchants from "selectively solicit[ing] positive reviews." The FTC's Rule on Consumer Reviews and Testimonials, 16 CFR Part 465, effective October 2024, carries civil penalties up to $53,088 per violation. The classic funnel that competitors still sell, where a happy customer is routed to Google and an unhappy one to a private feedback form, violates both. CustomerReady sends the same request, in the same words, to every customer, with the private feedback channel offered alongside the public review link for everyone. This is a compliance invariant, not a design preference. See `docs/03-compliance.md`.

### 3.3 The business data you generate a site from cannot be stored

Google Places API terms permit storing the place ID indefinitely and essentially nothing else. Yelp caps caching at 24 hours and forbids using its content to build your own listing database. The pattern that survives this, tightened 2026-09-21 after a live re-read of the Maps terms (ADR-0011): Places is an **identity resolver shown live to the prospect with attribution**, the prospect types or explicitly adopts their own facts on a form never pre-filled from the response, and the customer-entered record is what CustomerReady owns and may render forever. Previews are seeded from the prospect's own website, public registries, or operator research, never from Places output, because the terms separately forbid creating content from Google Maps Content. This remains better onboarding UX, so the constraint still costs little, and the counsel question on merchant adoption is on the pre-launch checklist.

---

## 4. Unit economics

### 4.1 Cost to serve one tenant

| Line item | Basis | $/tenant/mo |
|---|---|---|
| Vercel Pro, one multi-tenant project | $20/mo across ~100 tenants | 0.20 |
| Supabase Pro, one project, RLS isolation | $25/mo across ~150 tenants | 0.15 |
| Monthly AI content refresh | ~15k in / 4k out on a mid-tier model | 0.10 |
| Monthly image refresh | one generated image | 0.05 |
| Transactional email (Resend) | ~50 messages | 0.05 |
| Review request email volume | ~40 sends | 0.04 |
| Logging, monitoring, error tracking | | 0.10 |
| Onboarding amortized over 24 months | $0.47 one time | 0.03 |
| **Infrastructure and AI subtotal** | | **0.72** |
| Domain, when CustomerReady registers it | ~$13/yr at Porkbun | 1.10 |
| Stripe, at $249 ARPU | 2.9% + $0.30 + 0.7% Billing | 9.26 |
| **All-in COGS at $249 ARPU** | | **11.08** |
| **Gross margin** | | **95.5%** |

Two observations that should drive decisions:

- **Stripe is 84 percent of cost to serve.** Infrastructure is a rounding error. This is structural: payment processing is roughly 3.7 percent of revenue and cannot be engineered away. Annual prepay is worth having, but its value is churn reduction and cash flow, not fees: converting twelve charges into one saves only eleven fixed 30-cent charges, about $3.30 per tenant per year. Do not size annual prepay as a margin lever.
- **Fixed costs dominate below fifty tenants.** At twenty tenants, the $45 of Vercel and Supabase is $2.25 each, not $0.35. The table above only holds past roughly one hundred tenants. Do not quote 95 percent margin to anyone until then.

**The cost that is missing from this table is your time.** If a human spends fifteen minutes per tenant per month at a $50 loaded hourly rate, that is $12.50, more than every other line combined. Margin in this business is not an infrastructure question, it is a question of how many tenants one person can supervise. Target and measure **minutes of human attention per tenant per month** as the primary operating metric. Phase 1 will be 60+ minutes. The business works at under 10.

### 4.2 One-time cost per prospect and per customer

| Event | Cost |
|---|---|
| Generate a speculative preview site for an outbound prospect | ~$0.45 |
| Full onboarding including revisions, imagery, provisioning | ~$1.00 |
| Cold email infrastructure, per prospect touched | ~$0.02 to $0.05 |

**This is the strategic fact of the whole business.** At forty-five cents, the preview site stops being a deliverable and becomes the cold email. You can build finished websites for two thousand local businesses for about nine hundred dollars and open every conversation with "your new site is already live at this link, here is what it looks like on a phone." No competitor can do that, because for them the preview costs a designer a day.

### 4.3 Pricing ladder

| | **Foundation** | **Growth** | **Command** |
|---|---|---|---|
| Price | **$149/mo** | **$299/mo** | **$549/mo** |
| Website | 5 pages, hosted, SSL, custom domain | 8 pages plus 2 new service pages per quarter | Unlimited pages, landing pages for ads |
| Google Business Profile | Setup, optimization, 1 post per week | Everything in Foundation, plus photo program and Q&A seeding | Everything, plus geo-grid rank tracking |
| Reviews | Request emails, monitoring | Plus drafted replies within 24 hours | Plus review recovery workflow (defined: we draft the owner's public reply, and we flag reviews that appear to violate Google's policy for the owner to report; both merchant-side acts. It never means contacting the reviewer, branching on sentiment, or soliciting changes. INV-4) |
| Listings | Google only | 60+ directories synced | Plus duplicate suppression |
| Content | Monthly refresh | Monthly article | Weekly article, seasonal campaigns |
| AI search visibility | Not included | Tracked and reported | Tracked, with optimization actions |
| Locations | 1 | Up to 2 | Up to 5 |
| Reporting | Monthly, calls and clicks | Monthly plus dashboard | Monthly plus quarterly strategy memo |
| Setup fee | **$0** | **$0** | **$0** |
| Contract | **Month to month** | **Month to month** | **Month to month** |

Every profile action in this table maps to a consent class recorded at grant time (`posts`,
`reviews`, `profile_info`, `listings`, `media`). Nothing in a tier runs before its grant exists.
INV-1, ADR-0004.
| Ownership | **Domain, profile, and content are yours, exportable on request** | same | same |

Annual prepay at **two months free**. That is a 16.7 percent discount and it costs what it says: 16.5 to 16.6 percent of that tenant's annual revenue after the fee saving, which is only $3.30 per tenant per year (corrected 2026-09-21; an earlier draft said "roughly 4 percent," which was wrong unless an unstated take-rate blend was meant, see docs/research/competitive-pricing.md). Per tier the give is $294.70 (Foundation), $594.70 (Growth), $1,094.70 (Command) per year. Buy it for what it actually delivers, which is a year of committed revenue and a churn rate that cannot spike in month three. It is a churn and cash-flow instrument, not a margin lever.

Positioning against the field: Foundation at $149 sits above the single-function tools nobody can assemble and above Thryv's published $99 Starter (corrected 2026-09-21; an earlier draft read "below Thryv Starter at $99," which inverted the comparison). Foundation is not the cheap option in the market and must never be sold on price: twelve months of Foundation is $1,788 against roughly $1,687 for Hibu's low reported package including its build fee. The Foundation argument is scope, terms, and ownership. Growth at $299 is the volume tier and the one the outbound motion should sell; it matches Birdeye Standard to the dollar on Birdeye's annual billing (reported $299; month-to-month billing reported at $349) and runs $1,200 a year under Podium Core and Thryv Signature (12 x 399 = $4,788, minus 12 x 299 = $3,588). Corrected 2026-09-29, was "under Podium Core, Broadly Standard, and Thryv Signature"; Broadly no longer publishes a Standard tier. See docs/research/competitive-pricing.md for the full table and the margin sensitivity (Foundation's margin swings 28 points on support minutes per tenant, and at Phase 1's own stated minutes it should stay out of outbound).

**Positioning against Broadly, restated 2026-09-29.** Broadly now sells one $799 package: website built and hosted, listings to 70+ directories including Google Business Profile, review responses, social posts, and an AI phone and chat receptionist, month to month, no setup fee (https://broadly.com/pricing-ai-workforce/ read 2026-09-29). What is still different, graded:

| Axis | Us | Broadly | Verdict |
|---|---|---|---|
| Price | $149 / $299 / $549 | $799, one package [published] | **Ours is lower at every tier.** 12 x 799 = $9,588 against 12 x 299 = $3,588 for Growth, $6,000 a year. Not like for like: the receptionist is in their price and is a PRD non-goal for us. Compare scope columns, never the bare gap |
| Sales call | checkout, no call | every price button reads "Book a demo" [published] | **Real difference for us.** Whether Broadly requires the demo is not established, so copy says "no sales call" about us and never "Broadly makes you take one" |
| See it before paying | preview rendered before payment (ADR-0002) | site "ready for review in seven days" after signup [published] | **Real difference**, and the one buyer-side research grades least tied to documented pain (buyer-side-competition 4.5) |
| Price on the page | yes | yes | tie |
| Contract and setup fee | month to month, $0 | month to month, $0 [published] | tie. "$350 less than Broadly" is false and must never ship |
| Ownership on exit | domain, site, content, profile are the customer's | "your website content and domain stay yours ... you can take your domain and content with you" [published] | tie on the claim. The ownership attack stays aimed at Hibu only |

What we lost: the line that nobody else builds the site and runs the profile month to month with no setup fee; Broadly does, for $799. We also lost ship-today parity: Broadly's site, listings and review work run now, while our Google Business Profile work is Phase 3 and waits on the API application, which is not started. Until Phase 3 ships, outbound does not name Broadly. The honest position against it is the lower-priced, no-call, see-it-first option with less scope, for an owner who does not want a phone robot or a demo. That is a real segment; it is not "the only one who does this."

### 4.4 The model

Assumptions, all conservative and all to be replaced with real numbers as they arrive:

| Input | Assumption |
|---|---|
| Blended ARPU | $249 |
| Monthly logo churn | 4% (about a 25-month average life) |
| Gross margin at scale | 92% after support time |
| Preview-to-reply rate, outbound | 8% |
| Reply-to-customer rate | 12% |
| Effective conversion, prospect to customer | ~1% |
| Cost per prospect touched | $0.50 |

That yields a **CAC of roughly $50 in hard cost**, plus your time. LTV at $249 over a conservative 24 months is $5,976 revenue, roughly $5,500 gross profit. The ratio is not the interesting number here; the interesting number is that **hard-cost CAC is under one month of revenue**, which means the business is constrained by delivery quality and human attention, not by acquisition budget.

Milestones:

| Tenants | MRR | What it means |
|---|---|---|
| 5 | $1,245 | Infrastructure paid for, thesis alive |
| 25 | $6,225 | Replaces the consulting hours this takes |
| 100 | $24,900 | Real business, needs support process |
| 250 | $62,250 | Needs a second human and a support tier |

---

## 5. Trial model: the decision

You asked for this modeled rather than assumed. Four options, evaluated against cost, conversion, compliance, and the zero-communication promise.

### Option A: Card required, full build during 14-day trial
- **Cost exposure:** $1.00 per trial start. Negligible.
- **Conversion:** Highest of the four. Card on file plus a finished asset is the strongest possible default.
- **Friction:** Highest. Card before value is the exact objection an SMB that has been burned by Hibu will raise.
- **Compliance:** Visa and Mastercard impose disclosure and pre-charge notification duties on card-on-file trials. Extra build, extra emails, extra liability.
- **Verdict:** Strong economics, wrong first impression for this buyer.

### Option B: No card, full build during trial
- **Cost exposure:** $1.00 per trial start, plus provisioning and possibly a domain. Tire-kickers are cheap but not free, and each one consumes Google Business Profile quota and possibly a verification event.
- **Conversion:** Moderate. No card means no default, and the trial end becomes a sales moment, which is the communication you wanted to eliminate.
- **Compliance:** Clean. Stripe supports no-card trials natively.
- **Verdict:** The trial-end conversation reintroduces the thing the product exists to remove.

### Option C: Free instant preview, pay to publish (**recommended**)
- **How it works:** Prospect enters a business name, or arrives via an outbound link where the preview already exists. The site is generated in under two minutes from public data they then confirm. It is live immediately at `theirname.customerready.app`, behind a `noindex` header and a share token. Everything works. The only thing they cannot do without paying is connect their own domain, go public to search engines, and switch on the Google Business Profile and review programs.
- **Cost exposure:** $0.45 per preview, and zero Google quota consumed, because nothing touches their profile until they pay.
- **Conversion:** The asset does the selling. There is no trial-end moment, no reminder emails, no expiry. The prospect converts when they are ready, which for a small business owner is on their schedule, not yours.
- **Compliance:** Cleanest of the four. No card rules, no trial rules, no Google consent needed pre-payment.
- **Risk:** People sit on a free preview forever. Mitigated by the preview being deliberately incomplete in exactly the ways that matter: not indexed, not on their domain, watermarked footer, and no Google work.
- **Verdict:** **Recommended.** It matches the cost structure, it is the only option where the outbound motion and the self-serve motion share one artifact, and it removes the last scheduled conversation.

### Option D: Preview plus a $1 first month
- A variant of C that captures the card at publish behind a token-price first month. Worth testing at the publish step once C is running. Do not launch with it; it adds a payment decision to a moment that should feel like a switch being flipped.

### Recommendation

**Option C, with a 30-day money-back guarantee at the publish step.** The guarantee costs almost nothing given a 95 percent margin and directly answers the Hibu-scar objection that this buyer carries. Revisit Option D as a conversion test at month three, with real data.

---

## 6. What makes this hard, stated plainly

Ranked by how likely each one is to kill the product.

1. **Google Business Profile API access is an allowlist with no self-serve path.** You must already manage a verified profile that is 60+ days old, you apply by form, and review is stated as 14 days but reported as weeks. You are not approved until your quota moves from 0 to 300 queries per minute. **Apply the day you read this.** The application is free and the wait is the long pole. Phase 0 of the roadmap is literally "submit the form."
2. **Each client must verify their own profile and grant access manually.** No automation exists. This is the hardest bottleneck in the stack and it must be designed as a delightful two-minute flow rather than wished away.
3. **Human attention per tenant is the real cost.** See 4.1. If it does not fall below ten minutes per tenant per month by fifty tenants, the business is a consultancy with extra steps.
4. **Cold email infrastructure is a separate problem.** Resend's acceptable use policy explicitly forbids cold outreach, purchased lists, and scraped data. Transactional mail runs on Resend. Outbound must run on separate sending domains with a provider built for it, with its own warmup and its own reputation. Never mix them.
5. **Posts, media, and every review operation live on the legacy v4.9 Google API**, which is being retired piecemeal. The Q&A API was fully discontinued in November 2025. Build an adapter layer so a forced migration is one file, not a rewrite.
6. **SMS is a compliance operation, not a feature.** A2P 10DLC requires a separate brand and campaign registration per client business, with a ceiling of five standard brands per Tax ID, so you cannot register clients under The North's EIN. TCPA damages are $500 to $1,500 per message. **Defer SMS past Phase 3.** Email only until the business can afford the operational load.
7. **Pricing transparency is mandated.** Google requires third-party managers to disclose that a Business Profile is free and to itemize the management fee on invoices, and to return exclusive control within seven business days of termination. Build this into billing and offboarding from the start; it is also excellent marketing.

---

## 7. What to do in the next fourteen days

1. Submit the Google Business Profile API access application against a verified profile The North already manages. Nothing else on this list matters if this is not started today.
2. Register the product domain and set up the sending domains for outbound separately.
3. Build the preview generator end to end for a single hardcoded local business, and look at the output honestly. If the generated site is not better than what that business has today, nothing downstream matters.
4. Generate previews for twenty-five real prospects from the existing lead pipeline, by hand if necessary, and send them. Measure reply rate. That number decides whether this is a business.
5. Do not build billing, dashboards, or the multi-tenant router until step 4 returns a number.

---

*Figures in section 4 derive from published vendor rates verified 2026-09-20 and are carried with their sources in `docs/research/`. Conversion and churn assumptions are stated as assumptions and are not observed data.*
