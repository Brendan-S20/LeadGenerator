# Northlight: Compliance Invariants

**These are not guidelines. Every one of them is a hard gate. Verified 2026-09-20 against primary sources listed in `docs/research/sources.md`.**

Any agent or human proposing code that violates an invariant below must stop and escalate to Brendan rather than implement it. The `compliance-officer` agent has veto authority over merges that touch the surfaces named here.

---

## INV-1: No action without recorded, specific, express consent

**Source:** Google Business Profile API policy, developers.google.com/my-business/content/policies, verbatim: "You must not automate or trigger review replies, Q&As, listing creations, listing edits, or other actions without the user's prior specific and express consent."

**Implementation:** `action_log.consent_grant_id` is `NOT NULL` with a foreign key to `consent_grants`. Consent is granted per action class, not globally. The classes are: `posts`, `reviews`, `profile_info`, `listings`, `media`. A grant records the exact wording shown to the customer at grant time.

**Penalty for violation:** Google may disable the Cloud project without warning. That ends the product for every tenant simultaneously.

## INV-2: Notify the client within 48 hours of any change made on their behalf

**Source:** same policy document.

**Implementation:** `action_log.notified_at`. A cron job alerts the operator when any row exceeds 36 hours unnotified. Notification is a real email to the business owner, not a dashboard entry they might never see.

## INV-3: Never auto-discard Google's suggested edits

**Source:** GBP API policy: "When you take automated actions to discard suggested updates without consulting the merchant, you violate our terms."

**Implementation:** suggested edits are surfaced to the operator and to the customer. No code path dismisses one automatically.

## INV-4: No review gating, no sentiment routing, no incentives

**Sources:** Google Maps user contributed content policy, support.google.com/contributionpolicy/answer/7400114, which prohibits merchants that "discourage or prohibit negative reviews, or selectively solicit positive reviews." FTC Rule on Consumer Reviews and Testimonials, 16 CFR Part 465, effective 2024-10-21, civil penalties up to $53,088 per violation.

**Implementation:**
- Every customer on a review request list receives identical wording through an identical channel.
- No satisfaction pre-screen. No branching on sentiment. No "1 to 3 stars goes to a private form."
- The private feedback channel, if offered, is offered to everyone alongside the public review link, never instead of it.
- No incentive, discount, or free service is ever offered in exchange for a review.
- **Northlight never pre-fills or drafts review text for a consumer.** Drafting the merchant's reply is fine. Drafting the customer's review is a 16 CFR 465.2 violation for Northlight and for the client.

This invariant eliminates a feature that competitors openly sell. That is the point. It is also a sales asset: say out loud that the funnel is compliant and name the rule.

## INV-5: The client owns the profile, always

**Source:** support.google.com/business/answer/7353941.

**Implementation:**
- Northlight requests **manager** access, never owner.
- Offboarding returns exclusive control within **seven business days**, automated, not ticket-driven.
- Invoices itemize the management fee and state that a Google Business Profile is free to create and manage.
- Never use "Google certified," never imply partnership with Google, never guarantee rankings.

## INV-6: Third-party data caching limits

**Sources:** Google Places API policies; Google Business Profile API policy 30-day storage cap; Yelp API Terms of Use, 24-hour cache limit and prohibition on building a derivative business database.

**Implementation:**
- Place IDs may be stored indefinitely. Nothing else from Places may be persisted.
- Google Business Profile content, including reviews and performance metrics, is purged at 30 days by a nightly job with an alert if it fails.
- Facts become durable only after **customer confirmation**, at which point they are customer-provided data. This is the single design decision that makes the product legal to operate.
- Yelp data is not used at all in v1. The 24-hour cache limit plus the derivative-database clause make it a poor fit.
- Google Maps attribution is rendered wherever Places-derived data is displayed.

## INV-7: No SMS until the 10DLC operation exists

**Source:** Twilio A2P 10DLC documentation; TCPA statutory damages of $500 to $1,500 per message.

**Facts that force this:** each client business needs its own registered brand and campaign. A Tax ID may hold at most five standard brands, so clients cannot be registered under The North's EIN. Throughput is per brand, not pooled. Sole proprietor brands are capped at one phone number.

**Implementation:** email only through Phase 3. Any SMS feature requires a written plan for per-client brand registration via the ISV API and per-recipient consent capture, approved by Brendan, before a line of code.

## INV-8: Transactional and cold email never share infrastructure

**Source:** Resend acceptable use policy, which forbids "cold outreach, purchased lists, or scraped contact data," with account termination thresholds at a 0.08 percent complaint rate and 4 percent bounce rate.

**Implementation:** Resend sends transactional mail from the primary domain. Outbound prospecting runs on separate domains through a provider whose terms permit it. The two adapters are separate types and a lint rule forbids importing the outbound client from any transactional path.

## INV-9: Generated copy may not state a fact that is not in `business_facts`

Not a legal rule from an external body, a liability rule of ours. An invented certification, award, years-in-business, or license number on a customer's website is the customer's legal exposure and our reputational death. The QA gate traces every factual claim to a confirmed row or fails the build.

## INV-10: Speculative previews are not public

Previews generated for prospects who have not asked for them are served `noindex, nofollow`, are reachable only by share token, carry a visible preview marker, do not use the prospect's logo or photographs in a way implying endorsement, and are deleted at 90 days if unclaimed.

---

## Pre-launch checklist, owner: Brendan

- [ ] Google Business Profile API access application submitted (blocks everything in Phase 3)
- [ ] Google OAuth consent screen verification started for the `business.manage` scope
- [ ] Terms of service and privacy policy drafted, covering data ownership and offboarding
- [ ] Management services agreement reviewed by counsel, covering the Google third-party rules above
- [ ] Billing template includes the mandated fee disclosure
- [ ] Offboarding export flow tested end to end before the first paying customer
