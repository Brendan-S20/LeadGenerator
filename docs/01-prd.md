# CustomerReady: Product Requirements

**Version 0.1. 2026-09-20. Owner: Brendan Schmidt, The North.**

---

## 1. Problem

A local trade business anywhere in the United States with a $1,000-plus average ticket, a home improvement contractor, a marine dealer, a specialty showroom, a small professional firm, typically has:

- A website that is either absent, a 2014 template, or a Facebook page acting as one
- A Google Business Profile that is claimed but unmanaged, with stale hours, three photos, and unanswered reviews
- No listings consistency, so the NAP data differs across directories
- No idea which of the above is costing them calls

They will not hire an agency at $2,000 a month. They have been pitched by Hibu or a Yellow Pages descendant and are suspicious. They do not want a project. They want the problem to be handled.

## 2. Product statement

CustomerReady is a month-to-month subscription that takes ownership of a local business's online presence and runs it with AI. The customer's total obligation after signup is two consent clicks and an optional monthly email they can ignore.

## 3. Non-goals

- Not a website builder. The customer does not log in to drag blocks. If they want that, they should buy Wix.
- Not a CRM, inbox, or phone system. Podium and Broadly own that fight and it is a support-heavy business.
- Not SMS, until Phase 4 at the earliest. See the 10DLC constraint in `docs/03-compliance.md`.
- Not e-commerce. A storefront changes the support profile entirely.
- Not limited to one region. We serve local trade businesses anywhere in the United States (Brendan, 2026-10-17, ADR-0033). Each business's state sets its time zone and any state license display rule. A new state's consumer protection and home improvement rules get reviewed by Brendan before the first site there.
- Not an agency dashboard product. Reporting is one artifact an owner reads in ninety seconds.

## 4. Users

**Primary: the owner-operator.** Fifty-ish, runs the business, checks email on a phone between jobs, makes the buying decision alone, distrusts marketing vendors, and measures everything in phone calls.

**Secondary: The North's operator (you).** Supervises the fleet, intervenes when the system flags something, and needs the tooling to keep minutes-per-tenant falling.

## 5. The three surfaces

### 5.1 The preview (acquisition)

The entire funnel collapses into one artifact.

- Input: a business name and city, or a place ID from the outbound pipeline.
- The system pulls public data, shows the prospect what it found, and asks them to confirm or correct the basics. Confirmation is what makes the data ours to keep. See ADR-0003.
- Within two minutes, a complete, responsive, fast, five-page site exists at `{slug}.customerready.app`.
- It is served with `X-Robots-Tag: noindex`, reachable by share token, and carries a footer that names it a preview.
- It includes a visible, honest audit of their current presence: what their Google profile is missing, what their current site scores, what their competitors have that they do not. Sourced, never invented.
- There is one button: **Publish**.

**Requirement:** a preview must cost under $1.00 all in and complete in under 180 seconds at p95. If either is untrue, the outbound motion does not work.

**Requirement:** speculative previews generated for outbound prospects must never be publicly indexable, must never use the prospect's logo or copyrighted imagery in a way that implies endorsement, and must be deleted within 90 days if not claimed.

### 5.2 The publish flow (conversion)

Seven steps, none of which is a conversation.

1. Choose plan. Stripe Checkout.
2. Domain: connect the one they own, or buy one through us at cost plus nothing, or use the customerready subdomain.
3. **Consent moment one:** grant CustomerReady manager access on their Google Business Profile, with an in-product explainer and a deep link. If they have not claimed or verified the profile, the flow branches into guided verification, which is the hardest part of the product and gets the most design attention.
4. **Consent moment two:** the standing consent scope. A plain-language screen with toggles for each class of action CustomerReady may take on their behalf: publish posts, reply to reviews, update hours and attributes, sync listings. Defaults are opt-in per class and recorded immutably. See ADR-0004.
5. Review requests: upload or connect a customer list, or skip.
6. Confirm the billing disclosure, which states that a Google Business Profile is free and that the fee is for management, because Google requires this.
7. Done. Expected time: under six minutes.

### 5.3 The run loop (retention)

Everything after publish is scheduled work the customer does not see.

| Cadence | Action | Consent class |
|---|---|---|
| Daily | Poll for new reviews, draft replies, publish or queue by consent setting | reviews |
| Daily | Watch for Google suggested edits and surface them, never auto-discard | profile |
| Weekly | Publish a Google post drawn from the business's actual services and season | posts |
| Weekly | Check NAP consistency across synced directories | listings |
| Monthly | Refresh one site section and generate one article on the tier that includes it | content |
| Monthly | Send the owner report: calls, direction requests, profile views, new reviews, what we did | none |
| Monthly | Send review requests to new customers, identical wording to all | none: the owner's per-customer statement, never the `reviews` class (ADR-0042) |
| Quarterly | Competitive geo-grid and AI search visibility check on the tiers that include it | none |
| Always | Notify the client within 48 hours of any change made on their behalf | mandatory |

**Requirement:** every action taken on a customer's behalf writes an immutable audit row containing the consent grant it relied on, and triggers the 48-hour notification. No exceptions and no code path that can skip it.

## 6. Success metrics

| Metric | Definition | Phase 1 target | Phase 3 target |
|---|---|---|---|
| Preview reply rate | outbound previews that get any reply | 5% | 10% |
| Preview to publish | previews that convert to paid | 1% cold, 15% inbound | 2% / 25% |
| Time to first publish | signup to live site on their domain | under 24h | under 1h |
| **Minutes of human attention per tenant per month** | the number that decides the business | under 60 | under 10 |
| Monthly logo churn | | under 6% | under 3% |
| Customer-reported call lift at 90 days | self-reported, asked once | any positive | majority positive |
| Consent audit completeness | actions with a valid recorded grant | **100%** | **100%** |

The last row is not a target, it is a gate. Any release that can produce a value below 100 percent does not ship.

## 7. Phases

**Phase 0, week 1.** Submit the Google Business Profile API access application. Register domains. Stand up the repo and the hive. No product code that is not the preview generator.

**Phase 1, weeks 1 to 4. Prove the artifact.** Preview generation end to end, hardcoded to one vertical. Manual outbound to twenty-five real prospects from the existing pipeline. Measure reply rate. No billing, no auth, no dashboard, no multi-tenancy. Decision gate: if reply rate is under 3 percent on fifty sends, stop and rethink the artifact before building anything else.

**Phase 2, weeks 5 to 10. Make it purchasable.** Supabase schema with RLS, Stripe Checkout and Billing, domain connection, the multi-tenant renderer with wildcard domains, the consent ledger, the notification pipeline. Goal: five paying tenants, onboarded without a phone call.

**Phase 3, weeks 11 to 20. Make it run itself.** Google Business Profile integration behind the adapter layer, the review loop, the post scheduler, listings sync, the monthly report, the operator console. Goal: twenty-five tenants and minutes-per-tenant trending down every week.

**Phase 4, month 6 plus. Scale the intake.** Automated outbound at volume on dedicated sending infrastructure, self-serve inbound, referral mechanics, vertical-specific templates. Only now consider SMS and multi-location.

## 8. Open questions

1. Does the preview need the prospect's confirmation before it renders, or does it render from public data and ask for corrections after? The second converts better and the first is safer on data terms. Current answer: render from public data, but store nothing until confirmed, and re-fetch live on each render until it is.
2. Who is the registrant of record for domains CustomerReady buys? Recommendation: the customer, with CustomerReady as technical contact, because "you own it" is a core promise and registrant-of-record is how that promise is tested.
3. What is the offboarding artifact? Google requires returning exclusive control in seven business days. We should also export the site as static HTML and hand it over. This is a marketing asset, not a cost.
4. Do we resell the Growth tier to other agencies as white label? Later, and only after minutes-per-tenant is under ten.
