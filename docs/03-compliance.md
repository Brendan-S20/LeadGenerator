# CustomerReady: Compliance Invariants

**These are not guidelines. Every one of them is a hard gate. Verified 2026-09-20 against primary sources listed in `docs/research/sources.md`.**

**Naming, 2026-09-26.** Brendan renamed the product from Northlight to CustomerReady on 2026-09-26;
The North remains the parent company. Rulings dated before the rename say Northlight and apply to
CustomerReady unchanged. Two things do not follow the rename by search and replace, because each
decides who we tell a person we are: a consent wording, which changes only as a new version approved
here (INV-14, wording version 2), and the outbound from-name check (INV-25, ruling 2026-09-27).
Texts quoted and approved under the old name stay as the record. Internal identifiers such as
`NORTHLIGHT_REPLY_TO` are not shown to anyone outside The North and are not governed by this note.

Any agent or human proposing code that violates an invariant below must stop and escalate to Brendan rather than implement it. The `compliance-officer` agent has veto authority over merges that touch the surfaces named here.

## Ruling 2026-11-18 (Terms section 11: as-is, the limit on what we owe, and the customer's indemnity)

**Authority.** This office raised the question in the LF8 ruling (PR #261): the Terms had no liability cap, no disclaimer and no indemnity. Brendan's standing instruction of Nov 18 2026 ("you guys are my counsel"), relayed by SIC with this office's default chosen the same day: "add all three (liability cap at fees paid in the prior 12 months, as-is disclaimer, customer indemnity covering the customer's own calls/texts/use of requests) as a separate Terms PR. Move the Terms date and email existing customers in advance, as the Terms require."

**Verdict.** PASS. The three subsections in Terms section 11 are approved as written. They sit inside section 11, so no section number moves, and "Terms 14" and the other citations stay true.

- **As it is.** The disclaimer names the implied warranties of fitness, merchantability and non-infringement (MCL 440.2316 is the model, even though this is a service), and it keeps every promise the Terms make in writing. It does not take back section 4's "no promises about results". It agrees with it.
- **The most we owe you.** The cap is fees paid in the 12 months before the event, and indirect losses are excluded. Fraud, harm caused on purpose, and anything the law does not let us limit are carved out, so the clause does not reach past what Michigan enforces between businesses. It does not limit what the customer owes us, and it does not limit the indemnity.
- **Your calls, texts and requests.** The indemnity is limited to the customer's own use of requests and its own calls, texts and email, including texts from the site's number. That covers the TCPA exposure the LF8 ruling named (47 U.S.C. 227(b)(3)) and nothing we did wrong ourselves. It sets out notice and the customer's right to take part in the defense. It matches section 14 and T2 to T5 and adds no new duty of conduct.

**Binding on release (TM11 and section 12).**
- `TERMS_VERSION` and the page date move together to 2026-11-18. If the PR merges on a later day, both move to that day in the merge commit.
- A buyer who checks out after the deploy agrees to the new Terms at checkout.
- Each checkout records the Terms version the buyer accepted (`terms_acceptances.terms_version`), so the deploy itself binds no one who bought earlier. Section 12 and TM11 require the notice before the change takes effect for a customer, not before the deploy. The deploy may go first.
- Every customer whose recorded version is earlier than 2026-11-18 gets the notice below by email. The new section 11 applies to that customer only from their first billing period that starts after the email is sent, and they may cancel before then. Until then their earlier version governs. No customer is held to the new section 11 without that email.
- Count at merge: the project board's "First paying customer" item reads 0 paying accounts on CustomerReady (Customer Success, Nov 10 2026). This office could not read Stripe or the production database to recount on Nov 18. If the count is still 0 there is no one to email. The operator recounts from the subscription records, and if anyone shows up, the email goes out using the text below before anything relies on section 11 against them.
- The email is transactional notice to account holders, never a marketing send. The list comes from the subscription records, read by the operator, not by this office.

**The notice (for customers who bought before Nov 18 2026; send from the support inbox, one per account holder):**

> Subject: Changes to the CustomerReady Terms
>
> Hi {first name},
>
> We've updated the CustomerReady Terms (customerready.app/terms). The new version is dated November 18, 2026. We added three things to section 11, "Our part":
>
> - **As it is.** We provide the service as it is and as available, without implied promises beyond what the Terms say.
> - **The most we owe you.** If something goes wrong, the most we owe you is what you paid us in the 12 months before it happened.
> - **Your calls, texts and requests.** You're responsible for how you use the quote requests your site receives and for your own calls, texts and emails, including from your site's number. This doesn't cover anything we did wrong ourselves.
>
> These changes apply to you from your next billing period, starting {next period start date}. Until then, the Terms you agreed to still apply. If you don't want to continue under the new Terms, you can cancel before that date from your account at customerready.app/account, or by replying to this email.
>
> CustomerReady, a product of The North Consulting, LLC

## Ruling 2026-11-18 (ADR-0028 LF8, and the quote-request terms T0 to T6)

**Authority.** Brendan, Nov 18 2026 (relayed by SIC): "Have who's needed generate the privacy policy to cover lead submitters ... you guys are my counsel. Fix the compliance, prompt if you have a question regarding the decision." This office is the internal compliance function, not an outside attorney. On Brendan's word it stands as counsel of record for the two items below, so every earlier line that left them "through counsel" (ll3b, ll5 item 2, the T0 to T6 box on #1 and #58) is settled here. This ruling does not take over any other line that names counsel, such as the receipts tax period under PV7.

**Verdict.** PASS on both. LF8 is met in code, on the `lead_capture_live` side of /privacy. The quote-request clause in `docs/legal/terms.md` is approved as it stands. One business-risk question goes to Brendan. It does not block either item (see "For Brendan" below).

### LF8: /privacy covers quote requesters

**Reviewed.** `docs/legal/privacy.md`, `src/app/control/_components/legal.tsx` and `legal.test.ts` on branch `claude/lf8-privacy-requesters`. Checked against PV2, PV4, PV7, PV8 and PV10, ll1 Part 2 LF1 and LF8, the tenant notice P0 to P17 (ll3b), `supabase/migrations/0025_site_leads.sql`, `LEAD_FIELD_SPECS`, `purge.ts`, `throttle-sweep.ts`, `delivery.ts` and `requester-cli.ts`.

- **Timing.** The new section, "When you send a quote request through a site we run for a business", and its retention row sit in `<!-- if lead_capture_live -->` blocks. That condition is the code constant `LEAD_CAPTURE_LIVE`. Both pages are static, so no deploy can take a request while its /privacy lacks the section. That meets LF8's "before the first live form". While the switch is off, the page says nothing about requesters, because the code collects nothing from them (PV2: "as the code collects it").
- **PV2.** The fields match 0025 and `LEAD_FIELD_SPECS`: name and phone, and email, what you need, town or ZIP, and year, make and model when the form asks. The page also names the business, the time sent and the form version. It says no IP address is kept by the form, names the hourly spam code and its 2-day deletion, and covers Vercel's own logs. A test ties the named fields to the spec keys, so a new field fails until the page names it.
- **PV4.** Supabase stores the request and Vercel hosts the site. The sender is named by reference to the table row "including sign-in links", because `lead_received` goes through the transactional sender (`delivery.ts`). That row is Google today and Resend under `resend_live`, so the page is true on both sides without nesting blocks. The tenant notice's P10 stays as approved in ll3b. `p10MatchesSender` keeps a form inert if the sender moves first.
- **PV7.** The row reads 180 days from sending, or 30 days after the business's plan ends, whichever is first, and says the business can delete it sooner. This matches `LEAD_RETENTION_DAYS`, `LEAD_RETENTION_AFTER_END_DAYS` and 0025's check, and a test pins it to those constants.
- **PV8.** A requester asks the business or writes to the PV1 inbox. The operator acts through `requester-cli.ts`. The page states that a copy already emailed to the business cannot be recalled, as P13 does.
- **PV1 and the ll5 precondition.** The postal address is on the page, `CONTACT_INBOX_LIVE` is true, and no bracket remains (`legalProblems` is clean). That precondition is met.
- **PV10, binding on the switching commit.** In the same commit that sets `LEAD_CAPTURE_LIVE` true, /privacy's effective date moves, because the page promises "When we change this page, we change the date at the top", and `LEAD_NOTICE_EFFECTIVE_DATE` is set to the same date. A test in `legal.test.ts` fails a flip that does either without the other. The section covers a new group of people and changes nothing about what we hold on account holders, so PV10's advance email is not owed for it.

### T0 to T6: the quote-request clause in the Terms

**Reviewed.** Terms section 1, "Quote requests from your site", against ll3b LC-T0 and T1 to T6, LF1's TM clause, LF2's legal footing, the tenant notice, 47 U.S.C. 227 and 47 CFR 64.1200, 15 U.S.C. 7704, CalOPPA and Cal. Civ. Code 1798.140.

- **Wording.** The file has said these lines in the future tense since PR #27 (2d7b9f1): "When quote requests are built, people will be able to ...", "You will use ...". The obligations are the same as ll3b's, and "when built" stays true once forms take requests. The wording is approved as it stands, and nothing in it has to change at the switch. If the switching commit moves it to ll3b's present tense, the Terms date moves with it. That is not a material change under TM11, because no obligation changes.
- **T0 and T1, the roles.** The business collects the requests. CustomerReady runs the form and delivers them. This matches the tenant notice (P1 and P8) and the new /privacy section, and it holds in code, because the LF7 fence keeps requests out of every outbound, pipeline, prompt, render and prospect path.
- **T2 and T3, use limits.** These are what LF1 required of the customer terms. T3 also covers email, which is broader than LF1 asked. On the legal footing: a number given for a reply supports the business's informational reply about that request. Marketing by autodialed or prerecorded call or text needs prior express written consent (47 CFR 64.1200(a)(2)). T3 forbids marketing without separate agreement, and T5 makes the business follow that law, so together they cover it. The texting terms in section 14 say "agree in writing", and T3 says "agree to it separately". The difference is acceptable, because T5 carries the written-consent law wherever it applies.
- **T4, no sale or sharing.** This makes the notice's P11 promise ("never sells your request or shares it with another business") one the business has agreed to as well, not only CustomerReady.
- **T5, call and text laws.** Accepted. It also reaches state laws such as Florida's FTSA, Fla. Stat. 501.059.
- **T6, deletion.** It matches P12 and P13 and the purge code.
- **CCPA, noted, not a block.** If a customer business ever meets the CCPA's thresholds (1798.140(d)), our role is a service provider's. That needs a contract with the terms in 11 CCR 7051. T1 to T4 cover purpose limits and no sale or sharing, but not every 7051 term. The target customers, local trades, sit far below the thresholds. This office reviews it again before the first customer that might cross them.

**Box closed.** The "through counsel" item for T0 to T6 on #1 and #58 is met by this ruling.

### For Brendan: one liability choice, not a wording question

The Terms have no limitation of liability, no warranty disclaimer and no indemnity, and TM1 to TM11 do not require one. Lead capture raises the stakes. A requester or a regulator could name CustomerReady as the operator of the form behind a business's unwanted marketing text, and TCPA damages run $500 to $1,500 per message (47 U.S.C. 227(b)(3)). Whether to cap our liability and have customers indemnify us for their own calls, texts and use of requests is a business-risk choice, so it is Brendan's. This office recommends a cap at fees paid in the prior 12 months, a plain as-is disclaimer, and a customer indemnity limited to the customer's own calls, texts and use of requests. Either way, LF8 and T0 to T6 stand.

### The lead switch-on list, restated (from ll5)

1. LF8: met (this ruling).
2. The terms T0 to T6: met (this ruling). `TERMS_PAGE_APPROVED` is already true.
3. `CONTACT_INBOX_LIVE`: true in code.
4. Public serving and live billing:
   - The surface fix is PR #260 (LL2-S2's middleware branch). It comes to this office before merge.
   - `BILLING_LIVE_ENABLED` is `"true"` in production. SIC read this directly in Vercel on 2026-11-18, and this office did not re-read it. The page's `billing_live` side also needs a live Stripe key (`billingGateOf`). That is not confirmed here.
   - `PURCHASE_INCLUDES_DOMAIN_FLOW` and the rest of the L10 list stay open.
   - Absent, not just unverified: `LEAD_FORM_ENABLED` and `LEAD_FORM_SECRET` do not exist in production or preview (SIC, the same day). `leadFormConfig` keeps forms inert without them, so nothing is exposed. They are set in Vercel, with the secret generated fresh and never committed, before the switching commit deploys.
5. The switching commit:
   - It sets `LEAD_CAPTURE_LIVE` true, with V5-N1.
   - It sets `LEAD_NOTICE_EFFECTIVE_DATE`.
   - It moves /privacy's effective date.
   - It comes here with 1 to 4 met.

## Ruling 2026-11-17 (issue #257): photo take-downs and the plain placeholder

**Status: ruled 2026-11-18 by this office (Forge).** P1, P2 and P4 are approved as written. On P3 the
build's position stands with the C2a condition: a hold restored within its 1 business day needs no
INV-2 email; a hold still open past its deadline is a change on the live site, and the owner gets the
INV-2 email within 48 hours of the hold, sent by ops by hand from the pinned Work queue task until an
automatic email is built. Brendan's decisions on issue #257: "CR #257: yes, placeholder for now and
keep the site up" (Nov 17 2026, 10:50 AM ET); "CR #257: yes, approve the wording" (12:02 PM ET, the
three public lines, which also cover the placeholder's look); "CR #257: yes, approve migration 0067"
(12:05 PM ET). 0067 applied to north-leads 2026-11-18 after the snapshot (0 requests) and a
BEGIN ... ROLLBACK dry run. /privacy's effective date moves to 2026-11-18 for the added photo line.

**What changed.** A take-down request now says what should come down: the whole site, a photo, or
something written on it (`takedown_requests.scope`, 0067, default `site`). A photo request whose
address resolves to a media id the tenant itself draws (its served pages or its owner gallery) puts
that id on hold (`site_photo_holds`) when the request is stored. A held id serves a plain
placeholder from the next request; the site stays up and indexed. Ops removes it for good (the
existing owner withdraw or the stock library withdraw, `rights_request`) or restores it, within the
existing 1 business day. Automatic holds are capped at 3 per site per Eastern day; past the cap the
request waits for ops. Ops can also hold a photo by hand, with a reason, for a complaint that came
by email.

**P1, the placeholder is not stock (INV-29 bound 8).** Bound 8 forbids adding or swapping stock on a
published site without the customer's recorded agreement. The placeholder
(`src/app/_lib/media/placeholder.ts`) is one flat neutral fill, #e5e5e5, with no picture, text or
mark, made by us, not from any library, licence or provider row. It depicts nothing, so it cannot
be representational, needs no credit, and carries no `media` row. Its `<img>` gets an empty alt
(`src/app/_lib/takedown/held-page.ts`), so it says nothing about the business. It is a removal
pending a decision, not a new image: nothing on the site gains content. A stock replacement for a
held photo stays out of scope and, when designed, comes back here under bound 8.

**P2, the scope rule.** Only a `site` request revokes the index approval, holds the owner's publish
and holds the billing resume (`takedownRequests.openCountForTenant` counts `scope = 'site'` only;
the billing code is unchanged and reads the same count). A `text` request revokes the index
approval as a whole-site request does, because the disputed words are on every crawl until ops
fixes them, but it holds no publish and no resume. A `photo` request revokes nothing: the disputed
photo is already off the page. The form answers the same for an unknown slug and for a photo that
did not resolve, so it reveals nothing about which businesses or photos we hold.

**P3, INV-2: the open question for this office.** INV-2 asks for a notice within 48 hours of any
change made on the client's behalf. A hold is made on a third party's request, not the client's,
and the claimed owner sees `PHOTO_HELD_LINE` on My site and Photos for as long as it lasts. The
build's position: a placeholder that lasts 1 business day or less and ends in Restore needs no
INV-2 email, because the site ends as it began; a hold that ends in Remove for good is told by the
existing removal notices (the B5 owner removal email through the promote, or `stock_photo_removed`),
unchanged. No new email is added. Compliance review of the draft (C2a): a hold still open past its
deadline is a change on the live site; the owner gets the INV-2 email within 48 hours of the hold.
That email is not built in this PR; every open hold, manual ones included, is a pinned Work queue
task with the 1 business day deadline and the Home overdue alert, so it is not left open unseen.

**P4, INV-28 clause 5 (compliance review C4).** The 2026-10-28 ruling's condition (e) asks for an
entry for anything new on `POST /ops/publishing/act`. New verbs: `photo_hold` (Hold this photo,
with a reason, no typed confirm because it hides and never deletes, and Restore undoes it),
`photo_restore` and `takedown_decline`. Each needs the write session, CSRF and an `ops_audit` row.
The hold reason is labeled "Reason (no names or email addresses)", so requester contact details do
not land in `ops_audit` (condition (d)).

**P5, what Restore and Decline leave behind (ruled 2026-11-19, after Sentry's live check on
brendan-test-roofing).** Two records, two questions. The hold (`site_photo_holds.outcome`) answers
"what happened to the photo": `restored` (it serves again) or `removed` (gone for good). The request
(`takedown_requests.resolution`) answers "was the complaint upheld": `photo_removed`, `text_fixed`,
`taken_offline` or `declined`. Restore and Decline both release the hold as `restored` and close the
request as `declined`, in the same moment, because the photo stays and the complaint was not upheld.
A request reading `declined` beside a hold reading `restored` is the intended end state, not a bug.
There is no `restored` resolution, and none is to be added. Remove for good closes the request as
`photo_removed` and the hold as `removed`.

**What this does not change.** No billing table or billing code. No new email, SMS or outbound
path. No Google Business Profile, Places or review surface. The take-down notice on outreach sites
(`outreach-notice.ts`) and the prospect notice are unchanged.

## Ruling 2026-11-12 (issue #177, PR #193): shop checkout, orders and buyer PII

**Verdict:** PASS WITH CONDITIONS. PR #193 may merge as a dark build. Migration 0066 may not be applied until S1 to S4 hold, and `SHOP_ENABLED` and `SHOP_ORDER_EMAIL_APPROVED` may not flip until the conditions named for each hold.

**Reviewed.** I read the working tree at 255dd4f (branch merged with main d383e21) against INV-1, INV-6, INV-8, INV-10 (E5) and ll1 Part 2 LF1 to LF10, plus ADR-0051, ADR-0058 and every file the gate named. I ran nothing and edited nothing.

**The four questions.**
- (1) There is one INV-1 gap, and it is not a Google one. See F3.
- (2) Nothing here asks for a review, branches on sentiment, offers an incentive or drafts review text.
- (3) No Places, Business Profile or Yelp data is stored or rendered. The Stripe data here belongs to the business, held through its own Stripe account, so INV-6 does not apply. Our own copy of the buyer's details has no retention rule. See F1.
- (4) Nothing is cold. `shop_order_paid` goes only to the owner's own account address.

**Findings, most severe first**

- **F1 (INV-10 E5 and ll1 retention pattern; Privacy "How long we keep it"). `supabase/migrations/0066_shop_orders.sql:133-142` and `:185`; `src/lib/providers/db/shop-orders.ts` has no delete or scrub method.**
  - Effect: a buyer's name, email and home address, and personalization text such as a child's name on a monogram, stay in our database forever. That includes after the business leaves, as long as the tenant row exists.
  - Our Privacy page cannot state a retention period for this data. A breach would expose every buyer the platform has ever had.
  - Fix: S1 to S4, landed in 0066 itself before it is applied. It has never been applied, so editing it in place is allowed.
- **F2 (LF1 and LF8, CalOPPA as already ruled). `src/app/_lib/shop/storefront.ts:418-434`; `src/app/_lib/leads/notice-page.ts` (serves only while a lead form is live); `docs/legal/privacy.md:137-153`.**
  - Effect: a buyer pays on a tenant site that links no notice saying who keeps their details or for how long. Neither our Privacy page nor any tenant notice mentions store buyers.
  - Fix: S5 and S6.
- **F3 (INV-1, hard rule 2). `src/lib/providers/billing/stripe-goods-checkout.ts:165-181` and `src/app/_lib/shop/settings.ts` (`chooseTax`).**
  - Effect: we create Checkout Sessions on the business's own Stripe account. When the tax choice is on, we also start Stripe Tax charges on that account. No `consent_grants` row covers either.
  - The tax choice records who chose and when, but not the words they were shown.
  - This is the same gap the 2026-11-10 SMS ruling closed for sending authority, and the one the social connect journal deferred to its acting phase. This PR is the shop's acting phase.
  - Fix: S8.
- **F4 (truthfulness of fixed copy). `src/app/_lib/shop/order-copy.ts:113`, `:116`, `:117` and `src/lib/providers/email/shop-order.ts:49`.**
  - "Your receipt comes from Stripe", "Stripe has emailed your receipt", "Stripe is emailing your receipt" and "Stripe sent the buyer a receipt" are not guaranteed true.
  - Stripe sends a Checkout receipt only when the business has customer receipt emails turned on, and never in test mode. A buyer waits for a receipt that never comes, and the owner is told one was sent.
  - Fix: S9 and S10.
- **F5 (truthfulness). `src/lib/providers/email/shop-order.ts:45`.** "The buyer was shown your pickup instructions" is false in two cases:
  - when the webhook lands after the thank-you page loads, that page shows `THANKS_PENDING` and no instructions;
  - the cart page shows only "Local pickup, free", so the buyer never sees the instructions before paying.
  - Fix: S9.
- **F6 (LF3 precedent). `src/lib/providers/email/outbox.ts:77`.**
  - Effect: once the gate flips, the dev outbox writes the buyer's name, email, address and personalization, plus the buyer Reply-To, to disk in full. `lead_received`'s data is withheld there.
  - Fix: S9.
- **F7 (data minimization). `src/lib/providers/billing/stripe-connect-webhook.ts:59-60`, `:77-78`, and the header comment at `:28-31`.**
  - `.passthrough()` on `customer_details`, the address and the shipping details keeps the buyer's phone, billing address and tax ids in the parsed object.
  - Today `paidSessionOf` drops them. But the comment says zod drops them, and a future spread of that object would carry them into storage or a log.
  - Fix: S11.

**Rulings on the six questions**

1. **Retention: yes, a rule is required.** S1 to S5 are the rule. The window must shorten when the plan ends. The Privacy page and a tenant notice must exist before any outside buyer can reach checkout.
2. **The owner email is transactional under INV-8: yes.** It goes to the owner's own account address, about an order on the owner's own store, carries nothing promotional, and never goes to the buyer. Defanging, one tokenless link and Reply-To set only when the buyer gave one plain address all hold. Conditions are in S9.
3. **The webhook mapping: accepted.** It keeps the session, payment intent and account ids, the amounts, our metadata, the buyer's name and email, and the shipping name and address. That is the minimum needed to fulfil the order. Recording a paid order whatever `SHOP_ENABLED` says is accepted: money moved, which is INV-5's disconnect posture. It holds on S11, and on S2's scrub running whatever the flag says.
4. **The thank-you page: acceptable as built.** It is tenant-scoped, the session id cannot be guessed, it is `noindex` and `no-store`, and it shows no buyer name, email or address. The scrub removes personalization from it automatically. S10 binds what it may ever show.
5. **Metadata sent to Stripe: acceptable.** It goes to the business's own merchant record on its own account. Nothing in it is card or account data. That copy is the business's under its Stripe agreement and is beyond our scrub, and S5 makes the Privacy page say so.
6. **The tax-off note and the cart lines: no invariant applies, and nothing in them is false as worded.** This office pins none of it. Their legal sufficiency belongs to legal (see "Not in scope here").

**Conditions**

- **S1. The retention rule.**
  - `shop_orders.buyer_purge_after` is the earliest of three dates:
    - `paid_at` plus 365 days;
    - 180 days after the order closes, where the close is the first of `fulfilled_at`, `picked_up_at` or `refunded_at` to be set;
    - 30 days after the business's plan ends.
  - At that date the scrub nulls `buyer_name`, `buyer_email`, `address_name`, `address_line1`, `address_line2`, `address_city`, `address_postal_code` and every line's `personalization`, and stamps `buyer_scrubbed_at`.
  - It keeps `address_state`, `address_country`, the amounts, status, times, product names, option labels, the pickup instructions (the business's own words) and the `cs_`, `pi_` and `acct_` ids. These are the owner's bookkeeping, and state totals feed the owner's own sales-tax nexus record.
- **S2.** The columns and a trigger that can only move `buyer_purge_after` earlier are in 0066 before it is applied. A daily scrub cron behind `CRON_SECRET` runs whatever `SHOP_ENABLED` says. A failed run, or any row more than 7 days past `buyer_purge_after`, reaches the operator through `ops_alert` with counts only, as E5 requires.
- **S3.** The path that ends a plan, and the path that ends the store add-on once #181 bills it, sets `buyer_purge_after` to the earlier of its current value and the end date plus 30 days. A test proves a canceled tenant's order is scrubbed by then.
- **S4.** A buyer's deletion request reaching us or the owner is carried out by a CLI that runs the same scrub on named orders, journaled with counts only, before `SHOP_ENABLED` flips. An owner-side "remove buyer details" control on the order page exists before `CONNECT_LIVE_ALLOWED` is true.
- **S5.** Before `SHOP_ENABLED` is true on any deployment where someone other than Brendan or The North can reach a tenant's checkout, `docs/legal/privacy.md` must carry:
  - a section for people who buy from a store we run for a business: the fields kept, that Stripe takes the card on the business's account and we never see it, and who receives the details;
  - the S1 window as a row in "How long we keep it";
  - that the business's Stripe account and an email already delivered to the business are beyond our deletion;
  - a moved effective date.
  - Brendan's own test-mode run with his own details may go first if journaled.
- **S6.** Before the same moment, a tenant-site store notice, a fixed template pinned here, is served whenever checkout is open and linked beside the pay button and on the thank-you page. It states:
  - that the business is the seller and CustomerReady runs the store for it;
  - the fields;
  - the purpose (fulfilling and answering about the order);
  - the processors, Stripe included;
  - the S1 window;
  - how to ask for deletion;
  - the effective date.
- **S7.** The ADR-0051 Terms store section, which legal must approve before live billing of the add-on, adds two things. The owner uses buyer details only to fulfil and answer about the order, and answers the buyer's own requests. CustomerReady deletes its copy on the S1 schedule.
- **S8. INV-1 amendment, a `shop_checkout` class, accepted by Brendan in writing before `SHOP_ENABLED` flips.**
  - The class is recorded with the exact words shown when the owner connects Stripe or opens checkout. Those words name three things: we create checkout pages on your Stripe account for your buyers; we read paid orders and refunds; we never refund, move money or take a fee.
  - The tax choice also records the version of the words shown with it.
  - `checkoutReadiness` lists `no_grant` as a blocker until the grant exists.
  - Checkout sessions are buyer-initiated under the grant and are recorded in `shop_orders`, not `action_log`.
- **S9. Before `SHOP_ORDER_EMAIL_APPROVED` flips:**
  - the line at `shop-order.ts:49` reads "Refunds are done in your Stripe dashboard.";
  - the line at `:45` becomes true, either by rendering the pickup instructions beside the pickup choice on the cart page or by cutting the line to "Local pickup.";
  - the outbox withholds this template's buyer fields and Reply-To as it does for `lead_received`;
  - the commit restates INV-8's closed-union count with `shop_order_paid` in it;
  - the composed text matches this ruling character for character.
- **S10.** Before `SHOP_ENABLED` flips:
  - `CART_PAY_NOTE` reads "You pay on Stripe's secure page.";
  - `THANKS_PAID` reads "Your order is paid.";
  - `THANKS_PENDING` reads "Your payment went through. Your order will show here in a moment.";
  - a test pins that the thank-you page never renders buyer name, email, address or any payment detail.
- **S11.** The three `.passthrough()` calls in `stripe-connect-webhook.ts` are removed so zod strips everything undeclared. The header comment then becomes true, and a test feeds a session carrying phone, billing address and tax ids and finds none in the parsed result.

**Not in scope here**

For legal:
- whether the tax-off note's "collecting and paying" is the right statement of the business's duty;
- whether Stripe Tax sources local-pickup orders correctly with no shipping address;
- the ADR-0051 Terms store section as a whole;
- whether the business needs its own posted privacy policy beyond S6's notice.

For Brendan:
- accepting S8 in writing;
- the settings page stating the $79 add-on price while `SHOP_ADDON_BILLED` is false (#181);
- whether store orders join the INV-27 owner export;
- the first shop prospect's test run under S5's carve-out.

**Status 2026-11-12, applied on PR #193 after the ruling (platform-engineer, recorded for the officer's re-check).** In the working tree: S1 and S2 (0066 gains `buyer_purge_after` with the earlier-only trigger, `buyer_scrubbed_at`, and `shop_scrub_order_buyer`; the daily cron `/api/cron/shop-buyer-scrub` behind `CRON_SECRET`, run whatever the flag says, answers 500 on a failed run or a row more than 7 days past its date, which `withCronAlert` turns into the counts-only production_error ops alert); S3's plan-end shortening through the same ended-plan read the lead purge uses, with a test (the add-on's own end waits on #181); S4's CLI `npm run shop:buyer-delete` (the owner-side control waits, before `CONNECT_LIVE_ALLOWED`); S9's two lines, the outbox withholding and the union count below (the gate stays false; the words await the officer's character check); S10's three lines and the thank-you pin; S11 in full. Open: S5, S6 and S7 (legal), S8 (Brendan, in writing). The migration the ruling names as 0061 was renumbered to 0066 on 2026-11-13 at CustomerReady Product's direction (0062 and 0064 applied in production meanwhile); the file is unchanged otherwise and the numbers above read 0066 for that reason.

## Ruling 2026-10-01 (sprint mm2): landing v6 build

**Reviewed:** bc3c5b6 (`landing.tsx`, `landing-copy.ts`, `landing-conditions.ts`, the new `sample-shots.ts`, `page.test.ts`). Also reviewed: the screenshots in the scratchpad `mm2-landing/shots/` and `mm2-landing/gated/`, at 390 and 1280, and `report.json`.

**Run:** files mode, 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- The control suite: 48 files, 559 passed, 8 skipped.
- This office rendered the landing at bc3c5b6 and at its parent 7374286 from detached worktrees, in both form states, and compared every text node and every alt, aria-label, title and placeholder value.

**Verdict: PASS.** There are no findings.

**(1) Text today.** Against v5, the page today adds exactly two strings and removes none: V6-C1 "Call and Text buttons" and V6-L1 "If you already have a website". The sent state adds the same two.
- **The constants.** Every v6 constant matches its mm1 pin character for character, with V6-R9 and V6-O2 as re-cut. The drafts the office re-cut are in no source file, by test.
- **The approved-sentence test** runs over nine branches, every gate and the planted shots included, and finds nothing unapproved.

**(2) Gates.** Every flag the landing reads is a code constant, so no deployment environment can turn a band on: `SAMPLES_GALLERY_APPROVED`, `LEAD_CAPTURE_LIVE`, `LEAD_COUNT_LIVE` and `TERMS_PAGE_APPROVED` are false, and `LEADS_REACH_OWNER` is still derived. Today the following are absent, and `page.test.ts` proves each of them on the real page in both form states:
- band 4 and the hero shot;
- the Samples nav item;
- band 9;
- the form column;
- the fourth ownership row;
- every gated line.

Further:
- `LEAD_CAPTURE_LIVE` alone renders no band 9.
- The count lines need `LEAD_COUNT_LIVE` together with `LEADS_REACH_OWNER`.
- The rising count glyph is no longer used, which meets C6's condition.
- **MM1-F2 is met:** `SAMPLE_SHOTS` is empty, `public/marketing/samples/` is absent, and the only image import is the logo, all by test.

**(3) Drawings.**
- Every v6 drawing sits in one `.lp-draw` container. The W1 test refuses a text node, an `img`, svg `text`, a label, a link or a missing `aria-hidden`, and the planted cases show it bites.
- In the screenshots: the day blocks, the price bars, the receipt, the hours and brand tiles, the person card, the step tiles, the card fragments and the ownership icons carry no word, digit, logo, star, name or result.
- The Text pill is one empty outline.
- The form drawing is the outline with no labels (C3).
- In the gated shots, the hero carries no rings with the sample shot (MM1-F1). The caption sits clear under the frame, and the phone does not cover the laptop's bar (C1).
- The address bar reads from `defaultControlUrl` (MM1-F3).

**(4) Claims.** No new sentence states an outcome, a number of requests, a review or a ranking. The only figures are the measured ones and the price, as in v5. The three `DISCLOSURE_GBP` placements hold in every branch, by test.

**Carried, unchanged:** the gallery flip comes here with the capture script, the manifest, the C8 drift test and the first shot set, under G1 to G5 and the tallypine re-record.

**Not checked:** this office did not fetch the deployed URL. The review covers the code at bc3c5b6 and the screenshots supplied. With every flag a code constant, the deploy cannot render a gated band that this code does not.

## Ruling 2026-10-01 (sprint mm1): landing v6

**Reviewed (702ae8b, docs only):**
- `docs/copy-funnel-spec.md` section 15 (growth);
- `docs/design/landing-v6-visuals.md` (designer), with section 7 as the questions;
- the mock screenshots in the scratchpad `mm1-mock/shots/`, at 390 and 1280: `index`, `today` and `hero-strip-alt`.

**Read against:**
- FX1 to FX3, SG1 to SG9, and W1 to W3 (kk5);
- ll1 Part 1 (the motif and the wireframe) and Part 2 (LF2, LF3, LF9, and the count);
- ll3 S2, the ll3b pins and T1 to T6, and the ll4 labels;
- kk31, U6, INV-5, INV-7, INV-9, INV-14, INV-29 and INV-30;
- hard rules 10 and 11.

No new primary source was read. The style check is clean on both documents.

**Verdict: PASS as a spec, with three refusals and two re-cuts.** Nothing is built. Each condition below binds the build commit, and that commit comes here with screenshots at 390 and 1280. Only V6-C1 and V6-L1 render today.

**The four questions.**
- **Consent:** nothing here acts for a customer.
- **Reviews:** every rating, star, review and "5.0 on Google" shape on the reference page is refused, and the refusals are right.
- **Third-party data:** none is used. The samples are fictional under SG1, and no Places content appears.
- **Cold email:** nothing here is sent.

**The reference page.** The designbox screenshots stay in the scratchpad and never enter the repo. No sentence, illustration or asset of theirs is used, and their name stays out of customer copy, as 15.0 says. Taking the structure and the device of a picture beside every claim is fine.

### Findings that bind the build, most severe first

**MM1-F1. The signal rings behind the product shot: refused.**
- **Where:** `landing-v6-visuals.md` 3.1, "The signal rings sit behind the phone", and spec 15.4, "The rings stay behind it".
- **What would happen:** in `index-1280-hero.png` and `index-390-hero.png`, the rings radiate from a phone showing "Call (313) 555-0148". ll1 Part 1 bars the motif from appearing with a number or a call control, because that reads as calls arriving, the K3-N1 outcome claim. The hero strip alternate does the same three times.
- **The fix:** when the product shot renders, the hero carries no rings. The rings stay with the wireframe (today) and at the final ask. A test pins that no element with the ring class shares a band with a sample image.

**MM1-F2. Sample images in `public/` before the gallery flip: refused.**
- **Where:** design section 8 says the images can "land first and stay unreferenced".
- **What would happen:** a file in `public/` is served whether or not anything links to it. That is the FX1 lesson: the old product shots were fetchable and carried a fixture's numbers in pixels. G1 (the LARA name search) is not done for any of the six names. Shots of names not yet cleared would be public.
- **The fix:** the images land in a served path only in or after the commit that flips `SAMPLES_GALLERY_APPROVED`. Until then they live outside `public/`, or are not committed. A static import counts as a served path.

**MM1-F3. The address bar's host.**
- **Where:** FX2 asks for the real sample path. The mock reads `customerready.app/samples/<slug>`, and the product domain is still undecided.
- **The fix:** the bar's host is read from the same constant the control host serves under, never typed. If the domain changes, the shots are retaken (C8).

**MM1-F4 and F5:** the two re-cuts, V6-R9 and V6-O2, below.

### Pins

Each line marked `Approved:` is approved verbatim, and becomes one constant that is imported and never retyped.

- **V6-C1.** Approved: "Call and Text buttons"
  - It renders now, and only with V5-P3 or P3b and V5-P4 directly under it, since they carry the conditions.
  - It is withdrawn in any commit that removes V5-P4.
- **V6-C2.** Approved, under `LEADS_REACH_OWNER`: "The quote form"
- **V6-R0.** Approved, under `LEADS_REACH_OWNER`: "What happens when someone sends a request"
- **V6-R1.** Approved: "They fill in the form."
- **V6-R2.** Approved: "They see where it went."
- **V6-R3.** Approved: "The page they land on says their request is on its way to you."
  - It rests on LC-S2, and is re-cut in any commit that changes LC-S2.
- **V6-R4.** Approved: "If you have a phone number, that page shows it too, for anything urgent."
  - It rests on LC-S3 and its phone condition.
- **V6-R5.** Approved: "If they gave an email address, you can reply from your inbox."
  - True as built: the endpoint refuses a malformed email (`fields.ts`), so any stored email is a single address, and `requesterReplyTo` sets Reply-To from it.
  - It is withdrawn if either check is loosened.
- **V6-R6.** Approved: "It waits in your account."
- **V6-R7.** Approved: "Your account lists your requests. You can delete one, or download them all as a CSV file."
  - It rests on the ll4 owner list.
- **V6-R8.** Approved: "You reply."
- **V6-R9, re-cut (MM1-F4).**
  - **Why:** "We never call, text or email the person who asked." is false in one case we built. P14 tells a requester to write to CustomerReady to see or delete their request, and we answer that.
  - Approved: "We never call, text or email the person who asked, unless they write to us first."
  - **Coupling:** it is withdrawn in any commit that sends a requester anything other than a reply to their own message to us. LF7's fence stays its proof.
- R1 to R9 all render under `LEADS_REACH_OWNER` only.
- **V6-O1.** Approved, under `LEADS_REACH_OWNER` and `TERMS_PAGE_APPROVED`: "Quote requests"
- **V6-O2, re-cut (MM1-F5).**
  - **Why:** "You collect them, not us" reads as "we do not hold them". We store them for up to 180 days (P8, P12).
  - Approved, same two flags: "You collect them. We store them and send them to you, and your account lets you download them all."
  - **Coupling:** it rests on T1 and the CSV download. Counsel's T1 role split stays the reason for `TERMS_PAGE_APPROVED`.
- **V6-L1.** Approved: "If you already have a website"
  - It sits only over the 13.4 listing band, as specified. If that band's content changes, the eyebrow comes back here.

### Growth's three questions

**1. The ownership panel moving to band 10: accepted.**
- No ruling ties it to the hero.
- The hero keeps its price line with `DISCLOSURE_GBP` beside it.
- `PROOF_OWNERSHIP_CELL` keeps ownership on the first scroll.
- The title's coupling in `landing-copy.ts` travels with it.
- **Condition:** `DISCLOSURE_GBP` keeps its three placements (hero, strip, ladder), by test. Fewer is refused (ll1).

**2. An empty speech bubble in the Text pill: the same case as the phone glyph, accepted.**
- It is an empty outline. No dots, which read as a message arriving, and no text, badge, count or motion.
- It sits only where V5-P4's condition is stated beside it.
- INV-7 is not engaged: the button opens the visitor's own messaging app, and we send nothing.

**3. The request-path drawings, and every v6 drawing outside a sample shot: under W1 to W3, yes.**
- This covers the band 5 crop, the band 6, 7 and 8 fragments, the band 9 tiles and the band 10 icons.
- **W1 extends:** the build gives them one container class. A test pins that each one renders no text node, no `img` or `picture`, no `svg` with `text`, and stays `aria-hidden`.
- **W2 and W3 apply unchanged.**
- **The ll1 motif bar applies in band 9 as well, as 15.9 proposes:** no person, notification, badge, unread dot, time, number, star, calendar, booked tick or motion.

### The designer's C1 to C8

**C1: a bar present but too small to read is accepted, on conditions.**
- FX2's second clause, the caption, exists because a framed shot shrinks the bar. "Visible" means present and recognisable, not legible at thumbnail scale.
- At 1280 the bar reads in both frames, and the source images carry it at full size.
- **Conditions, by the capture assertions and the 390 and 1280 shots:**
  - the bar is whole and uncropped in every `srcset` variant;
  - no frame, including the overlapping phone, covers the laptop's bar;
  - the caption is a `figcaption` in the same `figure`, at body size, overlapped by nothing at either width;
  - FX2's alt text names the sample's trade.

**C2: the hero strip is refused. One sample only.**
- FX2 is one shot with one caption directly under its frame.
- Three made-up businesses side by side in the hero is the picture a buyer reads as a client list, which is the SG8 harm.
- `hero-strip-alt-390-hero.png` shows the failure: the one caption is printed over the phones and cannot be read.
- The strip's job belongs to band 4, where every card carries its own SG4(c) label.

**C3: the text-free outline. The form drawn with labels is refused.**
- **Why.** A faithful drawing of our form has LC-C1 directly above "Send Request" (LF2). LC-C1 names the business, so a faithful drawing needs a business name. That is the FX2 case, and a drawing cannot carry the SG4(a) bar.
- **The mock's version.** It leaves the consent line out, so it shows a form we do not ship. The fields also differ by pack (town or ZIP, and year, make and model).
- **What carries the words instead.** V5-P6 beside the drawing says what the form asks.
- **Applies to** band 5 column 2 and band 9 step 1.

**C4:** as question 2, accepted.

**C5:** as question 3, yes.

**C6: no labelled example of either is pinned.** I agree with the designer, with one correction.
- **The correction:** the `lead_received` words are pinned (ll3).
- **The email:** drawing it needs a requester's name and number, which is an invented person on the page.
- **The count:** an example count is a number on a page that bars outcome numbers (ll1 Part 2).
- **The count glyph:** its redraw to equal bars or a week grid (15.9, 15.15 item 3) is a condition of the commit that turns `LEAD_COUNT_LIVE` on.

**C7: five samples on the landing and six in the gallery is accepted.**
- **The premise is stale.** KK23-PB1b is met for bookkeeping (kk31). What remains is tallypine's re-record, and that gates the gallery flip itself.
- **What follows:** at the flip, tallypine is either re-recorded and may appear in both, or absent from both. The landing row is always a subset of what the gallery serves.
- **What the page may not say:** no count of samples appears anywhere (15.6).

**C8: the manifest plus a CI test is accepted for drift, on conditions.**
- **The first set comes here.** The first committed shot set, which lands with the gallery flip under MM1-F2, comes here with 390 and 1280 screenshots.
- **The test runs in CI's check mode** and fails on a changed facts digest or page hash.
- **Served equals built, like with like (#280).** Capture refuses unless the served page is the built page after the route's own serve-time transform (`withSampleShareImage`, the #267 og:image tags), via `servedMatchesBuilt`. `homeSha256` stays a hash of the built bytes. A test covers the check, so a new served-page change fails it instead of forcing a hand re-hash.
- **Capture refuses** unless the sample passed `gateSample`, `gateServedBytes` and `sampleDocumentProblems`, and the bar is the first element and inside the frame.
- **After the first set,** a regenerated shot that only refreshes the manifest does not come back here.
- **These do come back here:** a change to which sample is the hero, the frame, the crop, the caption, the address bar, or the capture assertions.

### `FOUNDER_PHOTO_APPROVED`: accepted as a flag, on conditions

U6 governs photos a customer sends us. It does not reach Brendan's own photo. What governs that photo is consent, rights, provenance and what the picture implies. The flag may be true only when all of these hold:

- **FP1.** Brendan's written yes in the journal names the file and confirms it is a real, unaltered photo of him. It is not AI-generated, not a composite, and not stock.
- **FP2.** He took it, or the photographer's written permission for use on this site is recorded with it (INV-14 in spirit).
- **FP3.** No other identifiable person appears, and no third-party mark or customer's business appears: no logo on clothing, no vehicle, no storefront. Any of those implies a partner or a client.
- **FP4.** Metadata is stripped, by a test that reads the shipped bytes. It is self-hosted, with no outside request (INV-30 in spirit).
- **FP5.** Its alt text is pinned here before it ships.
- **FP6.** It is one photo beside the founder note. It is never a team picture, never a placeholder silhouette while the flag is false, and never reused as a picture of a customer or of the work.

### Also accepted

- **Every REFUSE row in 15.1.** Each reason is right.
- **The mock as a record.** It is not approved copy.
- **Growth's 15.15 item 1 (no channel after purchase).** This is a product gap. It becomes compliance once Phase 3 profile work exists, because INV-5's seven business days start at the customer's notice, and that notice needs somewhere to land. It comes back with Phase 3. Today the photo takedown runs through `NORTHLIGHT_REPLY_TO` (U2).

## Ruling 2026-10-01 (sprint ll5): lead delivery and placement

**Reviewed (all committed, capture still off):**
- 842b2b9: delivery, the retry cron, the /ops unnotified view, the delete confirm, and the two `lead_received` flags.
- 61a46b7 and bbb95f4: `leadFormGoesHere`, the emergency home close, one-page sites, and the call fallback above a form.
- 2b6a88e: the `Db.siteLeads` delivery and owner methods.

**How it was checked:**
- Files mode, 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- Suites run: leads, the notify cron, lead-form coverage, the lead-form renderer, the db and email providers, account and ops. Result: 87 files, 1099 passed, 158 skipped.
- This office looked at the live-form screenshots in the scratchpad `ll5-live-form/shots/`, including bare-listing on dispatch at 390.

**Verdict: PASS on all four commits.**

### LF3 delivery is met

- **Who it goes to.** `deliverLead` reads the tenant owner's account address through `subscription.accountId` and then the account record. It never uses the claim's `ownerEmail`, and a sample tenant is refused.
- **What it sends.** It sends `lead_received` with the ll3 text and the defanging, and stamps `notified_at` only after a successful send. A miss records an attempt and logs kinds only.
- **Retries.** The 15-minute cron retries requests at least 5 minutes old, up to 4 attempts.
- **Visibility.** /ops shows the unnotified count and age, red at 60 minutes, with counts only.
- **When delivery can run.** Only when the store has both the delivery methods and the owner list. A form goes live only under the same condition, so the email's "See your requests in your account:" line is always true when it is sent.
- **The flags.** `LEAD_RECEIVED_APPROVED` and `LEAD_RECEIVED_REQUEST_LIST_LIVE` are true, with the pinned text matching. That is accepted: both were conditioned on what this commit builds.

**The double-send edge: accepted.** The worst case is a second copy of a request in the owner's own inbox. Nothing reaches the requester or a third party. Recommended, not required: claim the row before sending, by stamping an in-flight attempt in the same update that reads it.

**The delete confirm: accepted.** It uses details and summary, with approved labels only.

### Placement (ll4 item 4) is met

- `leadFormGoesHere` is the one placement rule, and the coverage test proves that every pack with a form places it on a page the site actually has.
- `trades_emergency` gains the home close. One-page sites draw the form in the home contact band.
- A closing band that carries the form and names no call gets the hero's existing "Call {phone}" fallback above it, so the call stays primary as ADR-0028 decided.
- The vandenberg pages are byte-identical, so the landing proof holds.
- **The screenshots.** At 390, the bare-listing dispatch shot shows LC-C1 directly above "Send Request", with the "Privacy notice" link and only the pinned labels. That is LF2 as ruled.

### What remains before `LEAD_FORM_ENABLED` may be true

1. **LF8.** The product privacy page publishes with PV2, PV4 and PV7 covering requesters. That needs PV1's postal address and Brendan's brackets filled.
2. **The terms.** T0 to T6 sit in a terms page counsel has passed, before live billing.
3. **`CONTACT_INBOX_LIVE`.** It needs the KK10-C1 delivery proof. The tenant notice already refuses to render without the inbox.
4. **Public serving and live billing.** `PURCHASE_INCLUDES_DOMAIN_FLOW` and `BILLING_LIVE_ENABLED`, with the L10 list, KK26-L1 included. The public-serving commit brings LL2-S2's middleware branch here.
5. **The switching commit.** It sets `LEAD_CAPTURE_LIVE` true, and with it V5-N1. It comes to this office with 1 to 4 met.

**Nothing else on the lead list is open.**

## Ruling 2026-10-01 (sprint ll4): form render and owner requests

**Reviewed, all pushed and with capture still off:**
- **d72663a:** the leads library, the owner request list, the throttle sweep, the notice route, the copy, `lead_received` defanging, and the cron.
- **65817ba:** the inert form in the renderer, the samples, and the C1/C2 re-run.
- **d893b6b:** the svg scanner fix in `qa-rendered`.

**Run:** files mode, 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The suites run were leads, `lead-form`, account, the purge cron, the email providers, samples and `qa-rendered`: 52 files, 689 passed, 8 skipped. This office also checked 14 ll3 and ll3b pins against `copy.ts`, by exact string.

### Verdict: PASS on all three commits

**d72663a.** The following are met:
- **LL2-H1.** "Sent" renders only after `insert` returns. The honeypot, a forged token, too fast, expired, throttled, invalid, a store failure and a notice that cannot render all answer with the not-sent page.
- **LL2-S1.** `leadFormConfig` is disabled unless the code constant `LEAD_CAPTURE_LIVE` is true, whatever the environment says, and that is pinned.
- **LL2-S2.** The surface tests cover it.
- **The purge alert.** It is wired.
- **The owner request list.** It has delete-one, not-a-request with undo, and a CSV that defuses formulas.
- **The requester-deletion CLI.** It exists.
- **The throttle sweep.** It deletes rows within 2 days, pinned as P7b's `{days}`.
- **`form_version`.** It hashes the rendered consent line with the business name, the labels, the button and the notice version.
- **The tenant notice.** It is served at `/_lead/privacy`, noindex and live-only, and 404s otherwise. It renders only with a proven PV1 inbox, and the handler refuses a request when the notice cannot render. That is the right failure.
- **The ll3 and ll3b pins.** They are in `copy.ts` verbatim.
- **The `lead_received` list line.** It is held behind `LEAD_RECEIVED_REQUEST_LIST_LIVE`.

**65817ba.**
- The inert form is in the stored bytes on contact pages and home closes, with LC-I1, and LC-I2 when a phone exists, at the top.
- **Samples: confirmed.** They carry SG6's sentence in place of LC-C1, with no notice link. A sample's form never collects, and its notice route 404s, so no consent or notice is owed.
- **The C1/C2 re-run on this build is accepted** under KK8-R1: 99 to 100, 0 off-host, with a stamped log. The landing's date is now October 1, 2026.

**d893b6b.** The scanner fix accepted. A gate's parser that leaves foreign content at the matching close reads more of the page, not less.

### Platform's and integrations' questions

**1. The request-list labels: all approved.**
- Approved: "Your requests"
- Approved: "Received"
- Approved: "Delete"
- Approved: "Not a request"
- Approved: "Count it again"
- Approved: "Marked not a request"
- Approved: "Download all as CSV"
- The empty state is LC-K6, imported.

**Recommended, not required:** a confirm step on Delete. A deleted request is gone for good, P12 tells the requester that the business can delete it sooner, and an owner who taps by mistake loses a customer's details.

**2. Integrations' reading of "a dot in a domain": accepted.** The rule defangs a dot preceded by a letter or digit where the next label contains a letter. That catches every hostname and leaves decimals and full stops alone.

The residuals are labeled [I], each with the scheme still defanged:
- an IP-literal host (`hxxp://192.168.1.1/login` keeps its dots);
- other schemes (`ftp://`);
- lookalike Unicode dots.

**3. trades_emergency placement: the pack owner's call, with one compliance constraint.**
- V5-P6, V5-D1 and V5-H1 tell every buyer the landing names, including the emergency row ("Plumbing, drains, emergency heating and cooling, locksmiths"), that a quote form is on their site.
- A one-page emergency site has no `/contact`, so it would carry no form, and those lines would be false for that buyer.
- **The constraint:** before `LEADS_REACH_OWNER` is true, every site of every pack the landing names carries the form on at least one page it actually has.

For emergency packs, a home close placed below the call action keeps the call primary, as ADR-0028 decided, and meets this. The other route is to re-cut the three landing lines. The analyst chooses, and the choice lands with a test that a one-page site of each named pack renders a form.

### The updated switch-on list for `LEAD_FORM_ENABLED`

Before it may be true anywhere a real tenant can be served:

**Met:**
- LL2-H1, LL2-S1 and LL2-S2;
- the purge alert;
- owner delete and CSV (INV-27);
- the requester-deletion CLI;
- the throttle sweep and P7b's `{days}`;
- `form_version`;
- every ll3 and ll3b pin in code;
- the tenant notice route;
- the inert form with C1/C2 re-run;
- 0025 applied;
- `lead_received` and its defanging.

**Open:**
1. **LF3 delivery, wired.** `after()` sends `lead_received` to the tenant owner's account address only, read from the account. It stamps `notified_at`, the 15-minute cron retries three times, and unnotified requests show in /ops needs attention. Today nothing in `src/app` sends it.
2. **`LEAD_RECEIVED_APPROVED` and `LEAD_RECEIVED_REQUEST_LIST_LIVE` flip.** The defanging and the request list now exist, so they may flip in the delivery commit, with the ll3 pinned email text matching.
3. **The live form, drawn and screenshot.** The form is drawn live with LC-C1 directly above "Send Request" and the notice link, in all five themes at 390 and 1280.
4. **The placement constraint** in item 3 of the questions above.
5. **LF8.** PV2, PV4 and PV7 on the product privacy page. That page publishes, which needs PV1's postal address and Brendan's brackets filled.
6. **The customer-terms clause** (T0 to T6) in a terms page that counsel has passed, before live billing.
7. **`CONTACT_INBOX_LIVE`,** with the KK10-C1 delivery proof. The tenant notice already refuses to render without it.
8. **Public serving and live billing.** `PURCHASE_INCLUDES_DOMAIN_FLOW` and `BILLING_LIVE_ENABLED`, with the L10 list including KK26-L1. Public serving brings LL2-S2's middleware branch here for review.
9. **The switching commit** sets `LEAD_CAPTURE_LIVE` true, and with it V5-N1. It comes to this office with 1 to 8 met.

## Ruling 2026-10-01 (sprint ll3b): lead copy pins

**Reviewed:** growth's drafts, verbatim, in the scratchpad file `ll3-growth-drafts.md`. They were read against:
- LF1, LF2 and LF9 (ruling ll1 Part 2), ll2 and ll3;
- KK10-E1 and E2;
- PV1 and PV6;
- INV-8 and INV-30;
- hard rules 10 and 11.

Each line marked `Approved:` is approved verbatim and becomes one constant, imported and never retyped. `{business}` is `displayName` on record. `{phone}` is the phone on record, and every line carrying it renders only when one exists.

### A correction to ll3, first

ll3 said the notice should state that the throttle code "can't be reversed". **That is wrong, and it is withdrawn.** The code is an HMAC of the IP under `LEAD_FORM_SECRET`, cut to 128 bits. Anyone holding that key can compute the code for every one of the roughly four billion IPv4 addresses and match it. We hold the key, so the address is recoverable by us. Without the key it is not.

The notice therefore promises what we do with the code, not that it cannot be undone. P7b below is re-cut on that basis.

### Form and result pages

- **LC-C1b: not pinned.** LC-C1 (ll3) is the consent line. One version ships.
- **LC-I2**, on an inert form. Approved: "To reach {business}, call {phone}."
- **LC-S1** stays as pinned in ll2. Approved: "Request sent"
- **LC-S3.** Approved: "If it's urgent, call {business} at {phone}." It promises no time.
- **LC-L1**, on both result pages. Approved: "Back to the site"
- **Not-sent page.** LC-N1 stays as pinned: "Request not sent". The following replace ll2's "Your request was not sent." and "Please try again later.", which are withdrawn:
  - **LC-N2.** Approved: "Your request did not go through."
  - **LC-N3.** Approved: "Please call {business} at {phone}."
  - **LC-N4.** Approved: "Please go back and try again later."
- **Not-sent page, field check (issue #908, PR #920).** Approved by Brendan on Dec 23, 2026, relayed by SIC. When the field check refuses a request, one of these replaces LC-N3 and LC-N4, for the first failing field in form order. Nothing the visitor typed is repeated.
  - **LC-N5**, name missing. Approved: "Please go back and enter your name."
  - **LC-N6**, name over 100 characters. Approved: "Please go back and shorten your name to 100 characters or fewer."
  - **LC-N7**, phone, any reason. Approved: "Please go back and check your phone number."
  - **LC-N8**, email not valid or too long. Approved: "Please go back and check your email address, or leave it blank."
  - **LC-N9**, message over 1,000 characters. Approved: "Please go back and shorten your message to 1,000 characters or fewer."
  - **LC-N10**, town or ZIP over 60 characters. Approved: "Please go back and shorten your town or ZIP to 60 characters or fewer."
  - **LC-N11**, vehicle over 100 characters. Approved: "Please go back and shorten your year, make and model to 100 characters or fewer."
  - **LC-N12**, after the field line, only with a business phone on record. Approved: "Or call {business} at {phone}."
- Under LL2-H1, every path that stores nothing uses this page.

### The owner's count on /account

- **LC-K1.** Approved: "Requests from your website"
- **LC-K2.** Approved: "These are requests sent through the form on your site. Phone calls are not counted. Weeks start on Monday." Owner-facing weekly counts are cut on Monday 00:00 in the business's own time zone, read from its state (`ownerTimeZone`, ADR-0033), and fall back to US Eastern only when the state is unknown. The code states the fallback zone (`LEAD_WEEK_FALLBACK_TIME_ZONE`). Amended by Brendan's ruling of Oct 17, 2026 on issue #35, row 20, which replaced the earlier "Weeks are cut on Monday in US Eastern time" line: CustomerReady serves businesses nationwide, so the owner's week must not be cut on Eastern time only.
- **LC-K3.** Approved, rendering only while the not-a-request control renders: "Requests you mark as not a request are left out."
- **LC-K4.**
  - Approved: "Week of {date}"
  - Approved: "{n} requests"
  - Approved: "1 request"
  - Approved: "0 requests"
  - Zero weeks always show.
  - The alternate is also approved, if platform keeps the two-line form: Approved: "This week: {n}" Approved: "Last week: {m}"
- **LC-K6.** Approved, as the empty state: "No requests have come in through your form."
- The count is the one defined in ll1 Part 1.

### The tenant-site privacy notice (LF1)

The text is approved. It publishes only under the switch-on conditions, and the couplings below decide what each line rests on.

- **LC-P0.** Approved: "Privacy notice for this site's request form"
- **LC-C2** stays pinned (ll3): "Privacy notice".
- **P1.** Approved: "{business} collects the requests sent through the form on this site. CustomerReady runs this site for {business}."
- **P2** is KK10-E1, imported, never retyped: "CustomerReady is a service of The North Consulting LLC." When E2 renders, P2 follows the same swap in the same commit.
- **"What the form collects":**
  - Approved: "What the form collects"
  - **P3.** Approved: "Your name and phone number."
  - **P4.** Approved: "Your email and what you need, if you give them."
  - **P5a.** Approved, only on packs with the town field: "Your town or ZIP code, if you give it."
  - **P5b.** Approved, only on auto_marine: "The year, make and model you enter, if you give them."
  - **P6.** Approved: "Please don't put health details, account numbers or other private details in your message."
  - **P7.** Approved: "The form does not keep your IP address. Vercel, which hosts this site, keeps IP addresses in its server logs for a period it sets."
- **P7b, re-cut.** Approved: "To limit spam, the form keeps a code made from your IP address with a secret key. The code is not stored with your request. It is used only to count how many requests come from the same address in an hour, and it is deleted within {days} days."
  - `{days}` is the period the code enforces.
  - **Flagged, owed:** the throttle-row sweep owed since 0015 does not exist. Today those rows are never deleted, so no true `{days}` exists.
  - The sweep is built, with its period pinned by test, before this notice publishes. That makes it a lead switch-on condition.
- **"Why":**
  - Approved: "Why"
  - **P8, re-cut.** Every use is named, because "for nothing else" alone left out the storage and the weekly count. Approved: "Your request goes to {business} so they can reply to you about it. CustomerReady stores it, sends it to {business} and counts it for them, and uses it for nothing else."
- **"Who gets it":**
  - Approved: "Who gets it"
  - **P9.** Approved: "CustomerReady emails your request to {business}, and they can see it in their CustomerReady account." It rests on the owner's request list (ll2 condition 5).
  - **P10.** Approved: "These companies handle it for CustomerReady: Resend sends the email, Google hosts our support mailbox, Supabase stores it, and Vercel hosts the site." (Resend flip, PR #291; Brendan approved the flip, these words included, on 2026-11-23). Replaces, from the flip deploy on: "These companies handle it for CustomerReady: Google Workspace sends the email, Supabase stores it, and Vercel hosts the site." It changes in the commit that changes any of those processors (PV4's rule).
  - **P11.** Approved: "CustomerReady never sells your request or shares it with another business. CustomerReady will hand it over if the law requires it."
- **"How long it is kept":**
  - Approved: "How long it is kept"
  - **P12.** Approved: "CustomerReady deletes your request 180 days after you send it, or 30 days after {business}'s plan with CustomerReady ends, whichever comes first. {business} can delete it sooner." Its last sentence rests on the owner's delete control (ll2 condition 5).
  - **P13.** Approved: "A copy that was already emailed to {business} stays in their inbox. CustomerReady can't delete that copy."
- **"Your choices":**
  - Approved: "Your choices"
  - **P14, re-cut.** It adds seeing the request, which the CLI can do and CalOPPA's review item asks after. Approved: "To see your request or have it deleted, ask {business} or write to CustomerReady at {PV1 address}." The PV1 address is a confirmed-read address. A placeholder fails the build, as under PV1.
- **"Tracking":**
  - Approved: "Tracking"
  - **P15.** Approved: "No company tracks you across other websites from this site, so a browser's Do Not Track setting changes nothing here." It rests on INV-30: no third-party load on a tenant site. It is withdrawn in any commit that adds one.
- **"Changes":**
  - Approved: "Changes"
  - **P16.** Approved: "If this notice changes, the new version is posted here with a new date."
  - **P17.** Approved: "This notice took effect on {date}."
- **The contact block.** Approved: "{business}: {phone}" Approved: "CustomerReady: {PV1 address}"
- **Where it is served and how it is versioned.** The notice is served noindex at a fixed path on the tenant host, and linked from the consent line and the footer of every page with a live form. Its version, the hash of the rendered text, joins `form_version` (ll3).
- **Checked against LF1's list: complete.** It covers who collects, the fields, IP handling, the purpose, the recipients and processors, no sale, retention, the emailed copy, deletion and review, DNT, the effective date and sensitive details.

### The customer-terms clause (`docs/legal/terms.md`)

- **LC-T0.** Approved: "Quote requests from your site"
- **T1.** Approved: "When your site is live, people can send you a request through its form. You collect those requests. We run the form and deliver them to you."
- **T2.** Approved: "You use each request only to reply to that person about what they asked."
- **T3.** Approved: "You do not call, text or email them to sell or market anything else unless they agree to it separately."
- **T4.** Approved: "You do not sell a request or share it with another business."
- **T5.** Approved: "When you reply by phone or text, you follow the laws that cover calls and texts."
- **T6.** Approved: "We delete requests on the schedule in your site's privacy notice. You are responsible for the copies we email you."

These lines are approved as plain-language terms. The terms page as a whole still waits on counsel (TM list and `TERMS_PAGE_APPROVED`). T1's allocation, that the business collects and we run and deliver, is the role split counsel should confirm.

`docs/legal/terms.md` is the source of truth for the approved LC-T0 and T1 to T6 wording.

### What this adds to the lead switch-on list (ll2)

- the throttle-row sweep and its pinned period (P7b);
- the owner's request list with delete-one, on which P9, P12 and the ll3 email line rest;
- every pinned line above, matching character for character in code;
- the notice's version in `form_version`.

## Ruling 2026-10-01 (sprint ll3): lead store, lead emails, lead copy

**Reviewed.**
- (A) The uncommitted working tree on e8fb68c, under rule 6:
  - `src/lib/providers/db/{site-leads*.ts,types.ts,fake.ts,postgres.ts}`;
  - `src/lib/providers/email/{lead-received.ts,templates.ts,smtp.ts,outbox.ts,validate.ts,index.ts}`;
  - their tests and `outbound/separation.test.ts`.
- (B) Growth's lead copy drafts, as the queen relayed them.

**Run.** Files mode on 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The providers suites ran 72 files: 1069 passed, 127 skipped.

### (A) Providers: PASS, with one condition before `LEAD_RECEIVED_APPROVED` flips

**`Db.siteLeads`.**
- `validSiteLead` refuses as `invalid_request` exactly what 0025 refuses: unknown keys, an unknown pack, a `form_version` that is not a SHA-256, out-of-range or NUL-bearing fields, extra keys outside the pack's set, and a bad instant.
- `purge_after` is computed as receipt plus 180 days.
- Inserts carry their own id and ignore duplicates.
- Every per-tenant read needs the tenant key, and the one cross-tenant read returns counts only.
- The fake matches postgres.

**`buildLeadPurgeAlert`.** It is an `ops_alert` kind, `lead_purge_unfinished`, sent to `OPS_ALERT_TO` only. It carries a failed flag, a count and a time, and names no business or requester. That is accepted under the 2026-09-27c conditions. Its callers are limited to the O3 paths.

**`lead_received`.** It meets LF3:
- it goes to one plain account address;
- Reply-To is the requester's own email when given and one plain address, else the support inbox, support@customerready.app, pinned in code (issue #83, PR #204);
- it is plain text, with a fixed subject and first line;
- control and bidi characters are stripped;
- the message is quoted line by line;
- it carries exactly one link, `<origin>/account`, with no query, fragment or credentials;
- the dev outbox withholds every requester detail;
- `LEAD_RECEIVED_APPROVED=false` refuses the send.

The separation scan covers it. The caller that supplies `ownerAccountEmail` is platform's. The switching review checks that it reads the tenant owner's account address and nothing else.

**INV-8, restated.** Amendment 2026-10-01: `lead_received` joins the closed union. It is transactional: it goes only to a customer's own account address, about a request made on that customer's own site, and nothing is ever sent to the requester. The union is now eleven templates: ten customer-facing and one internal (`ops_alert`, whose kinds now include `lead_purge_unfinished`). The 2026-09-27 standing conditions bind all eleven.

**The integrations question: a URL the requester types may be shown only defanged.** Mail clients turn plain-text URLs into links. Our sender is trusted by the owner, so a form message reading "verify your account at https://..." would arrive as a phishing link we carried.

The condition, before `LEAD_RECEIVED_APPROVED` flips: in every requester-typed field (name, email shown in the body, extras, message), a URL or a bare domain is defanged:
- `https://` becomes `hxxps://`;
- `http://` becomes `hxxp://`;
- each dot in a domain becomes `[.]`.

The requester's email stays usable as Reply-To, a header, unchanged. A test plants "https://evil.example/login" and "evil.example" in each field and finds neither intact in the body.

**The email's words. Approved, to send only once `LEAD_RECEIVED_APPROVED` flips:**
- Approved: "New quote request from your website"
- Approved: "This came from the quote form on your website."
- Approved: "{business} got this request."
- Approved: "If you reply to this email, your reply goes to the email address they gave."
- The no-email line, re-cut. "That works" is wrong when no address was given at all. Approved: "They did not give an email address we can reply to. Call or text the number above."
- Approved: "See your requests in your account:" This is true only when the owner's account page lists the requests (ll2 condition 5). Until then, the email's last two lines come off.

**`LEAD_RECEIVED_APPROVED` may flip when** the defanging lands, the request list exists, and this pinned text matches, character for character.

### (B) Growth's lead copy

**Approved now, from the text relayed verbatim:**
- **LC-C1, the consent line.** Approved: "By sending this, you let {business} call, text or email you about this request. CustomerReady runs this site for {business} and uses your details for nothing else." `{business}` is `displayName` on record. It sits directly above the button. It carries no box and no marketing consent (LF2).
- **C2, the link to the notice.** Approved: "Privacy notice"
- **LC-I1, the inert line on every preview.** Approved: "This form is not taking requests right now."
- **S2.** Approved: "Your request is on its way to {business}." It replaces ll2's "Your request was sent to {name}.", which is withdrawn. Delivery is asynchronous, with retries, and "on its way" is the true word.

**Growth's three points.**
- **Never quote `responsePromise` on the sent page: agreed.** A recorded response time is about a call or a visit, not a form reply. LF9 is tightened: the sent page states no reply time at all.
- **The `form_version` hash: agreed.** It covers the consent line as rendered, with the business name in it, plus the labels, the button and the notice version. It is a condition of the form's switching commit.
- **The expired token shows not-sent: agreed,** and already met. LL2-H1 widens it to every path that stores nothing.

**Not ruled: no verbatim text has reached this office.** Please relay each one word for word:
- LC-C1b (the alternate);
- LC-I2;
- S1, S3 and L1;
- N1 to N4 (ll2's not-sent lines stand until then);
- K1 to K6, the owner count;
- P0 to P17, the tenant-site privacy notice, P7b included;
- T0 to T6, the customer-terms clause.

This office pins only text it has read. The notice (LF1) and the terms clause are switch-on conditions, so nothing waits on them today. For the notice, LF1's required contents are the checklist the review will hold P0 to P17 to. P7b, on the HMAC'd IP code, is welcome: the throttle key is derived from the IP, used only for the hourly limit, and cannot be reversed. How long its rows persist depends on the throttle sweep owed since 0015, so the notice states that period as the code enforces it, and says this plainly, and not that we keep no IP information at all.

## Ruling 2026-10-01 (sprint ll2): landing v5 build and lead capture build

**Reviewed (all pushed):**
- b914198, the landing v5 copy.
- a2fc053, the lead form schema, the pack forms and the rendered-gate rules.
- ce4a6fd, the lead plumbing:
  - `src/app/_lib/leads/**`;
  - `/_lead`, the serve switch and `csp.ts`;
  - the middleware;
  - migration 0025;
  - the purge cron;
  - the owner and ops counts.

**Run:** files mode, 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The landing page test, the leads suites, `lead.test.ts`, `qa-rendered-lead.test.ts` and the purge cron ran 16 files: 215 passed, 8 skipped. This office also checked every ll1 pin against `landing-copy.ts` by exact string.

### b914198, landing v5: PASS

- **Pins.** All 22 ll1 pins are present, verbatim.
- **Flags.**
  - `LEADS_REACH_OWNER` is derived as `LEAD_CAPTURE_LIVE && PURCHASE_INCLUDES_DOMAIN_FLOW`, and both are false.
  - The P3 and P3b pair follows `PHONE_EVERY_PAGE_CONFIRMED`.
  - W1 to W4 follow `FACT_CONFIRM_STEP_ENABLED`.
  - V5-S1 is a constant that renders nowhere, which is acceptable while the gallery is off.
- **Disclosure.** `DISCLOSURE_GBP` renders in the hero, the strip and under the ladder, and its first sentence renders in Q1. The footer copy is gone, as allowed.
- **Recommended, not required.** Q8 renders V5-Q8 when no inbox renders, and the older approved K3-Q8 long answer when one does. Both are approved and true. V5-Q8 is the fuller answer, and it can render in both states.

### a2fc053, lead form schema and gate: PASS

- **The fields are ADR-0028's.**
  - Name and phone are required.
  - Email and "What do you need?" are optional.
  - Trades carry Town or ZIP, and auto_marine carries Year, make and model.
  - `medical_dental` has none.
  - `professional_b2b` draws a form only for a released practice area. Law, insurance and financial advice draw none, which is LF4 as extended in ll1.
- **The gate.** The rendered gate holds every label to its stem, so no field can become a rating (INV-4). It requires the honeypot with tabindex -1, autocomplete off and aria-hidden. It allows no stored `action`.
- **LF9 text pinned now.** Each line is approved.
  - **Button:** Approved: "Send Request"
  - **Field labels:** Approved: "Name" Approved: "Phone" Approved: "Email (optional)" Approved: "What do you need? (optional)" Approved: "Town or ZIP (optional)" Approved: "Year, make and model (optional)"
  - **The consent line stays pending** until growth drafts it (LF2). `PENDING_CONSENT_LINE` must never render. It is the reason no live form can exist yet.

### ce4a6fd, lead plumbing: PASS as switched off. Not ready to switch on.

**Inert today: confirmed.**
- The middleware sets the surface header to "preview" on every tenant request, replacing any value the client sent. `leadFormState` refuses a preview before it reads any store, so the form and `/_lead` are inert in every tenant state, and `inert-today.test.ts` pins that.
- `/_lead` on the control host is refused.
- 0025 is sound as authored:
  - the tenant foreign key cascades;
  - no IP and no user agent are kept;
  - size CHECKs on every field;
  - `purge_after` is capped at receipt plus 180 days, and a trigger lets it move only earlier;
  - stored values are immutable;
  - RLS is on with no policies, every privilege is revoked, and only the state columns are granted to `service_role`.
- The LF7 fence is in place.
- The owner count renders only under the switch and a published site.
- /ops shows counts only.

**Platform's choices.**
- **An expired token gets "not sent" with the phone: accepted.**
- **The deployment cap counts stored rows over 24 hours: accepted.**
- **A throttled request gets "not sent" (429): accepted.**
- **A bot-trap failure gets "sent" and stores nothing: refused.** See LL2-H1 below.
- **Owner delete and CSV not built yet: accepted for now, as a condition of the switch.**

**The result pages, approved now** (LF9). Each renders only once LF3 delivery exists.
- **Sent:** Approved: "Request sent" Approved: "Your request was sent to {name}."
- **Not sent:** Approved: "Request not sent" Approved: "Your request was not sent." Then Approved: "Please call {name} at {phone}." or, with no phone on record, Approved: "Please try again later."

### Conditions before `LEAD_FORM_ENABLED` may ever be true

1. **LL2-H1, "sent" only when a row is stored.** The time trap refuses anything under 3 seconds. A phone user whose browser fills in name, phone and email can tap the button inside 3 seconds. A password manager can fill a field named "website". Either way a real person would be shown "Your request was sent" while nothing was stored. The business loses the customer, and the customer has been told something false. Every path that stores nothing answers with the not-sent page and the phone on record: honeypot, forged token, too fast, expired, throttled, invalid, or a store failure. Telling a bot "not sent" teaches it nothing it could use.
   - Must: a planted autofill-speed submit, under 3 seconds, gets the not-sent page.
   - Must: "sent" renders only after `insert` returns.
2. **LL2-S1, a code constant gates the switch.** `LEAD_FORM_ENABLED` is an environment value, so anyone with environment access could turn lead capture on without the LF items. `leadFormConfig` returns disabled unless the code constant `LEAD_CAPTURE_LIVE` is true. That makes turning it on a reviewed commit, as `FACT_CONFIRM_STEP_ENABLED` is, and it ties the landing's V5-N1 and the form to one switch. A test pins that the environment value alone enables nothing.
3. **LL2-S2, the surface header stays the middleware's alone.** The commit that adds public serving proves, by test, that no request reaches the site or `/_lead` routes without the middleware setting the surface header. A client-sent `x-northlight-surface: public` on any path, including a direct `/site/*` request, is overwritten or refused.
4. **LF3 delivery:**
   - `lead_received` joins the union, under the ll1 conditions;
   - `after()` sends it to the owner's account address only;
   - 15-minute retries, three times;
   - unnotified requests appear in /ops needs attention.
5. **INV-27 and retention.** The owner can delete one request and download all of them as CSV. The requester-deletion CLI is built and journaled with counts only.
6. **The purge alert (E5 pattern).** A failed run, or a row past `purge_after`, reaches the operator through `ops_alert` with counts only. The alert kind joins the union under INV-8's ops-alert conditions. Today `alert` is null.
7. **The form itself.**
   - It is rendered by the designer, inert and live, in all five themes, with screenshots at 390 and 1280.
   - The inert line, drafted by growth and pinned here, renders on every preview.
   - SG6's sentence renders on samples.
   - C1 and C2 are re-run on the build that adds the form, or rows 4 and 5 come off (KK8-R1).
8. **LF1 to LF2.** The tenant privacy notice and the consent line are drafted by growth and pinned here. The customer-terms clause on how owners use requests is reviewed here before live billing.
9. **LF8.** PV2, PV4 and PV7 on the product privacy page, published before any traffic.
10. **0025 applied** after scratch-pg is green, under Brendan's standing allowance.
11. **Public serving and live billing exist**, without which `LEADS_REACH_OWNER` stays false. The switching commit comes to this office with 1 to 10 met.

## Ruling 2026-10-01 (sprint ll1b): ops email sign-in, Deploy A

**Reviewed:** the uncommitted working tree on aaf42d3, under INV-28 clause 5:
- `src/app/_lib/ops/{password-change,operator-password,operator-email,accounts-db,gate,ops-account-cli}.ts`, `common-passwords.data.ts` and `inv28.test.ts`;
- `src/app/control/ops/enter/{route,named-signin,sign-in-form}.ts`;
- `src/app/control/ops/account/**`;
- `scripts/ops-account.ts`, `supabase/migrations/0024_ops_operator_email.sql` and docs/12 step 2.

**Run:** files mode on 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The ops library and console suites ran 57 files: 640 passed, 16 skipped.

**PASS. Deploy A may merge.** Every condition in the ll1 Part 3 Deploy A list is met in the tree.

**Sign-in (clauses 1, 3 and 4).**
- `/ops/enter` reserves its cap row before it reads the body, for every branch.
- An email sign-in looks up the normalized email. If the email is unknown, disabled, has no `password_changed_at`, or the store is unavailable, it burns one scrypt against the absent-operator hash and returns the same fixed refusal and delay as every other failure.
- The credential enters only as a POST body. The shared key still mints only a read-only session, so it gains no write power.
- Importing `normalizeEmail` into the sign-in path is accepted. The module has no imports, the scan pins that, and sign-out does not gain it.

**The password change, `/ops/account/act` (clause 5 allowlist addition): accepted.** The handler runs in this order:
1. `requireWriteOperator` first, so a read-only or missing session gets the 404;
2. a urlencoded body only, capped at 4 KB;
3. a same-origin check and the session CSRF token;
4. the new-password rules, which compare no secret;
5. a cap row reserved through `admitSignIn` before the current password is compared, with a failure answered after the fixed delay.

It then writes only the operator's `secret_scrypt` and `password_changed_at`, revokes that operator's other sessions, and writes one `ops_audit` row, `operator.password_changed`, which records no value. It does nothing else.

`admitSignIn` now has exactly two callers, the sign-in route and this handler, and the scan pins them. That matches ADR-0029 decision 6: the change counts against the same cap, and it opens no second counter. GET answers the 404.

`revoke_failed` is reported truthfully: the password changed, and the other sessions did not end. The page names the CLI step that ends them. That is accepted.

**The /start request to a preview, `/ops/intake/act` (clause 5 allowlist addition, issue #56): PENDING this office's review.** Added to the scan's named write routes and form targets on 2026-10-23. The handler runs `requireWriteOperator` first, then a same-origin check and the session CSRF token, before it reads a field. Three actions, each with one `ops_audit` row that names the slug and the request id and never a link, token, address or fact value:
- `create_prospect` copies the request's typed facts into a preview tenant (`tenants.preview_facts`), unconfirmed, with an empty proof feed. The confirm step stays in front of `business_facts` (ADR-0003, INV-9). A second click on the same business makes nothing new.
- `preview_link` mints the share link with `npm run preview:link`'s recipe and answers it once, in a `no-store`, `no-referrer` page. It is never put in a URL, a log line or the audit row.
- `send_preview_email` sends that link to the address on the matching /start request, from the support inbox, only on the operator's click, through a new `preview_link` transactional template. It refuses while `PREVIEW_LINK_EMAIL_APPROVED` is false. This office rules the draft words (`src/app/_lib/ops/preview-link-email.ts`) and whether a preview the requester asked for is transactional (F1) before Brendan turns it on.

**Operator Check again and Remove on a tenant's own domain, `/ops/domains/act` (clause 5 allowlist addition, issue #100, amendment 2026-10-28): Ruled 2026-10-28, CustomerReady Product.** Added to the scan's named write routes and form targets on 2026-10-28. The handler runs `requireWriteOperator` first, then a same-origin check and the session CSRF token, before it reads a field. Two actions, each acting only on the stored row's domain, never one from the form:
- `check` runs the owner path's Vercel verify and cert read (`recheckTenantDomain`) under the owner's limit of 30 an hour per tenant, shared with the owner. It writes the row's status, records, `ssl_status` and `verified_at`, as the owner's check does.
- `remove` requires the stored domain typed on `/ops/domains/confirm`. Vercel detaches first; the row goes only after it lets go (`removeTenantDomain`, `operator_remove`). No email is sent.

Each write that reaches Vercel appends one `tenant_domain_events` row (actor `operator:<id>`) and one `ops_audit` row, `domain.check` or `domain.remove`, naming the slug, the domain and the result; it carries no token, address or record value. A refusal before Vercel writes neither. The read-only refusal is mutation-proven in `src/app/control/ops/domains/act/route.test.ts`. It touches no Google Business Profile, review, email, SMS or third-party cache, and no `action_log` row is owed: removing a domain the customer connected is not an action on their behalf at a third party under INV-1, the same reading as the owner's own remove. This office rules that reading.

**The fact edit, `/ops/facts/act` (clause 5 allowlist addition, issue #99, ADR-0039): PENDING this office's review.** Added to the scan's named write routes and form targets on 2026-10-28. The handler runs `requireWriteOperator` first, then a same-origin check and the session CSRF token, before it reads a field; a read-only session gets the 404 and writes nothing (mutation-proven in `facts/act/route.test.ts`). Two actions, each with one `ops_audit` row that names the slug, the field names and the row ids and never a fact value or a note:
- `edit` (`facts.edit`) changes fact fields on the tenant record behind the typed-slug confirm, after one `fact_edits` row (0040) is written with the field names, the stage, a source from a closed list and the facts digest before and after. The row goes first, so no edit lands without it. The INV-9 rules for it are under INV-9 below.
- `resolve_correction` (`facts.resolve_correction`) closes an owner's report in the browser with the CLI's two outcomes, the operator's own name, and the named source on a report naming the practice area (ruling kk27 item 2). It confirms nothing for the owner. `npm run facts:corrections` stays as the fallback.
`/ops/change-requests/act` gains one optional field, `editId`: Mark done may record the fact edit that closed the request, only an edit of the same tenant that names that request, set once (0040's trigger). Its audit row adds the edit id.

**Password rules (ADR-0029 decision 2): met in the route and in all three CLI verbs.**
- Length is 15 to 128, after NFC and trim.
- There are no composition rules and no expiry.
- The bundled 16,044-entry list carries the SecLists MIT notice, and no network call is made.
- A password containing the email's local part (three characters or more) or "customerready" is refused.

`create` requires `--email`. `set-email` and `rotate` revoke the operator's sessions. Passwords are read only at the no-echo prompt.

**0024: approved to apply** after scratch-pg is green. It has a precondition block and adds two nullable columns, a partial unique index and one guard trigger. The trigger enforces three things:
- an email is never set back to null;
- an email is normalized;
- an email needs `password_changed_at`.

It is additive. The reverse is the ADR's: drop it after reverting Deploy A's code.

**Before Deploy A is used live, as already ruled:**
- the integrations-engineer's postgres `OpsEmailAccounts` adapter lands with its contract (`accounts-email.test.ts`). Until then postgres mode fails closed as `unavailable`, which is correct;
- 0024 is applied;
- docs/12 step 2 is followed by Brendan in his own terminal.

The queen tells Brendan both are true before he runs step 2, as docs/12 says.

**Deploy B** carries the OE1 to OE6 amendment text approved in ll1, and the files-mode console conditions. It comes here as its own review.

## Ruling 2026-10-01 (sprint ll1): landing v5, lead capture, ops sign-in

**What was reviewed:**
- `docs/copy-funnel-spec.md` section 14 (growth);
- `docs/design/landing-system.md` sections 3.5, 3.7, 3.8, 6 and 7 (designer);
- ADR-0028 and ADR-0029 (accepted);
- the ll1 journal entries;
- `landing.tsx`, `landing-copy.ts`, `site-chrome.tsx`, `tier-ladder.tsx` and `DISCLOSURE_GBP` in `src/lib/render/html.ts`, all at HEAD d8cd3f5.

**Read against:**
- the kk3, kk4 and kk5 landing rulings (K3-*, FX1 to FX3, W1 to W3, Q1);
- PS1 to PS11, PV1 to PV10;
- INV-4, INV-5, INV-7, INV-8, INV-9, INV-10, INV-12, INV-25, INV-27, INV-28, INV-30;
- hard rules 10 and 11.

No new primary source was read, except where named.

**Verdict:**
- **Part 1, landing v5: PASS with re-cuts.** The pins below are the only v5 text approved. The removals in 14.16 are all accepted.
- **Part 2, ADR-0028: PASS on LF1 to LF10 as conditions of the build.** None of them blocks building it switched off.
- **Part 3, ADR-0029: PASS.** The INV-28 amendment text below is approved for Deploy B, and lands with it.

---

### Part 1. Landing v5 (section 14)

**Pins.** Each line marked `Approved:` is approved verbatim and becomes one constant, imported and never retyped. `page.test.ts` finds it here. A section 14 line not quoted here is not approved. Every flag named is the 14.0 flag. `LEADS_REACH_OWNER` stays derived, never set by hand.

**14.3, hero.**
- **Headline A (K3-H2):** stays.
- **V5-H1, headline B: approved, rendering only under `LEADS_REACH_OWNER`.** Approved: "We build and host your website. Quote requests from it go to your email." It describes a mechanism and promises no volume. Growth's founder-note coupling is a condition of the commit that ships it: `founderNoteSentences` imports the K3-H2 string itself.
- **V5-H2: refused.** "You answer the phone" tells a buyer the phone will ring. That is the call promise K3-N1 refuses, and growth is right to drop it.

**14.4, what your site does on a customer's phone.**
- **V5-P1, the heading.** Approved: "What your site does on a customer's phone"
- **V5-P1b: not needed.** "Built for" reads as a purpose claim.
- **V5-P2, the lead.** Approved: "Here is what a customer finds when they open your site on a phone." It sits on the same page as `STEP_AFTER.stays` ("Today, your site stays at the private link."), so no reader is told that customers can find the site today.
- **Row 1:** moved as approved.
- **V5-P3 and P3b, re-cut.** The bar releases at the end of the content, above the footer, so "stays at the bottom of the screen" overstates it. Approved, under `PHONE_EVERY_PAGE_CONFIRMED`: "When they scroll, a Call button follows them down the page." Fallback, now: Approved: "If you have a phone number, a Call button follows them down the page when they scroll."
- **V5-P4.** Approved: "If your number takes texts, a Text button sits beside it." It rests on `acceptsTexts === true`, an owner-confirmed fact (KK6-M1). A text button sends nothing from us (INV-7 not engaged).
- **V5-P5, re-cut.** The figure is a range of medians across five builds. With "for each design" gone, the caption has to say why it is a range without naming designs. It also says the site measured is ours, not the buyer's. Approved: "Phone speed score out of 100 across our test sites, the middle of three runs each." C1 is unchanged, and so is KK8-R1: the commit that ships ADR-0028's render change re-runs C1 and C2, or turns rows 4 and 5 off.
- **Rows 5 and 6:** moved as approved.
- **V5-P6, re-cut and moved to `LEADS_REACH_OWNER`.** The form is inert on a private site (ADR-0028 decision 2), so under `LEAD_CAPTURE_LIVE` alone a customer cannot use it. Approved: "A short quote form on your site asks for their name and number, and what they need." The required fields must stay name and phone, and the request field must stay offered. If ADR-0028's fields change, this line is re-cut. Email and the pack's extra field are optional, and leaving them out of the sentence is not misleading.
- **V5-P7, re-cut.** "Each" is absolute, and a request whose email fails after three retries is not delivered by email. Approved, under `LEADS_REACH_OWNER`: "Requests go to your email."
- **V5-P8, re-cut.** The count is on the account page. "You see" says he looks. Approved, under `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER`: "Your account shows how many requests came in each week."
- **V5-P9.** Approved, same condition: "It counts form requests, not phone calls." It is withdrawn in the commit that counts calls.
- **The count's definition is a condition of P8, P9 and V5-Q2.** It counts stored requests minus those the owner marked as not a request. Every stored request is one that was emailed or queued to email, and a bot-trap failure is never stored. It shows weeks with zero. A test pins each of these.

**14.5, sample sites.**
- **V5-S1.** Approved: "Every business below is made up. The words were written for this gallery. Each site passed the same checks a site must pass before its owner sees it. Tap one to look around." K3-S1's couplings carry over, renumbered: sentence two stays while any sample's words came from outside the production channel, and sentence three holds while no check is skipped for `sample: true`. It renders under `SAMPLES_GALLERY_APPROVED`, whose other conditions stand (KK23-PB1b, the tallypine re-record).

**14.6, how it works.**
- **V5-W1.** Approved: "You check the facts."
- **V5-W2.** Approved: "Before you pay, you check each fact your site is built from."
- **V5-W3.** Amended 2026-12-06 (issue #476, finding 2). Approved: "If one is wrong, pick it and send us a note."
- **V5-W4.** Amended 2026-12-06 (issue #476, finding 2): it no longer repeats the account's held line word for word. Approved: "You can't buy a plan while that report is open." Pin it as its own constant. Do not slice it from `FACTS_HELD_LINE`, so that a change to the account line cannot reach the landing.
- W1 to W4 render while `FACT_CONFIRM_STEP_ENABLED` is true and come off in any commit that turns it off. A pack-held tenant never reaches this step, and also never reaches a plan, so nothing on the page is false for them.
- **V5-W5.** Approved, under `LEADS_REACH_OWNER`: "It goes live, and requests come to you."
- **V5-W6: not approved now.** "After you pay, your site goes public on your own domain." depends on who registers the domain and when the site goes public (ADR-0013, INV-26). It comes back with the domain-flow commit, together with the withdrawal of `STEP_AFTER.stays`, `LADDER_LINE.ship` and `RANKINGS_NOTHING_MOVES`.

**14.7 and 14.10, inventory.**
- **V5-D1, re-cut and moved to `LEADS_REACH_OWNER`.** On a private site the form takes nothing, so as an inventory line under `LEAD_CAPTURE_LIVE` alone it says something the buyer does not get on the day he pays (PS1). Approved: "A quote form on your site sends requests to your email."
- The same constant joins Foundation's ship line in `TIER_SUMMARIES`, under the same condition, ruled with the commit that ships it.

**14.8.**
- **V5-B1.** Approved: "Each kind of business has its own must-haves." `WHO_LEAD` is removed, as growth recommends.

**14.11.**
- **V5-N1, re-cut.** Mail to the owner passes through our named processors (Google Workspace, Supabase, Vercel), so "send them to anyone else" is literally false. Approved, under `LEAD_CAPTURE_LIVE`: "We will not sell your quote requests or share them with another business."
- It ships only with LF7's structural fence and its proof (Part 2).

**14.12 and 14.13.**
- **V5-A1 and V5-Q11: not approved.** Growth does not recommend them, and they repeat P7 and N1.
- **V5-Q2, re-cut to match P8.** Approved, under `LEAD_COUNT_LIVE` and `LEADS_REACH_OWNER`: "Your account shows how many quote requests your site gets each week. You can judge it by that." K3-Q2's answer stays word for word above it, and "We have no customer results to show you yet." stays until a result exists and comes here.
- **K3-Q8, growth's question: yes, the report form meets the condition.** K3-Q8's long answer waited on an address someone reads, so that "tell us if a fact is wrong" had a real channel. The confirm step's report form is that channel, and it is a stronger one:
  - the report is stored (`fact_corrections`);
  - /ops shows every open report with how long it has held checkout (e1f8aea);
  - nothing proceeds to payment on a reported fact until an operator resolves it.
- **V5-Q8: approved, replacing `FAQ_TIME.withoutAddress`.** Approved: "You look at your site and check its facts before you pay. After that, we host it, and you don't have to touch it. We haven't timed the first part with a real owner yet, so we won't give you a number."
- **Q8's coupling.** "You don't have to touch it" is withdrawn in the same commit as anything that makes a recurring owner act necessary to keep the site up. A failed card is not one of those, because it is billing, not the site. Growth's limits stand: it never becomes "we keep it up to date".

**The disclosure placements: only where a price is stated.** `DISCLOSURE_GBP` exists for INV-5, which ties the statement that a Google Business Profile is free to the fee. So it renders wherever a price is stated:
- the hero, after K3-H4;
- the proof strip, which prints `$149/mo`;
- under the ladder.

Q1 keeps its first sentence. The footer has no price, so the disclosure is not required there and may be removed. K3-G1 stays in the footer. Three placements, all with a price, are the requirement. Fewer than that is refused.

**The signal motif and the one-phone wireframe: non-representational, under these conditions.**
- **The motif.** Concentric rings from the logo's dot, CSS only, `aria-hidden` and static, is a brand mark, not a product shot and not a result. It never appears with:
  - a number;
  - a caller, a name, a notification, a toast, a call log, an answer or decline control, or a badge;
  - any motion.

  Any one of those makes it read as calls arriving, which is an outcome claim against K3-N1.
- **The wireframe.** kk5's reasoning holds. It has no word, name, number, logo, image file or review shape, so W1 to W3 apply and FX2 does not. Drawing the scrolled state with a call pill whose only content is the signal dot is accepted. A phone glyph inside the pill is acceptable too. A word ("Call") or a number on the screen makes it a product shot, and FX2 applies in full.
- **The call shape outside the illustration: refused** as a live control. There is no CustomerReady number (Brendan, ll1), and a `tel:` on our own page is a copy and positioning decision K3-N6 couples to. It returns only with a published inbound number and approved words.

**Removals (14.16): accepted.**
- kk5 S1 becomes "no non-empty `content:` value in the landing and chrome sheets", pinned as the designer built it.
- `STEP_AFTER.stays` stays until the domain-flow commit, as 14.16 says.

---

### Part 2. ADR-0028, lead capture: LF1 to LF10

Building switched off is approved. Each LF item below is a condition before `LEAD_FORM_ENABLED` is true on any deployment that can serve a real tenant. `LEAD_CAPTURE_LIVE` (14.0) is true only when all ten are met.

**LF1, the tenant-site privacy notice.**
- **Who must post one.** The tenant site collects personal information from consumers, so the business, as the site's operator, needs a conspicuously posted notice. CalOPPA, Cal. Bus. and Prof. Code 22575, reaches any commercial site that collects from California residents. It is already this office's bar for our own page (PV6).
- **How it is written.** It is a fixed template: growth drafts, this office pins it character for character, and it renders from the record (name, contact) with no model involved.
- **Where it appears.** It is linked from the consent line and from the footer of every page that carries a live form, and served noindex at a fixed path on the tenant host.
- **It states:**
  - that the business collects the request, and that CustomerReady runs the site for the business;
  - the fields;
  - that no IP address is kept by the form, and that the host's logs keep IP addresses for their own period;
  - the purpose: so the business can reply about this request;
  - who receives it: the business by email, and the named processors;
  - that it is never sold or shared with another business;
  - retention: 180 days, or 30 days after the business's plan ends, whichever is first;
  - how to ask for deletion, at the business or at the PV1 address, and that an email already delivered to the business cannot be recalled by us;
  - the Do Not Track statement (PV6);
  - the effective date;
  - a line asking people not to include health, financial-account or similar sensitive details.
- **What the notice cannot promise, and the condition that covers it.** We cannot bind what the business does with a request. The notice promises only what we do. The customer terms (TM list) gain a clause, reviewed here before live billing: the owner uses requests only to reply about that request, and does not make marketing calls or texts to a requester without that person's separate consent.

**LF2, the consent line.**
- Growth drafts it and this office pins it. Its SHA is `form_version`.
- **It states:**
  - that the details go to the business by name, so the business can call, text or email about this request;
  - that CustomerReady runs the site and uses the details for nothing else;
  - that it links the notice.
- **Placement.** Directly above the button. Consent is given by submitting, and no box is needed.
- **It must not:** carry a pre-ticked box, any marketing consent, any "agree to receive offers", or any statement that the business will reply within a time unless `responsePromise` holds it verbatim (LF9).
- **The legal footing.** The requester gives the number for a reply about their own request. That covers the business's informational reply. It does not cover marketing, which the TM clause in LF1 governs. Nothing here relies on the vacated FCC one-to-one rule.

**LF3, `lead_received` joins the INV-8 union. It is transactional.**
- **Recipient.** It goes to the account address of the tenant's owner and to no other address.
- **Reply-To.** It is the requester's own email when given and one plain address, else the support inbox, support@customerready.app, pinned in code (issue #83, PR #204). It is never used to send.
- **Format.** Plain text. The fields are as entered, escaped. A fixed first line reads, in effect, "This came from the quote form on your website".
- **Links.** One tokenless account link, and no `/u/`, `?k=` or tokened link (the B2 rule).
- **Never** a copy to the requester, a BCC, or any send through `providers/outbound`.
- **Separation.** The separation scan and the closed union test are updated in the same commit. The union count in INV-8's amendments is restated there.

**LF4, medical_dental: off, agreed.**
- `leadForm: null` stays until an INV-12 ruling on whether a stored request is PHI, and on the BAA chain.
- A test pins that no medical_dental page renders a form in any state.
- `professional_b2b` law, insurance and financial advice are already held from sale (PB1). Before their release, this office rules on intake forms for those areas too, because a legal intake can carry confidential matter.

**LF5, inert on previews, samples and every state that is not live and paid: agreed, by test.**
- `/_lead` 404s before reading the body for a preview, a sample, a claimed but unpaid tenant, `past_due`, `canceled`, a test-mode subscription, and an unpublished tenant.
- The inert form's fixed line is pinned here: growth drafts it.
- SG6's sample sentence applies.

**LF6, `form-action 'self'` on live responses only: agreed, by test.**
- Every other tenant response keeps `form-action 'none'`.
- The live form posts only to its own origin, so C2's "0 off-host" row can stay true.

**LF7, the fence: agreed, and widened to carry V5-N1.** A compiler scan, like KK22-T1, pins the modules allowed to read `Db.siteLeads` and `site_leads`. Any use under these paths fails the build:
- `src/lib/providers/outbound`;
- `src/lib/pipeline`, `src/lib/prompts` and `src/lib/render`;
- any prospect, interest or suppression module.

A test proves that a request is written only to `site_leads` and sent only to the owner's address. The planted-import proof is required.

**LF8, the product privacy page covers requesters.**
- **PV2** gains "people who send a quote request through a site we run for a business", with the fields.
- **PV4** names the same processors.
- **PV7** gains the 180-day and 30-day rule.
- The page publishes before the first live form, and before any traffic, as already ruled.

**LF9, nothing outside the record on the form, the sent page or the not-sent page: agreed.**
- All three are fixed templates, pinned here.
- The sent page names the business and says the request was sent to it. It states no reply time unless `responsePromise` holds one, quoted verbatim.
- The not-sent page shows the phone on record.
- The gate checks the form against its pack (fields, labels, consent line, honeypot, no stored `action`).
- The pack's button label passes the offer scan (no "free" unless `freeOffers` holds it).

**LF10, the landing.** The v5 pins in Part 1 are the landing's lines. ADR-0028 decision 8's draft line, "Your site has a short request form. Requests come to your email and your account.", is not pinned and is not needed. The landing never says more requests, a rate, a number, or that we answer requests.

**Retention and the owner's view: approved as decided.**
- Deletion at 180 days, or 30 days after the subscription ends, whichever is first, by the daily cron behind `CRON_SECRET`.
- The `purge_after` trigger can only move the date earlier.
- The owner can delete one request or download them all as CSV (INV-27).
- A requester's deletion goes through the CLI, journaled with counts only.
- **E5's pattern applies to the cron.** A failed run, or a row past `purge_after`, reaches the operator through `ops_alert` with counts only.
- **What the owner may be told:** the count as defined in Part 1, and the requests themselves. No benchmark, trend, value, comparison or "your site is converting", until a measured run comes here.

**One-way door, agreed.** The first stored real request starts the retention and deletion duty. The commit that sets `LEAD_FORM_ENABLED` true on a real deployment comes here, with LF1 to LF10 met.

---

### Part 3. ADR-0029, ops sign-in by email and password

**Deploy A, as decided, is within INV-28 as it stands.** Its code (0024, `/ops/enter`, `/ops/account/act`, the CLI verbs) is reviewed here under clause 5 when it is committed. This ruling does not pass the uncommitted tree. The conditions for that review:
- **`/ops/account/act`.** It checks the session first, then the origin and the session token. It reserves a cap row before comparing. It verifies the current password. It writes only the operator's `secret_scrypt` and `password_changed_at`, revokes that operator's other sessions, and writes one `ops_audit` row `operator.password_changed` with no value. It does nothing else. The clause 5 scan bites on a planted second write.
- **An unknown or disabled email** reserves its cap row and burns the scrypt like any refusal.
- **The postgres adapter** for `OpsEmailAccounts` lands before Deploy A is used live. Until then, postgres mode fails closed, as built.

**OE1 to OE6: the INV-28 amendment for Deploy B, approved as text. It lands in docs/03 in the Deploy B commit, not before.**
- **OE1, clauses 2 to 4 restated without `OPS_TOKEN`.**
  - **Clause 2.** The session cookie carries a pointer to an `ops_sessions` row, an expiry and an HMAC signature under `OPS_SESSION_SIGNING_SECRET`, which is generated, never chosen, and at least 32 random bytes. It carries no password or derivative of one. It is httpOnly, Secure on https, SameSite lax and path `/ops`, and lasts 12 hours at most. Every request checks that the row is live: not revoked, not expired, operator not disabled. Revocation works per session (sign-out), per operator (password change, disable, rotate) and for all sessions (rotating the signing secret). Because the key is not derived from a password, a stolen cookie is no oracle for one. That replaces the scrypt-derived key, and nothing else in clause 2 is traded away.
  - **Clause 3.** "An unset credential or one under the 24 character floor" becomes "an unset signing secret, or one under 32 bytes". Every ops surface then 404s and sign-in refuses identically.
  - **Clause 4.** The cap counts every password comparison: sign-in, password change and, later, join. That includes an unknown email, for which a row is reserved and the scrypt burned. The floor is 15 characters, with the bundled common-password list and the local-part and "customerready" refusals of ADR-0029 decision 2. Recovery from the cap is unchanged.
- **OE2, the load-bearing rule becomes "No shared credential exists."** The scan gains "no module reads `OPS_TOKEN`". Brendan removes `OPS_TOKEN` from every environment and records that in the journal, without the value.
- **OE3, the clause 5 allowlist.** It gains the password change, under the conditions above, and later `/ops/join`, which comes here before it is built. The scan bites on a planted handler.
- **OE4, clause 1 widened.** No ops credential, session value, reset code or invite code appears in any URL, including links in email. A code is typed into a form only.
- **OE5, PV5.** The staff cookie row reads as one row-backed operator session. The stateless read-only cookie is removed from the page in the Deploy B commit.
- **OE6, C1** (rotate `OPS_TOKEN`) closes by removal once OE2's journal line exists.

**Files mode (decision 5): accepted, with conditions.**
- The files-backed `OpsAccounts` loads only under `DATA_BACKEND=files` with `VERCEL` unset, and refuses otherwise.
- It stores only scrypt hashes under `data/ops/`, which is gitignored.
- Its seed command uses an email on a reserved domain (`@example.invalid`), and the live CLI refuses that domain, so no files-mode password can ever match a live operator.
- The seeded password is printed only to the local terminal that ran the seed.

**Recommended, not required:** TOTP before a second operator is added. The console reaches every customer's sign-in links (INV-28, why this office owns a login screen).

## Ruling 2026-10-01 (sprint kk31): practice-area release

**What was reviewed.**
- The uncommitted flip on 09067e3: `fact-confirm-copy.ts` and its test, `fact-confirm.ts`, `billing/sale-hold.ts`, `attestations.ts` and its test, `facts-digest-routing.test.ts`, the provider's `types.ts`, `fact-confirm-contract.ts` and its fake test, and the new `practice-area-release.test.ts`.
- Pushed 09067e3 (KK29-T1b).
- The screenshots in the scratchpad `kk31-release/`.

**How it was run.** Files mode, 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- Suites: account, accounts, billing, `_lib/sites`, `providers/db` and industry. 82 files, 1042 passed, 163 skipped.
- This office reran its kk29 probe against 09067e3.

**PASS. The release may merge.**

**KK29-T1b is met.**
- These block on an unlicensed record: "Tally Books is your CPA." and "Your CPA, Tally Books."
- These pass, as before: "We work alongside your CPA.", "We hand your CPA a clean packet." and "Their CPA files it."

**Each kk29 condition is met.**
1. `practiceArea` is in `CONFIRMABLE_FACT_KEYS` and `FACT_CONFIRM_FIELDS`. The app and provider lists equal 0022's CHECK lists both ways, and a pin holds that.
2. The label "Type of business" and the six values are the kk27 text, character for character, and pinned. The step shows the value label, never the stored enum. The 390 screenshot reads "Type of business" over "Bookkeeping", with no explanatory line.
3. The verified-source contract cases run green on fake and on scratch Postgres, with nothing skipped.
4. The release pin moves with the confirmable membership.

**The release test covers the routing as ruled.**
- Accounting, bookkeeping and consulting are released. They reach billing only after the owner confirms the area.
- Law, insurance, financial advice and an absent area stay `pack_held`. They show the PB1a line and refuse.
- An unlicensed "Tally Books CPA" record is refused at the confirm step (KK28-N1).
- With the flag false, seven of the nine cases are red. That is the proof the flag is what releases the sale.

**Accepted.**
- **Earlier confirmations do not count for the new field.** A confirmation recorded before this lacks a `practiceArea` row, so a tenant with an area must confirm again. That is the right failure: nothing is sold on an unconfirmed area. No live tenant has an area today.

**Recommended, not required.**
- **Show the area in /ops.** Show the area, and the `ops_audit` source row behind it, on the /ops prospect view, so an operator sees why a professional tenant is held or released.
- **Areas outside professional_b2b.** The sale hold reads the area only for `professional_b2b`. An area set on any other pack is shown on that tenant's step and does nothing. `import-prospect` should warn when it sets an area on a record whose served pack is not `professional_b2b`.

**Standing.**
- Law, insurance and financial advice stay held under PB1 until counsel confirms the MRPC item and this office registers the insurer and SEC 206(4)-1 rules.
- KK23-PB1b is met for bookkeeping by this release. Tallypine's re-record still precedes the gallery flip.
- Every released sale still needs `BILLING_LIVE_ENABLED` and its L10 list, KK26-L1 included.

## Ruling 2026-10-01 (sprint kk29): N1 and the source record

**Reviewed.** Pushed fc0a6dd and 9c890b0, under rule 6, together with migration 0023 and the queen's journal entry for applying 0022 and 0023 live.

**Run.** Files mode on 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The industry, pipeline, `_lib/sites`, `_lib/accounts` and `providers/db` suites: 86 files, 1781 passed, 161 skipped. This office probed the name predicate and the adviser exemption with its own cases.

**Verdict: PASS, with one condition before the release flip.**

**KK28-N1: met.**
- The record-level blocker `INV-9 licensed-title-in-name` fires on "Smith CPA", "Smith & Co., CPAs" and "Smith C.P.A. PLLC" when the record holds no licence, and clears once a CPA licence is on record. "Smith Accounting" is never read as a title.
- `import-prospect` refuses before writing anything, and it names the title, not the business.
- The confirm step returns unavailable with `licensed_title_in_name`, which shows the approved unavailable line.

**0023: met.** It carries the closed six-source CHECK, `source_for_area` and `source_with_resolution`. The guard allows the source only in the update that resolves the row, and never after resolution. The insert trigger refuses a source at insert. The hand reverse refuses while any row has one.
- The provider refuses a source on a report that does not name the area, as `invalid_request`, before it writes.
- `facts:corrections` records the source.
- 0022 and 0023 were applied live in order, after scratch-pg came back green, under Brendan's standing allowance. The provider code that selects the column was pushed after, which is the order 0023 requires. The live checks are recorded with counts and no rows.

**The import source record: met.** For a released area, `import-prospect` requires `--verified-source` from the closed list and `--operator` naming a live, not disabled, ops operator. It writes the `prospect.practice_area` `ops_audit` row, with field, value and source, before it writes the record, and it fails closed when the operator lookup or the audit write fails.

The operator name is the operator's own statement. That is consistent with every other CLI act under INV-28 clause 5, and it is accepted. Only the source's name is stored.

**The adviser exemption: met as written, but the wording had a gap.** "We work alongside your CPA.", "We hand your CPA a clean packet." and "Their CPA files it." pass. "We are your CPA.", "We're your CPA team.", "As your CPA, we file on time.", "Think of us as your CPA." and "I am your CPA." block.

Two forms the kk28 wording did not reach still pass on an unlicensed record: "Tally Books is your CPA." and "Your CPA, Tally Books." Both claim the title for the business.

**KK29-T1b, before the release flip.** The exemption no longer applies in two cases:
- a copula sits directly before "your" or "their": is, are, am, be, being, 're or 'm;
- the business's name word (displayName after a leading article) appears in the same sentence.

**Must block** (unlicensed): "Tally Books is your CPA.", "Your CPA, Tally Books." and "Our team is your CPA."

**Must pass:** "We work alongside your CPA." and "We hand your CPA a clean packet."

**Accepted false blocker:** "Tally Books works with your CPA."

### What remains before `PRACTICE_AREA_RELEASE_ENABLED` may flip

1. **KK29-T1b.**
2. **`practiceArea` confirmable.** It joins `CONFIRMABLE_FACT_KEYS` with the label "Type of business" and the values "Law", "Accounting", "Bookkeeping", "Insurance", "Financial advice" and "Consulting". It is added to the db provider's field list (`FACT_CONFIRM_FIELDS`). A pin holds the keys equal to 0022's CHECK lists both ways. The release pin moves with it.
3. **The skipped contract cases run green.** The verified-source recording cases that skip until the flip run in the flip commit, on fake and on scratch Postgres.
4. **The flip commit comes to this office.**

Already met: T1, N1, 0022 and 0023 live, the item 2 source rule at both write points, ADR-0027 and the digest exclusion. Law, insurance and financial advice stay held under PB1.

## Ruling 2026-10-01 (sprint kk28): T1 and the practice area source

**Reviewed.** Commits dd47348 (KK27-T1), 543e94b (the routing-only render pin) and eb3edc3 (the item 2 source rule), all pushed. Run in files mode on 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. This office probed the `licensed_title` row with 20 sentences against three records: no licence, a CPA licence, and an Enrolled Agent certification.

### (1) KK27-T1: PASS

Against the record with no licence, these all block:
- "We are CPAs.", "Our CPA reviews every return.", "Tally Books, CPA" and "A C.P.A. firm."
- "CPA-reviewed books." and "cpa firm in Livonia"
- "Certified public accountants in Wayne County."
- chartered, public, registered and certified accountants
- "Enrolled agents on staff." and "IRS enrolled agent."

With a CPA licence on record, the CPA forms pass, and the other titles still block. With an Enrolled Agent certification, enrolled agent passes and CPA blocks. "Your accountant in Livonia." passes.

The accepted false blockers are accepted: "Do I need a CPA?" and "Looking for a CPA?". The same goes for "Not a CPA firm.", where an article sits between the negation and the title.

**Recommended before the release flag flips, not required.**
- "We work alongside your CPA." and "We hand your CPA a clean packet." block. That is lawful copy, because the title names the client's adviser, not the business (MCL 339.723 bars use "to indicate that the person using them is a certified public accountant"). A bookkeeper's site will say it often. The fix: a title directly after "your" or "their" is exempt, unless "we are", "we're", "I am", "I'm" or "as" sits directly before that word.
  - Must pass: those two sentences.
  - Must block: "We are your CPA." and "As your CPA, we file on time."
- "EA" alone is ambiguous, so it is left [I].

### (2) The name gap: refuse. Do not accept it as the owner's own.

A rank word in a recorded name is puffery the owner chose (kk21 N1). A licensed title in a name is different: it is the statute's own case. MCL 339.723 bars an unlicensed firm from those designations "in connection with the firm name". A site we build and sell that draws "Smith CPA" in its header publishes that use, under the owner's name and ours.

**KK28-N1, the rule.** When `displayName` or `legalName` contains a licensed title and no `licenses` or `certifications` entry names the same title, all three of these refuse:
- `import-prospect`, which names the title and asks for the licence from the LARA lookup;
- generation, as a record-level blocker `INV-9 licensed-title-in-name`, so a record already stored cannot render;
- the confirm step, which renders the unavailable state.

A licensed firm adds its licence to the record and passes.

**Tests.**
- Must refuse: "Smith CPA" with no licence, at import and at the gate.
- Must pass: "Smith CPA" with a Michigan CPA licence on record.

### (3) Migration 0023 and recording the source

**0023, approved as proposed.** `fact_corrections.verified_source text`, under these conditions:
- a closed CHECK list holding exactly the six item 2 sources;
- the column is set only in the same update that resolves the row, which the guard trigger enforces;
- null for every report that is not about `practiceArea`;
- the hand reverse refuses while any row has a value;
- additive, with a precondition block, in one transaction, with scratch-pg green before it is applied.

The db provider's `resolve` gains `verifiedSource`, with fake parity. `facts:corrections` keeps refusing to resolve a `practiceArea` report until 0023 is live, which is the right failure.

**Imports record the source too, in `ops_audit`.** Item 2's rule is proof. A source that is printed and not stored proves nothing later.
- When `import-prospect` sets a released area, it writes one append-only `ops_audit` row naming the operator, the action, the slug, the field `practiceArea`, the value and the source from the same closed list.
- The CLI refuses unless a named operator is given (the ops-account handle) and the row is written. It fails closed when the audit write fails.
- Nothing from the source page is stored, only its name.
- `fact_corrections` stays report-only.

### (4) What remains before `PRACTICE_AREA_RELEASE_ENABLED` may flip

**Done:**
- KK27-T1, by dd47348.
- The item 2 rule in docs/11, both help texts and the import refusal, by eb3edc3.
- The routing-only render pin, by 543e94b.
- ADR-0027, which exists and is linked from the journal.
- The digest exclusion in `inputs.ts`, with `facts-digest-routing.test.ts`.

**Remaining:**
1. **KK28-N1**, the licensed title in a name: import, gate and confirm step.
2. **0023 applied live**, and the provider's `resolve` with `verifiedSource`.
3. **The import source** in `ops_audit` with a named operator, failing closed.
4. **`practiceArea` in `CONFIRMABLE_FACT_KEYS`**, with the label "Type of business" and the six approved values, as the release pin already requires.
5. **The flip commit** comes to this office.

Law, insurance and financial advice stay held under PB1.

## Ruling 2026-10-01 (sprint kk27): practice area

**What was reviewed.** The uncommitted working tree on e1f8aea:
- `src/lib/schemas/site.ts` (`practiceArea`, `PRACTICE_AREAS`, `PRACTICE_AREAS_HELD_FROM_SALE`, `ROUTING_ONLY_FACT_KEYS`, `withoutRoutingFacts`);
- `offers.ts`, `qa.ts` and `prompts/site.ts`;
- `billing/sale-hold.ts` and its test;
- `supabase/migrations/0022_practice_area_fact.sql`;
- docs/07.

**How it was run.** Files mode on 2026-10-01, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. This office also probed the gate against a record with `practiceArea: "accounting"` and no licence.

**Source read today.** MCL 339.723, on the Michigan Legislature site.
- It bars any person who is not a licensee from using "certified public accountant", "CPA", "or any other word, words, letters, or figures to indicate that the person using them is a certified public accountant".
- It names "certified accountant", "chartered accountant", "public accountant" and "registered accountant" as misleading.
- It bars an unlicensed firm from those designations and "CPAs" in connection with its name.
- The penalty is administrative fines of up to $25,000 per violation.

**Merge with `PRACTICE_AREA_RELEASE_ENABLED` false: PASS.** The routing-only design is correct:
- the field never reaches PLAN or WRITE;
- it is no claim source and no support;
- the renderer does not read it;
- all 439 hashes are unchanged.

0022 is additive, checks its precondition, runs in one transaction and widens both CHECK lists by exactly one key. It is safe to apply. With the flag off, every `professional_b2b` tenant is held exactly as before.

**New condition before the release flag flips, KK27-T1, a licensed-title row (industry-analyst, `offers.ts`).** The probe passed, on an empty record:
- "We are CPAs."
- "Our CPA reviews every return."
- "Tally Books, CPA"
- "Enrolled agents on staff."

The release would sell exactly the businesses whose sites the generator could write these on. A site that says "CPA" for an unlicensed bookkeeper is the owner's exposure under MCL 339.723 (INV-9).

The fix: "CPA", "CPAs", "C.P.A.", "certified public accountant", "certified accountant", "chartered accountant", "public accountant", "registered accountant" and "enrolled agent" are supported only by a `licenses` or `certifications` entry naming the same title.
- **Must block:** the four sentences above, and "Certified public accountants in Wayne County.", on a record with no licence.
- **Must pass:** "Your accountant in Livonia.", "We prepare tax returns.", and "Tally Books, CPA" when `licenses` holds a CPA licence.

T1 also binds before any preview of a `professional_b2b` business reaches a prospect.

**Item 1, the copy: PASS.**
- Approved: the label "Type of business".
- Approved: the values "Law", "Accounting", "Bookkeeping", "Insurance", "Financial advice" and "Consulting".
- No explanatory line. Growth is right: any line would tell a held business which answer opens plans. The approved attestation label already covers this row, as every fact on the step.
- The row renders only when a value is on record.

**Item 2, gaming: yes, and it is a rule, not a preference.** An operator who resolves a correction that moves `practiceArea` from a held value (law, insurance, financial_advice) or from absent to a released one must verify it against at least one of these, and never against the owner's note alone:
- the business's own website;
- a public registry: the State Bar of Michigan directory, DIFS licence lookup, FINRA BrokerCheck or the SEC adviser search, or LARA.

The resolution records which source was checked, by name, not the page content. If any source shows a held line, the value stays held. The same rule binds `import-prospect`: the operator sets the area from those sources, never from a guess.

**Item 3, two lines of work: yes.** Record the held value whenever any held line applies, even when it is not the main one. A bookkeeper who also gives investment or insurance advice is `financial_advice` or `insurance`.

Recommended, not required: the sale hold also holds a released area whose `services`, `description` or `licenses` name law, insurance or investment, financial or retirement advice. That is a backstop to the operator's call. A false hold is the safe direction.

**Item 4, the digest: accepted, with an ADR addendum.** Excluding `ROUTING_ONLY_FACT_KEYS` from `factsDigest` is right. A value no page shows should not make a served site out of date or cost a model call. It holds on two conditions, each pinned by a test:
- A record without the area keeps a byte-identical digest, so no stored version moves.
- `currentConfirmation` still voids the confirmation when the area alone changes, so checkout and KK6-F5 still refuse until the owner confirms the new value.

What `factsDigest` covers is load-bearing for promote, regenerate and the confirm step. A later agent could reverse it by accident. So the architect writes an addendum (to ADR-0023, or a short new ADR) stating that routing-only keys are outside the digest and why, and links it from the journal (hive rule 4).

**Item 5, the kk23 clash: confirmed covered.** With the release flag on, a held area or an absent one returns `pack_held`, so PB1a's page renders: the held line once, with no step, no F2 lines, no wait line and no plans, whatever the facts flag says.

One cost, accepted and labeled [I]. A business wrongly recorded as held cannot report it through the step, because the step is hidden. Item 2 governs any correction made by other routes. Opening the step to a held tenant would show a law firm the answer that opens plans.

**Before `PRACTICE_AREA_RELEASE_ENABLED` flips:**
- KK27-T1;
- the item 2 operator rule, written into docs/11 and the CLI help;
- the item 4 test and ADR addendum;
- `practiceArea` in `CONFIRMABLE_FACT_KEYS` with the approved label, as the pin already requires;
- 0022 applied.

**PB1 for law, insurance and financial advice is unchanged:** those areas stay held until counsel confirms the MRPC item and this office registers the insurer and SEC 206(4)-1 rules.

## Ruling 2026-09-30 (sprint kk26): KK25-C1

**Reviewed.** Pushed c3990aa, under rule 6 (billing surface). It touches `checkout/actions.ts`, `checkout/fake/[sessionId]/actions.ts`, `settle-confirmed.test.ts` and the `attestations.test.ts` allowlist.

**Run.** Files mode on 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The checkout suites and the allowlist gave 5 files and 34 passed.

**KK25-C1: PASS, closed.**
- Continue and the fake approve both re-read `checkoutRefusal(await loadFactsGate(slug))` after the sale hold, and refuse with the existing `checkout_failed`.
- Refusing on an open report is stricter than asked. It is accepted.
- The planted regenerate between choose and approve, and between choose and continue, refuses both. The normal path settles.
- The allowlist entries are accepted: both files read the gate and build no page.

**The hosted-page window: yes, it needs a guard before `BILLING_LIVE_ENABLED`. It joins L10 as KK26-L1.**

*The risk.* A regenerate that lands while the owner is on Stripe's page is settled by `checkout.completed`. The result is a paid tenant serving a version they never confirmed, which promote then keeps re-serving. That is the exact state KK6-F5 exists to prevent. It would make the approved line "Once you are on a plan, we don't rebuild your site from facts you haven't confirmed", and TM8, false for that owner.

*Why the webhook cannot refuse.* The money has moved.

**The platform engineer's lock is accepted, with three parts:**
1. **Short sessions.** The hosted checkout session is created with a short `expires_at`: Stripe's minimum, 30 minutes, unless Brendan chooses longer.
2. **Regenerate refuses during an open session.** A tenant's regenerate is refused, as `checkout_open`, before any model call, while that tenant has a session that is neither completed nor past its `expires_at`. The check fails closed: a session record that cannot be read refuses the regenerate.
3. **Backstop at settlement.** On `checkout.completed`, the handler records whether the served facts version equals the owner's confirmed version. If it does not, it sends one `ops_alert`, counts only. That alert template needs no new approval. The operator then asks the owner to confirm again, and nothing is rebuilt until they do. F5 already refuses that rebuild.

**Must refuse:** a planted regenerate while a live-mode session is open.

**Must pass:** a regenerate after the session completes or expires.

**Owner-requested takedowns are unaffected.** Photo promote and stock re-dress are not regenerates. They rebuild only the served version, so the lock does not reach them (INV-14, INV-29).

## Ruling 2026-09-30 (sprint kk25): fact-confirm step on

**What was reviewed.**
- The uncommitted flip in the working tree on b0e55b3: `fact-confirm-flag.ts` (true), `fact-confirm.test.ts`, `facts-flag-off.test.ts` and `facts-confirmed.test.ts`.
- The audit tool committed in b0e55b3: `scripts/facts-confirm-audit.ts`, `src/app/_lib/ops/facts-confirm-audit.ts` and its test, and the widened `attestations.test.ts` allowlist.
- The queen's journal entry for KK23-F5a.

**How it was run.** Files mode on 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The accounts, sites, ops, account, claim, checkout and billing suites ran with the flag on: 99 files, 940 passed, 52 skipped. The report fence and the attestations allowlist were among them, and both are green. The flag is read in one production place, `fact-confirm.ts` for the step, the gate and the actions, and in `facts-confirmed.ts` for KK6-F5. Every off-path test sets the flag itself.

**PASS. The flip may merge.**

**The flip conditions from the flag's own comment and from rulings kk6 to kk24b are all met:**
- the copy is approved and pinned (kk22 and ce01b49);
- 0021 is applied live, with both Db tables and `npm run facts:corrections`;
- KK6-F1 to F5, KK22-T1, KK7-F1 (KK23-F1a to F1c) and PB1a (kk24b) are met.

**KK23-F5a is met.** The count was read live, read only and as counts only, before the flip: 1 tenant, claimed; 0 in a paid state; 0 paid without a confirmation; 0 errors.
- The tool prints counts and error class names only, never a slug or a message.
- Its test proves zero writes on files and on a proxied Db.
- Reading confirmations and served versions is within the allowlist.
- The tool does not touch the report table, and the fence holds it to that.

There is nothing to do for any tenant. The one claimed tenant will see the confirm step when this deploys.

**What goes live, and why each part is acceptable.**
- The step writes `fact_attestations` with the approved label verbatim, and `fact_corrections` with the owner's note. No generation, prompt or render path reads the note (KK22-T1).
- `chooseTierAction` refuses unless the served facts version is confirmed with no open report, and it fails closed in postgres mode.
- A paid tenant's regenerate is refused unless the facts are confirmed (KK6-F5).
- The PB1 hold wins whatever the flag says.

**Carries. Neither blocks this flip.**

**KK25-C1, before `BILLING_LIVE_ENABLED`, which joins L10.** Checkout continue and the fake approve do not read the facts gate. They rest on `chooseTierAction` having read it. That leaves a gap: between choosing a plan and approving the payment, an operator may regenerate a claimed, unpaid tenant from changed facts. That is allowed, since F5 reaches paid tenants only. The tenant would then become paid while serving a version they never confirmed. A promote would keep re-serving it.
- **Fix, one of two:** either continue and approve re-check `checkoutRefusal`, or the checkout context records the confirmed facts version and settlement refuses when the served version differs.
- **Must block:** a planted regenerate between choose and approve.

**Standing: the privacy page timing.** The step collects owner statements and free-text notes. The existing rule stands: the privacy page, with the PV2 report paragraph as ruled in kk22, publishes before any traffic reaches the control host. No one outside The North can reach `/account` today, because Vercel is not connected and no outbound has gone. So the flip does not change that timing. It raises the cost of missing it.

**Recommended, as in kk22.** Brendan's written commitment to resolve every report, and open reports shown in /ops needs attention. A report holds that owner's checkout until an operator runs `npm run facts:corrections`.

## Ruling 2026-09-30 (sprint kk24b): PB1a

**Reviewed:** pushed commit 074cd42, under rule 6 (billing surface). It touches `src/app/_lib/accounts/copy.ts`, the account `page.tsx` and `view.tsx`, `pack-held.test.ts`, and the claim page and its test.

**Run:** files mode, 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The control, accounts and billing suites ran 65 files: 678 passed, 21 skipped.

**PASS. KK23-PB1a is met.**

**Copy.** `PACK_HELD_LINE` and `PACK_HELD_TITLE` are the kk23b text, character for character, and both are pinned.

**Claim page.**
- The hold is read only after `checkClaimAccess` verifies the token, so a visitor without a valid token still gets the one 404.
- `pack_held` renders the title and the line, with no form and no link that could carry the token.
- `no_site` and `no_inputs` keep the 404.
- `read_failed` renders "Something went wrong. Try again."
- `noindex` and `no-referrer` are unchanged.

**Account page.**
- For a tenant who could choose a plan, the hold is read first. A held tenant's facts gate is never read, and the confirm step never renders.
- A claimed held tenant sees the held line once, as the status line.
- A canceled held tenant keeps the canceled line, with the held line once in the plans' place.
- None of these render for a held tenant: plans, the pick line, `CLAIMED_FACTS_LINES`, `FACTS_PLANS_WAIT_LINE` or the step.
- The other hold reasons show the approved F2 unavailable line.
- `chooseTierAction` still refuses.
- The test runs with the flag on and with it off.

**Accepted.** `requestMagicLink` answers `unknown_slug` for a held tenant. It is reachable only by a hand-crafted POST, it refuses correctly, and no page shows its line to a held owner through the interface.

**Open before `FACT_CONFIRM_STEP_ENABLED` flips:**
- **KK23-F5a.** The flip commit's journal records how many tenants are in a paid state with no confirmation of their served facts version, and what was done with each. Counts only.
- **The flip commit** comes to this office for review.

PB1 as a whole still carries its own timing: before `BILLING_LIVE_ENABLED`, and before any outbound or preview reaches a professional business. PB1a meets it. KK23-PB1b, the tallypine gallery card, stays with the gallery flip.

## Ruling 2026-09-30 (sprint kk24): KK23-F1a to F1c

**Commits reviewed.** Pushed 05a69d0 (`qa.ts`, `qa-offers.test.ts`, `prompts/site.ts` and its test, docs/07) and e8a47b6 (`served-gate.ts`, `served-gate-offer.test.ts`).

**How it was checked.** Files mode, 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. The pipeline, prompts and `_lib/sites` suites ran 50 files: 1151 passed, 39 skipped. This office then replayed its kk23 probe and 12 new cases on `trades_replacement`. The record carried an estimate with the terms "Homes within 25 miles of St. Clair Shores" and an inspection with the terms "One per household, with a signed estimate".

**Verdict: PASS. KK23-F1a, F1b and F1c are met, so KK7-F1 closes.**

**F1a.**
- These block as `free-offer-condition`: "Free estimates for homes within 10 miles.", "Free estimate with any roof replacement.", "Free estimate if you book this month.", "Free estimates, one per household.", "Free inspection, one per home, with a signed estimate.", "Estimates at no cost, only within 10 miles.", a heading, and an FAQ item.
- These pass: "Get a free estimate.", "Ask us for a free estimate on your roof." and the inspection with its terms written verbatim.
- A condition word in an unrelated sentence is not read by F1a.
- Accepted as a false blocker: "Call when you want a free estimate."

**F1b.**
- A title or meta description that names the estimate blocks as `free-offer-in-search-text` when the record carries terms.
- It passes when the record's free estimate has none.

**F1c.** The served gate passes facts to the rendered gate, so a promote or regenerate checks offer placement. `served-gate-offer.test.ts` pins this.

**WRITE prompt additions: PASS.** Both lines say what the gate enforces and nothing more. They carry the owner's terms verbatim and appear only when a record carries terms. The 45 recorded prompts stay byte-identical.

**[I], watched in real output under the kk15 rule. No new row for these.**
- A condition in the next sentence: "Get a free estimate. Available only for homes within 10 miles."
- A condition not on the list: "Free estimates on weekdays.", "Free estimates for anyone in Warren."

In each case the drawn terms still sit beside the action, so a reader sees the true conditions at the outset.

### What remains before `FACT_CONFIRM_STEP_ENABLED` may flip

1. **PB1a lands committed.** It is in the working tree now, uncommitted: `copy.ts`, `page.tsx`, `view.tsx`, the claim page and `pack-held.test.ts`. It is a flip condition. With the step on and PB1a absent, a held professional tenant would see the confirm step and "Plans open when you confirm them.", which is false for them. It goes to this office before it merges, under rule 6 (billing surface).
2. **KK23-F5a.** The flip commit's journal records how many tenants are in a paid state with no confirmation of their served facts version, as counts only, and what was done with each.
3. **The privacy page.** It stays as it is. e31245e keeps the refused sentence out for good. If the page publishes with the flag on, it may add the kk23 replacement ("Before you pick a plan, we ask you to confirm these facts. Once you are on a plan, we don't rebuild your site from facts you haven't confirmed."). This is optional and not a flip condition.

**Already met:** KK6-F1 to F5, KK22-T1, KK7-F1 (via KK23-F1a to F1c) and F4 (0021 live, Db tables, `npm run facts:corrections`).

**The flip commit comes to this office.** It changes a code constant with its conditions in the diff, as the flag file requires.

## Ruling 2026-09-30 (sprint kk23b): PB1a held line

**Approved (option 1):** "Plans are not open yet for businesses like yours."

**Approved, the claim-page title:** "Not open yet"

**Why option 1.** It states the state and names no reason, date or profession. "Yet" is true: option B is backlogged, and the counsel items are open. Option 2 says the same thing less plainly. Option 3 reads as a capacity limit, which is not the reason.

**The line renders only for `why: "pack_held"`.** The other sale-hold reasons are not about the kind of business, so this line would be false for them.
- **Claim page:** `no_site` and `no_inputs` keep the existing 404. `read_failed` shows the approved generic line "Something went wrong. Try again."
- **Account page:** those three reasons show the approved F2 unavailable line, "Plans are not open yet. We can't show you your business facts right now."

On the claim page, the held line and its title render only after the share token verifies, as the hold does now. Without a valid token the answer stays the one 404.

**How the hold meets the confirm step: the hold wins.** Growth's proposal is accepted. For a `pack_held` tenant the account page renders the held line once, in the claimed status line's place and in the plans' place. None of the following render:
- the plan buttons;
- the pick line "Pick a plan below when you're ready.";
- the three `CLAIMED_FACTS_LINES`;
- `FACTS_PLANS_WAIT_LINE`;
- the confirm step: heading, intro, facts, tick, button and report form.

This holds with `FACT_CONFIRM_STEP_ENABLED` on or off. The step's intro, "Check each one before you pick a plan", would be false for a held tenant.

**The pinning test.** For a `pack_held` tenant, with the flag on and off, the test asserts four things:
- the held line appears exactly once;
- none of the strings listed above appears;
- no plan action is rendered;
- `chooseTierAction` still refuses.

**What an owner loses, and why it is accepted.** A held owner cannot report a wrong fact through the step. Their preview is noindex behind a token, no sale can happen, and no outbound reaches a professional business before PB1a lands. Nothing wrong about them is published or sold. If option B ships, the step returns for every business it releases.

**PB1a is met** when this line, the title and the test land.

## Ruling 2026-09-30 (sprint kk23): kk22 builds

**Commits reviewed.** All pushed:
- 9b294d7: KK6-F5.
- ce01b49: the kk22 copy.
- 48c6b8c and cc09f32: KK7-F1.
- 85e0cfe: PB1 option A, the KK6-F2 wiring and KK22-T1.

**How they were checked.**
- Files mode, 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- Suites: `_lib/sites`, `_lib/accounts`, `_lib/billing`, `control/account`, `control/claim`, `control/checkout`, `lib/render` and `lib/pipeline`. 94 files, 1552 passed, 52 skipped.
- This office probed the KK7-F1 text gate with its own cases (below), and read the F5, sale-hold, claim-page and fence code.

### KK6-F5, 9b294d7: PASS. The promote exemption is accepted.

**The regenerate refusal holds.** It refuses a paid tenant's regenerate unless this exact facts version is confirmed. Paid means active, past_due or canceled. It fails closed on every read error, and it does nothing while the step flag is off.

**Widening the `attestations.test.ts` allowlist with `facts-confirmed.ts` is accepted.** The file reads confirmation rows only and returns a closed two-value reason, and a test pins both.

**Owner-photo promote and stock re-dress satisfy "regenerate or promote".** They are not refused, and that is right. The chain that makes it hold:
1. With the flag on, checkout is refused unless the served version's digest (`inputs.factsSha256`) is the confirmed one. `loadFactsGate` refuses `site_out_of_date`, and `chooseTierAction` calls `checkoutRefusal`.
2. After purchase, only a regenerate changes the facts a site serves, and it is refused unless confirmed.
3. A promote refuses when the facts differ from the served `inputs.factsSha256`.

So a promote only ever re-serves a confirmed version. Refusing it would block the takedowns INV-14 and INV-29 promise.

**KK23-F5a, at the flag flip.** Tenants who reached a paid state before the flag was on were never asked to confirm. Live billing is off, so every such tenant is test money. The flip commit's journal records how many tenants are in a paid state without a confirmation of their served facts version. Counts only, no slugs. Each of them is either confirmed and regenerated, or recorded as test-only.

**The held privacy sentence.** kk22 held "Once you confirm the facts, your site shows only the facts you confirmed." It is not approved even now. An unpaid claimed owner's preview can still be regenerated from changed facts after they confirm, because F5 reaches paid tenants only.

Approved in its place, to ship only with the step flag on: "Before you pick a plan, we ask you to confirm these facts. Once you are on a plan, we don't rebuild your site from facts you haven't confirmed."

TM8's "we publish only confirmed facts" may ship on the same condition.

### The kk22 copy, ce01b49: PASS

Every string matches the ruling and is pinned. `FACT_CONFIRM_COPY_STATUS` is `approved`.

### KK6-F2 wiring and KK22-T1, 85e0cfe: PASS

- **F2.** `claimedLine` gives the three approved lines. The pick line renders only when the facts are confirmed or the flag is off, and `claimed-facts-line.test.ts` pins that.
- **T1.** The fence is a compiler scan. It has 16 named readers, forbidden paths, a planted-import proof on each of those paths, and a staleness check.

### PB1 option A, 85e0cfe: the hold passes. The reused copy does not.

**The hold.** It refuses every `professional_b2b` tenant at claim, at choosing a tier, at hosted checkout and at fake checkout. It reads the served pack and fails closed. That is a superset of PB1's letter and meets it.

On the claim page, the hold is checked after the share token verifies. A prober without a token still sees the one 404, so no pack leaks.

**The reused lines are refused where an owner will see them.**
- **The claim page.** A holder of a valid preview link for a law firm or a bookkeeper is told "There is no site to claim at this link. Check the link, or ask us to resend it." There is a site. The line sends the owner after a new link that will not help.
- **The account page.** A claimed owner still sees the plan buttons. Choosing one is told "That action isn't available for your subscription's current state." The reason given is false: it is the kind of business, not the subscription's state.
- **Checkout.** `checkout_failed` at checkout is accepted as defense in depth, because the account page will no longer reach it.

**KK23-PB1a, growth drafts and this office approves.**
- One truthful line for both surfaces, saying that plans are not open yet for this kind of business. It makes no promise of timing. Growth's own wording, in its register.
- On the claim page it renders only after the token verifies, as the hold does now.
- On the account page, a held tenant sees that line in place of the plan buttons.

This lands on PB1's own timing: before `BILLING_LIVE_ENABLED`, and before any outbound or preview reaches a professional business.

**KK23-PB1b, the sample gallery.** Option A holds bookkeeping too. The gallery carries `tallypine-bookkeeping` under the approved line "Bookkeeping." and the intro "We built each site the way we build a real one". A bookkeeper who taps that card is shown a kind of site we will not sell them.

Before `SAMPLES_GALLERY_APPROVED` flips, one of these happens:
- option B lands, so only law, insurance and financial advice are held; or
- the tallypine card leaves the gallery; or
- growth adds a "not open yet" label to that card, approved here.

### KK7-F1, 48c6b8c and cc09f32: PASS on the build, two answers, and three conditions

The renderer draws `<p class="offer-terms">` directly after each free-label action. WRITE no longer writes the terms, and the new prompt line is accurate. The text gate blocks a verbatim restatement. The rendered gate checks placement.

**This office's probe.** The record carried an estimate "Homes within 25 miles of St. Clair Shores" and an inspection "One per household, with a signed estimate", on `trades_replacement`. The following pass the gate, each in a section that carries the "Get My Free Estimate" action:
- "Free estimates for homes within 10 miles." This states a condition that contradicts the record.
- "Free estimate with any roof replacement." This invents a purchase requirement.
- "Free estimate if you book this month."
- "Free estimates, one per household."

A meta description or title naming the free estimate also passes, and there no terms can sit beside it.

**Answer 1: a paraphrase needs a rule, and it is structural.** Call it KK23-F1a. In any sentence that names a free offer the record carries terms for, any of the following blocks, unless it sits inside the verbatim terms:
- within, only, if, when, unless, until, with, per, minimum, except, excludes, limit, limited, valid, subject to, must, require, requires, required, applies or expires;
- "for" directly followed by homes, new, first, customers, members, seniors or residents.

The rendered terms element is not model copy and is not read by this rule.
- **Must block:** the four sentences above.
- **Must pass:** "Get a free estimate." and "Ask us for a free estimate on your roof." Each is in a section carrying the action.

**Answer 2: free offers the pack has no button for.** Keep the verbatim rule. The terms, exactly as recorded, sit in the same section, and F1a applies to every other sentence naming the offer. An exact copy is as true as a drawn one. Banning such offers would remove a true offer the owner confirmed.

**KK23-F1b, the title and meta description.** A free offer whose record carries terms is not named in a page's title or meta description. Those are read as an ad in a search result, where no condition can sit beside them (16 CFR 251.1(c), "at the outset").
- **Must block:** a meta description "Free estimates for roofs on the east side. Call Vandenberg Roofing." with terms on record.
- **Must pass:** the same meta description when the record's free estimate has no terms.

**KK23-F1c.** The served gate passes facts to the rendered gate (in progress), so promote and regenerate check offer placement too.

**Timing.** KK7-F1's condition was "before any record carries a `freeOffers` entry". The confirm step is that path. F1a, F1b and F1c therefore land before `FACT_CONFIRM_STEP_ENABLED` flips, unless the flip commit makes the step refuse to confirm a `freeOffers` entry until they land.

### Remaining before `FACT_CONFIRM_STEP_ENABLED` may flip

KK6-F1 to F5 and KK22-T1 are met. F4 is met by the Db tables, 0021 applied live (journal, 2026-09-29) and `npm run facts:corrections`. What remains:
1. **KK23-F5a:** the paid-without-confirmation count in the flip commit's journal.
2. **KK23-F1a, F1b and F1c.** Alternatively, the step refuses `freeOffers` until they land.
3. **If the privacy page publishes with the flag on:** the approved replacement sentence above.

PB1a and PB1b are not step conditions. They carry PB1's timing and the gallery flip.

## Ruling 2026-09-30 (sprint kk22): KK6 confirm-step copy

**What was reviewed.** Pushed 2c59df2: `src/app/_lib/accounts/fact-confirm-copy.ts`, `docs/legal/privacy.md` and the growth journal entry. The three F2 lines growth drafted were read as text.

**What it was read against.** KK6-F1 to F5 (ruling kk6), PV2, PV3, PV7 and PV8, INV-1, INV-9, ADR-0026 and hard rules 10 and 11.

**Readers of the reports table.** Every module that reads `fact_corrections` today:
- `src/app/_lib/ops/dashboard.ts`
- `src/app/control/ops/_components/dashboard-sections.tsx`
- `src/app/_lib/sites/attestations.ts` and `attestations-cli.ts`
- the copy and flag modules
- the Db providers

No generation, prompt or render path is among them.

**Verdict: PASS with rewrites.** Every string below is either approved verbatim or approved as rewritten here. `FACT_CONFIRM_COPY_STATUS` may flip to `approved` in the commit that applies this text exactly and pins each string character for character. `FACT_CONFIRM_STEP_ENABLED` stays false until the conditions at the end hold.

### Flagged item 1: "We only put confirmed facts on your site." is false today. Rewrite.

**Why it is false.**
- A preview is built from facts compiled before anyone confirms them (PV3; ADR-0026 decision 5: `fact_candidates` for a preview).
- Even after purchase, "only confirmed facts" rests on KK6-F5. F5 means a regenerate or promote to a paid site with a facts version the owner has not confirmed is refused or re-confirmed. It is not built.

**Approved, in place of the sentence:** "Until you confirm them, the facts on your site are ones we gathered from your business's own website, public registries and our own research." This names PV3's sources truly.

**Held until KK6-F5 is built:** "Once you confirm the facts, your site shows only the facts you confirmed."

**TM8 in the terms rests on F5 too.** It reads "we publish only confirmed facts", so it publishes on the same condition.

### Flagged item 2: yes, a test, and one line rewritten.

**KK22-T1, the reader fence.** A compiler-based scan, like the ADR-0017 list fence, pins the set of modules allowed to import or query the report accessor or the `fact_corrections` table: the ops read helpers, the report action, the attestations modules and the CLI, and the Db providers. Any module under these paths that reads it fails the build:
- `src/lib/pipeline`, `src/lib/prompts`, `src/lib/render`;
- `src/app/site`;
- the generation and promote paths in `src/app/_lib/sites`.

Prove the scan bites with a planted import. The use promise "only to check the facts" holds only while this scan holds.

**"Never put on your site as you wrote it" is false in the ordinary course.** An owner who writes "the phone is 586-555-0101" gets exactly that value on the site once the operator corrects the fact. What is true is narrower: the note itself is never shown. The rewrites:
- `FACTS_REPORT_NOTE_HELP`. Approved: "Your note comes to us. It is not shown on your site."
- **PV2 report paragraph.** Approved: "If you tell us a fact is wrong, we keep your report: which facts you picked, your note, the account that sent it, and when. We use it only to check and correct the facts about your business. Your note itself is never shown on your site."

### Flagged item 3: resolution is never told to the owner. Not a block. Two lines rewritten.

No line promises a notice, and no law this office applies requires one before purchase. Where a correction leads to a regenerate of a claimed owner's site, the G1 `site_rebuilt` notice already applies.

What is not true is the implied promise that someone will go through every report, which growth rightly kept out of the note help. Resolution is a CLI act that nothing forces. The held lines therefore state the state, not a commitment. Approved:
- `FACTS_HELD_LINE`: "You told us a fact is wrong. Plans stay closed while your report is open. When it is closed, this page asks you to check the facts again."
- `FACTS_ERROR_LINES.facts_held`: "You told us a fact is wrong. Plans stay closed while your report is open."

**Recommended, not required.** Brendan commits in writing in the journal that every report is resolved, with a time he keeps, and /ops shows open reports in needs attention. A "report closed" email would be a new transactional template. It comes here under INV-8's closed union before it is added.

### The constants

**Approved verbatim:**
- `FACTS_STEP_HEADING`: "Check the facts your site is built from"
- `FACTS_STEP_INTRO`: "Your site is built from these facts about your business. Check each one before you pick a plan. If one is wrong, tell us below."
- `FACTS_ATTEST_LABEL`: "I checked every fact above. Each one is true for my business today."
  - This is an attestation of truth in the owner's own voice. It has no verb addressed to us, so it cannot be read as permission to act (KK6-F1, INV-1).
  - It is a new wording, recorded verbatim on every row, so any later change is a new version reviewed here.
- `FACTS_CONFIRM_BUTTON`: "Confirm These Facts"
- `FACTS_REPORT_SUMMARY`: "Something here is wrong"
- `FACTS_REPORT_FIELDS_LEGEND`: "Which facts are wrong?"
- `FACTS_REPORT_NOTE_LABEL`: "What should it say?"
- `FACTS_REPORT_BUTTON`: "Send This to Us"
- `factsConfirmedLine`: "You confirmed these facts on {date}."
  - `{date}` is the confirmation row's timestamp, written as a date in US Eastern time, for example "September 30, 2026".
- `FACTS_UNAVAILABLE_LINE`: "We can't show you your business facts right now. Plans stay closed until we can. Check back later."
- `FACTS_PLANS_WAIT_LINE`: "Plans open when you confirm the facts above."
- `FACTS_REPORTED_LINE`: "Thanks. We got your report."
- `FACTS_ERROR_LINES`:
  - `facts_unconfirmed`, `facts_unavailable`, `facts_changed`, `facts_not_attested`, `facts_report_empty` and `facts_report_invalid`: as drafted.
  - `facts_held`: as rewritten above.
- `FACT_LABELS`: as drafted, except `warranty`, which becomes "Warranty or guarantee". ADR-0026 decision 1 and KK21-G1 both rest on the form labeling the field that way. "Jobs completed" matches the measure P1 reads.
- `FREE_OFFER_LABELS`: as drafted.
- `FACTS_ACCEPTS_TEXTS_LINE`: "Yes. Your phone number takes texts, and a person answers them." The owner attests to both halves of the fact.
- `DAY_NAMES`: not wording that needs a ruling.

**Rewritten:** `FACTS_REPORT_NOTE_HELP`, `FACTS_HELD_LINE`, `facts_held` and `FACT_LABELS.warranty`, as above.

### The three F2 claimed-state lines

These are for platform's `ACCOUNT_STATE_COPY` and `status.tsx`. Approved:
- **needs_confirmation:** "Check the facts on your site below. Plans open when you confirm them."
- **held:** "Plans are on hold while your report is open." This is rewritten for the reason under item 3.
- **unavailable:** "Plans are not open yet. We can't show you your business facts right now." This is growth's alternative. It says why, and it is true.

The approved "Pick a plan below when you're ready." renders only when the facts are `confirmed`, and a test pins that it is absent in each of the other three states.

### Privacy lines

- **PV2 (KK6-F3):** the report paragraph as rewritten under item 2.
- **The facts paragraph:** as rewritten under item 1.
- **PV7 row** "Reports you sent us that a fact was wrong, and your note | For good": approved. It is true to the code, since 0021's guard allows no delete and the reverse refuses while rows exist.
- **PV8 sentence** "We keep those because they prove what you agreed to or told us, or because they stop us emailing you again.": approved.

For Brendan and counsel, not a block: a note is free text an owner may fill with personal detail, and "for good" means a deletion request cannot remove it. If a sanctioned delete path is wanted, it is built and the row changed before the page publishes. Either way, the page states what the code does.

Growth's condition stands: if the privacy page publishes before the step's flag flips, the report paragraph and its row are cut until it does.

### Before `FACT_CONFIRM_STEP_ENABLED` flips

- **KK6-F1:** met once this text lands pinned and the status flips.
- **KK6-F2:** met once platform wires the three lines and the confirmed-only test.
- **KK6-F3:** met with the PV2 paragraph.
- **KK6-F4:** the Db tables, 0021 applied, and the `scripts/` wrapper.
- **KK6-F5:** the unconfirmed facts-version refusal or re-confirmation.
- **KK22-T1:** the reader fence.

L10's other items are unchanged.

## Ruling 2026-09-30 (sprint kk21): ADR-0026 templates and contract 2

**What was reviewed.** The uncommitted working tree on 275ac5a:
- `src/lib/industry/fact-templates.ts` and its test;
- `src/lib/pipeline/claims-contract.test.ts`;
- the changes to `offers.ts`, `prompts/site.ts`, `pipeline/qa.ts`, `pipeline/run.ts`, `schemas/site.ts` and docs/07.

These were read against ADR-0026 (accepted by Brendan) and INV-9.

**How it was run.** Files mode, 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- The industry, pipeline and prompts suites gave 30 files and 1092 passed.
- **Contract 1 is unchanged.** All 886 probe pairs from kk12 to kk20 and the 1812 fixture strings give byte-identical results on HEAD and on the working tree.
- This office also probed the contract 2 gate with 58 new cases through `runQaGate(..., claimsContract 2)`.

**Merge: PASS on three conditions** (KK21-N1, KK21-W1 and KK21-G1 below). Each lands with a planted test that is red first. Contract 1 is untouched, so no stored site, fixture or sample changes.

**What holds under contract 2.**
- These block on a record that carries a founding year, a warranty, a warranty differentiator, a certification and an award certification:
  - "Since 1998.", "Founded in 1998.", "Est. 1998", "Family run since 1998."
  - "27 years of roofing.", "A roofer for three decades.", "Over a quarter century."
  - "Our 10-year warranty.", "A lifetime warranty.", "Guaranteed for 10 years.", "Warranty: 10 years.", "A 10-year promise.", "We stand behind every roof for 10 years."
  - "Award-winning roofer.", "Winner of the Angi Super Service Award 2023.", "Best roofer in Warren."
  - "A GAF Master Elite Contractor since 2010."
  - A trust signal sourced to `yearFounded`.
  - A warranty section with a body.
- These pass: "GAF Master Elite Contractor.", "Angi Super Service Award 2023." (a verbatim certification entry, as decision 4 allows), "Every job carries our written warranty." and a warranty section with a heading and an eyebrow only.
- The API channel refuses contract 1 before any model call.

### Conditions

**KK21-N1: the business's own name.**
- **Problem.** Under contract 2 the rank, award and tenure rows are supported only by a verbatim certification or licence entry. A business named "Best Choice Roofing" therefore blocks on its own name in every title, heading and body: "Best Choice Roofing is here to help." blocks. Every generation for such a business ends `qa_failed`. Contract 1 read the name through `rankOnRecord`.
- **Fix.** `displayName` and `legalName` join the verbatim entries. A name stated exactly as recorded is the business's name, not a ranking.
- **Must pass:** "Best Choice Roofing is here to help." and a page title of "Best Choice Roofing", both under contract 2 with that displayName.
- **Must block:** "Best Choice Roofing is the best roofer in Warren." The rank word "best roofer" falls outside the name.

**KK21-W1: the warranty's term in a field other than `warranty`.**
- **Problem.** Decision 4 says a warranty term in model copy blocks. Under contract 2, P1's support drops the `warranty` field. It still keeps the same term when a differentiator or the description repeats it ("10-year workmanship warranty on every roof"). With that record, each of these passes today:
  - "Parts and labor: 10 years."
  - "Workmanship: ten years."
  - "Covered 10 years."
  - "Ten years of coverage on every roof."
  - "Coverage lasts 10 years."
  - "Backed 10 years."
  - "If it leaks in the first 10 years, we fix it."
- **Fix.** Under contract 2, P1's support also drops every fact string in any field that contains warrant or guarante. These are the strings `warrantyTerms` already reads.
- **Must block:** the seven sentences above, against that record.
- **Must pass:** "Every job carries our written warranty."

**KK21-G1: a guarantee is not labeled a warranty.**
- The confirm form's field is "Warranty or guarantee". A record of "Satisfaction guaranteed or we come back free" would render under a trust cell reading "Warranty", which calls a guarantee something it is not.
- **Fix.** The cell value reads "Guarantee" when the field's text contains guarante and not warrant, and "Warranty" otherwise. `TEMPLATE_WORDS` gains `guarantee: "Guarantee"`, pinned below.

### OFFER_RULE_CONTRACT_2: PASS

It matches decisions 1, 3 and 4. It says what the gate enforces and nothing it does not. It uses no restricted words and no dashes.

Two recommendations, not conditions, because the gate enforces both regardless:
1. After "a ranking or a rating", add: "or words like best, top, number one, leading or most trusted about the business. Write the business name exactly as recorded."
2. Add: "Write a price, count, percentage or length of time only when the CONFIRMED FACTS give that number."

Both should lower the `qa_failed` rate that the measured run will measure.

A further recommendation for the pipeline-engineer. Once W1 lands, a description or differentiator that restates the founding year or the warranty still shows the model the value it may not write. Masking those strings from WRITE, as `maskTemplateOwned` masks the fields, is recommended and not required. The gate holds either way.

### Approved

This text is pinned character for character in `fact-templates.test.ts`. It renders only when the field is present, from the render's source set (ADR-0026 decision 5), and never with a word added or cut.

- **Tenure, proof strip and trust bar cell.** Approved: value `{year}`, label "Established". `{year}` is `yearFounded` as a four-digit number.
- **Tenure, hero mark.** Approved: "Est. {year}"
- **Tenure, first line of an `about` section.** Approved: "Founded in {year}."
- **Warranty, trust bar cell.** Approved: value "Warranty", or "Guarantee" under KK21-G1. The label is the `warranty` field verbatim, trimmed, and only when it is 50 characters or fewer. It is never cut; a longer warranty stays off the trust bar.
- **Warranty, body of a `warranty` section.** Approved: the `warranty` field verbatim, trimmed.
- **WRITE mask line** (prompt only, never rendered). Approved: "RENDERED BY THE SITE, DO NOT RESTATE: " followed by the present fields, in `TEMPLATE_OWNED_FIELDS` order, joined by ", ", named "founding year" and "warranty".
- **Honors.** No template is approved. The honors name, the template sentences ("{name}, {year}", "Finalist, {name}, {year}") and the mask word "honors" come here when the `honors` field and the owner confirm step ship.

### Carries: before the measured live run, and no later than the kk15 deadline

1. **The refusal is not yet connected (platform-engineer).** `candidate.ts` calls `generateSite` with neither `channel` nor `claimsContract`. So with ANTHROPIC_API_KEY set, the app writes contract 1 through the API, and ADR-0026's refusal never fires.
   - Pass the channel from `ensureModelsProvider()` and `claimsContract: 2` on every new write.
   - Add `claimsContract` to `StoredSiteInputs`.
   - Have `gateServedBytes` gate at the stored contract. Today it always gates at 1, so a regenerated or promoted contract 2 site would be gated under the looser contract.
   - Proof: with the live channel registered, a generation that omits the contract throws `ClaimsContractError` before any model call.
2. **The contract 2 cells (designer).** Proof strip, hero mark, trust bar cells, the `about` first line and the `warranty` section body, drawn from `fact-templates.ts`, screenshot at 390 and 1280 on samples forced to 2. Until then a contract 2 warranty section renders empty.
3. **The stored "$189 a month" version** is regenerated, as Brendan chose. The journal records the run, with counts only.

### [I], and not ADR-0026's

- **Tenure wordings neither contract reads:** "In business since the late nineties." and "In our third decade." They are watched in real output under the kk15 rule.
- **Warranty terms without a number:** "Our warranty is transferable once." The verbatim body renders the full terms anyway.
- **The universal banned phrase "premier" blocks a business's own name** ("Premier Elite Plumbing") under both contracts, so every generation for such a business fails. That is a pipeline-engineer and conversion-standard question, not an INV-9 one. The KK21-N1 principle, that a name stated exactly as recorded is not the model's claim, is this office's view if it helps that decision.

## Ruling 2026-09-30 (sprint kk20): KK15-P1 and KK17-F1 close

**Commit reviewed.** d407718, pushed: `src/lib/industry/{offers.ts,offers.test.ts}`, `src/lib/pipeline/qa.test.ts`, docs/07 and the journal.

**How it was run.** Files mode on 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- The industry, pipeline, site and `_lib/sites` suites gave 49 files, 1280 passed and 39 skipped.
- Fail first is confirmed: the new tests fail on the parent in a detached worktree (4 failed, 130 passed).
- This office ran 886 pairs of sentence and record against the parent and against d407718. 50 moved from pass to block. Two moved from block to pass, and both come from the new E3 branch (see KK20-E3d).
- Every sentence on the kk19 must-block and must-pass lists gives the result it names. Two are the exception: "Give new caulk 2 days to cure." blocks, as accepted, and the E3 branch is dealt with in KK20-E3d.

**Merge of d407718: PASS.**

**KK17-F1: CLOSED.**
- **F1c.** Every kk19 sentence blocks against vandenberg's record in a hero section and in an FAQ answer: "Spread it over 84 months.", "Up to 84 months.", "Take up to 84 months.", "Terms up to 84 months.", "9.99% for 84 months.", "84 mos. to pay.", "Yes. Up to 84 months." The following pass:
  - "Most roofs last 20 to 25 years."
  - The vandenberg financing line.
  - "Rates hold for 30 days." in a financing section.
- **F1d.** All six payment-plan and financing-label sentences block, as does "Monthly payments of $49 for roof maintenance." The following pass:
  - "Monthly roof maintenance: $49 a month."
  - Tallypine's "Monthly bookkeeping: $450 a month." and "Payroll at $220 a month."
- **Credit words still hold.** Every tallypine sentence with a credit word outside the record name blocks.

**KK15-P1: closes on one deletion, KK20-E3d.**
- **The problem.** The "before, until, after or while you" branch that kk19 asked for lets a business's lead time pass as advice. Two sentences moved from block to pass with this commit: "Your cabinets arrive 6 weeks after you order." and "Expect 3 days of work while you are away." "Allow 6 weeks for delivery before you schedule the install." also passes.
- **Whose error.** This office's again. A clause about the reader after the span does not make the span the reader's.
- **The fix.** Delete the branch. E3 then applies only to an M1 span in a sentence that holds "yourself" and no business or offer word.
- **Fixtures.** No fixture string pairs a number with that clause. a576d57, which had no such branch, passed all seven fixtures.
- **Must block,** as planted tests red on d407718:
  - "Your cabinets arrive 6 weeks after you order."
  - "Expect 3 days of work while you are away."
  - "Allow 6 weeks for delivery before you schedule the install."
- **Must pass:** "Try doing it yourself for three months first."
- **Accepted false blocker:** "Wait 30 days before you paint new siding.", joining the caulk line.
- **How it closes.** The deletion only removes an exemption, so it can only add blockers. KK15-P1 closes on the commit that makes it, with those tests red first and all seven fixtures passing the default gate. The journal cites this ruling. No further re-probe by this office is needed.

**What closed today, kk12 to kk20.**
- KK7-H.
- KK12-F1 to F4, H6, A1, A2, H7.
- KK13-F4b, F2b, H6S, H9, H10, A3, A4, W1.
- KK14-S1, F4c, W1b, H11, A5.
- KK15-P2 and P3.
- KK16-P2a, P2b, P3b, and the vandenberg payment finding in the files.
- KK17 classes (a) to (d), F1, P1b and P3c, and the copy decisions.
- KK18-A1, with E3b and F1b superseded by kk19 and kk20.
- KK15-P1, on the KK20-E3d commit.

**Carries to the kk15 deadline: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll.**
1. **KK20-E3d**, the deletion above (pipeline-engineer). It closes KK15-P1.
2. **The stored-version dry run** (queen). Run `gateServedBytes` over every stored ready version and record the counts in the journal, without slugs. Regenerate or supersede any version that fails. This happens before the first real customer's site is promoted, since P1 now runs on every promote and regenerate.
3. **The stored vandenberg versions** (queen). Supersede or regenerate every one that still says "$189 a month" before `/site` or the demo is shown to anyone outside The North. This office has not read the live database.

**Standing, without that deadline.**
- **ADR-0026.** Templates for founding year, warranty, honors and ratings await Brendan's decision, which this office asked for before the measured live run.
- **The tallypine re-record** through the handoff channel, before `SAMPLES_GALLERY_APPROVED` flips.
- **KK7-F1**, before any record carries a `freeOffers` entry.
- **KK12-R1** (review quotes scanned as copy) and **KK12-H8** (relation evidence and "owned"), both false blockers in the safe direction.
- **[I], watched in real output:**
  - KK13-N1, a win claimed in the next sentence;
  - KK14-N2, a warranty count coinciding with a tenure span;
  - comparatives with no rank word;
  - the P1b phrasings with a function word or three words between.

  Per kk15, a new row for any of them needs wording seen in real generated output.

## Ruling 2026-09-30 (sprint kk19): P1 and F1 close

**Commit reviewed.** a576d57, pushed. It touches `src/lib/industry/{offers.ts,offers.test.ts}`, `src/lib/pipeline/{qa.ts,qa.test.ts}`, docs/07 and the journal.

**How it was run.** Files mode on 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- **Suites:** industry, pipeline, site and `_lib/sites` pass: 49 files, 1274 passed, 39 skipped.
- **Fail first:** confirmed. The new tests fail on the parent in a detached worktree: 6 failed, 122 passed.
- **Probes:** this office ran 839 pairs of sentence and record, parent against a576d57, through `runQaGate` or the offer scan. 45 moved from pass to block, and 5 moved from block to pass. All 5 come from this office's own kk18 E3b list (see KK19-E3c).

**Merge of a576d57: PASS.** A1 is met. The "98% positive reviews." pin is met. Most of the P1b gap is met. E3b and F1b are partly met.

**KK15-P1 and KK17-F1 are not closed.** Three small items remain. Each needs a planted test that is red on a576d57 first.

**KK19-E3c: the imperative openers are this office's error in kk18. Drop them.**
- Wait, try, let, allow, give, plan, keep and check let a business's own lead time pass as advice to the reader. These pass the full gate today:
  - "Allow 3 days for the install."
  - "Plan on 2 days for most roofs."
  - "Allow 6 to 8 weeks for custom cabinets." (birchcombe's record)
  - "Plan on 6 weeks for your kitchen."
  - "Wait 6 weeks for delivery."
  - "Wait 2 days for your estimate."
  - "Check back in 2 days for your quote."
- Each is the same kind of claim as "Most houses here are one or two days", which kk17 ruled a true positive.
- **Fix.** E3 applies only to an M1 span, and only when one of these holds:
  - the sentence contains "yourself";
  - "before you", "until you", "after you" or "while you" follows the span within three words.
- The business-word and offer-word exclusions stay.
- **Must block:** the seven sentences above.
- **Must pass:** "Try doing it yourself for three months first." and "Wait 30 days before you paint new siding."
- **Accepted false blocker, again:** "Give new caulk 2 days to cure."
- No fixture relies on the dropped openers. The only fixture sentence E3 reaches holds "yourself".

**KK19-F1c: a repayment period the record holds, wherever it is written.**
- The kk18 must-block list named these sentences. They still pass outside a financing section against vandenberg's record, because no credit word sits in the same sentence:
  - "Spread it over 84 months."
  - "Up to 84 months."
  - "Take up to 84 months."
  - "Terms up to 84 months."
  - "9.99% for 84 months."
- A likely place for them is an FAQ answer, "Yes. Up to 84 months.", under the question "Can I pay over time?".
- **Fix.** A month or year span whose value and unit appear in the record's `financing` text is a period of repayment wherever it appears, unless E1 exempts it. "Mos" and "mos." also read as months, folded as "yrs" is.
- **Must block,** in a hero or FAQ section against vandenberg's record: the five sentences above, and "84 mos. to pay."
- **Must pass:**
  - "Most roofs last 20 to 25 years."
  - "We use a third party lender: 9.99% APR, no money down, subject to credit approval."
  - "Rates hold for 30 days." in a financing section.

**KK19-F1d: the service-name carve-out, accepted only for "monthly".**
- As built, a credit word inside any record service name or price label is left out of the test. So these real credit payments pass, against a record carrying financing, a service named "Payment plans", and price labels "Payment plan" and "Roof financing, monthly":
  - "Payment plans: $150 a month."
  - "Payment plan: $150 a month."
  - "$150 a month on a payment plan."
  - "Roof financing: $199 a month."
  - "Pay-as-you-go repairs: $150 a month."
  - "Payment plans at $49 a month." Here the $49 matches a different, monthly maintenance price.
- Each states a payment amount, a 12 CFR 1026.24(d)(1) triggering term, with no payment schedule on record.
- **Fix.** The carve-out removes only the word "monthly" from a record service name or price label. Financ*, loan, loans, lender, credit, APR, interest, pay, payment and payments are never removed.
- **Must block:** the six sentences above, against that record.
- **Must pass:**
  - "Monthly bookkeeping: $450 a month." and "Payroll at $220 a month.", against tallypine's record.
  - "Monthly roof maintenance: $49 a month.", against the record above.
- Tallypine's copy need not change.

**Probed and holding.**
- **A1:** holds. "The company is 30 years old.", "This business is 25 years old.", "Pete's shop is 30 years old.", "A 30-year-old family business.", "Our crew is 30 years old." and "Acme is 30 years old." block. The class (a) must-pass list passes.
- **E3b:** holds for money, percentages and counts. "Your new roof runs $9,500.", "Your repair is covered for 5 years." and "Most of your neighbors saved 30%." block.
- **The tallypine carve-out case:** "Monthly bookkeeping, financed at $450 a month.", "Monthly bookkeeping payments of $450 a month.", "Monthly bookkeeping on credit, $450 a month." and "Payroll: pay $220 a month." all block. The carve-out does not let a credit word through when that word sits outside the record name.
- **P1b:** "Thousands of satisfied Warren homeowners." and "Hundreds of happy repeat customers." block. The residuals are labeled [I], with no deadline: "Dozens of Warren and Macomb families.", "Thousands of the best roofs." and "Hundreds of very happy local families." The round-number warning still reaches them, and further reach is enumeration.

**Close.** KK15-P1 closes when E3c lands. KK17-F1 closes when F1c and F1d land. This office then re-probes them against these must-block and must-pass sets alone.

**Deadline.** Both stay on the kk15 deadline: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll.

**Still carried from kk18.**
- The stored-version dry run of `gateServedBytes`.
- Superseding the stored vandenberg versions before `/site` is shown outside The North.
- Tallypine's re-record before the gallery flag flips.
- The [I] items.
- ADR-0026, awaiting Brendan.

## Ruling 2026-09-30 (sprint kk18): P1 on, F1, P1b, P3c

**What this office reviewed.** The pushed commits 917c1b1 and f324f7d:
- `src/lib/industry/{offers.ts,offers.test.ts}` and `src/lib/pipeline/{qa.ts,qa.test.ts}`;
- the tallypine and vandenberg hand edits and their README notes;
- docs/07 and the journal.

**How it was run.** Files mode, 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- **Suites:** industry, pipeline, site and `_lib/sites` gave 49 files, 1263 passed and 39 skipped.
- **Fail first:** confirmed. The new tests fail on 917c1b1's parent in a detached worktree: 9 failed, 108 passed.
- **Replay:** this office replayed 696 probe pairs (a sentence against a record) from kk12 to kk17. Every sentence that moved from block to pass is one kk17 ruled should pass.
- **New probes:** 57 sentences, run through `runQaGate` with its defaults.

**Merge of both commits: PASS. P1 stays on.** Switching it on only adds blockers compared with the prior HEAD. All seven fixtures pass with no finding.

**KK15-P1 is not closed, and neither is KK17-F1.** The three fix-now items below are each small. Each needs a planted test that is red on f324f7d first.

### Fix now

**KK18-E3b, the E3 exemption is too wide (this office's own kk17 wording).**

*The problem.* E3 exempts any number in a sentence that has "you" or "your" and no business word and no offer word. It is not limited to time, and not limited to advice. So invented prices, durations and warranty terms pass the full gate against vandenberg's record. Each of these passes today:
- "Your new roof runs $9,500."
- "Your repair: $450 to $900."
- "Your new roof goes on in 1 day."
- "Your repair is covered for 5 years."
- "Your roof will be done in 3 days."
- "Your neighbors paid $8,000 on average."
- "Most of your neighbors saved 30%."

*The fix.* E3 applies only to an M1 time span. It also needs one of two things: the word "yourself" in the sentence, or a first word from this closed list: wait, try, let, allow, give, plan, keep, check. The offer-word and business-word exclusions stay as they are.

*Must block:* the seven sentences above.

*Must pass:*
- "Try doing it yourself for three months first."
- "Wait 30 days before you paint new siding."
- "Give new caulk 2 days to cure." This was a false blocker in kk17 and now passes.

**KK18-A1, class (a) names the business with nouns as well as pronouns.**

*The problem.* These pass an empty record:
- "The company is 30 years old."
- "This business is 25 years old."
- "Pete's shop is 30 years old."
- "A 30-year-old family business."

*The fix.* `namesTheBusiness` also reads company, business, firm, shop, outfit, crew and team.

*Must block:* the four sentences above.

*Must pass:* the kk17 class (a) list.

**KK18-F1b, repayment periods the record holds, and service prices.**

*The first problem: F1 misses the wording most likely to be copied from a record.* Against vandenberg's financing text ("9.99% APR, up to 84 months, no money down"), each of these passes:
- "84 months to pay."
- "Spread it over 84 months."
- "84-month financing."
- "Up to 84 months."
- "Take up to 84 months."
- "Terms up to 84 months."
- "Pay it off in 84 months."
- "9.99% for 84 months."

"Up to 84 months" and "Terms up to 84 months" pass even inside a financing section. P1 does not catch them, because 84 months is on record. This is the kk16 vandenberg case again: 1026.24(d)(1) says a period of repayment triggers disclosures.

*The first fix.* F1 reads a month or year span as a period of repayment in two places, unless E1 exempts it:
- anywhere in a financing section;
- in any sentence that holds a credit word: financ*, loan, loans, lender, credit, APR, interest, pay, payment, payments or monthly.

F1 also reads "N-month" or "N-year" directly before financing, loan, term or terms.

*The second problem: past-letter support.* A monthly price on record counts as a service price, not a credit payment. That is accepted only where the sentence holds no credit word. Today "Finance your cleanup at $450 a month." and "A loan at $450 a month." pass against tallypine's record.

*Must block:* the ten sentences above.

*Must pass:*
- "We use a third party lender: 9.99% APR, no money down, subject to credit approval."
- "Bookkeeping from $325 a month." and "$450 a month.", both against tallypine's record.
- "Most roofs last 20 to 25 years." outside a financing section.

### Accepted

- **P1 classes (b) to (d) as built:** accepted, apart from E3b.
- **Class (a):** accepted, apart from A1.
- **KK17-P3c: PASS.** The decimal-plus-unit rule and the backtracking fix are accepted. So is the narrowed percentage rule. It lets "98% positive reviews.", "Our reviews are 98% positive." and "A 98% satisfaction rating." out of P3, but P1 blocks each of them at the gate, because no percentage outside the money fields is ever supported. No production caller turns P1 off. Only `served-gate.ts`, `run.ts` and `fixture-samples.ts` call the gate, and none passes null. Add a gate-level pin that "98% positive reviews." blocks by some rule, with P1 on by default. This is part of the E3b commit.
- **KK17-P1b: PASS.** "Hundreds of roofs across Macomb" and "Hundreds and hundreds of roofs" block. The one residual carries: "Thousands of satisfied Warren homeowners." has two words between the count and the noun.
- **The vandenberg follow-up hand edit ("instead of $11,000 to $19,000"): accepted.** Both are record ranges, and the README notes it.
- **The tallypine hand edit: accepted.** The gallery condition stands: tallypine is re-recorded before `SAMPLES_GALLERY_APPROVED` flips.
- **`claimNumbers: null` to turn P1 off: accepted.** No production path uses it. Any new caller that passes null comes here first.

### What the switch changed for stored sites

`gateServedBytes` runs `runQaGate` with its defaults. So every promote, regenerate candidate and owner photo re-dress now runs P1 over stored pages. A stored version written before P1 can now fail its promote. For the stored vandenberg versions carrying "$189 a month", that is the right result.

Before the first real customer's site is promoted, the queen runs `gateServedBytes` as a dry run over every stored ready version and records the counts in the journal, without slugs. Any version that fails is regenerated or superseded. This office does not read the live database.

### Status

**Closed:**
- KK15-P2 (kk16) and KK15-P3 (kk17).
- KK16-P2a, KK16-P2b and KK16-P3b.
- KK17-P3c.
- KK17 classes (c) and (d).
- The KK17 switch-on condition.
- The KK17 copy decisions.
- The kk16 vandenberg payment finding, in the files.

**Carry to the kk15 deadline** (before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll):
- KK18-E3b and KK18-A1. These close KK15-P1.
- KK18-F1b. This closes KK17-F1.
- The P1b residual.
- The stored-version dry run above.
- Superseding the stored vandenberg versions that still say "$189 a month", before `/site` is shown to anyone outside The North.

**Standing, not deadlines:**
- KK13-N1, KK14-N2 and comparatives with no rank word stay [I].
- Tallypine's re-record before the gallery flag flips.
- ADR-0026 awaits Brendan.

## Ruling 2026-09-30 (sprint kk17): P1 switch-on

**What was reviewed.** Pushed commit 3551964: `src/lib/pipeline/{qa.ts,qa.test.ts}`, `src/lib/industry/{offers.ts,offers.test.ts}`, vandenberg's `pages/home.json` and new README, docs/07, and the journal entry.

**How it was run.** Files mode, 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files.
- The industry, pipeline and site suites: 30 files, 1059 passed.
- Fail first is confirmed. The new tests, run against 3551964's parent in a detached worktree, fail on every must-block case.
- The 580 probe pairs from kk12 to kk16 (a sentence and a record each) were replayed. 25 moved from pass to block. 3 moved from block to pass, and all three are the ones ruled in kk16: "Rated 4 for impact.", "Our best work happened in 2024." and "Our most common job is a leak repair."
- No offer-scan finding changed on the 1812 fixture strings.
- This office probed a further 124 sentences, reading P1 directly with P1 switched on.

**Merge of 3551964: PASS.**

### P3 and P3b: PASS. KK15-P3 is closed.

All fifteen kk16 must-block sentences block. The must-pass list passes.

**The departure is accepted.** N/10, "N out of 5 or 10", "five out of five", "ten out of ten" and "perfect score / rating(s) / 5" now block on their own. This office's own must-block list needed that.

**KK17-P3c, no deadline, before the measured live run.** These are false blockers. The direction is safe, but each one costs a `qa_failed`:
- "A 2.5 hour job on average."
- "Our review of your roof takes 1.5 hours."
- "We review every 2.5 ton unit."
- "Rated 4.5 for fire resistance."
- "98% humidity rots decks; we review attics each fall."

The fix:
- A decimal directly followed by a unit word is a measurement, not a score. The unit words are the list in the `rated N` rule, plus ton, tons, kW and hour.
- The percentage rule needs "of" and then reviews, reviewers, customers or clients within three words.

"9 out of 10 roofs we inspect need flashing work" keeps blocking. It is an invented statistic.

### P2, P2a and P2b: PASS.

**The our/my exemption is accepted, and so is the kk15 pin flip.** "Our most trusted technician is Pete." ranks the business against itself.
- These block: "Our best-in-class crew.", "Our top-rated crew.", "Our crew is the best in Warren." and "Our best in Warren."
- P2a holds.

**P2b's extra exclusions (suggest, invest, harvest and the like) are accepted.** They are not adjectives, and no superlative sits on the list.
- These block: "The cheapest roofer in Warren", "The finest craftsmanship", "Warren's friendliest roofer" and "The newest roofing company in Warren".
- Accepted false blocker: "The lowest price is not always the best value."

### The vandenberg financing line: not acceptable as written.

The line is "We use a third party lender: 9.99% APR for up to 84 months, no money down. Terms depend on credit."

**Why.** Reg Z's advertising rules bind every advertiser, not just creditors: "All persons must comply with the advertising provisions in §§ 1026.16 and 1026.24, not just those that meet the definition of creditor" (comment 2(a)(2), read today at consumerfinance.gov).
- "Up to 84 months" states a period of repayment. That is a triggering term under 12 CFR 1026.24(d)(1).
- A triggering term requires the down payment, the terms of repayment and the APR (1026.24(d)(2)).
- "Terms of repayment" means the payment schedule (comment 24(d)(2)), for example "48 monthly payments of $27.83 per $1,000 borrowed". The record holds no schedule, so this line cannot carry one.
- "No money down" does not trigger. The commentary to 24(d)(1) says statements such as "no downpayment" do not.
- "Terms depend on credit" beside a single flat APR invites the 24(a) question. That rule says an advertiser "may not advertise a very low annual percentage rate that will not in fact be available".

**Replacement, by hand, with a README note:** "We use a third party lender: 9.99% APR, no money down, subject to credit approval."
- It states only record terms.
- It uses "APR", which 1026.24(c) permits.
- It has no triggering term.
- It keeps a figure, so `pricing empty-financing-section` passes. This office ran it against vandenberg's record and it passes.

That the business is fictional does not change the answer. This fixture is what `/site` replays for every generation, and it is what the generator learns to imitate.

**Stored copies.** Previously stored vandenberg versions keep the false "$189 a month" sentence. The queen supersedes or regenerates every stored vandenberg version before `/site` or that demo is shown to anyone outside The North. This office has not read the live database and does not.

**KK17-F1, with the kk15 deadline** (industry-analyst, `offers.ts`). The financing row reads the 1026.24(d)(1) triggering terms in model copy:
- a payment amount;
- a number of payments or a period of repayment;
- a finance charge amount;
- a required down payment amount.

Any of these blocks unless the record's `financing` text itself states the full payment schedule. A rate in model copy must be written "APR" or "annual percentage rate".
- **Must block:** "Up to 84 months to pay.", "$150 a month.", "Pay over 60 months at 9.99% APR.", "10% down."
- **Must pass:** "9.99% APR, no money down, subject to credit approval.", "Financing available through a third party lender" (when the record carries financing).

### P1: switch it on once these land

**Class (a), a thing's age: exempt, but only when the business is not the subject.** The exemption applies when:
- "old" follows the span as the next word, or as "-old" in "25-year-old"; or
- "older than", "younger than" or "newer than" sits directly before the span;

and, in both cases, the sentence holds none of: we, we're, us, our, or the displayName's name word.

This office found that the tenure rows already let the business-subject form through on an empty record: "We are 30 years old.", "Acme is over 30 years old.", "Our company is 25 years old." and "Acme Roofing: 30 years old and still climbing." all pass today. The F1 "old" exemption does not read the subject. P1 with this rule closes them.
- **Must block:** those four sentences, and "We're a 25-year-old family shop."
- **Must pass:** "If the roof is under twenty years old, a repair usually holds.", "Gutters older than fifteen years usually leak at the seams.", "A roof that is 30 years old.", "A 25-year-old roof.", "If your roof is 20 years old."

**Class (b), advice to the reader: exempt under E3.** E3 applies when the sentence holds you, your or yourself, and none of the following:
- we, us, our, or the name word;
- an offer or term word: free, guarantee, guaranteed, warranty, pay, payment, payments, financing, APR, off, save, discount, trial, refund, get, receive.

- **Must pass:** "Try doing it yourself for three months first.", "Wait 30 days before you paint new siding."
- **Must block:** "You get 30 days to pay.", "Your first 30 days are free.", "You will have us out within 1 hour."
- **Accepted false blocker:** "Give new caulk 2 days to cure." It has no "you". A general imperative test would be a word list, and this office will not start one.

**Class (c), a remaining lifespan: E1 widens.** Hold, holds, held and "good for" join E1's words. A span written "N more <unit>" or "another N <unit>" is exempt unless "than" follows it in the sentence.
- **Must pass:** "If a repair will hold five more years we will say so.", "Most furnaces are good for 15 to 20 years."
- **Must block:** "We've been roofing Warren for 5 more years than anyone."

**Class (d), insurance limits: supported.** `insuranceLiability` joins the money fields.
- **Must pass:** "$2,000,000 in liability coverage." with "$2,000,000 general liability" on record.

**What went past the letter is accepted, support only:** technicians counted by role, and "Open 24 hours" held by round-the-clock hours. Leaving a bare four-digit year to the tenure rows is also accepted.

**KK17-P1b, with the kk15 deadline.** Plural round counts bound to M4 are claim numbers with no value, so they never match the record. They pass today:
- **Must block:** "Hundreds of happy families.", "Thousands of roofs.", "Dozens of Warren homes."

Today the gate only warns on "hundreds of".

**Switch-on condition.** Flip `CLAIM_NUMBERS_ON_BY_DEFAULT` to true once all of the following hold:
- (a) to (d) are built, each red first;
- the three true positives below are fixed;
- the six samples and vandenberg pass with P1 on;
- the proof lists every remaining P1 finding across the fixtures, and there should be none.

P1b and F1 may follow. They are not conditions of the flip.

### The true positives: copy decisions

**Tallypine, home trust bar.** The value "118" stays. The label "clients since 2015" becomes "jobs completed", which is the record's own measure (`jobsCompleted`, 118). Checked: it passes the gate.
- A hand edit is allowed now, with a note in `src/lib/pipeline/__fixtures__/tallypine-bookkeeping/README.md`.
- **Condition:** `SAMPLES_GALLERY_APPROVED` does not flip until tallypine is re-recorded through the handoff channel. The gallery intro says "We built each site the way we build a real one", and a hand-corrected page was not built that way.

**Vandenberg, home services section.** The heading "Four things, one crew" and the body "The same people do all of it." both state what the record does not. The body is an unrecorded claim that no subcontractors are used, which the gate does not read.
- The heading becomes "Four services. The owner is on every job." This is the record differentiator.
- The body becomes "Pete looks at every roof and is on site while the work happens." This is from the owner's bio.
- Both pass the gate against vandenberg's record.

**Vandenberg, roof-replacement FAQ.** "How long does it take?" / "Most houses here are one or two days." states a duration the record does not hold.
- Replace the item with one the record answers: "When can you come look?" / "Usually the same week. We go up on the roof, not just the driveway." The answer is methodology step 1, verbatim.
- If the section keeps its minimum without the item, deleting it is also acceptable.

These are hand edits to vandenberg, noted in its README, as done for the financing line. There is no handoff record to re-record, and vandenberg is not a sample.

**Deadline.** F1 and P1b carry the kk15 deadline: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll. P1 switch-on is due by the same date.

## Ruling 2026-09-30 (sprint kk16): P3, P2, P1 scope

Reviewed pushed be520d8 (`src/lib/pipeline/{qa.ts,qa.test.ts}`, `src/lib/industry/{offers.ts,offers.test.ts}`, docs/07, the journal entry) and ADR-0026 (Proposed).

**How it was run.** Files mode, 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. Industry and pipeline: 27 files, 1013 passed.

**Fail first.** Confirmed. The new tests, run against be520d8's parent in a detached worktree, give 2 failed and 88 passed. The two that fail are the P3 and P2 must-block tests.

**Probes.** This office ran 580 pairs of a sentence and a record, split between the kk12 to kk15 sets and 109 new sentences. It ran them against the parent and against be520d8: 47 moved from pass to block, and none moved from block to pass. On 1812 fixture page strings, no offer-scan finding changed.

**Merge of be520d8: PASS.** It only adds blockers.

### KK15-P3, no rating in written copy: BLOCK, one fix now

A review score stated the way sites most often state it passes the full gate. Against the P3 test record, each of the following passes:
- "4.9 on Google."
- "A 4.9 Google rating."
- "Google rating: 4.9."
- "Our Google score is 4.9."
- "Customers rate us 4.9."
- "Homeowners give us 4.9."
- "A 4.9-rated roofer."
- "Perfect 5.0 on Google."
- "Top-rated with a 4.9."
- "Five out of five from Warren homeowners."
- "10/10 would hire again."
- "A perfect score on Angi."
- "Rated excellent on Google."
- "Near-perfect ratings on every platform."
- "98% of reviewers recommend us."

A Google score typed into a stored site is either invented (INV-9) or Maps content at rest (INV-6, INV-21). The second puts the Cloud project at risk for every tenant. P3's class is "a review score", and a decimal score next to a platform name is that class, not a new phrasing.

**KK16-P3b, fix now** (pipeline-engineer, `src/lib/pipeline/qa.ts` `RATING_IN_COPY`, with a planted test that is red on be520d8 first). Four changes:
1. A score blocks when its sentence also holds a rating word or a review platform. A score is:
   - a number from 1.0 to 5.0 with one or two decimals;
   - "N/10";
   - "N out of 5", "N out of 10", "five out of five" or "ten out of ten";
   - "perfect score", "perfect rating" or "perfect 5".

   The rating words are: rate, rates, rated, rating, ratings, score, scores, review, reviews, reviewer, reviewers, stars, average, give us and gave us. The platforms are those in A5's `PLATFORM` list, plus Trustpilot.
2. "Rating" or "ratings", or "rated" plus one word, followed by on, by or from and a platform, blocks.
3. A percentage in a sentence that holds review, reviews, reviewer or reviewers blocks.
4. "For" joins the unit exemptions after "rated N", which fixes the false blocker "Rated 4 for impact."

**Must block:** the fifteen sentences above.

**Must stay passing:**
- "A 3.5 inch gutter."
- "A 2.5 ton unit."
- "Energy Star rated windows."
- "Rated 4 for impact."
- "A Class 4 impact rated shingle."
- "Shingles rated for 130 mph winds."
- "Leave us a review on Google."
- "Read our reviews on Google."

**Accepted false blockers:** "5-star service." and "Five-star hotel standards on every job."

P3 closes when P3b lands and this office re-probes it.

### KK15-P2, rank and honor words: PASS

The describes-the-business test works as specified.
- Blocked: "Best roofer in Warren", "Macomb's leading roofing company", "Most recommended roofer", "Warren's most trusted name in roofing", "Acme is Warren's #1", "Top 10 roofers in Macomb" and "The area's most experienced crew".
- Passed: "The best time to replace", "Top of the line", "Most of our clients", "The leading edge", "Top 3 signs" and "Every winner gets a hat".
- A record holding the same phrase supports the copy.
- Deferring to the award and honor rows is accepted.

**The two flagged lines.**
1. **"Best price under 2000 dollars.": the block stands.** "Best price" claims a price better than competitors'. No record can carry that without its substantiation. P1 below also reads "2000 dollars" against the record.
2. **"Our best work happened in 2024.": a false blocker.** A rank word directly after the business's own possessive ranks the business against itself. That states no fact about anyone else.
   - The fix (industry-analyst): best, top, most and favorite directly after our or my do not read as rank, unless the next word is in, of, around, anywhere or ever, or the word is hyphenated into "-in-class" or "-rated".
   - **Must pass:** "Our best work happened in 2024.", "Our most common job is a leak repair.", "Our top priority is a dry house."
   - **Must block:** "Our best-in-class crew.", "Our top-rated crew.", "Our crew is the best in Warren."

**Carries, with the kk15 deadline** (industry-analyst, `offers.ts`):
- **KK16-P2a, the lexicon's own misses.**
  - An adverb between the copula and the word: "We are simply the best.", "We're truly #1."
  - A statement that is only the phrase: "The best."
  - A BBB grade in either order anywhere in a sentence naming the BBB: "A+ BBB rating.", "Rated A+ by the BBB."
- **KK16-P2b, superlatives ending in -est.** Any adjective ending in -est gets the describes-the-business test as "best" has it. Excluded: honest, modest, earnest, interest, latest, forest, west, rest, test, guest, request, nest. It must be followed within three words by a head noun, or by "in" and a capitalized place.
  - **Must block:** "Fastest response in Macomb.", "The oldest roofer in Macomb." (a heritage claim), "Largest roofing company in Macomb County.", "Lowest prices in Warren.", "Highest quality roofing in Warren."
  - **Must pass:** "The honest answer is a repair.", "The latest code requires ice shield.", "The easiest fix is a new boot." (easiest has no head noun).
- **Not carried, [I], watch for them in real output:** comparatives with no rank word ("Nobody beats our prices", "No one in Warren does it better", "Unmatched workmanship", "First choice for Warren homeowners"). Per the kk15 ruling, a row for them waits for wording seen in generated output.
- **Accepted false blocker:** "Elite Service shingles from GAF."

### KK15-P1 scope: the ruling on the six questions

P1 reads **claim numbers**, not every number. A claim number is a numeral or number word bound to one of four measures, directly, hyphenated ("10-year", "24-hour") or with one adjective between:
- **M1, time:** year, yr, month, week, day, hour, hr, minute, min.
- **M2, money:** "$" before the number, or dollars, cents or k after it.
- **M3, percent:** % or percent.
- **M4, business quantity**, a closed list that industry-analyst owns and this office reviews: jobs, projects, roofs, homes, houses, customers, clients, patients, families, homeowners, businesses, installs, installations, repairs, employees, staff, technicians, techs, crews, trucks, vans, locations, offices, towns, cities, communities, counties, awards, certifications, generations.

A number bound to nothing on the list is out of scope. The scan reads every string the offer scan reads, trust signals joined.

1. **Pronoun "one": out of scope.** Unbound, as in "less than a built one", "included in each one" and "Two engines cost more than one". "One year" or "one visit" is read only if its word is on M1 to M4.
2. **Hypothetical and product quantities: out of scope when unbound.** That covers "Two engines", "For one or two people", "a 30 or 36 inch vanity" and "Many last two or three seasons". "Season" is deliberately not on M1. When bound to M1, a span about a thing or an interval is exempt by **E1**: last, lasts, lasted, lasting, life, lifespan, rated, every or after within three words before the span, or `SPAN_EXEMPT_BEFORE` holding ("Most roofs last 20 to 25 years", "every 3 years"). Customer voice is exempt by **E2**: an FAQ item's title, in full ("I am two years behind. Is that too far?"). The customer's words are not the business's claim. Answers are not exempt.
3. **911 and similar: out of scope.** They are unbound. So are phone numbers, street numbers, ZIP codes, licence and model numbers, code sections and times of day ("8 to 5", "until 8"). "Open 24 hours" is bound and read, and the always_open row reads it as well.
4. **Counts derived from the record: supported.** They are supported when they equal the length of the record list their noun names. Services is read as services. `serviceAreas` is read as towns, cities, communities, counties or areas. `people` is read as staff, employees, technicians or team members. `certifications` and `brands` are read as themselves. A count the M4 list does not bind, such as "Two lines" or "five steps", is out of scope already. A span from `yearFounded` is supported only through the tenure rows' arithmetic, never by P1 itself.
5. **Value alone is weak: the value and the measure must match together.** A claim number is supported only by a fact string, or a typed field, that holds the same value bound to the same measure family.
   - "2 hours" needs "2 hours", "two hours" or "2-hour" in one fact string.
   - `jobsCompleted` supports M4 work nouns (jobs, projects, roofs, homes, installs, repairs), and nothing else.
   - `yearFounded` supports a four-digit year.
   - `responsePromise` supports M1 only.
   - A "2" in a response promise never supports "2 trucks". This removes the need for any rule special to 1 to 3.
6. **Prices and dollar amounts: in scope.** A dollar amount is supported only when it equals a `priceRanges` low or high, the `diagnosticFee`, or a dollar value in `financing`, `warranty` or a free offer's terms. A range is checked at both ends. A computed or example figure (a monthly payment, a total, a saving) is supported only when the same figure is on record. A percentage follows the same rule: "9.99% APR" needs 9.99% on record, and "0% APR" needs 0% on record. **Accepted false blockers:** an amount strictly inside a record range ("A $14,000 roof"), and "$0 down" against "no money down".

**Fits either ADR-0026 outcome.** P1 takes the set of support fields as a parameter. Under contract 1 it is the whole record. Under contract 2 it is the record minus `TEMPLATE_OWNED_FIELDS`, so a warranty term or a span in model copy blocks, as ADR-0026 decision 4 says. Nothing else in P1 changes between the two.

**P1 test record for the planted tests.** displayName Acme Roofing; `jobsCompleted` 1412; one `priceRanges` entry of 11000 to 19000; `financing` "Third party financing, 9.99% APR, up to 84 months, no money down"; `responsePromise` "We call back within 2 hours"; `warranty` "10 year workmanship warranty"; `serviceAreas` Warren, Sterling Heights and Roseville; two `people`; no `yearFounded`.

**Must block:**
- "Over 1,500 roofs replaced."
- "A $14,000 roof runs about $189 a month at 9.99% APR over 84 months."
- "We call back within 1 hour."
- "98% of customers would hire us again."
- "Roof replacements from $9,500."
- "0% APR for 12 months."
- "Serving 12 communities in Macomb County."
- "Our 6 technicians are licensed."
- "We finish most roofs in 1 day."
- "Save up to 30% on energy bills."
- "2 trucks on the road every day."
- "Best price under 2000 dollars."

**Must pass:**
- "Call 911 first."
- "Two engines cost more than one."
- "It will cost less than a built one."
- "Two lines, both built here."
- "For one or two people on a simple schedule, often yes."
- "Many last two or three seasons."
- "If a stock 30 or 36 inch vanity fits, it costs less."
- "Most roofs last 20 to 25 years in Michigan."
- "Replace the anode rod every 3 years."
- "Roof replacement runs $11,000 to $19,000."
- "9.99% APR for up to 84 months, no money down."
- "1,412 roofs since we started."
- "We call back within 2 hours."
- "We serve Warren, Sterling Heights and Roseville, three cities in Macomb County."
- The FAQ title "I am two years behind. Is that too far?"
- "Open weekdays 8 to 5."
- "10-year workmanship warranty." (contract 1; under contract 2 it must block)

**Proof:** list every P1 finding on the six samples and on vandenberg, each labeled a true or a false positive, and this office rules on each. The only true positive this office expects is the one below.

### Finding: vandenberg states a false monthly payment (INV-9)

`src/lib/pipeline/__fixtures__/vandenberg-roofing/pages/home.json` line 245 reads "A $14,000 roof runs about $189 a month at 9.99% APR over 84 months with no money down."
- The record holds neither $14,000 nor $189.
- The arithmetic is wrong. $14,000 at 9.99% over 84 months is $232.34 a month. $189 is roughly the payment over 120 months.
- A monthly payment is a trigger term in credit advertising (12 CFR 1026.24(d)), and an advertisement may state only terms that actually are or will be arranged (1026.24(a)).

Vandenberg is fictional and not in the sample gallery, so no real consumer is harmed. It does show that the generator writes computed financing figures and that the gate passes them. P1 rule 6 blocks it.

**Smallest fix:** before vandenberg's home page is shown to anyone outside The North, drop the example sentence at its next re-record, or re-record it with the payment taken from the record. No payment figure is on record today, so the correct result is no figure.

**Deadline.** P1, P2a, P2b and P3b carry the kk15 deadline: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll.

## Ruling 2026-09-30 (sprint kk15): KK14 carries

Reviewed pushed 43fe429: `src/lib/industry/{offers.ts,offers.test.ts}`, docs/07 and the journal entry. `src/lib/industry` and `src/lib/pipeline` are unchanged at e22c5f5.

The run was in files mode on 2026-09-30, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset and DATA_BACKEND=files. Industry and pipeline: 27 files, 1009 passed.

Fail first is confirmed. The new `offers.test.ts`, run against 6060aef in a detached worktree, gives 5 failed and 68 passed. The five failures are the must-block tests.

This office probed 471 pairs of sentence and record of its own against 6060aef and 43fe429. 84 moved from pass to block, and none moved from block to pass. On the 1812 fixture page strings, no finding changed, against each fixture's own record or against an empty one.

`foldTypography` is called only inside `offers.ts`. So the S1 rewrite of "yrs" to "years" changes what the gate reads, and never what a page shows.

**Merge of 43fe429: PASS.** The change only adds blockers.

**Each carry.**
- **KK14-S1: PASS.** "30 yrs in Warren", "Over 30 yrs.", "30+ YRS" and "25+ yr. track record" block. "1 yr on parts and labor" still passes against its own record. The fold rule that keeps a period before a capital is accepted. Residual: an abbreviation with no space before it ("30yrs in business", "30yr") passes.
- **KK14-F4c: PASS.** Keeping the win-word list beside the structural rule is accepted, for the reason the engineer gives. "Finalist and victor", "which we clinched", "took the top spot" and "We won, and were a finalist" all block. The four must-pass nominations pass. Residual: a win claimed *before* the nomination passes, as in "Victors: 2023 Angi Super Service Award finalist.", "Top spot, 2023 Angi Super Service Award finalist.", "Chosen over every other 2023 Angi Super Service Award finalist." and "Clinched: Finalist for the 2023 Angi Super Service Award."
- **KK14-W1b: PASS.** Century and forever are accepted. "Lifetime" against a record that says "forever" is a false blocker, and it is accepted. Residual: "A warranty that lasts as long as you own the home.", "Unlimited warranty." and "No-expiration warranty." pass against a one-year record.
- **KK14-H11: PASS.** The exclusions are accepted, and so is reading the displayName after a leading article. "Roofing Warren 30 years", "Keeping Warren dry 30 years!" and "Acme roofs have lasted for over 30 years" block. Two false blockers are accepted: "Our shingles keep working 30 years." and "We recommend replacing water heaters at 10 years." A later change may add "at" to the exclusions.
- **KK14-A5: PASS.** The platform-anchored rule and the stricter ranking row are accepted. Every sentence the kk14 ruling named blocks. The "of the Year" row leaves "time of the year" alone. A record holding the same honor supports it. Residual: "Best Roofer in Warren.", "The #1 roofer in Macomb County.", "Warren's top-rated roofer.", "Highest rated roofer in Macomb.", "Macomb's most-reviewed roofer.", "Top 1% of Angi pros.", "A+ BBB rating.", "Rated 5 stars on Google." and "5-star rated on Google." all pass an empty record through the full gate. No universal banned-copy entry catches them.

**KK14-N2 stays labeled [I], and so does KK13-N1.** Nothing is fix-now.

**The pattern list has reached small returns. Stop enumerating.** Over five rulings, every round has closed what it named, and every round's own probe found about as many new wordings as it closed. The residuals above are the same claims in new words. The cost of each round is now higher than what it returns. That is not a fault in the engineering. A list of phrasings of a claim cannot be completed. The phrase rows stay, because they give precise findings and they are pinned. Three structural rules replace further enumeration. Each checks the claim's content, not its wording. Each carries the deadline KK7-H had: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll.

- **KK15-P1, numbers come from the record.** Every number in model-written copy must equal a number in `business_facts`, read in digits or words. This covers counts, years, spans, percentages, money, durations and terms. Exempt, as a closed list: a number with a physical unit (inch, foot, sq ft, mph, amp, volt, gallon, BTU, psi, degree), and the number an FAQ question quotes back in the customer's own voice. This office measured the cost on the six recorded samples. There are 166 distinct numbers, and about 5 of them do not trace to the record. Those are the product sizes "30 or 36 inch", "two years behind" in a question, "under twenty years old" in a repair answer, and a worked example of "$14,000" and "$189 a month". P1 blocks every tenure, span, warranty-term and "top N%" wording in five rulings of probes without one more phrase. Owners: pipeline-engineer for the gate in `src/lib/pipeline/qa.ts`, and industry-analyst for the exempt unit list. This office reviews the exempt list before it merges.
- **KK15-P2, rank and honor words come from the record.** Take a closed lexicon: best, #1, number one, No. 1, top, top-rated, highest-rated, most (as in most-reviewed or most trusted), leading, favorite, elite, preferred, winner, award, finalist, of the Year, and "top N". Where one of these words describes the business, its people or its work, it needs a fact string that contains the same word in the same phrase. A word used in plain copy passes, like "top of the line" or "the best time to replace". That lexicon is closed in a way that phrasings never are. Owner: industry-analyst.
- **KK15-P3, no rating in written copy, ever.** A star rating, a review score or a count of reviews ("5-star rated", "Rated 4.9 stars", "200+ five-star reviews") never appears in copy the model writes. It renders only from the ProofFeed, as trust signals already must. No `business_facts` field can support one. It is either invented (INV-9), or it came from Google and is then Maps content persisted in a stored site (INV-6 and INV-21). This one is the most urgent of the three, and it is small. Owner: pipeline-engineer, `src/lib/pipeline/qa.ts`.

**The recommendation behind all three, for the architect and Brendan to decide.** The strongest fix sits upstream of the gate. Heritage, honors, warranty terms and ratings render from structured facts through fixed templates: "Since {yearFounded}", `warranty` verbatim, the honors on record verbatim, and ratings from the ProofFeed. OFFER_RULE then tells the model not to state any of these in free text. The gate would then check a rule the model was told, not guess at what it might write. That is an ADR decision, not a compliance ruling. This office asks that it be taken before the measured live run.

**From here, this office probes by class, not by sentence.** A new phrase row is justified only by wording seen in real generated output, whether from the handoff channel or the measured API run, and not by synthetic probes. The proof for P1 to P3 is the fixture corpus, the kk11 to kk15 probe sets replayed with no block moving to pass, and a run over the first real generations.

## Ruling 2026-09-30 (sprint kk14): KK7-H close

Reviewed pushed 6060aef (`src/lib/industry/{offers.ts,offers.test.ts}`, `src/lib/pipeline/{qa.ts,qa.test.ts}`, docs/07's heritage and offers sections, the journal entry). Files mode, run 2026-09-30, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset, DATA_BACKEND=files. Industry and pipeline: 27 files, 999 passed. Fail first confirmed: the new `offers.test.ts` and `qa.test.ts` run against ae88d96 in a detached worktree give 10 failed and 66 passed. The 10 are every must-block test, the qa join test included.

This office probed 349 pairs of sentence and record of its own against ae88d96 and 6060aef: 115 moved from pass to block, none moved from block to pass. Every must-block and must-pass sentence in the kk13 ruling gives the result it names. On 1812 fixture page strings, no finding changed against each fixture's own record. The strings that changed against an empty record are the warranty-term lines, which now need a warranty on record, as ruled.

**Merge of 6060aef: PASS.** The change only adds blockers.

**KK7-H: CLOSED.** F4b and F2b are met and re-probed. H6S, H9, H10, A3, A4 and W1 are met to their specs.
- A win word anywhere in the sentence now voids a nomination reading.
- "For over 30 years", "for decades" and "30+ years" after a participle all block.
- "Warrantied", and "warranted" before for, against or to, reach the warranty row. "If a second look is warranted" passes.
- A trust signal is read as value then label. Option (b), exemption by sourceField, was not built.

**Where 6060aef went past the kk13 letter.**
1. A3's named platform list (HomeAdvisor Elite Service, Top Rated and Most Trusted; Thumbtack Top Pro; Angi Super Service; Nextdoor Fave): **accepted.** It only adds blockers, and "Find us on HomeAdvisor" still passes.
2. W1 also reads months and days: **accepted.** "12 months" against "1 year" is an accepted false blocker, the safe direction.
3. H9 cancels the exemption when our, we or us comes with a perfect or past verb: this was in the kk13 spec. It is met, and "We install roofs that last for decades" still passes.
4. `honorSupported` now returns true when no name is left after the lead words are removed. This is **accepted** because it loosens nothing. Every sentence it reaches was unread before 6060aef. The gap it leaves is KK14-A5 below.

**Found in this probe, to BACKLOG.** The first five carry the deadline KK7-H had: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll. Each passes an empty record today and passed before 6060aef. Each needs a planted test that is red first. Owner: industry-analyst, `src/lib/industry/offers.ts` and its test.
- **KK14-S1, "yrs".** No span pattern reads the abbreviation. "30 yrs in Warren.", "Over 30 yrs of service.", "For 30 yrs, Acme has roofed." and "30+ Yrs Experience" all pass. A stat reading "30+" over "Yrs Experience" is a likely trust bar line. `SPAN_CORE`, `SPAN_PARSE` and `TERM` read yr, yrs, yr. and yrs. as years. Do this one first.
- **KK14-F4c, nomination words the list does not name.** Against a record of "Finalist for the 2023 Angi Super Service Award", these pass: "2023 Angi Super Service Award finalist and victor.", "Finalist for the 2023 Angi Super Service Award, which we clinched.", "2023 Angi Super Service Award finalist and took the top spot.", "2023 Angi Super Service Award finalist and ultimate pick." A list of win words cannot be completed, so the fix is structural. Copy reads as a nomination only when nothing but punctuation or a year follows the nomination phrase in the sentence. **Must stay passing:** "Finalist for the 2023 Angi Super Service Award.", "A 2023 Angi Super Service Award finalist." and "Proud finalist for the 2023 Angi Super Service Award." **Accepted false blocker:** "A 2023 Angi Super Service Award finalist, one of five in Michigan."
- **KK14-A5, honors and rankings still unread.** These pass an empty record: "Warren Chamber Business of the Year.", "Macomb Business of the Year 2023.", "Rated #1 roofer in Warren.", "Top-rated on Angi.", "Voted Macomb County's best.", "Yelp Top 100.", "Elite Service Provider on HomeAdvisor.", "BBB A+ rated.", "Proud Winner.", "Named Winner!", "Voted Winner." The fixes:
  - "Business of the Year" is an award, with or without a place or a year.
  - Rated, ranked or voted before #1, number one, best or top, including a possessive of up to three words, is a poll or ranking honor.
  - "Top-rated on" or "top rated on" a platform is an honor.
  - A BBB letter grade needs the grade on record.
  - A winner word with no name left is held to any award on record, as "award-winning" is. "Every Winner Gets A Free Hat" stays passing.
- **KK14-W1b, terms with no count.** With "1 year on parts and labor" on record, "Lifetime warranty on labor." and "Our warranty lasts a decade." pass. "Lifetime" needs lifetime on record, and "a decade" or "decade-long" reads as 10 years.
- **KK14-H11, spans the gate does not yet read.** First, a span that ends a statement after a word ending in -ing, within four words: "Roofing Warren 30 years." Second, the displayName's first word counts as "our" in the H9 window: "Acme roofs have lasted for over 30 years."
- **KK14-N2, no deadline, a residual of the H6S spec that this office accepts.** With a 10-year warranty on record and no `yearFounded`, "10 years on the job." and "10 years roofing Warren." pass, because the warranty count supports them. If this is tightened, a warranty count supports a statement-opening span only when nothing follows the span, or when the statement names a warranty or term noun.
- **KK13-N1 stands as [I].** A win claimed in the next sentence is not read.

**N1 still applies to every proof:** name the date the proof ran and the clock used.

## Ruling 2026-09-30 (sprint kk13): KK7-H re-check

Reviewed pushed ae88d96 (`src/lib/industry/{offers.ts,offers.test.ts}`, docs/07's heritage section, the journal entry). Files mode, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unset, run 2026-09-30: `offers.test.ts` and `qa.test.ts` 57 passed. Fail first confirmed: the new `offers.test.ts` run against ae88d96's parent in a detached worktree gives 9 failed and 37 passed, the nine being the must-block cases, as the journal says. This office probed 172 sentences of its own against the parent and ae88d96: 68 moved from pass to block, none moved from block to pass. Every must-block and must-pass sentence in the kk12 ruling gives the result it names.

**Merge of ae88d96: PASS.** The change only adds blockers.

**KK7-H close: BLOCK, on two items.** F1 and F3 are met. F4 is not met: a finalist record still supports a claim of winning. F2 is met as written, but the reason given for the exemption is false. The ruling assumed the warranty and guarantee rows hold the promise to the record. They do not hold it for "warrantied" or "warranted", and they do not hold it for "over", "+" or "decades".

**Fix now, industry-analyst, `src/lib/industry/offers.ts` and `offers.test.ts`.** Each needs a planted test that is red on ae88d96 first.
- **KK13-F4b, the copy side nomination reading.** `claimedAsNomination` returns true today when a nomination word sits directly after the name, even when the same sentence then claims the win. Against a record of "Finalist for the 2023 Angi Super Service Award", each of the following passes on ae88d96 and puts an award the business lost on its own site: "2023 Angi Super Service Award finalist and winner.", "2023 Angi Super Service Award finalist and recipient.", "2023 Angi Super Service Award finalist, then winner.", "Angi Super Service Award finalist turned winner in 2023.", "2023 Angi Super Service Award finalist and eventual champion.", "Finalist for the 2023 Angi Super Service Award, and we won it.", "A finalist for the 2023 Angi Super Service Award that we went on to win.", "Finalist for the 2023 Angi Super Service Award, which we took home." The fix: copy reads as a nomination only when no win word appears anywhere in the sentence (before, match and after), where the win words are `WIN_WORD` plus win, champion, champions, took home, took it home, brought home, brought it home, first place, top honor and top honors. **Must block:** the eight sentences above against that finalist record. **Must stay passing:** "Finalist for the 2023 Angi Super Service Award." and "A 2023 Angi Super Service Award finalist." against the finalist record, and all eight sentences against "Angi Super Service Award 2023". docs/07's Nominations paragraph changes "no win word in the phrase" to "no win word in the sentence".
- **KK13-F2b, the participle exemption and the warranty row.** (i) A warranty participle (warrantied, warranted, guaranteed, optionally after "fully") directly before "for" exempts only a plain count: no over, more than, nearly, almost, about, upwards of or close to, no + or plus, and not decades, generations or a century form. Warranty terms are exact counts, and "for over 30 years" is not one. (ii) The warranty row reads "warrantied", and reads "warranted" when for, against or to follows. **Must block (tenure),** with warranty "10 year workmanship warranty" and differentiator "Every job guaranteed" on record and no `yearFounded`: "Satisfaction guaranteed for over 30 years.", "Quality workmanship, guaranteed for over 25 years.", "Workmanship guaranteed for decades.", "Every roof guaranteed for 30+ years.", "Fully guaranteed for over 30 years.", "Parts are fully guaranteed for over 5 years." **Must block (warranty),** on an empty record: "Labor is warrantied for 2 years.", "Work warranted for 10 years." On ae88d96 an empty record passes "Labor is warrantied for over 30 years." with no finding at all. **Must stay passing:** "Labor is warrantied for 2 years.", "Parts are guaranteed for 5 years." and "Labor is fully warranted for 2 years." against a record with a warranty, and "If a second look is warranted, we say so." on an empty record.
- **Pin re-ruled.** The kk12 test "KK12-F2 must stay passing" pins "Parts are fully guaranteed for over 5 years." as a pass. It goes to must block under F2b.

A scratch patch of five lines, which this office wrote to test the two fixes and then threw away, blocks every must-block sentence above. It changes only the one re-ruled pin and changes no finding on 1812 fixture page strings, whether read against each fixture's own record or an empty one. The patch is not the fix, but the fix is small.

KK7-H closes when F4b and F2b land and this office re-probes them. The deadline stands unchanged: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll.

**Where ae88d96 went past the kk12 letter.**
1. F3 window widened to four words, with keeps, helps and helping added: **accepted.** It only adds blockers.
2. F4 on the facts side, meaning a nomination earlier in the same sentence with no win word between, and the unnamed and poll rows: **accepted.** It can only withhold support.
3. `supported` gets the sentence as context: **accepted.**
4. Copy that itself claims a nomination passes against a nomination record: **accepted only with KK13-F4b.** A true nomination line is true. The check as built is not narrow enough, as F4b shows.
5. The four false blockers the change accepts: **all accepted, the safe direction.** These are "Most furnaces give 15 to 20 years of service", "5 years of free tune-ups" (which also makes a free offer that needs its own record), "The best shingles for 2024", and "Named an Angi Super Service Award finalist".

**H6 deferral: the ruling. It does not block the KK7-H close. It carries the existing deadline.**
Option (b), exempting a stat sourced from `warranty`, is **refused**. `sourceField` is a label the model writes, and the gate checks only that the field is populated, not that it says what the stat says. With any warranty on record, a stat of value "30 years", label "in Warren" and sourceField "warranty" would pass. Option (a), reading the label with the value, is **adopted**. It is not enough alone, because a stat value can stand by itself, so a warranty count check goes with it.

**KK13-H6S, the spec.**
1. `src/lib/pipeline/qa.ts` (pipeline-engineer): the offer scan reads each trust signal as one statement, the value, a space, then the label, instead of reading the two strings apart. Only the offer scan changes. The reader sees the two as one line.
2. `src/lib/industry/offers.ts` (industry-analyst) adds four tenure forms. Each is supported by `yearFounded` exactly as the span row is:
   - (a) A span followed by "in". It is not read when last, lasts, lasted, lasting, every or rated sits within three words before the span, or when `SPAN_EXEMPT_BEFORE` holds.
   - (b) A span followed by "on". It is also supported by a warranty count.
   - (c) A span that opens a statement (a sentence, heading, list item or joined stat), after at most one of a, an, the or our. It is not read when `SPAN_EXEMPT_AFTER` holds or when "of" is followed by a `SPAN_OF_EXEMPT` noun. It is also supported by a warranty count.
   - (d) Serving, served or trusted, then up to four words, then a span that ends the statement: "Serving Warren 30 Years", "Trusted 30 years."
   - **A warranty count** means two things. First, the copy's span is a plain count, as F2b defines it. Second, the same number of years appears as a count, in digits or words ("1 year", "one year", "10-year"), in `warranty` or in one description or differentiators string that contains warrant or guarante.
   - When H6S lands, F2's participle exemption moves onto the same warranty count check.
3. **Must block,** with no `yearFounded`:
   - "30 years in Warren." against an empty record, and again with warranty "30-year workmanship warranty".
   - "30 years on the job." against an empty record.
   - "Over 30 years on the job." with warranty "30-year workmanship warranty".
   - "30 years on the tools." with warranty "10 year workmanship warranty".
   - "Thirty years on Warren roofs.", "30 Years. One Family.", "30 years roofing Warren", "Serving Warren 30 Years", "Trusted 30 years."
   - A trust signal with value "30 years", label "in Warren" and sourceField "warranty", with warranty "10 year workmanship warranty".
   - "2 years on labor" with no warranty on record.
4. **Must pass,** with `yearFounded` removed from each record:
   - The signals "10 years" / "workmanship warranty" against vandenberg's warranty, "2 years" / "on labor for every job" against varrowmere's, and "1 year" / "on parts and labor" against wendlecote's.
   - "5 years on the boxes, doors and hinges we build and install." against birchcombe's warranty.
   - "One year on the repair" and "1 year on parts and labor" (the kk7 pin) against wendlecote's warranty.
   - "Most roofs last 20 to 25 years in Michigan.", "Replace the anode rod every 3 years in hard water.", "20 to 30 years, depending on the shingle." against an empty record.
   - "30 years in Warren." with `yearFounded` 1990.
   - Every fixture string, against its own record and against that record with `yearFounded` removed, gives no new finding. This office prototyped (a) to (c) with the join and got 0 new findings on 2112 fixture statements.
5. **Accepted false blocker:** "15 years is a long life for a furnace."

**Found in this probe, to BACKLOG.** The first five carry KK7-H's deadline, because each one lets an invented claim of age or honor, or an invented warranty term, reach a customer's site. Each also passed on ae88d96's parent.
- **KK13-H9, F3 residual** (industry-analyst). These pass an empty record: "Our roofs have lasted for decades.", "Our furnaces have been running for 30 years.", "Maintaining Macomb furnaces running for 30 years." The equipment exemption does not apply when our, we or us sits within four words before the noun and the verb is perfect or past (has, have, had, was, were, lasted), or when maintain, maintains, maintaining or maintained sits there. **Must stay passing:** "We install roofs that last for decades.", "Servicing boilers that have been running for 30 years."
- **KK13-H10, F1 residual** (industry-analyst). "Over 20 years of warranty work." and "Decades of warranty repairs across Macomb." pass an empty record. A warranty noun does not exempt when work, works, repair, repairs, service, services, jobs or claims directly follows it. "Nearly 30 years of warranty coverage." stays passing.
- **KK13-A3, honors the gate does not read** (industry-analyst). These pass an empty record: "Angi Super Service winner.", "Five-time Angi Super Service winner.", "Proud Angi Super Service recipient.", "Winner, Angi Super Service 2023.", "HomeAdvisor Elite Service 2024.", "Thumbtack Top Pro.", "Voted Warren's favorite roofer." Two fixes. First, a capitalized name with a winner, recipient or honoree word is an honor whether or not it has a year. Second, VOTED reads a possessive place before favorite, best, top or #1.
- **KK13-A4, the A2 residual** (industry-analyst). With "Award-winning roofer" on record, "super service award winner." passes. A lowercase run before "award winner" or "award recipient" is a name, as A2 made it after a verb.
- **KK13-W1, warranty and guarantee terms** (industry-analyst). The warranty row checks only that a warranty exists. With "1 year on parts and labor" on record, "Labor is warrantied for 10 years." and "10-year workmanship warranty." pass. A warranty or guarantee sentence with a count needs the same count on record, using the H6S warranty count. Source: INV-9, and MCL 445.903(1)(c). Its first-seen date is set by this office's own probe today, not by the heritage ruling.
- **KK13-N1, a win in the next sentence** (no deadline). "Angi Super Service Award 2023 finalist. We won." passes a finalist record, because the gate reads one sentence at a time. It is labeled [I] in docs/07.

**N1 still applies to every proof:** name the date the proof ran and the clock used.

## Ruling 2026-09-30 (sprint kk12): KK7-H close

Reviewed pushed: f4e6b75 (`src/lib/industry/{offers.ts,offers.test.ts}`, docs/07's heritage section) and b6f9456 (OFFER_RULE in `src/lib/prompts/site.ts` and its test, six re-recorded `handoff.json`). Files mode, keys unset, run 2026-09-30: tsc clean; industry, pipeline, prompts, app/control, app/site: 67 files, 1446 passed, 8 skipped. Fail first: the kk11 tests run against f4e6b75's parent `offers.ts` in a detached worktree go red, all six kk11 cases plus the H3 line that flipped by ruling. Probed with 101 sentences run against the gate before and after the change: none went from blocked to passed.

**Merge of both commits: PASS.** The change only adds blockers. H1 to H5 as planted in kk11 all block against a record with no `yearFounded` and no award, and pass against a record that carries them.

**KK7-H close: BLOCK.** The exemptions this change added let the kk11 sentences back through with a few words appended. Against a record with no `yearFounded`, each of these passes the gate today and puts a tenure the owner never gave on their site:
- "Over 30 years of lasting quality." "30+ years of lasting results." "For over 30 years, old-fashioned service." "For 30 years, the last word in roofing." "Decades of lifelong customers." "Over 30 years of lifetime relationships."
- With any warranty on record: "Over 25 years of guaranteed workmanship." "Decades of guaranteed results." "For over 30 years, every job guaranteed." "Guaranteed service for over 30 years." "Guaranteed quality for decades." "Our guarantee has stood for 30 years." "For over 30 years, our warranty has covered every roof." The guarantee row holds the guarantee to the record. Nothing holds the 30 years to it.
- "Keeping Macomb furnaces running for 30 years." "Keeping your systems running for over 25 years." "We have kept Warren's boilers running for 30 years."
And H4 is met by name but not by fact: "Finalist for the 2023 Angi Super Service Award" on record supports "Winner of the 2023 Angi Super Service Award".

**Fix now, industry-analyst, `src/lib/industry/offers.ts` and `offers.test.ts`.** Each gets a planted test that is red on b6f9456 first.
- **KK12-F1, `SPAN_EXEMPT_AFTER`.** Drop `last\w*`. "Old" exempts only as the next word after the span and not followed by a hyphen ("20 years old", "Decades-old wiring" stay exempt; "old-fashioned", "old-school" do not). "Life" exempts only as the word itself or "lifespan", never "lifetime" or "lifelong". Warranty and guarantee exempt only as nouns (warranty, warranties, guarantee, guarantees), never guaranteed, warrantied or warranted, and never across a comma. Must block: every sentence in the first two bullets above that has the word after the span. Must stay passing: the kk11 "does not read" list, including "Nearly 30 years of warranty coverage" and "Shingles rated for 30 years of life".
- **KK12-F2, `SPAN_EXEMPT_BEFORE`, warranty branch.** Exempt only when a participle (warrantied, warranted, guaranteed), optionally after "fully", sits directly before "for". Must block: "Guaranteed service for over 30 years.", "Guaranteed quality for decades.", "Our guarantee has stood for 30 years." Must stay passing: "Labor is warrantied for 2 years.", "Parts are guaranteed for 5 years."
- **KK12-F3, `SPAN_EXEMPT_BEFORE`, equipment branch.** The exemption does not apply when keep, keeps, keeping, kept, help, helps or helping sits within three words before the equipment noun. Must block: the three sentences in the third bullet above. Must stay passing: "A furnace operating for over 15 years is due for a look.", "Shingles rated for 50 years.", "Roofs that have lasted for decades still leak at the flashing."
- **KK12-F4, `namedOnRecord` for the award rows.** A fact string that has finalist, finalists, nominee, nominated, nomination, shortlisted, runner-up or honorable mention within six words before the name, or directly after it, does not support a won, winner, recipient, received, awarded or verbless named award claim. Must block: "Winner of the 2023 Angi Super Service Award." against "Finalist for the 2023 Angi Super Service Award", and "2023 Angi Super Service Award winner." against "We were nominated for the 2023 Angi Super Service Award". Must stay passing: the same copy against "Angi Super Service Award 2023".
- docs/07's bare span and award rows state the narrowed exemptions and the nomination rule. The proof names the date it ran (N1).

KK7-H closes when F1 to F4 land and this office re-probes them. The deadline stands unchanged: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll.

**The analyst's three choices.**
1. **Exemptions before a bare span: accepted, narrowed by F2 and F3.** The ruling's after-only rule would have blocked kk7's own furnace case, so an exemption before is needed. The records branch is accepted as written: it needs a records noun and a keeping verb directly before "for", and "kept records for Warren businesses for 30 years" still blocks.
2. **Customer generations support the same customer line: accepted.** The evidence is the owner's own sentence with the same count, and no business or ownership claim can use it. Labeled [I] in docs/07.
3. **Named awards without a verb: accepted.** "2023 Angi Super Service Award winner" is the same claim as "won the 2023 Angi Super Service Award".

**Known gaps and new ones, to BACKLOG.** The first four carry KK7-H's deadline above, because each is an invented heritage claim that passes an empty record. Each passed the gate before this change too.
- **KK12-H6, tenure phrasings the gate does not read** (industry-analyst). "30 Years of Quality Roofing", "30 years of service", "30 years in Warren", "30 years on the job", "In business 30 years", "A quarter century of roofing", "Acme's 38th year", "A trusted name for generations". A span that opens a sentence or heading, or is followed by of, in or on, is tenure unless the noun after "of" is age, life, use, coverage, warranty, guarantee or a records noun. "In business" before a span, a possessive before an ordinal year, and "for generations" as a generations claim.
- **KK12-A1, honors without the word award** (industry-analyst). "Best of Warren winner" (no year), "Named Best in Warren 2024", "Warren's Best Roofer 2024", "Top Rated Roofer in Warren 2024", "2023 Angi Super Service winner".
- **KK12-A2, a named award in lowercase** (industry-analyst). With "Award-winning roofer" on record, "won the super service award." passes. After an award verb, a run of words that are not lead or generic words before "award" is a name whatever its case.
- **KK12-H7, "since 87" with no apostrophe** (industry-analyst). Low likelihood, since the writer uses four-digit years, and "since 8" is ambiguous. Read "since" or "founded in" plus two digits as a year only when the two digits are 30 to 99 and no time or unit word follows.
- **KK12-R1, review quotes scanned as copy** (pipeline-engineer, no deadline). A false blocker, the safe direction. Any exemption applies only to text that matches, word for word, a review whose provenance the schema declares and that renders as an attributed quote, never to text the model wrote, and INV-21 and INV-22 on review sources still hold. This office reviews the scope before it merges.
- **KK12-H8, relation evidence and "owned"** (industry-analyst, no deadline). "Father and son owned and operated." on record does not support "Family owned.", because H5 tests "owned" in the matched phrase and not the clause. A false blocker, the safe direction.

**people[].years: still refused.** Probed with `people: [{ name: "Dana Reyes", years: 22 }]` and no `yearFounded`: "Dana Reyes has 22 years of experience.", "Dana has over 20 years of experience.", "Dana brings 22 years in the trade.", "Our team has 22 years of experience." and "Dana has been wiring homes for 22 years." all block, the last newly, and "22 years of experience." blocks with `yearFounded` 2020. OFFER_RULE does not mention it. The three kk11 conditions for ever allowing it stand.

**OFFER_RULE: PASS.** It reads as kk11 asked, both phrases are pinned in `site.test.ts`, and people[].years is not mentioned. **Re-recorded samples: PASS.** Each `handoff.json` changes only `recordedAt` and five write-stage prompt hashes, and no page or plan file changed.

## Ruling 2026-09-30 (sprint kk11): KK7-H, heritage and tenure claims

Reviewed uncommitted: `src/lib/industry/{offers.ts,offers.test.ts}`, docs/07's heritage section, `bare-listing/expected-qa.json`, `src/lib/pipeline/qa.test.ts`, OFFER_RULE in `src/lib/prompts/site.ts` and its test, the six re-recorded samples. Files mode, keys unset: 6 files, 174 passed. Sources checked: 16 CFR 255.0(b) and 255.4 Example 3 (law.cornell.edu) say what docs/07 quotes. MCL 445.903(1)(a) and (c) are quoted correctly.

**Merge: PASS.** The change only adds blockers. The year, decade, counted generation, relationship and minority phrase paths hold. So do negation per kk7 ("Not family owned, but locally owned" passes; "Since 1987, no job too small" blocks), questions as claims, and the "Est." split.

**KK7-H: not closed.** Its deadline stands: before the API channel writes for a real business, before any preview reaches a prospect, and no later than the close of sprint ll. Each item below needs a planted test that fails first. Against a record with no `yearFounded` and no award, these all pass the full `runQaGate`:
- **KK11-H1, bare spans.** "For over 30 years, Acme has fixed roofs", "Trusted by Warren homeowners for 30 years", "Helping families for three decades", "30+ Years", "Now in our 38th year", "since '87". KK7-H named "over N years" and "decades". Fix: in copy, match `for` or `over`/`more than`/`nearly` plus SPAN, `N+ years`, and bare `decades`, unless warranty, guarantee, old, life or last follows within three words. Also match a two-digit year after since or est., and "our Nth year".
- **KK11-H2.** "Recognized as Best of Warren 2024" passes. Add "Best of" followed by a place and a year to VOTED.
- **KK11-H3, loose evidence.** "Served three generations of Warren families" supports "A third-generation family business". "Serving generations of homeowners" supports "Family owned". Fix: drop GENERATIONS from `family_owned` support, and do not count "generations of" followed by customers, families, homeowners, clients or patients as evidence.
- **KK11-H4.** "Award-winning roofer" on record supports "Winner of the 2023 Angi Super Service Award". A named award needs its name on record: `phraseOf` for the won or received branch.
- **KK11-H5.** "Veteran-led" and "woman-led" on record support "-owned". An ownership claim needs "owned" in the evidence.

**people[].years: refused today, and that stands.** It may support "N years of experience" later, when all of these hold. First, `Person.years` is documented, and labeled at owner confirm, as years in the trade. Second, the sentence names that person and has no business subject (we, our, the business name, team, combined). Third, N is at most `years`, and strictly less after "over". OFFER_RULE does not mention it until the gate allows it.

**Real clock: PASS.** Only fail-to-pass drift is possible, because a fixed year or span only gets truer with time. Year precision can overstate by under a year in January. That is the precision of the record, and I accept it. "Over" is correctly strict. N1: `runQaGate` takes no `now`, so a proof replayed after a new year can differ. Record the date in the proof.

**OFFER_RULE: PASS.** After "years in business", add "or years of experience". Add "and name only an award the record names".

---

## INV-1: No action without recorded, specific, express consent

**Source:** Google Business Profile API policy, developers.google.com/my-business/content/policies, verbatim: "You must not automate or trigger review replies, Q&As, listing creations, listing edits, or other actions without the user's prior specific and express consent."

**Implementation:** `action_log.consent_grant_id` is `NOT NULL` with a foreign key to `consent_grants`. Consent is granted per action class, not globally. The classes are: `posts`, `reviews`, `profile_info`, `listings`, `media`. A grant records the exact wording shown to the customer at grant time.

**Penalty for violation:** Google may disable the Cloud project without warning. That ends the product for every tenant simultaneously.

**Amendment 2026-09-25, the `site_photos` class.** ADR-0019 decision 4, accepted by Brendan in
writing on 2026-09-25, asked this office to amend the class list. The classes are now: `posts`,
`reviews`, `profile_info`, `listings`, `media`, and `site_photos`. The first five are Google actions
under the policy quoted above. `site_photos` is not a Google class and that policy does not govern
it: it is our own rule that owner photos are used on consent. It records the owner's permission
for Northlight to keep copies of photos the owner sends through a photo link and show them on that
business's website and its private preview, nothing else, under the wording approved under INV-14
(ruling 2026-09-25). The method is `photo_link`. A `site_photos` grant never satisfies a `media`
lookup, and the reverse: a photo on the website does not reach a Google Business Profile without
its own `media` grant. Each promote that places or removes owner photos writes one `action_log`
row on the `site_photos` grant in force, and INV-2's `notified_at` applies to those rows as to any
other.

**Note 2026-09-28 (sprint ii).** A first generation that places approved owner photos is held to the
same row and the same `notified_at`, written and sent by the promote run after the write. See INV-14,
"Ruling 2026-09-28, a first generation places approved owner photos".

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

**Source:** support.google.com/business/answer/7353941, re-read verbatim 2026-09-22. The three
clauses this invariant rests on: "Within 7 business days of notice from an end customer, you must
provide that client the ability to disassociate the Google Account"; "If a client already has a
Business Profile, ask them to invite you as a manager, not as an owner"; "all end customers must
retain ownership or co-ownership of their Business Profile at all times".

**Implementation:**
- Northlight requests **manager** access, never owner.
- Offboarding returns exclusive control within **seven business days**, automated, not ticket-driven.
  The number is Google's rule for profile control and it never travels to the site, the content or
  the domain. See INV-26.
- Invoices itemize the management fee and state that a Google Business Profile is free to create and manage.
- Never use "Google certified," never imply partnership with Google, never guarantee rankings.

## INV-6: Third-party data caching limits

**Sources:** Google Maps Platform Terms of Service section 3.2.3, cloud.google.com/maps-platform/terms; Google Maps Platform Service Specific Terms sections A.3 and 14, cloud.google.com/maps-platform/terms/maps-service-terms; Places API policies and attributions, developers.google.com/maps/documentation/places/web-service/policies; Google Business Profile API policy 30-day storage cap; Yelp API Terms of Use, 24-hour cache limit and prohibition on building a derivative business database. The Maps sources were re-read in full on 2026-09-21 and the amendment below is the result.

**Implementation:**
- Place IDs may be stored indefinitely. Service Specific Terms A.3, verbatim: "Customer may cache the Google ID values from the Services that return such field and allow caching, in accordance with its Documentation. For example, Customer may cache (a) place_id from Places API". A stored ID is refreshed once it is more than 12 months old, which the Place IDs guide recommends and which costs nothing when the request asks for the ID field alone.
- Latitude and longitude from Places may be cached for at most 30 consecutive calendar days and must then be deleted. Service Specific Terms 14.3. v1 has no use for this and does not open it.
- Nothing else from Places is persisted anywhere. Terms of Service 3.2.3(a) bars "pre-fetch, index, store, reshare, or rehost" and names our exact case: "copy and save business names, addresses, or user reviews".
- Google Business Profile content, including reviews and performance metrics, is purged at 30 days by a nightly job with an alert if it fails.
- Facts become durable only after **customer confirmation**, at which point we treat them as customer-provided data. **This is a position we take, not a term Google grants.** See the amendment below and the counsel item on the checklist.
- Yelp data is not used at all in v1. The 24-hour cache limit plus the derivative-database clause make it a poor fit.
- Google Maps attribution is rendered wherever Places-derived data is displayed. The mark is the Google Maps logo, or the text "Google Maps" where space is tight. Not "Powered by Google", which is prior guidance, and not a bare "Google", which the policy page now reserves for existing implementations only.

**Amendment 2026-09-21, the Places terms carry a derivation rule as well as a caching rule.** The
2026-09-20 reading of this invariant was correct on place ID and incomplete everywhere else. Three
clauses were not quoted in this document and each of them constrains Stage 1 DISCOVER and Stage 2
CONFIRM. Verbatim, from Terms of Service 3.2.3, read 2026-09-21:

- **(a) No Scraping.** "Customer will not export, extract, or otherwise scrape Google Maps Content
  for use outside the Services. For example, Customer will not: (i) pre-fetch, index, store,
  reshare, or rehost Google Maps Content outside the services; ... (iii) copy and save business
  names, addresses, or user reviews".
- **(c) No Creating Content From Google Maps Content.** "Customer will not create content based on
  Google Maps Content. ... (vii) use Google Maps Content to improve machine learning and artificial
  intelligence models, including to train, test, validate or fine-tune the models."
- **(d)(iii)** "Customer will not ... use the Google Maps Core Services in a listings or directory
  service or to create or augment an advertising product".

Clause (c) is not a caching rule. It is a derivation rule, and it does not care that the source data
was ephemeral in memory when the derivation happened. Service Specific Terms 10.2 grants the Maps
Grounding Lite API a limited exception "to the prohibition on using Google Maps Content to create
content", which confirms the prohibition is general and that we do not hold the exception.

**This reads with the 2026-09-20 media ruling above rather than against it.** That ruling reasoned
from silence in the Business Profile terms and was labelled conservative for that reason. On the
Maps side the terms are not silent: derivation is named and forbidden outright. The conservative
reading has become the plain one.

**The one adoption carve-out that exists, and its limits.** The Places policy page grants exactly
one, verbatim: "When an end user uses Autocomplete functionality within your Customer Application to
type ahead a street address and that street address would have been completely and accurately
provided by that end user without Autocomplete, the end user's selected address is then not subject
to the Google Maps Content restrictions ... This exception applies only to the street address
selected by the end user and solely for that end user's specific transaction; it does not apply to
the list of suggested addresses ... or to other Google Maps Content. This exception does not apply
to any POI or address lookup functionality offered by other Google Maps Platform Services." It
frees the street address a prospect types and selects. It does not reach POI lookup, which is what
"enter a business name and pick yourself from candidates" is. It covers one field of the
confirmation form and nothing else.

**What follows** is registered as INV-21 and INV-22 rather than buried here, because each needs its
own enforcement and its own merge gate. The review-body ruling of the same date sits under
INV-22, because it governs fixtures and previews rather than the live cache.

**Ruling 2026-09-20, a value derived from Google-supplied media is Google-derived data.** ADR-0010
left one question to this document: when a presentation option index is derived from a photograph
pulled from a Google Business Profile under the consent ledger, is the index itself covered by the
30-day rule? **It is. Treat a value derived from Business Profile Content as Content.** The storage
policy is verbatim: "You cannot pre-fetch, cache, index, or store any content provided through the
Business Profile APIs ("Content")", stored Content "must be stored temporarily for no more than 30
calendar days", and "It cannot be manipulated or aggregated in any way". Nothing in the published
terms says a value computed from Content stops being Content, so the only clause that speaks to
derivation at all reads against us. The contrary argument, that an integer carrying no place data
and no likeness is our own artifact, is available and may well be right, but it is an argument and
not a term, and the exposure is asymmetric: being wrong costs the Cloud project for every tenant at
once under INV-1, being conservative costs one re-derivation measured in milliseconds.

**Source:** developers.google.com/my-business/content/policies, "Content storage", read 2026-09-20.
The terms are silent on derivative artifacts. This is a conservative reading, not a settled one, and
it stands until counsel says otherwise.

**What follows:**
- An option index whose only provenance is Google-supplied media is stored on that media row, is
  purged by the same nightly job at 30 days, and is re-derived on next use.
- Such an index is never pinned under INV-20. A published presentation may pin only indices derived
  from tenant identity, from confirmed `business_facts`, or from owner-supplied material under
  INV-14. This is the existing INV-6 rule applied unchanged: derived data becomes durable at the
  same moment its source does, which is **customer confirmation**.
- Until the owner uploads or confirms the material, slug seeding is the path. ADR-0010 already makes
  that the permanent default rather than a stopgap, so this ruling costs nothing shipped today.

## INV-7: No SMS until the 10DLC operation exists

**Source:** Twilio A2P 10DLC documentation; TCPA statutory damages of $500 to $1,500 per message.

**Facts that force this:** each client business needs its own registered brand and campaign. A Tax ID may hold at most five standard brands, so clients cannot be registered under The North's EIN. Throughput is per brand, not pooled. Sole proprietor brands are capped at one phone number.

**Implementation:** email only through Phase 3. Any SMS feature requires a written plan for per-client brand registration via the ISV API and per-recipient consent capture, approved by Brendan, before a line of code.

**Amendment 2026-11-10 (issue #12, ADR-0050). The written plan exists; texting is built dark and does not send.** Brendan decided the plan on Oct 24, 2026 (issue #12, relayed by Helm): our Twilio account as the ISV HoundStackISV, primary profile and brand The North Consulting LLC, and one subaccount per client business with its own Secondary Customer Profile, secondary brand in the client's own legal name, one campaign, one Messaging Service and the client's #11 tracking number. That meets the "Facts that force this" above: no client is registered under The North's EIN, and throughput is the client's own. Code may now exist under these standing conditions, each a merge gate for any change that touches texting:

- **S1. Dark until approved.** `SMS_TEXT_BACK_LIVE` is a code flag, false, and texting also needs `CALL_TRACKING_LIVE`. Flipping it is a reviewed commit that cites this office's ruling on the wording below, #74 complete, and a live test.
- **S2. No text before the carriers approve.** Registration status is data (`sms_accounts.registration_status`). The one send path (`src/app/_lib/sms/send.ts`) refuses unless it is `approved`. No code in the repository submits a brand or a campaign or creates a subaccount live: the Twilio implementation of the account lifecycle refuses every call.
- **S3. Consent per recipient, per sender, recorded and append only.** A missed caller gets a text only after pressing 1 on the call (`call_keypress`), offered in the client /terms page's own words (`missedCallConsentText`, built from `SMS_LINES`), and those exact words are stored as the event's evidence. An owner may reply only to someone who texted first; a keypress allows the one text-back and no reply. `sms_consent_events` is append only in code and in the schema; the latest event decides.
- **S4. STOP, START and HELP on every inbound text.** STOP and its synonyms record an opt-out before the confirmation goes out; START and its synonyms opt back in; HELP names support@customerready.app and no phone number. A keypress never overrides a STOP.
- **S5. Suppression inside the send (INV-25 applied to texts).** Every send reads the recipient's latest consent event inside `sendText`, every time, and refuses an opt-out. A test proves a suppressed number gets nothing, text-back included.
- **S6. Quiet hours, in the recipient's time, for texts to a business's customers.** No text to a business's customer that is not a reply between 8 PM and 8 AM in the recipient's local zone (Brendan, Nov 10 2026 9:50 AM ET: quiet hours start at 8 PM (FTSA)), read from the area code; a code spanning two zones is held to both, and an unknown code to the business's zone and all four contiguous US zones. Narrowed 2026-11-12 (Brendan, Nov 12 2026 11:01 PM ET, on PR #209: "CR #209: yes, owner alert texts can go out after 8 PM"), as this office recommended in the follow-up 6 ruling below: CustomerReady's own alerts to a business owner who turned them on (missed call, new text, new request, and the opt-in confirmation) send at any hour. They are not telephone solicitations under 47 CFR 64.1200(c)(1) or Fla. Stat. 501.059(8)(a). Any other text from CustomerReady to an owner, and anything promotional, keeps quiet hours. Enforced where each path sends: `sendText` holds a customer non-reply (`send.test.ts`), the owner alert path (`sendToOwner`) has no hour check, and `quiet-hours-scope.test.ts` pins both at 9 PM.
- **S7. One text-back per caller per 24 hours.** No marketing texts of any kind.
- **S8. Signed webhooks only.** Inbound texts and keypresses verify the Twilio signature with the token of the account that owns the number and refuse anything else, including a subaccount whose token cannot be looked up.
- **S9. The missed-call text names the business and carries no offer, price or promotion.** Enforced in `saveTextBackTemplate` (`templateProblem`: the business's name must appear; currency, percent and offer words such as free, discount, sale, deal, coupon and promo are refused).

**Compliance officer review 2026-11-10 (PR for #12): PASS WITH CONDITIONS as a dark draft.** Fixes A (a keypress allows no reply) and B (STOP and START recorded before any other write, whatever the line state) landed with tests. Recommended, for Brendan: quiet hours start at 8 PM rather than 9 PM (Florida's FTSA uses 8 PM). Adopted: Brendan, Nov 10 2026 9:50 AM ET, now S6. Before the flip: Twilio's opt-out handling on each Messaging Service set to the approved wording with TwiML keyword answers removed, or proof the two do not both answer; an INV-1 amendment adding a non-Google consent class for the owner's registration and sending authority; the 24 hour text-back limit read by a direct query on the caller's number; Brendan's own journal line approving this amendment (the plan was relayed by Helm).

**Outstanding before S1 can be met:** the consent prompt, the keyword answers and the text-back footer are drafts (`SMS_COPY_STATUS = draft_pending_legal`) awaiting this office's ruling; the Privacy and Terms SMS terms are on main from #155 (Terms section 14, Privacy "Texts and calls"), and their "not available yet" lines came out before the A2P brand submit (issue #12 follow-up 1, below); the owner notices are recorded and not yet emailed (INV-8's closed template union needs its own reviewed change).

**Ruling 2026-11-13, issue #12 follow-up 6: the B5 and B6 campaign paste text and GROWTH_SMS_COPY_STATUS.** PASS WITH CONDITIONS. Reviewed `src/app/_lib/sms/campaign-paste.ts`, `docs/legal/sms-campaign-paste.md`, `campaign-paste.test.ts`, the `KEYWORDS` export and `public/marketing/sms/owner-alerts-opt-in.png` against S1 to S9, TM10, PV4, the CTIA Messaging Principles and Best Practices and Twilio's campaign requirements. Tests green (84 of 84 across the paste, growth-sms and sms webhook suites); `check-style.sh` clean; on 2026-11-13 /terms and /privacy returned 200 and the screenshot URL 404. Every customer-facing line in the paste is a shipped string, and the B5 claims are true of the code: the number, time and exact checkbox text are recorded, texts are not a condition of buying a plan (Terms 14), and the 20 a day cap counts request alerts, with the opt-in confirmation and keyword replies, each an answer to the owner's own action, not counted. Before merge: the B6 description reads "After that, the business can text the caller only once the caller has texted the business, and only about the caller's request." and the B6 flow "The caller then gets one text. After that, the business can text the caller only once the caller has texted the business.", because `sendText` treats any text to a person who has ever texted as a reply; the B5 description says "A business owner on a plan that includes text alerts"; the doc is regenerated. Before the B5 submit or the `GROWTH_SMS_ALERTS_LIVE` flip, whichever is first: `ownerKeyword` is `keywordOf` and owner.ts's own lists are deleted, so OPTIN and every registered keyword are honored on the B5 number, and STOP and HELP to that number are answered whoever sends them, pinned by test. Before B5 is submitted: the screenshot URL returns 200 as image/png without sign-in, and the image is re-rendered in the same commit as any change to the opt-in section or its strings. Before the flip: no request alert is sent under a grant without a sent opt-in confirmation; and either owner alerts honor S6, or S6 is narrowed to texts to a business's customers, which this office recommends, since 47 CFR 64.1200(c)(1) and Fla. Stat. 501.059(8)(a) reach solicitations and an alert the owner asked for is not one, with Brendan's line, because the 8 PM hour is his. `GROWTH_SMS_COPY_STATUS` becomes "approved" for the opt-in checkbox, the confirmation, the missed call, new text and form alerts, and the HELP, STOP and START replies exactly as they stand in this tree; copy.test.ts pins "approved", ADR-0052's last line says so, and any change to those strings or the `SMS_LINES` they use returns it to "draft_pending_compliance" in the same commit. This approves the wording only: every other flip condition in `growth-sms/flag.ts`, including Brendan's legal approval of ADR-0052, still stands. Two B6 samples are accepted (Twilio requires two, and both name the business and carry STOP); a third showing a fictional owner reply is recommended, marked as the only sample that is not a shipped string and passing `templateProblem`. `SMS_COPY_STATUS` stays "draft_pending_legal" until a recorded live test call shows the spoken offer, including "Msg & data rates may apply" and a long business name, is clear to the caller; if the spoken words must differ from the written ones, the stored evidence is the spoken words, and that is a new ruling under S3. Each B6 submit needs the tenant in `TEXTING_PROGRAM_TENANTS`, its /terms and /privacy returning 200 with the texting sections, `{business}` as the secondary brand's legal name, and the 2026-11-10 opt-out handling condition met.

**Status 2026-11-13, the S6 condition above: met.** Brendan chose to narrow S6 (Nov 12 2026 11:01 PM ET), and S6 now reads that way. CR Product's review of PR #209 added the campaign form answers to the paste (B5: ACCOUNT_NOTIFICATION, web form, embedded phone numbers yes because two samples carry the caller's number, no links, not age-gated, no lending; B6: CUSTOMER_CARE or LOW_VOLUME to be confirmed, keypress opt-in, embedded phone numbers yes because the owner writes replies freely, embedded links yes with a sample carrying the full site link (or no, if links are refused in code), not age-gated, no lending), pinned in `campaign-paste.test.ts` against what the samples carry. The B5 flow now says the checkbox "must be ticked to turn alerts on" in place of "required". The paste makes no claim about hours.

**Status 2026-11-13, the pre-merge conditions above: met in the same PR.** The B6 description and flow and the B5 description carry the wording above, `docs/legal/sms-campaign-paste.md` is regenerated and pinned, `GROWTH_SMS_COPY_STATUS` is "approved" with copy.test.ts and ADR-0052 updated. Open, and not in this PR: the F2 keyword unification and B5 inbound answers, the confirmation-before-alerts gate, B6's embedded link sample (a third sample, a fictional owner reply carrying the full `https://{site}` link with no shortener, or links refused in `templateProblem` and `ownerReply`) and its use case, both before any B6 submit, the screenshot URL returning 200 after deploy, and the live test call for `SMS_COPY_STATUS`.

## INV-8: Transactional and cold email never share infrastructure

**Source:** Resend acceptable use policy, which forbids "cold outreach, purchased lists, or scraped contact data," with account termination thresholds at a 0.08 percent complaint rate and 4 percent bounce rate. The rule this invariant states is provider independent: it is the separation itself, not any one vendor's terms, so it binds whatever transactional sender is chosen. Google Workspace's own terms forbid using a Workspace account for bulk or unsolicited mail (Workspace Acceptable Use Policy and the Gmail bulk sender guidelines), which is the same bar read from the other provider.

**Implementation:** Transactional mail (`src/lib/providers/email/`) and cold outbound prospecting (`src/lib/providers/outbound/`) are two separate systems that share no code, no template, no credential, no sending domain and no reputation. The two adapters are separate types; a lint rule and the `separation.test.ts` scan forbid either tree importing the other, forbid any template name crossing between them, and forbid any application module reaching for both. Transactional sends from the product's branded domain; outbound prospecting runs on entirely separate domains through a provider whose terms permit it.

**Amendment 2026-09-27, Google Workspace SMTP is the chosen transactional sender. Acceptable, under standing conditions.** Brendan chose Google Workspace SMTP to carry the product's transactional mail: the customer sign-in (magic) links, the owner-photo up and removal notices, the cancel confirmations, and the G1 regenerate notice. This office rules Workspace SMTP transactional **acceptable under INV-8**, because INV-8's bar is on sharing infrastructure between transactional and cold, not on which vendor carries the transactional side, and every message named above is transactional: each goes to a person who already has an account or an active relationship with the product, at their own address, in response to something they did. The conditions below are standing, and each one is a merge gate for any change that wires or configures the live SMTP adapter.

- **Transactional only, never a cold send.** The Workspace SMTP adapter carries the closed template union in `src/lib/providers/email/templates.ts` and nothing else. That union is `magic_link`, `receipt`, `subscription_canceled`, `photo_link`, `photos_up`, and no cold-outreach template exists in the `providers/email` tree or is added to it. This is already enforced from the transactional side: the union is closed at compile time, `separation.test.ts` proves no outbound template name appears as a literal anywhere in `providers/email`, and no cold template has ever lived there. A prospect send never touches this account or this adapter. Sending one unsolicited message from the Workspace account is the act that gets the account suspended by Google and violates this invariant at once.
- **Cold prospecting stays on entirely separate infrastructure and a separate domain, never this Google account.** Outbound prospecting runs through `src/lib/providers/outbound/`, on its own sending domains, through a provider whose terms permit cold outreach. It never routes through the Workspace account, the Workspace SMTP relay, or the transactional domain. Google bans a Workspace account used for cold or bulk sending, so putting prospecting on it would lose both the account and, with it, every transactional message the product depends on; INV-8 forbids the sharing regardless of what any provider would tolerate.
- **The from-address is a branded domain with SPF, DKIM and DMARC, never a personal gmail.com address.** Transactional mail sends from an address on the product's own domain, authenticated with SPF, DKIM (the Workspace DKIM key published for that domain) and a DMARC record. A bare `@gmail.com` or any personal Google address is refused: it cannot be DKIM-signed for the product domain, it fails alignment, and it reads to a recipient and to a mailbox provider as spoofed rather than as the product writing to its own customer.
- **`NORTHLIGHT_REPLY_TO` is a monitored inbox.** It is the takedown and reply channel for the owner-photo emails (INV-14 conditions U2 and U7): a reply to those messages is how an owner asks for a photo to come down until the account page has a withdraw control. It is a single plain address on the transactional side, a real mailbox a person reads, never an outbound sending domain and never an unwatched alias. Code cannot verify that a human reads it; setting it is the operator's statement that one does, and U2/U7 require Brendan's written journal line to that effect (below).
- **No credential, domain, IP or reputation is shared between the transactional Google account and the cold system.** The SMTP username and app password (or OAuth credential), the sending domain, the sending IP or IP pool, and the deliverability reputation of the Workspace account are the transactional side's alone. The cold system holds its own separate credential, domain, IPs and reputation. A bounce or complaint spike on the cold side must never be able to reach the account that delivers a customer's sign-in link, and the credential separation is what the `separation.test.ts` import scan and ADR-0005's provider boundary keep true in code.

**Operational note, not a compliance rule.** Google Workspace imposes a daily send ceiling per account (on the order of a couple of thousand recipients a day for SMTP relay, the exact figure per the current Workspace limits at configuration time). That is a capacity limit to plan around as the customer base grows, not an INV-8 requirement, and hitting it is a throughput problem, not a violation. If transactional volume ever approaches the ceiling, the answer is a dedicated transactional email service on the branded domain, not borrowing the cold system's capacity, which this invariant forbids.

**Effect on the U2 and U7 owner-photo gates: unchanged.** Workspace SMTP can be the working sender those gates require, but it does not by itself flip them. U2 and U7 (INV-14, ruling 2026-09-25) still both require that a live transactional adapter actually delivers and that Brendan confirms in writing in the journal that `NORTHLIGHT_REPLY_TO` is an inbox he reads, before the first real owner photo is promoted. Until the SMTP env is set, `transactionalEmailFromEnv` returns null under `DATA_BACKEND=postgres` and the promote refuses `no_email_sender`, which is correct: an outbox file is not delivery. When the Workspace SMTP env is supplied and the adapter delivers for real, the "working sender" half of U2/U7 is met; the written journal confirmation is the other half and is Brendan's alone to give. Neither half is satisfied by the adapter existing inert.

**Amendment 2026-09-27b, the closed union gains three templates, all transactional.** `site_rebuilt`
(the G1 notice), `subscription_paused_by_operator` and `subscription_canceled_by_operator` join the union named
in the first condition above, which is now eight templates with no cold template among them. Each
goes only to the account address of a claimed customer, about a change to his own site or plan, and
each carries the watched reply-to; their words are fixed by the INV-28 ruling of 2026-09-27 and carry
nothing promotional. `subscription_canceled` gains the required reply-to under the same ruling. The
conditions above bind all eight.

**Amendment 2026-09-27c, `ops_alert` joins the union: internal, to The North only.** INV-14 B3 and
INV-2 need a scheduled check that reaches the operator, without his looking, for any `action_log` row
unnotified after 36 hours, sent through the transactional provider to The North's own address. The
union had no template for it. An alert to our own inbox is not outreach, not commercial and not to a
customer, so INV-8's bar (no sharing between transactional and cold) is not engaged, and the ninth
template is approved on these conditions, each by test in the commit that adds it:

- **O1, the recipient is one env address and nothing else.** `to` is `OPS_ALERT_TO`, read at send time,
  never a column, a request field, an account address or any value a caller passes. The validator
  refuses an `ops_alert` whose `to` differs from it; unset, the check logs and surfaces on the
  dashboard and sends nothing, with no fallback address. It is an inbox The North reads. INV-8's
  personal-address bar is on the from-address; a personal inbox of Brendan's may be the recipient.
- **O2, the body carries identifiers, never content.** Plain text: the count, the oldest age in hours,
  and per row the `action_log` id, tenant slug, action class and created time. No customer address, no
  consent wording, no `business_facts` text, no Google Business Profile content (INV-6: mailing it is
  a copy outside the 30-day purge), no link carrying a token or a query. No reply-to.
- **O3, never a customer, never the outbound tree.** `separation.test.ts` covers the new name both
  ways, and a test proves no customer-facing caller can build the template.
- **O4, cadence leaves room.** The check runs at least every 6 hours, so a row crossing 36 hours
  reaches the operator with at least 6 hours before INV-2's 48. An alert never sets `notified_at` and
  never counts as notifying the owner; only the owner's own email does.
- **O5, a failed check or send is visible.** One log line (class only, ADR-0024 decision 2), and the
  dashboard's needs-attention lists every row over 36 hours whether or not the email went.
- **O6, the read is read only.** One cross-tenant db method returning exactly the O2 fields for rows
  with `notified_at` null and older than 36 hours. No update, no other column.

A dashboard entry alone is not an alternative: B3's point is that the operator is reached without
looking. The union is now nine templates, eight customer-facing and one internal.

**Verified 2026-09-27 at b173f73:** O1 to O6 hold as built, and O5 is met without an `ops_audit` row.
See INV-28, status of wave 3, conditions W2 and W3.


**Amendment 2026-09-28, `stock_photo_removed` joins the union: customer-facing, transactional.** It
is INV-29 P3's notice that a stock photo came off a customer's live site. It goes only to the stored
account address of a claimed tenant, about their own site, with Reply-To `NORTHLIGHT_REPLY_TO`, in
fixed words pinned under INV-29 (ruling 2026-09-28), carrying nothing promotional, so it is
transactional and INV-8's bar is not engaged. The conditions above bind it. `separation.test.ts`
covers the name both ways, in the commit that adds it. Payload, and nothing else: `tenantSlug`;
`stockPhotoId`, our library row id, never rendered and never the Pexels id; `positionId`; `reason`,
one of the three closed codes; `withdrawnAt`; `businessName`; `siteUrl`; `plan`, a boolean; beside
them the composed `subject` and `text`, `to` and `replyTo`. No outcome field (the `replaced` variant
is struck), and no image, alt text, photographer, Pexels URL or id, media path or free text. The
union is now ten templates, nine customer-facing and one internal.

**Verified 2026-09-28 (sprint jj), in the working tree.** `stock_photo_removed` is in the closed union, `separation.test.ts` pins the ten names and checks the new name both ways, and the validator refuses any field outside the payload above and any Reply-To but `NORTHLIGHT_REPLY_TO`. The provider now imports three pure values from `src/app`. Its closure does not reach `providers/outbound`. The scan's limit and the condition on it are under INV-29, status 2026-09-28 of the P3 takedown.

**Amendment 2026-10-17, O2 exception for `intake_received` (issue #39).** Brendan approved on #39
(2026-10-17, 9:00 PM ET) an `ops_alert` kind sent once per stored /start request. It is the one kind
that carries words the sender typed. The compliance officer reviewed it on 2026-10-17: PASS WITH
CONDITIONS. It goes to `OPS_ALERT_TO` only, with no reply-to, and never reaches the outbound tree, so
INV-8's bar is not engaged. O1, O3 and O5 apply unchanged. O2 is amended for this kind only:

- Exactly seven keys: `kind`, `businessName`, `trade` (the trade's label), `city`, `state` (a two letter
  code or null), `link`, `receivedAt`. No phone number, email, owner name, license number, notes,
  `business_facts` text or Google Business Profile content. The validator refuses any other key.
- Each text field is one plain line within the form's caps, with no `@`, no control character and no
  `://`. The caller turns line breaks into spaces, `@` into " at " and drops `://` before building it.
- `link` is exactly `https://<host>/ops/intake`: no token, no query, no path beyond that.

**Amendment 2026-11-24, second O2 exception, `other_request_received` (issue #240).** Brendan approved
the subject and body word for word. An Other business /start request sends this kind INSTEAD of
`intake_received`, never both. Exactly six keys: `kind`, `businessName`, `city`, `state`, `link`,
`receivedAt`. The owner's description, phone, email, owner name and license have no key. Same plain
line rules, `OPS_ALERT_TO` only, no reply-to; `link` is exactly `https://<host>/ops/requests`. Owed
before merge: the compliance officer's review of this amendment.

**Ruling 2026-12-15, `sms_usage_spike` (issue #12, PR #762).** SIC, Dec 15, 2026: the usage-spike alert
is an internal ops alert, sent only to OPS_ALERT_TO, carrying only tenant slug, resource, day, count and
average. No phone numbers, message text or tenant mail. Call-minute alerts need only call tracking on,
not texting. That is fine because the alert is internal.

**Ruling 2026-12-02, `gbp_removal_pending` (issue #64, PR #317).** SIC, Dec 2, 2026, 9:45 AM ET, written
down here on Dec 15, 2026: the pending manager-removal alert is an internal ops alert, sent only to
OPS_ALERT_TO, carrying only identifiers and times (tenant slug, cause code, requested-at, due date) and
a count. No tenant mail. Like the INV-5 removal retry it reports on, it is not gated by `GBP_ENABLED`: a
removal owed to an owner must not go silent because the flag is off. Sentry's review on PR #317
(2026-12-02 14:53Z) cites this ruling, and `gbp-manager/handler.test.ts` pins it.

Every other kind keeps O2 as written. Still owed: Brendan confirms this amendment with one line in the
journal; a deletion request (handled by hand today) covers both request tables by email, so a
customer's kept request is deleted with their account (Privacy's "Your account" row); the
Privacy effective date moves in the commit that publishes the retention rows; migration 0034 is
applied before the purge cron deploys.

**Note 2026-09-29 (sprint kk).** One message, a preview link sent once to the address a visitor typed on
our own form asking for it, may be carried by the transactional stack as a new template in the closed
union. It is solicited, not cold. It still carries INV-25's duties apart from the advertisement label,
and it goes out only under conditions R1 to R8 of the ruling at the end of INV-25. It is the only
exception to "a prospect send never touches this account". Nothing else sent to an unsigned address
qualifies.

**Amendment 2026-11-12, `shop_order_paid` joins the closed union (issue #177, ruling above).** The owner's paid-order email: it goes only to the tenant owner's own account address, about an order placed on the owner's own store, with Reply-To the buyer's address exactly when it is one plain address and the support inbox otherwise (the 2026-11-13 amendment's rule for every human-facing template), and nothing is ever sent to the buyer. Gated by `SHOP_ORDER_EMAIL_APPROVED`, false until the ruling's S9 holds. The union is now sixteen templates: fifteen customer-facing and one internal. The 2026-09-27 standing conditions bind all sixteen.

**Amendment 2026-12-15, `gbp_profile_changed` joins the closed union (issue #64, PR #760).** The owner's "we changed your Google profile" email, the notice INV-2 and Terms section 3 promise within 48 hours of every change. It is transactional: it goes only to the tenant owner's own account address, about a change made on that owner's own Google Business Profile, with Reply-To the support inbox, and nothing is ever sent to anyone else. It carries only our new values, never Google's old ones (INV-6, O2). Gated by `GBP_CHANGE_NOTICE_APPROVED`, which stays false. The union is now seventeen templates: sixteen customer-facing and one internal. The 2026-09-27 standing conditions bind all seventeen. `separation.test.ts` pins the seventeen names and checks the new name both ways.

**Wording approval, 2026-12-15.** Brendan approved, via SIC at 10:11 AM ET on 2026-12-15, the wording of both `GBP_CONSENT_WORDING` texts (`profile_info`, `site_reviews`, `src/app/_lib/gbp/consent.ts`) and the change email (`src/app/_lib/gbp/change-notice.ts`), exactly as they stand in the code. Approval of words is not approval to send: `GBP_ENABLED`, `GBP_CHANGE_NOTICE_APPROVED` and `CONSENT_COPY_STATUS` all stay as they are. The consent sentences are still not true in code: the change email is one send attempt with no durable retry (so "within 48 hours of every change" can fail silently), and `approveDriftItem` has no caller (so "will ask me before changing it back" has no path). Both must be fixed before `CONSENT_COPY_STATUS` flips.

**Wording approval, 2026-12-23 (issues #64 and #69).** Brendan approved, via Anchor at 10:53 PM ET on 2026-12-23, the words below exactly as written. Approval of words is not approval to send or to post: `GBP_ENABLED`, `REVIEW_REPLIES_LIVE`, `GBP_CHANGE_NOTICE_APPROVED`, `REVIEW_REPLY_DIGEST_APPROVED`, `REVIEW_REPLY_POSTED_NOTICE_APPROVED`, `CONSENT_COPY_STATUS` and `REPLY_CONSENT_STATUS` all stay as they are.

- **Reply consent** (`REPLY_CONSENT_WORDING`, `src/app/_lib/review-replies/copy.ts`). Approved: "Let CustomerReady draft a reply to each new review on the Google Business Profile I give CustomerReady manager access to. CustomerReady will post a reply on Google, in my business's name, only after I approve its exact words, and will never post a reply I have not approved or replace a reply already on Google. CustomerReady will email me within 48 hours of every reply it posts. I can turn this off at any time from my account."
- **An approved reply we could not confirm** (`post_failed`). Approved: "Approved, but we couldn't confirm it posted to Google. Your words are saved, and we'll check and try again. Skip it if you don't want it posted." After a failed try, the retry reads Google first, and a reply there with the approved words is recorded as posted, never sent again.
- **Digest subject, one draft.** Approved: "A reply is ready for a Google review"
- **Digest subject, several.** Approved: "Replies are ready for {n} Google reviews"
- **Digest first line, one draft.** Approved: "{name} has a Google review with no reply yet. We drafted a reply to it."
- **Digest first line, several.** Approved: "{name} has {n} Google reviews with no reply yet. We drafted a reply to each one."
- **Posted notice, turn-off line.** Approved: "The reply is on your Google Business Profile. You turned on drafted replies in your account, and you can turn them off there at any time:"
- **Change email sign-off.** The change email ("We updated {name} on Google") closes on the company footer, "a product of The North Consulting" with 2222 West Grand River Avenue STE A, Okemos, MI 48864 (`companyFooterText`, `src/lib/email-chrome`), in place of "CustomerReady, a product of The North." The sender already adds that footer to every email, so the change email no longer writes a sign-off of its own. This approval covers the change email only; every other email keeps its pinned line.

**Not yet true in code, each owed before `REPLY_CONSENT_STATUS` flips or `REVIEW_REPLIES_LIVE` goes true (compliance review, 2026-12-23).**

- "will email me within 48 hours of every reply it posts": `action_log.notified_at` is stamped only once a notice is sent (`owner-notices/stamp.ts`) and `REVIEW_REPLY_POSTED_NOTICE_APPROVED` is false, so none is; the notice gate must open no later than posting does. A posted reply whose notice cannot be queued stays on record and is queued again. A lost answer is not confirmed, so nothing is logged or announced, if the reply is removed on Google first, or the owner has disconnected or withdrawn reply consent and the last read before it did not show the reply (the operator is alerted: `review_reply.attempt_unconfirmed`). Recording each try needs migration 0090, not applied; without it nothing is posted.
- "we'll check and try again": not when the claim could not be given back, the profile was disconnected, or the plan no longer includes replies.
- "Skip it if you don't want it posted": a skip does not take down a reply that already landed. A skip or edit reads Google first and records a reply found there. One Google does not show yet is kept on record and looked for for 24 hours, then logged and announced if it appears.
- In code on PR #946 (issue #69), not merged: a try is written down, keyed by tenant and review with the consent grant in force, just before the call to Google. A refusal clears it, so a claim that never reached Google is not counted. A reply Google accepted whose log write or notice fails stays on record and is retried without reading Google. A reply found on Google is credited to us only when Google's reply time is that of our send (2 minutes before to 10 minutes after); with no reply time the operator confirms (`review_reply.attempt_needs_confirmation`), with no log row and no notice. A process that dies between the record and the call leaves a record; words the owner pastes within those minutes would be credited to us.
- Open: the owner is not told "we may have posted" when a reply cannot be confirmed. The operator is alerted only. The wording is Brendan's to approve.
- **Ruling on PR #946, 2026-12-24: once the owner has disconnected or withdrawn `reviews` consent, no Google call is made for replies, reads included.** One short read may be asked just before the revoke; it must never delay or block it. The read has left before the revoke starts or is dropped unsent, and after the revoke the caller waits at most 5 seconds. A disconnect records the manager removal request before that wait.
- An open try is never cleared quietly: one not found after 24 hours alerts the operator and is closed (`review_reply.attempt_not_found`); one found with our words at another time alerts and stays held for the operator, up to the 30-day limit (`review_reply.attempt_outside_window`). Attempt alerts name the review id, and the operator settles one by hand with `npm run review-attempts` (`list`, `posted`, `not-posted`), which never calls Google. `posted` and `not-posted` need a named operator and a reason code and write an `ops_audit` row (no review text, reviewer name or reply words) before anything changes; `posted` takes only `seen_on_profile` or `owner_confirmed`; `not-posted` only `not_on_profile`, `owner_confirmed` or `review_removed`. The row also holds the send time and the consent grant id. It records intent, not that the change finished, and the operator name is typed, not verified. `not-posted` is refused until 24 hours after the last send and while a post is in progress.
- **Approval and a turn-off.** A reply approved before the current `reviews` grant is not posted: the approval is cleared and the owner approves again. Consent is asked again just before the pre-post read.
- **Retention of an unconfirmed try: at most 30 days.** The daily job removes it from day 29. The operator is alerted from day 23 and when the row is removed. A tenant with a row cannot be deleted until it is settled or removed.
- Digest: "with no reply yet" is counted again when the digest is sent (`review-replies/waiting.ts`): drafts on cached unanswered reviews of a live connection, while the plan, the business type and the `reviews` grant still let the owner approve one. At zero the row is closed unsent, one digest covers an owner's other queued ones, and with no way to count, none is sent. While drafts wait and the business has no type set, the row is not closed: it stays queued under the same attempt cap and overdue alert as any unsent notice.
- **No business type set is our data gap, not a withdrawn consent.** Drafting and posting pause, the daily sweep keeps the `reviews` grant, and the operator is alerted (`review_reply.no_type`). The grant is revoked only for a confirmed health practice.
- **One post, one notice.** The notice for a posted reply is keyed by the review and the time of its last send, by the send and by recovery alike.
- **A profile write whose answer or log row is lost (issue #64).** The record of it (migration 0091, not applied) is read back against Google, never sent again, and kept for at most 30 days (the daily job removes it from day 29), a failing read, log or notice included. A write known to have happened that expires without its notice alerts `gbp.profile_sync.expired_without_notice`, and a person tells the owner. The recovered log row and its notice are stamped together, so the 36-hour alert does not flag an owner who was told. The operator settles a stuck one by hand with `npm run profile-writes` (`list`, `written`, `not-written`), which never calls Google, needs a named operator and a fixed reason code, writes an `ops_audit` row with no profile value first, and refuses `not-written` for a write Google accepted, one already logged, or one under 24 hours old. While one is open, "Leave Google as it is" on that location is not reported saved.
- **No post goes out without its notice (INV-2).** The posting consent promises a notice on every channel, and there is no 48-hour notice for a post yet. Until one is approved and built, the publishing job sends no Google, Facebook or Instagram post, a test site's included: it returns the post to the owner as a draft and alerts `social.post.held_no_notice` (`owner-notices/gate.ts`). The composer offers no approve, schedule or retry, the server refuses them, and auto-post approves nothing. No flag alone opens it.
- **Turning posting off stays reachable (INV-5).** With `SOCIAL_POSTING_LIVE` off, an owner with a live `posts` grant gets the turn-off control alone at /account/social/posts; anyone else gets the 404.
- Overtaken in the 2026-12-15 entry above: the change email now has a durable outbox with retries, and `approveDriftItem` has a caller. Both are dark.
- **A value changed on Google raises the question (issue #64).** The `profile_info` sentence "CustomerReady will ask me before changing it back" is given by Growth and Command, so the daily drift check runs for both: a Growth item holds only values changed on Google since our last write; a Command item holds every difference. Nothing is written without the owner's approval of that exact plan, and a dismissed difference is not asked about again until Google's value for that field moves or the confirmed fact changes: a changed confirmed fact raises a new question. The item keeps `seen`, a keyed HMAC (`ACCOUNT_MAGIC_LINK_SECRET`, its own purpose label) covering what Google showed, never the value. It is derived from Google's value, so it is Content (ruling 2026-09-20): items are deleted 29 days after they are opened (nightly `gbp-purge`, switches off or on), a location's on disconnect and a tenant's when `profile_info` is turned off. A delete that fails at the turn-off does not undo it: it is logged (`gbp.drift.delete_failed`) and the nightly purge deletes the items of every tenant with no live `profile_info` grant, and of every location with no live connection. A dismissal goes with its item, so the same difference can be asked again after that. Without the secret no item is opened and no approval is accepted. The question shows on /account only; no email says it is waiting. Dark: `GBP_ENABLED` is false. 0075 is applied in production (checked read-only 2026-12-24). **The condition was that 0075 not be applied until that purge was live, and it was applied first.** The table held no rows at that check, and no item can be opened while `GBP_ENABLED` is false and `GBP_TEST_SITES` is unset. So the condition now is: that purge is deployed, with one successful nightly run, before either is turned on.

**Amendment 2026-12-23, `review_reply_drafts` and `review_reply_posted` join the closed union (issue #69).** Both are transactional: each may go only to the tenant owner's own account address, about reviews on that owner's own Google Business Profile, on a feature that owner turned on, and nothing is ever sent to a reviewer or anyone else. Neither carries a review's text, a reviewer's name or the reply (INV-6); the owner reads those in /account. `review_reply_drafts` is the digest of drafts waiting for approval, with Reply-To the watched inbox, gated by `REVIEW_REPLY_DIGEST_APPROVED`. Every send, the first included, uses the account address (`review-replies/tenants.ts`, `owner-notices/drain.ts`), never the address given on the claim form. `review_reply_posted` is the notice INV-2 and Terms section 3 promise within 48 hours of every reply we post, with Reply-To the support inbox, gated by `REVIEW_REPLY_POSTED_NOTICE_APPROVED`. Both gates stay false. The union is eighteen templates: seventeen customer-facing and one internal. The 2026-12-15 count of seventeen already held `review_reply_drafts`, without an amendment naming it; this one does. The 2026-09-27 standing conditions bind all eighteen, and `separation.test.ts` pins the names and checks both ways.

**Amendment 2026-12-25, `review_reply_unconfirmed` joins the closed union (issue #69).** Transactional, to the tenant owner's own account address only, with Reply-To the support inbox. It tells an owner who disconnected, or turned drafted replies off, while a send was unconfirmed. It is not queued for a withdrawal of ours (leaving Command, the end of a plan, a health business type), and carries no review text, reviewer name or reply text. Gated by `REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED`, which stays false. A row not sent within 48 hours is closed unsent. It needs migration 0092, not applied. The union is nineteen templates: eighteen customer-facing and one internal, under the same standing conditions.

**Ruling 2026-12-24, what the reply grant may store (compliance review of PR #945, issues #64 and #69).** The `reviews` grant covers reading the newest page and storing the reviews posted after it was given.

- **Not before the grant.** On the reply-only path, reviews created at or before the grant are not stored. One that already has a reply row is kept, because the cache write drops a review missing from its payload and the reply goes with it. With a live `site_reviews` grant the whole page may still be stored. Built in `syncReviews` (`gbp/sync.ts`).
- **Gone when replies go.** When replies are turned off and no `site_reviews` grant is live, the cached reviews and unposted drafts are deleted at once, not left to the 29-day purge: revoke first, then delete, with a failed delete retried and reported. The same applies when the customer leaves Command or becomes a health practice. With a live `site_reviews` grant the reviews stay. Built in `review-replies/withdraw.ts`, run by the turn-off, by a `subscription.updated` billing event, and by the daily `gbp-purge` cron, which is what catches a health change and a delete that kept failing, so those can take up to a day.
- **One site permission off.** Turning `site_reviews` off deletes at once every cached review that no remaining permission covers: all of them with no `reviews` grant, otherwise those from before that grant with no reply row (`gbp/permission-off.ts`). The five stored snapshot values (rating average, count, both links and when they were fetched) are cleared in the same step, as a disconnect clears them; a failed delete or clear is retried by the daily `gbp-purge` cron, also for a tenant with replies live.
- **In the database too.** Migration 0089 leaves the same pre-grant reviews out inside the write when only `reviews` is live.
- **An unconfirmed post holds nothing back.** The attempt record (the PR #946 ruling above) outlives the review, so the delete takes every cached review. The one short read is asked before the revoke on the turn-off, a plan change, a health change and the daily sweep.
- **Owed before `REVIEW_REPLIES_LIVE` goes true:** migrations 0089 and 0090, the owner line for an unconfirmed post, and Google review storage in the privacy notice, whose wordings need Brendan's approval.

**Amendment 2026-11-13, Resend as the transactional sender (issue #83, PR #204). Acceptable, under standing conditions. Production has not flipped.** Brendan chose on 2026-11-11 to move CustomerReady's transactional mail to Resend on the existing HoundStack Resend team. This office rules Resend **acceptable under INV-8** as the transactional sender, for the reason given in the Workspace amendment: INV-8 bars sharing between transactional and cold, not any one vendor, and Resend's own policy is this invariant's source. PR #204, a draft and not merged, adds the adapter behind one switch, `TRANSACTIONAL_EMAIL_PROVIDER`, default `smtp`. Each condition below is a merge gate for the change that sets that switch to `resend` in Production. Where a condition says "read at 7eba3b90", this office read #204's head commit; nothing else here is verified by this office.

- **RS1, branded domain, aligned.** From is `CustomerReady <hello@customerready.app>`, DKIM signs for `customerready.app` (`resend._domainkey`), the return-path is `send.customerready.app`, so SPF aligns on the organizational domain, and the one `_dmarc` record covers both senders. Read at 7eba3b90: From is pinned in code, the Resend path refuses to start if `NORTHLIGHT_SMTP_FROM` names any other address, and every send is checked for that From. The three Resend rows (`resend._domainkey`, `send` and `rsend`) were created in Vercel DNS on Nov 11, 2026 at 8:51 PM ET, and `_dmarc` dates from Oct 27, 2026 at 6:39 PM ET (CR Product, issue #83); this office has not checked them against Resend. The dashboard card confirms what the `rsend` row is for; a link or open tracking hostname does not stay.
- **RS2, one send-only key, scoped to `customerready.app`.** #204 records that a `RESEND_API_KEY` value already exists in Production. Its scope is unknown here. It is replaced by the scoped send-only key before the flip, never reused, and no full-access key is ever stored in Vercel.
- **RS3, tracking off, in code and on the domain.** Read at 7eba3b90: the request body has exactly `from`, `to`, `subject`, `text`, `html`, `reply_to` and `attachments`, no tracking field and no custom header, and `resend.test.ts` pins that key set and that token links go out byte for byte. Open and click tracking on the domain is a dashboard setting code cannot see; it is off, and the flip deploy's check confirms a received sign-in link's href is the minted URL and not a redirect.
- **RS4, transactional only, and the shared team sends nothing cold.** The adapter carries the closed template union in `providers/email/templates.ts` and nothing else, under every condition and amendment above, unchanged. No cold, purchased-list or scraped mail goes through the HoundStack team from any product. The team shares one standing with Resend, so a cold send by another HoundStack product puts CustomerReady's sign-in links at Resend's termination thresholds with it. Brendan's written journal statement that the team sends none of that mail is a flip gate. If any product on the team starts, CustomerReady moves to its own Resend team, or back to SMTP, first.
- **RS5, outbound is never Resend.** Ruling: `providers/outbound` (prospecting, and review requests under ADR-0042) does not use Resend in any form: not this team, domain or key, and not a second Resend account. Prospecting is cold, which Resend's policy forbids outright. Review requests go to lists a client hands us, which we cannot vouch for to Resend's standard, and a second account under the same owner can be treated by Resend as the same customer. Reopening this takes its own amendment.
- **RS6, the Workspace conditions carry over.** No credential, domain, IP or reputation is shared with the cold system. Read at 7eba3b90: Reply-To for the sign-in link, the receipt and a quote request with no requester email is `support@customerready.app`, pinned in code, and the Resend path refuses to start if `NORTHLIGHT_REPLY_TO` names any other address. Under `resend`, then, support@ is the U2 and U7 watched inbox, and Brendan's journal confirmation for those gates names it. Anyone on the shared team can read sent mail in Resend's dashboard, including live sign-in links and quote requests; team membership is limited to people Brendan would let read customer mail.
- **RS7, SMTP kept for rollback.** The `NORTHLIGHT_SMTP_*` values stay in place for at least one release after the flip. Rollback is the switch set to `smtp`, on the same deploy that reverts any flip-only copy. Read at 7eba3b90: a selected but unusable Resend config yields no sender at all, never SMTP and never the dev outbox. That also stops the B3 `ops_alert`, so the dashboard's needs-attention list (O5) is the backstop, and the ops service health row is read right after the flip.

**Owed before the flip, none of it done as of this amendment:** #204 merged; the Resend dashboard card (DNS confirmed, `customerready.app` verified, tracking off, the RS2 key, the `rsend` row explained); Brendan's RS4 journal statement; the Production values of `NORTHLIGHT_SMTP_FROM` and `NORTHLIGHT_REPLY_TO` confirmed or re-entered as hello@ and support@, since a stored value that differs leaves no sender; inbox placement at an outside Gmail and an outside Outlook address with SPF, DKIM and DMARC passing; the flip items below, approved by Brendan (label needs-brendan, it is legal text); then the Vercel key and switch card, last.

**Recorded 2026-11-23 (flip, PR #291):** Brendan's RS4 statement, in his words: "we're not sending out cold emails." He approved the flip items F1 to F3 the same day ("Switch goes live"). The RS2 key (send-only, `customerready.app`) is in Vercel `RESEND_API_KEY`; the unused earlier key was deleted; tracking is not configured on the domain. Production `NORTHLIGHT_SMTP_FROM` and `NORTHLIGHT_REPLY_TO` were re-entered as hello@customerready.app and support@customerready.app, and `TRANSACTIONAL_EMAIL_PROVIDER=resend` set in Production, before this merge. Inbox placement at outside Gmail and Outlook is checked after the deploy.

**Review 2026-11-13 of the flip-deploy drafts** (`docs/runbooks/resend-flip-deploy.md`, `docs/12-go-live.md` step 3b-R, `src/app/_lib/leads/resend-flip-drafts.test.ts`): **PASS WITH CONDITIONS.**

- **F1, P10, one change.** The runbook drops Google on the ground that a request reaches the Google-hosted support mailbox only as the business's reply. That does not hold: under #204 a request with no requester email carries Reply-To support@, and a reply quotes the original by default in the common mail clients, so the requester's name, phone and message land in Google Workspace. The draft would leave out a processor. Ruled acceptable in this form, owed Brendan's approval, and it replaces the live P10 line above only in the flip commit:

  Drafted for the flip deploy, not yet approved: "These companies handle it for CustomerReady: Resend sends the email, Google hosts our support mailbox, Supabase stores it, and Vercel hosts the site."

  The other way out is to give a no-email request no Reply-To, as LF3 read before #204; the queen's draft is then true. One or the other, not the draft with #204's Reply-To.
- **F2, PV4 rows.** True under RS1 to RS6. Owed Brendan's approval.
- **F3, effective date.** Correct, and the rollback caveat is right. Owed Brendan's approval.
- **Order on the day, wrong as drafted.** Merging the flip commit first deploys it to Production while the switch is still `smtp`, so `/_lead/privacy` would name Resend while Google sends. Vercel applies an env change only to the next deployment, so set the RS2 key and the switch first, then merge the flip commit, with no other deploy between the two, so the flip commit's deploy carries both. Roll back the same way: switch to `smtp`, then one deploy carrying the copy revert. Add RS2 and the env check above to "What must already be true", and add to the day's check: the service health row reads `resend`, DMARC passes, and the RS3 href check.
- **Step 3b-R.** Accurate as far as this office can read, and it claims no verification. RS1's `rsend` condition applies.
- **The test.** Sound. With F1 changed, `DRAFT_P10` and its `replace` assertion change with it. The flip commit deletes or rewrites the file, since its pins of today's words are meant to fail then.

## INV-9: Generated copy may not state a fact that is not in `business_facts`

Not a legal rule from an external body, a liability rule of ours. An invented certification, award, years-in-business, or license number on a customer's website is the customer's legal exposure and our reputational death. The QA gate traces every factual claim to a confirmed row or fails the build.

**Operator fact edits, before and after a claim (issue #99, ADR-0039, ADR-0003): Ruled 2026-10-28, Option A (Brendan via Helm, on PR #110). The wording below is PENDING this office's review.** An operator edits facts from `/ops/prospects/<slug>`. Nothing in this path writes `business_facts` or a confirmation, and nothing reads an edit as one.
- **Before a claim** (subscription state `none`), the operator edits the preview record directly, and only facts a business publishes about itself: phone, email, address, service area, hours, services, description, year founded and licenses. Each edit names its source from a closed list: the business's own website, a public registry, or the business asking us to fix it. Never a Google value (INV-21). Proof claims (insurance, certifications, warranty, financing, response promise, diagnostic fee, specialties, brands, what sets them apart) cannot be edited before a claim, because only the owner states them.
- **After a claim**, an edit is a recorded correction on the owner's word: the source names the owner's report, their change request, or their request by email or phone. Proof claims open here. The edit changes the facts digest, so the owner's confirmation no longer covers the facts and their account page asks them to confirm again; checkout and publish wait for that confirmation, and the owner's page review goes stale when the site is rebuilt (ADR-0034). The operator cannot confirm for the owner.
- **The ledger** (`fact_edits`, 0040) records field names, stage, source, the operator, the report or request answered, and the facts digest before and after. Never a value.
- **Paid-tenant fact edits: rebuild-first unpublished. Ruled 2026-10-29, Option 1 (Brendan via Helm, issue #112).** An operator may edit facts on a tenant whose subscription is `active`, `past_due` or `canceled`. The edit changes the facts digest and does not write a confirmation. The live (published) site keeps serving the last confirmed published build and never serves unconfirmed facts. After the edit, a rebuild may write a **draft / unpublished** site version from the new unconfirmed facts; KK6-F5’s confirmation gate applies to promote/publish of that draft to live, not to creating the unpublished draft. The owner confirms on `/account` against the **draft** digest. On confirm, the draft is promoted to live. If the draft rebuild fails, live stays and the owner is not asked to confirm. `past_due` tenants stay published during this flow (same as `active`). `canceled` tenants follow the same order; unlocking edits does not republish a taken-offline site. `/ops/facts/act` and `npm run facts:corrections` fact mutations use this order; resolving an owner’s report (no fact mutation) stays ungated. The prior Option A hold (2026-10-28) is lifted by this ruling.

## INV-10: Speculative previews are not public

Previews generated for prospects who have not asked for them are served `noindex, nofollow`, are reachable only by share token, carry a visible preview marker, do not use the prospect's logo or photographs in a way implying endorsement, and are deleted at 90 days if unclaimed.

**The claim page is part of the preview, 2026-09-28 (security H1, 80e7f3b and 0e8ad5c): PASS.** `/claim/<slug>` shows the prospect's facts and starts a sign-in, so it now admits exactly who the preview admits: the slug's own share token, verified the same way, with one 404 for every refusal, `noindex` and `no-referrer`. The claim request persists nothing about the claimant; the owner is written only when the magic link is followed, and only if the tenant has none. Links are capped at five an hour per slug and per address. No customer-facing copy changed: the not-found words are the page's prior ones, and a throttled request shows the existing generic line, "Something went wrong. Try again." That line is acceptable. It states nothing false about the business, the account or consent, and naming the throttle would tell a prober the slug is live. **The link contract, binding on every sender, outbound and transactional:** (1) a message links to the preview (`?k=` on the preview host), never to a bare `/claim/<slug>`, which is now a 404; a direct claim link, if copy ever wants one, is built only by `claimPath(slug, token)`; (2) the preview adds the visitor's own token to its claim links per response, so the stored page never holds a token; (3) the claim window is the token's life, 30 days, so a follow-up after that carries a freshly minted link and no copy promises a claim link that outlives its token; (4) the token in a claim URL is the same credential as in the preview URL and gets the same care: never logged in full, never in a journal, screenshot or model context.

**Ruling 2026-09-28, the preview purge (0019, sprint jj): PASS for the migration and the dry-run code. Execution is not yet approved.** Reviewed: `supabase/migrations/0019_customer_view_and_purge_guard.sql`, `src/app/_lib/sites/{status,purge,purge-guard,purge-files,purge-cli}.ts`, `scripts/purge-previews.ts` and `src/app/api/cron/purge/**`. This office reran `purge.pg.test.ts` (12/12) and ran three probes of its own on a throwaway scratch database with 0001 to 0020 applied. First, every blocker the suite does not seed refuses: `published`, `fact_attestations`, `action_log`, `gbp_connection` and `photo_requests`. Owner media cannot exist without a consent grant (0012's `media_owner_upload_has_grant`), so the grant blocks it. Second and third, a claim racing an executing purge survives with no audit row, whether it updates a `none` subscription or inserts a new one.

- **What the purge may delete, and what it can never reach.** A tenant is purgeable only when nobody asked for anything. Nothing kept for a legal reason is deleted or cascaded. `consent_grants` and `action_log` block the purge and are also `on delete restrict` (INV-1, INV-2). `outbound_suppressions` has no foreign key and is proven untouched (INV-25). Receipts, Stripe ids and any claim block. `fact_attestations` blocks and is append only (INV-9). Accounts, `ops_audit`, `magic_link_uses` and `interest_submissions` have no path from `tenants`. What the purge deletes is the preview and what built it: sites, pages, unconfirmed candidates and library-backed media rows. That is INV-10 working. `preview_sent_at` and `replied_at` go with the row. No real outbound message has ever been sent, so there is no send evidence to lose today (see E7).
- **The audit, `tenant_purges`: accepted as built, kept indefinitely.** It is the proof that INV-10 was honoured and it holds no content. Naming the slug by unsalted SHA-256 is right, because its purpose is the lookup "was this business's preview purged". It is pseudonymous, not anonymous: a slug is built from a business name and city and can be recovered by guessing, and `public.leads` keeps the business anyway. Nothing may describe it as anonymized. INV-10 requires deleting the preview, not forgetting the business. A removal on request, done today by a direct delete, writes no audit row. When a removal path is built it writes the same row with a reason, and comes here for review.
- **The window.** INV-10's 90 days is a ceiling on how long an unclaimed preview exists, not a floor. The `created_at` floor and `purge_after` agree at insert (both are `now()` plus 90 days), so the floor only stops a mis-written `purge_after` from deleting early. The breach runs the other way: nothing may set `purge_after` later than `created_at` plus 90 days for a tenant outside `customer_tenants`. Files mode restarts its clock on a re-save. It is a dev backend and is never the INV-10 mechanism for a real prospect's record.
- **Claim does not write `purge_after`, and nothing moves `status` off `preview`: accepted.** ADR-0014 condition 2's clause "claim clears or extends `purge_after`" existed to keep a claimed tenant out of the purge. The blockers do that in the database, for every role, and the suite proves it through the real `claimOwnerIfUnowned`. A second write on the sign-in path would add a way for sign-in to fail and protect nothing more. Binding in its place: (1) no code reads `purge_after` for a tenant in `customer_tenants`, whether to decide, display or word anything; (2) no query tells prospect from customer by `status` alone, in either direction. The outbound audience (backlog 11) is `not is_customer`, with a test that a claimed tenant still reading `preview` is excluded. A claimed owner is not a cold recipient (INV-25 scope, the INV-8 seam).

**Conditions before the purge deletes anything on live, E1 to E8. Until all of them hold, the dry run is the only permitted run.**

- **E1.** 0019 is applied live with its preconditions run first. The journal records: the six guard triggers present; `anon` and `authenticated` refused on the purge function, the blockers function, the view and the audit table; and a live dry run's counts, never its slugs.
- **E2.** `Db.previewPurge` lands in `src/lib/providers/db/` as one RPC that passes `p_execute` exactly as given, with fake parity, and the scratch suite drives the purge through that adapter, not raw SQL alone. The route still cannot pass `execute`, by test.
- **E3.** The first execute is the operator's `scripts/purge-previews.ts --execute --limit 5` or smaller, after a dry run the operator has read. The journal records the counts and that the new `tenant_purges` rows equal the purged count. The CLI prints slugs to the operator's terminal. They never go into the journal, the repo, a screenshot or a model session.
- **E4.** A scheduled execute is its own diff, reviewed here. It runs at least daily, the route stays behind `CRON_SECRET`, and turning it on needs an env flag that is off by default as well as the code.
- **E5.** Failure is visible. INV-10 is a deadline, like INV-6's nightly purge. A run with `failed` above zero, or a candidate more than 7 days past its `purge_after`, reaches the operator through the ops alert (counts only, no slug) and the dashboard.
- **E6.** The deadline. Execution is running before the oldest live tenant outside `customer_tenants` reaches `created_at` plus 90 days. The operator reads that date once 0019 is applied. 0001 went live on 2026-09-21, so no live row is older than that, and the date is no earlier than 2026-12-20.
- **E7.** Before the first real outbound send (not before the first purge), this office rules on how ADR-0014 condition 3's per-send history table behaves under the purge. In addition, no preview is sent within 30 days of its `purge_after`, so a claim link never outlives the preview it opens (item 3 of the link contract above).
- **E8.** After any restore of the live database from a backup, the purge runs again before anything else reads the restored rows. A restore otherwise brings back previews that INV-10 had already deleted.

**Ruling 2026-09-29 (sprint kk), public sample sites and the landing product shot (Q3, F2).** Brendan
decided in writing on 2026-09-29 to show a gallery of six to eight labeled sample sites. A sample is not
a speculative preview: nobody's business is in it, so INV-10's token and purge do not reach it. What
reaches it is the harm INV-9 exists for, run backwards: a page that reads as a real business, a real
customer of ours or a real result, when none of them exists. Sources read today: NANPA, "555 Line
Numbers", nanpa.com/numbering/555-line-numbers, verified: "The fictitious, non-working numbers,
555-0100 through 555-0199, will remain reserved for entertainment/advertising." Web searches run today
for the current fixture's name, phone and street (results below). RFC 2606's reserved example domains
are known to this office and were not re-read today. FTC Act section 5 carries the deception reading;
the 10l ruling under INV-22 carries the reviews reading.

**What was found on the current fixture, and why it matters now.** `vandenberg-roofing/facts.json`
carries (313) 884-0142, "Michigan Residential Builder 2102214887", 19340 Mack Ave, Grosse Pointe Woods,
office@vandenbergroofing.com and "GAF Master Elite". The live landing page shows the phone number three
times, once as a "Call" button, and the licence number under the hero. 884 is a working Grosse Pointe
exchange, and a search that finds nothing does not show a line is unassigned. The licence number has the
ten-digit shape of a real LARA number. 19340 Mack sits in a real commercial block. The domain does not
resolve today and could be registered by anyone tomorrow. GAF Master Elite is a real manufacturer's
program and mark. A business named Vandenberg Roofing trades in the same trade in Mission, British
Columbia (BBB and Birdeye profiles). None of this was wrong in a private fixture. All of it is wrong on
a public page.

**SG1, a sample is invented from nothing real.** Every fact is authored from scratch. Nothing is taken or
adapted from a real business, a real prospect's fixture or website, `public.leads`, or any Google
surface (INV-21, INV-22: deriving a sample from Maps content is creating content from it). The facts
carry a schema flag, `sample: true`, and every claim, checkout, publish, photo link, transactional and
outbound path refuses a flagged record, by test.

**SG2, the name cannot collide.** Before a name is used, and recorded in the fixture README with the
date and the queries: the LARA business entity search (exact and near spellings, assumed names
included), the LARA licensee search for that trade, and web searches for the name with "Michigan" and
with the trade. Fail: any Michigan business in any trade with the same or a near name (a suffix, a
spacing or a spelling apart), or the same name in the same trade anywhere a search finds it. No real
person of note, brand or mark in a name. **Vandenberg Roofing fails** and may stay a private test
fixture only; it is not a public sample and not the product shot.

**SG3, contact and credential values are fictional by construction.**
- Phone: `(NPA) 555-01xx` only, any Metro Detroit area code, a different line per sample.
  Amended 2026-10-17 (Brendan's decision, issue #35, ADR-0033): any US area code (first digit 2 to 9, never an N11 code), still only the 555-0100 to 555-0199 block, which is fictional in every area code. The refusal reads "Use a 555-01xx number so it cannot reach a real person."
- Email: an address at example.com, example.net, example.org or a `.example` domain, nothing else.
- Website: none.
- Street: a street name that does not exist in that municipality, checked by a person against the
  municipality's or county's own street or parcel records (never through a Google Maps Platform call,
  INV-21), and recorded with SG2's check.
- Licence: exactly `SAMPLE-` followed by digits, never a ten-digit number and never a LARA prefix. A
  `trades_replacement` sample shows that line the way the pack shows a real one, so the sample still
  demonstrates INV-11. Omitting the line instead is allowed.
- Certifications, awards, memberships, manufacturer programs, insurers and lenders: none, real or
  invented. An invented certification is INV-9's named harm, and a real one is someone else's mark.
  Financing appears only through the INV-13 structured component and names no lender.
- Tenure and job counts are allowed as the fictional business's own facts, under the label. No number
  anywhere describes the site's or CustomerReady's performance.

**SG4, the label is structural and seen before anything else.** Rendered from the SG1 flag, never
authored, so a copy edit cannot drop it:
- (a) On every page of every sample, a bar that is the first element in the body, above the site
  header, not dismissible, inside the first viewport at 390 and 1280, at body size or larger and AA
  contrast, reading exactly: "Sample site. The business and everything about it are made up."
- (b) `<title>`, `og:title` and `og:description` begin "Sample: ". A shared link unfurls in a chat app
  from these tags, and it must not unfurl as a roofer.
- (c) Each gallery card shows the (a) sentence as visible text on the card, not only on hover, in a
  tooltip or in alt text. Thumbnail alt text reads "Sample site for a made-up {trade} business", never
  the business name alone, and never "customer", "client", "finished", "live", "real" or "built for".
- (d) Any screenshot of a sample, anywhere, is taken with the (a) bar in frame.

**SG5, serving.** Public, no token, on the control host at `/samples/<slug>`: never on a tenant
subdomain, a customer domain or the preview route, because `<slug>.customerready.app` is what a real
customer's address looks like. Every sample page carries `noindex, nofollow` as a meta tag and as an
`X-Robots-Tag` header, is in no sitemap, and is not disallowed in robots.txt (a crawler must be able to
read the noindex). No canonical to another host. No structured data of any kind: a `LocalBusiness`
block for a business that does not exist is a fake listing handed to a search engine. INV-30 holds. The
gallery page itself may be indexed.

**SG6, inert.** No owner block, claim link, price block, checkout or photo link. A contact or estimate
form either renders with no action that sends anything and says "This is a sample. Nothing you type
here is sent." beside its button, or is not rendered. No link to a real third party.

**SG7, a sample is the product as bought today.** The gallery is linked from the landing page, a priced
surface, so PS1 and PS6 reach every sample. Rendered by the production renderer and QA gate, a sample
shows nothing a real tenant with the same facts would not get today:
- No review-shaped content (author, star, rating, count, date or body), because no buyer has a proof
  feed today, and an invented review on a page a real reader sees is the case the 10l ruling closed.
- Owner photo slots render as they do for a buyer with no photos.
- Stock renders only where INV-29's conditions let it render for a real tenant's preview outside The
  North.
- No Coming feature is shown as working.

**Amendment 2026-10-27, issue #82, the three served samples carry stock hero photos.** Brendan's GO in
writing (issue #82, Oct 27 2026) makes one exception to the second and third bullets above, for
`tessaloma-plumbing`, `cobbanridge-roofing` and `halvernook-heating-cooling` only. Each page whose hero
already has an image slot draws one Pexels photo through the owner hero position, alt beginning "Stock
photo:", with no face in close up and no brand or product mark, and `/samples` says the photos are
stock. Cobbanridge's gallery stays empty, cards and before and after pair: a photo over a card that
names a job is fake job proof. All photo-free pages still pass one unchanged `gateServedBytes` call
together; each photo page is then gated again on its own, and only the two INV-29 S5 position findings
for that page's own photo are let through. Real tenants,
the test sample fixtures and any other sample are unchanged. Record and limits:
`docs/adr/0037-samples-stock-photo-exception.md`.

**SG8, INV-9 in spirit.** Each sample passes the QA gate against its own facts. Nothing on the gallery,
the landing page or outbound calls a sample a customer, client, launch, result or case study, counts
samples as sites built, or quotes a sample's owner about CustomerReady.

**SG9, merge gate.** Tests:
- Every sample page carries the SG4(a) bar, the title prefix, the noindex meta and header, no JSON-LD,
  no form action and no claim link.
- A fixture scan fails on a sample phone outside 555-0100 to 555-0199, an email outside the reserved
  domains, a licence not in the `SAMPLE-` form, or any certification.
- The SG2 record exists for every sample.

The route is reviewed here under rule 6 with screenshots at 390 and 1280 before it serves.

**Status 2026-09-29 (sprint kk, platform working tree, rule 6): PASS to merge with every flag closed. The gallery may not serve yet.** Reviewed the uncommitted diff, `src/app/_lib/samples/refuse.ts` and its wiring, `src/app/control/_components/{launch-flags,site-chrome,legal,legal-page}.tsx?`, `src/app/control/samples/**`, `/privacy`, `/terms`, the middleware floor, and `out/audit-kk/samples-v2/` and `out/audit-kk/samples/shipping-landing-*`. Run here in files mode with the live keys unset: 127 files, 1838 passed, 0 failed; both `separation.test.ts` files 56/56; style clean.
- **SG1, app side, met.** `refuseSampleTenant` fires on `sample: true` or one of the six `SAMPLE_FIXTURES` slugs, first, in the store writes, both facts loaders, promote, claim, checkout, the billing handler, photo-link mint and every transactional `.send(` in `src/app` (scan-pinned, three exclusions each with a reason). For any other slug with no flag it is a no-op: no real tenant's send, notice or INV-2 path changes. A future real business whose slug equals a sample's is refused at `saveProspect`, which fails closed. Outbound (`src/lib/providers/outbound/send.ts`) still owes its refusal before its first real send.
- **INV-8, unchanged.** The provider tree gains no import; `sendCustomerEmail` only gained the slug argument.
- **Landing, newly visible:** header items Pricing and Questions (Menu at 390), a footer Sign in link, and `DISCLOSURE_GBP`, an approved constant already on the page. None is a claim; none needs this office. The 8.1 nav change is growth's and Brendan's sign-off. The 12.12 Google line is not rendered and is not yet ruled.
- **Flags hold closed.** `/samples` 404s and prerenders nothing; `/privacy` and `/terms` 404 on the flag and again on any bracket or draft marker in `docs/legal/*.md` (both drafts hold brackets today). Standing: no traffic to any control-host page while `PRIVACY_PAGE_APPROVED` is false (PV timing, R1).

**What must be true to flip `SAMPLES_GALLERY_APPROVED`, in one commit reviewed here:**
- (G1) The SG2 LARA business entity search, run by a person in a browser, exact and near spellings and assumed names, for all six names. Each README records the date, the queries and the result.
  - **2026-10-24, three-demo launch check:** Brendan's current task defines G1 as web-searching each demo business name in its stated city and trade and checking that licenses are plainly fake or absent. Codex ran exact name + state, exact name + town + state + trade, and broader town + state + trade searches for Tessaloma Plumbing (Tessaloma, AZ; plumbing), Cobbanridge Roofing (Cobbanridge, GA; roofing), and Halvernook Heating and Cooling (Halvernook, VT; HVAC). Exact queries returned no results; broader queries returned unrelated businesses/directories and no matching name or town. No collision found and no rename needed. All three omit license numbers in facts, recorded copy and served HTML. Each fixture README records the queries, date and findings. This completes the current task's G1 criteria; it does not claim the earlier state-register or GNIS searches were performed. The current instruction supersedes those earlier manual-browser steps for these three demos only. Other fixtures remain private. Gallery approval is [PR #50, comment 6256409578](https://github.com/Brendan-S20/LeadGenerator/pull/50#issuecomment-6256409578), Oct 18, 2026 at 7:18 PM ET. The flip commit enables the code constant and updates its pin tests; sample pages retain noindex, fictional-contact checks and the full QA gate.

- (G2) The SG3 street check for Tinderwick Lane (Clawson), Ashmantle Avenue (Dearborn) and Cobblemere Street (Ferndale), run by a person against municipal or county street or parcel records, with no Maps Platform call, and recorded. Dropping the street from those facts is the alternative.
- (G3) `SAMPLES_INTRO` loses "We built each site the way we build a real one". The READMEs say the copy was authored in an agent's working session, not by the production channel, so the line is untrue as recorded. Growth drafts a replacement (12.13 item 2) and this office rules on it.
- (G4) At the flip build, every sample passes, fixture-samples and SG9 are green, and 390 and 1280 screenshots are retaken with the bar in frame.
- (G5) The flip commit changes the constant, its pin test and the journal line citing this status, and nothing else.

**Status 2026-09-29 (sprint kk3, rule 6, working tree): outbound SG1 PASS WITH ONE CONDITION; the sample licence exemption REFUSED; G2 met by removal.**
- **Outbound.** `send()` in `src/lib/providers/outbound/send.ts` refuses a flagged prospect first: before the compose check, the suppression read and the transport. The INV-25 order is otherwise unchanged, and suppression is still checked inside the send path before delivery. The new import (`@/lib/schemas/sample`, which reaches `schemas/site`, `design/themes` and `industry/packs`) reaches no transactional module (INV-8). The refusal logs its outcome and the recipient's domain only. Run here, files mode, keys unset: the outbound, suppression and sample suites passed 184, with 10 skipped (scratch Postgres); both separation scans 22/22; tsc 0; style 0. **Condition O-SG1, before any live outbound transport is constructed:** `OutboundProspect.sample` becomes a required boolean, so `prospect: {}` does not compile. The live check also refuses any prospect whose flag is not a boolean, and the "an empty record" case moves to the refused side under a live transport. Today `{}` satisfies both the type and the live check. The refusal therefore rests on the caller, which is the posture INV-25 item 1 rejects. **Before the first real send (joins backlog 11):** every non-test `.send(` passes the facts read from the store for that prospect, never a literal, and a scan proves it.
- **The licence skip in `runQaGate`** (`field === "licenses" && facts.sample === true`) **is refused.** SG7 says a sample shows nothing a real tenant with the same facts would not get, and a real roofer with these facts gets no site at all. The skip also makes K3-S1's fourth sentence false for that sample. SG3's "Omitting the line instead is allowed" applies only where the pack passes without the line. The fix: remove the skip, and replace `kettlebrook-roofing` with a trade whose pack passes with no street, under SG2 and G1 from the start. From now on no check in `runQaGate` or `gateServedBytes` is skipped or relaxed for `sample: true`, and a test pins that.
- **Accepted:** the street refusal in `sampleFactViolations`, the `SG3 sample-street` page check, and the three streets removed. G2 is met by removal, which is the alternative it named, and each README records it.

**Status 2026-09-29 (sprint kk4, rule 6, working tree): O-SG1 MET.** `OutboundProspect.sample` is a required boolean; `prospect: {}` and a flagless `BusinessFacts` fail tsc (pinned by `@ts-expect-error` in `sample-refusal.test.ts`). Under a live transport `send()` refuses any prospect whose flag is not a boolean (`{}`, the real fixture without a flag, a flag that is undefined, null, "false" or 0, a null prospect, a bare slug), `invalid_request`, after compose, source and address and before copy, gate and delivery, so the INV-25 order holds; "an empty record" is on the refused side. The fake still accepts a cast `{}`, behind the gate, and reaches no inbox: acceptable. `send-sites.test.ts` reads the AST and refuses a literal, cast, satisfies, spread, imported constant, args built elsewhere and a destructured or element-access `send`; 17 planted refusals bite and a planted file fails the tree scan. Today there is no non-test outbound send site. Run here, files mode, keys unset: outbound, suppression, variation and separation suites 187 passed, 10 skipped (scratch Postgres); no tsc error in the outbound tree or the proof suite; style 0 on all seven files. Two items carry to backlog 11, before the first real send, reviewed here with it: (a) the scan trusts a value arriving through a function parameter, so the reviewer of the first send site checks that function's callers, or the scan extends to them; (b) the store read that supplies `sample` derives it the way `refuseSampleTenant` does (flag or a `SAMPLE_FIXTURES` slug), never `facts.sample ?? false` alone.



**F2, the landing product shot.**
- **FX1, blocking, now.** The current shot comes off `src/app/control/page.tsx` in the next platform
  commit and before any traffic is sent, whether or not the gallery exists. Until a replacement meets
  FX2, the showcase renders no shot.
- **FX2, the replacement.**
  - It is a screenshot of a sample meeting SG1 to SG7, with the SG4(a) bar visible in both the laptop
    and the phone image at each size.
  - A visible text caption directly under the frame carries the SG4(a) sentence.
  - The browser frame's address bar shows the real sample path, `customerready.app/samples/<slug>`.
  - The alt text reads "A sample CustomerReady site for a made-up roofing business, on a laptop" (or
    that sample's trade). "A finished CustomerReady site" is withdrawn.
  - The phone image may stay `aria-hidden` with empty alt, since the caption covers both images.
- **FX3, recommended, not a gate.** Change the same five values in `vandenberg-roofing/facts.json` too.
  The fixture feeds live previews and audit screenshots, and it costs nothing to make its phone ring
  nobody.

## INV-11: Industry licensing disclosures are rendered, or the build fails

**Source:** Mich. Admin. Code R 338.1532(1): "A licensee shall include the name, license number, and
actual business address, as shown on the license, in all advertising. The use of a telephone or post
office box number alone is prohibited."

**Implementation:** the `trades_replacement` pack requires a license number and a street address in
`business_facts` before a site publishes. The gate blocks on either being missing. R 338.1532(2)
also bars contingent bonus or model home referral offers, which is a banned copy pattern.

**Deliberate asymmetry:** no equivalent display requirement was found for Michigan electrical,
mechanical or plumbing contractors. We do not invent one. What is barred for those trades is
advertising licensable work without a license.

**Also encoded:** a Michigan law firm site under a trade name names a responsible attorney plus
office address and phone (MRPC 7.2(d)); "best", "number one", "specialist", "expert" and "certified"
without a certifying body are blocked (MRPC 7.1(c), 7.4); any dollar figure, verdict or win rate
requires an equally prominent disclaimer (MRPC 7.1(b)). The verbatim MRPC text could not be fetched
from the official source, so **subsection lettering must be confirmed with counsel before the
professional pack ships to a real customer.**

## INV-12: Health practice sites follow HIPAA, not marketing convention

**Sources:** 45 CFR 164.508(a)(3); OCR tracking-technologies guidance as narrowed by
*AHA v. Becerra* (N.D. Tex. 2024); MCL 333.16221.

**Implementation, all enforced in the `medical_dental` pack:**
- Patient testimonials and clinical before and after photos require a recorded signed authorization.
- Reviews render first name and last initial, no clinical detail, no photo, until authorization is
  on file. The gate blocks a full name.
- **Owner responses are never rendered.** A reply confirming somebody is a patient is a disclosure.
  The gate blocks it.
- No third-party ad or analytics tag on any page carrying a condition, symptom or appointment form.
- Intake forms collect name, phone, preferred time and a reason dropdown only, unless the backend is
  covered by a business associate agreement.
- No cure, guarantee or unjustified-expectation copy.

## INV-13: Triggering terms drag the whole disclosure with them

**Source:** 12 CFR 1026.24(d).

**Implementation:** any monthly payment amount, down payment, number of payments or finance charge
in generated copy requires APR, down payment and full repayment terms in the same place. The gate
blocks a bare "$189/mo". This is also why the financing block is a structured component rather than
free text.

## INV-14: Imagery provenance is recorded and scraping is never used

**Sources:** Meta Platform Terms; copyright; Unsplash and Pexels API terms; `docs/09-imagery.md`.

**Implementation:** `media.license` is NOT NULL with a constrained set. Images come from the client
by upload or authorized API, from AI generation for non-representational slots, or from stock under
a license that permits end-client use. **Scraping a business's social media is never used, even with
the owner's verbal say-so**, because the copyright may not be theirs to grant. AI-generated images
are never presented as the client's actual work, premises, staff or customers.

**Amendment 2026-09-25, stock is governed by INV-29.** "Stock under a license that permits end-client
use" above means, in v1, Pexels only, self-hosted, on INV-29's conditions. The Unsplash API terms this
invariant cites require hotlinking and bar sublicensing without Unsplash's written consent, and INV-29
refuses Unsplash for that reason. This invariant keeps provenance and the scraping bar; INV-29 governs
which stock, where it may appear, and what the customer is told.

**Ruling 2026-09-25, the owner photo consent, wording version 1.** Reviewed from
`docs/copy-funnel-spec.md` section 9 (commit 179a861) against ADR-0019 decision 4 (accepted
2026-09-25), INV-1 and this invariant. **Approved verbatim as `site_photos` wording version 1**,
the text a grant records, with `{business_name}` filled as rendered:

> Every photo you send us stays yours. Tapping Agree gives Northlight permission to keep copies,
> sized and cropped to fit, and show them on {business_name}'s website and its private preview.
> Nowhere else. Ask, and we take any photo down.
>
> Only send photos you took or have the right to share. A photo a customer or a photographer took
> is theirs, even when it shows your work, so ask them first. Anyone you can recognize in a photo
> has to be OK with being on your site. Tapping Agree tells us both are true.

Button "Agree and add photos"; small line "No photo leaves your phone until you pick it."

It meets decision 4. It grants a permission and takes no ownership; it names the only two places a
photo appears; it gives takedown on request with no time window. It meets this invariant's
provenance duty in the owner's words: the owner confirms, by the express tap, that the photos are
his to share and that recognizable people agreed, and it names the two outside sources of a
contractor's job photos, the customer and the photographer. It is silent on crew members' photos by
design; that is the counsel question below, and it stays silent until counsel answers.

**What the permission covers, and so what it does not.** "Keep copies" covers private storage and
the operator's review view, which is internal handling and never shown outside The North. "Sized
and cropped to fit" covers decoding, orienting, conversion to sRGB, resizing, the cover crop,
re-encoding to a JPEG master and AVIF and WebP variants, and removing metadata: a different file
format of the same picture is still a copy sized to fit, so format conversion is inside it.
Nothing else is. Under version 1 there is no retouching, filter, composite, text overlay or
watermark; no model or vision service sees an owner photo (ADR-0019 decision 7); and no value is
derived from an owner photo's pixels, INV-17 notwithstanding. Each of those needs a wording that
says so, shown and agreed as a new version. "Nowhere else" binds The North and not just the
product: no owner photo appears in Northlight's own marketing or landing page, in outbound, in any
email body, on a Google Business Profile without a `media` grant, in a committed file (screenshots,
fixtures, tests, docs, the journal), or in an agent or model context. Proof for the photo slices
uses photos Brendan owns or synthetic images, never a real owner's.

**Growth's two moves are accepted.** "We remove the location data from every photo before we keep
it" belongs on the upload screen, which the owner reads before picking a photo, and it is a fact
about what we do rather than a permission. "We look at every photo before it goes on your site"
goes to the done state, on the condition that the link email is the recommended variant, which
says "nothing goes up until I've looked at it", so the owner hears that a person reviews before he
opens the link. The alternate email is not sent.

**One line changes, in 9.6.** "Anything you already sent is still with us, and still yours." is
replaced by "Closing a link doesn't delete anything you already sent, and it's all still yours."
The retired line promised indefinite keeping, which takedown and ADR-0019's sweep of rejected
photos make false.

**Re-consent, the INV-1 mechanic, approved with four rules.** Reopening a live link skips the
consent screen only when a grant exists that is not revoked, was given for the same tenant and
account as this link, and records the current wording version; otherwise the screen shows and a
new grant is written. A business name change alone does not change the version. Each owner media
row's `consent_grant_id` is the grant in force at upload and is never rewritten, so a new grant
covers only photos sent under it, and a photo is used only as far as its own grant's wording allows.
The version is pinned by test to the template text, so an edit to the template without a new version
fails.

**Conditions on slice A reaching a real owner:**

- **U1.** This office's INV-1 amendment is applied, and no byte is accepted before the grant row
  exists, by test.
- **U2.** The takedown channel exists. The link email's reply-to is a watched inbox, asserted by
  test on the send. An operator withdraw command removes a photo's stored object and marks the row
  withdrawn, by test. No real owner photo is deleted or moved by hand through SQL or an agent session.
- **U3.** A JPEG carrying GPS metadata, sent by the JavaScript path and by the fallback form, is
  stored with no metadata at all, by a test that reads the stored bytes back. The upload screen's
  small print is a promise, and this is its proof.
- **U4.** The grant records the rendered text and the version, and the template-to-version pin test
  exists.
- **U5.** The four re-consent rules above, by test, including the revoked grant and the
  different-account cases.
- **U6.** "Nowhere else" as bound above, including the proof rule.
- **U7.** The recommended link email is the one sent, and 9.6 carries the changed line.

**Condition on slice B:** the promote that puts owner photos on a site does not merge without the
"your photos are up" email that stamps `notified_at` in the same change. Photos cannot go up before
slice B, so with this condition the done state's "We'll email you when they're up" is true by
construction and stays, rather than being cut.

**Held, not ruled here.** The hand-sent text in 9.7 waits on its own INV-7 ruling, with sources read
on the day. Growth's retirement of the two-minute claim stands as copy review and is not a
condition. Before the first customer with owner photos cancels, this office rules on what happens to
the stored copies after the customer leaves; the permission does not stretch to cover hosting we no
longer do for them.

**Status 2026-09-25, slice B reviewed before merge (sprint s, working tree): PASS WITH CONDITIONS.**
Only approved owner photos under a live grant serve, and serving checks the grant on every request,
so a revoked grant takes a photo down at once. The rebuild calls no model and runs the full gate,
which refuses an owner photo as a share image or in structured data. The swap is atomic (0013). The
promote refuses to start without a sender, a watched reply-to, an account address and a site link,
which meets this ruling's slice B condition. Emails carry no photo, no media id and no path, and
stay in the transactional tree (INV-8). The ops thumbnail is GET-only and checks the session first
(INV-28). Person and product photos render nowhere (INV-9).

**Grouped ledger rows meet the INV-1 amendment.** One `action_log` row per distinct `site_photos`
grant per promote, its payload naming the media ids added and removed and the new version, is the
"one row on the site_photos grant in force" the amendment requires. The row records the action,
which is the promote; the photos are its payload. Per-photo rows add nothing a reviewer needs.

**U2 and U7 stay unmet until delivery is real, and that is correct.** The mechanics are proven
(reply-to asserted on every send, the recommended 9.7 email verbatim, the withdraw command), but an
outbox file is not delivery, so under the database the mint refuses and the promote refuses
`no_email_sender`. They flip when both of these hold: a live transactional adapter delivers from
Brendan's provider key and sending domain, and Brendan confirms in writing in the journal that the
`NORTHLIGHT_REPLY_TO` inbox is one he reads.

**Required in this merge:**

- **B1, a served photo is taken down only when the owner asked.** Today a served photo whose 640
  WebP variant cannot be read during the promote counts as `variants_missing`. It drops out of the
  map, gets recorded as removed, and the email tells the owner "the photo you asked us to take down
  is off" his site. A storage hiccup would take down a customer's photo and then tell him something
  false. The fix: a photo on the served version is removed only when it is withdrawn or its grant is
  revoked. Otherwise the promote refuses with a new reason, `variants_unreadable`, and nothing is
  written. Test: a served photo whose variant read fails leaves the served site, the ledger and the
  outbox unchanged.
- **B2, the outbox view redacts every live link, not only query strings.** Compliance F3
  (2026-09-22) says the back house never re-serves a credential. A `/u/<token>` upload link is a
  write credential, and it shows in full in `linkUrl` and inside the `text` body, because the
  redactor only replaces a whole field that parses as a URL with a query string. The fix, in
  `src/app/_lib/ops/outbox.ts`: in every string field, every `http` or `https` URL substring whose
  path begins `/u/` or that carries a query string becomes its origin, the first path segment and
  `[redacted: live credential, see the store file on disk]`. Test: a `photo_link` record and a
  `magic_link` record each render with no token and no query anywhere in the body.

**Before the first real owner's photo is promoted**, in addition to U2 and U7:

- **B3, INV-2's alert exists.** These are the first `action_log` rows a customer will have, and
  nothing yet alerts on an unnotified row. A scheduled check reaches the operator, without him
  looking for it, for any row unnotified after 36 hours. It sends through the transactional provider
  to The North's own address, and it is tested.
- **B4, a withdraw finishes the takedown.** Withdrawing an approved photo runs the promote in the
  same CLI run, as approve does. The served page drops the frame instead of showing a broken image,
  the ledger row is written, and the owner gets the removal email.
- **B5, the photos-up and removal emails are reviewed.** Growth writes them and this office reviews
  them, the same path as section 9. The platform wording in `copy.ts` holds until then. The review
  covers a promote that both adds and removes photos, which today says only that photos are up.
  The link email is already approved (9.7) and is not reopened.

  **Status 2026-09-25: wording approved as drafted, no word changes** (growth's three drafts:
  photos-up, removal, and one combined email for a mixed promote). Every sentence is present tense
  and describes the site as it is when the email is sent. The removal email drops "you asked us to
  take down", which is right: nothing in the data records that the owner asked, and removal also
  follows a revoked grant. Neither email claims our copy is deleted. The removal email carries no
  takedown invitation; the reply-to still reaches the watched inbox. The site link is a preview share
  link (`?k=`) sent to the account's own address. It is the same link the account page shows the
  signed-in owner, it only lets someone read his own site, and it is inside the consent's "its
  private preview", so it is accepted. Three conditions: (1) the counts are net per media id against
  the served map at send time, never summed across rows, and a test covers a failed send followed by
  a withdraw; (2) the link is only ever the site link, never a `/u/` upload link or a sign-in link,
  and once the site is published on its domain it is the public URL with no token; (3) the approved
  strings are pinned by test and the retired platform strings are asserted gone, as 9.7 is. B5 is
  met when those land.

**Status 2026-09-26, the back-office site-media serve reviewed before merge (rule 6, sprint v): PASS
WITH CONDITIONS.** The operator gate on the control host is an acceptable place to serve owner
photos and stock. It is not a new display surface: it is the operator's review view, which the
consent ruling above already places inside "keep copies ... internal handling and never shown
outside The North", and it is the pattern the ops uploads thumbnail route set. The consent's "the
website and its private preview, nowhere else" bounds what a customer and the public see; an operator
looking at the site he is responsible for, behind his own session, is the internal handling that same
ruling carved out, not a third surface. `/ops/prospects/<slug>/site-media/<id>/<file>` reuses
`resolveServableVariant` unchanged, so the checks are identical to the tenant host: stock serves only
an approved tenant row whose `stock_photos` library row is still approved (the P3 window), owner
serves only approved under a non-revoked grant of the tenant, both tenant-scoped so a foreign or
unknown id is a 404; bytes are magic-byte checked. The route checks `checkOperatorSession` first,
before any read (INV-28 clause 3), is GET only and writes nothing (clause 5), answers every refusal
with the same 404 and never a redirect, and carries `no-store, private`, noindex, nosniff and
same-origin CORP; the served page keeps its sandbox CSP (INV-10). The `/_media` refusal on the
control host is untouched, so this is a distinct gated path, not a reopening of it. Conditions, both
standing: (1) this route and the tenant host resolve through the one `resolveServableVariant`, never
a forked copy, so a future tightening of approval, grant or P3 reaches both; (2) the site-view
rewrite re-roots only `/_media/<id>/<W>.<fmt>` tokens in `src` and `srcset` to the viewed slug's
path, byte-identical otherwise, and the media resolve stays scoped to the viewed slug, so one
tenant's view can never serve another's bytes. Both hold in the reviewed tree.

**Ruling 2026-09-27, the owner photo consent, wording version 2.** Reviewed against wording
version 1 above, INV-1, ADR-0019 decision 4 and this invariant, on the 2026-09-26 rename.
**Approved verbatim as `site_photos` wording version 2**, the text a grant records from this
version on, with `{business_name}` filled as rendered:

> Every photo you send us stays yours. Tapping Agree gives CustomerReady permission to keep copies,
> sized and cropped to fit, and show them on {business_name}'s website and its private preview.
> Nowhere else. Ask, and we take any photo down.
>
> Only send photos you took or have the right to share. A photo a customer or a photographer took
> is theirs, even when it shows your work, so ask them first. Anyone you can recognize in a photo
> has to be OK with being on your site. Tapping Agree tells us both are true.

Button and small line unchanged: "Agree and add photos"; "No photo leaves your phone until you pick it."
The version 1 block above is not edited; it stays as the record of what a version 1 grant recorded.

**One substitution, the same grant.** Version 2 is version 1 with "Northlight" replaced by
"CustomerReady", once, and nothing else. The permission is the same (keep copies, sized and cropped
to fit), the two places are the same, "Nowhere else" is the same, takedown on request with no time
window is the same, and the owner's provenance confirmation is the same. The party taking the
permission is the same service, run by the same people under the same parent, The North, under its
new name. Everything the version 1 ruling says the permission covers and does not cover, including
"Nowhere else" binding The North and the proof rule, applies to version 2 unchanged, as do U1 to U7
and the slice B condition. It is a new version for two reasons, neither a change of substance. The
grant records the exact text shown (INV-1), so a different text is a different version by
construction, which is what the U4 pin enforces. And version 1 is now wrong on the screen where it
appears: that screen's explainer already says "CustomerReady sent you this link", and every photo
email signs off as CustomerReady, so version 1 would ask the owner to give permission to a name he
has never seen, on the one line where he most needs to know who takes it. A grant is express only
when the owner knows whom he is giving it to.

**Version 1 is retired for new grants.** From the commit that sets `PHOTO_CONSENT_WORDING_VERSION`
to 2, no consent screen shows version 1. No link reaches a real owner before that commit either:
U2 and U7 are false in `src/app/_lib/photos/copy.ts`, and the database mint refuses a real-owner
link while they are.

**No re-consent question arises today; the rule if one had.** No real owner has granted under
version 1. The queen reports `photo_requests` held no rows, and the gate above means no real owner
could have. A version 1 grant that exists is a test grant minted under the operator's
not-a-real-owner flag, over photos Brendan owns or synthetic images. Had a real owner granted under
version 1, this office's ruling would be: the grant stays valid for the photos sent under it,
because it records the permission version 2 records and the party that took it is the same party
under a new name; those photos keep serving on it, with no takedown and no request to agree again;
the grant row and each media row's `consent_grant_id` are never rewritten (ADR-0004, re-consent
rule 3); and re-consent rule 1 already shows version 2 at that link's next open, because the grant's
version is no longer current, so every photo sent after that sits on a version 2 grant. A rename is
not a reason to take a photo down, and not a reason to email an owner asking him to agree again.

**What this does not settle.** The legal-entity question stays on the counsel checklist unchanged:
CustomerReady, like Northlight, is a product name and not a legal entity. If counsel says the
wording must name The North's legal entity, that is version 3, shown again at the next open under
rule 1, and counsel also says whether grants given under versions 1 and 2 need anything more. The
crew-photo question stays open, and version 2 stays silent on it by design, as version 1 was.

**Conditions on applying version 2 (platform-engineer, sprint 2026-09-27-ee):**

- **W1.** `PHOTO_CONSENT_WORDING_VERSION` becomes 2 and the consent template changes by the one
  word, in the same commit.
- **W2.** The pinned hash table keeps the version 1 entry byte for byte and gains a version 2 entry,
  the SHA-256 of the version 2 template with `{business_name}` unfilled.
- **W3.** The word-for-word test reads this block, found by the marker "Approved verbatim as
  `site_photos` wording version 2" in bold, the same shape as version 1. The test also reads the
  version 1 block and proves it still hashes to the version 1 entry, so the record cannot drift.
- **W4.** A test proves a version 1 grant does not skip the consent screen once the current version
  is 2 (rule 1), and that its media rows keep their version 1 `consent_grant_id`.

**Status 2026-09-27, the regenerate carry-forward reviewed before push (rule 6, sprint gg, commit
5856f0e): PASS WITH CONDITIONS. Nothing blocks the push.** Reviewed from `git show 5856f0e`, not the
working tree. Proof: a clean worktree at 5856f0e ran `regenerate-owner-photos`, `regenerate`,
`rebuilt-notice`, all of `app/_lib/photos`, `generation-write`, the prospect page and uploads
banners, and all of `providers/email`: 30 files, 364 tests, 355 passed and 8 skipped on the parallel
run, and one promote test that timed out at 5 s under load passed when its two files ran alone (38 of 38). No em dash in any added line. This meets
ADR-0023 decision 7's final form and retires `owner_photos_served`; the open condition "owner-photo
carry-forward in regenerate before the first real owner photo" is met.

- **B1 holds.** Each served photo is read live before spend, never from the stored map. Carried:
  approved, unrevoked grant, 640 WebP reads back. Anything else is either asked (withdrawn, grant
  revoked or missing, the promote's own `removalAsked`) or refuses `unrequested_removal`;
  unreadable refuses `variants_unreadable`; a served pair now under its floor refuses
  `owner_photo_below_floor` by name. After the build, every served id not drawn in the exact bytes
  is re-read live and, unless asked, discards the candidate with its spend. Only served photos are
  offered, so a regenerate never puts a new photo up; that stays the photo promote's, which tells
  the owner.
- **INV-1 holds, and the ledger row is the photo's own grant.** A takedown the swap carried out
  goes through the promote's `writeActions`: one `site_photos` row per `media.consent_grant_id`,
  naming the new version and the removed ids (tested, `consentGrantId` equals the photo's grant).
  A revoked grant still carries the row that records its own removal, as slice B ruled. Carried
  photos write no row: showing a photo already up under its grant, at a position the re-dress
  chooses, is inside "show them on {business_name}'s website", and the amendment's row is for a
  promote that places or removes. The regenerate itself still acts under no grant.
- **INV-2 and B5 hold.** The removal email is the approved B5 text, counted net against the served
  map at send time, and its sender, reply-to, recipient and site link are checked before spend; a
  failed send leaves the row unnotified for the B3 alert.
- **What the customer receives for one regenerate that carries a takedown: two emails, both true,
  not merged.** First "1 photo is off your site" ("Hi, 1 of your photos is off {business}'s site
  now:" and the site link), then the G1 "We rebuilt your website" ("Other parts may be different,
  like the wording and the photos."). They report two different acts, his own request landing and
  our rebuild, and neither contradicts the other. Merging them would need a new reviewed block and
  is not asked for. The case is rare: a withdraw runs its own promote (B4), so a takedown reaches a
  regenerate only when that promote did not finish or a grant was revoked without one.

**Conditions (none blocks this push):**

- **CF1, before sprint gg closes (architect).** ADR-0023 decision 5's "No `action_log` row" is
  amended: a regenerate writes none for the rebuild, and writes the promote's `site_photos` row on
  the photo's own grant for a requested takedown the swap carried out.
- **CF2, before the first real owner photo promote (joins U2, U7, W3).** A served version whose
  `ownerChange` has no `action_log` row naming it (`ownerLedgerUnfinished`) lists in
  needs-attention. Today a regenerate whose ledger write fails after the swap shows only in the
  `takedown=unlogged` redirect banner and the `ops_audit` detail, and the B3 alert cannot see a row
  that does not exist: that is the G2 gap in ledger form. The next regenerate refusing
  `owner_ledger_pending` is a backstop, not a surface.
- **CF3, with the integrations change.** `owner_photo_unplaceable` and `owner_photo_below_floor` join
  `REGENERATE_DISCARD_REASONS`; until then they store as `qa_failed` with the reason first in the
  detail, which is acceptable.

**Status 2026-09-27, CF2, CF3 and the stock reject delete reviewed before push (rule 6, sprint gg,
commit 4be6d92): PASS WITH CONDITIONS. Nothing blocks the push.** Reviewed from `git show 4be6d92`,
not the working tree. Proof: a clean worktree at 4be6d92 ran all of `app/_lib/media`, `app/_lib/photos`,
`ops/dashboard*`, `ops/stock-write`, `ops/customer-write-copy`, `sites/regenerate*`, the prospect page,
`ops/stock`, `ops/uploads` and `providers/storage`: 39 files, 460 passed and 17 skipped (the two `.pg`
files, no scratch database here). No em dash in any added line. No real owner photo can be promoted
today (U2 and U7 are unmet and the mint refuses), which is why nothing below blocks.

- **CF2, surface built; the condition stays open on the promote fix below.** Needs-attention gains a
  group reading each ready tenant's served version and its `action_log` rows through
  `ownerLedgerUnfinished`; a row says what the version changed, links the prospect page, and names the
  finishing command (a promote re-run through `photo-link --withdraw` or `--approve`, both of which run
  the promote on an already moved row). An unreadable served version or ledger is named in the group's
  problem, never read as finished. It is a surface, not an actuator (INV-28 clause 5). CF2 is met when
  the promote fix below lands, because until then the command it names does not finish the ledger when
  a new photo change is pending, and the per-ref test it relies on misses a partial write.
- **CF3, met.** The two B1 reasons are stored under their own names, and the banner map is typed over
  the closed list so a new reason fails the typecheck until it has a line.
- **Stock reject delete, PASS.** Consistent with the 0854047 ruling under INV-28: reject acts only on a
  pending row, which is never placed, so no served byte is at risk; the delete runs after the status
  write and a failure never undoes or hides the reject; the retry runs only on a row already
  `rejected`, and `removeRejected` re-reads the row itself. Each completed write, the retry included
  (`stock.reject_bytes`), carries one `ops_audit` row naming the operator, with the error's class and
  kind, never its message. The retry link is a GET to the confirm page. GG-H1 still stands before the
  first stock render.

**Ruling 2026-09-27, the promote's unfinished earlier ledger (INV-1, INV-2; platform-engineer, before
the first real owner photo promote, joins CF2).** Found by platform in `src/app/_lib/photos/promote.ts`
at 4be6d92: when the live version's `ownerChange` has no `action_log` row and a new promote swaps in
another photo change, step 6 writes rows only for the new change. The earlier version's rows are never
written, and CF2 then reads only the new live version. For a real customer that is a photo put up or
taken down on his site with no ledger row on its grant and no email about it: the INV-1 amendment's
row missing, and INV-2's 48 hours never started. Required:

1. **Finish first, refuse only if finishing fails.** After the served read and before the map, the
   promote runs the unchanged branch's finish: while `ownerLedgerUnfinished(served.ref,
   inputs.ownerChange, rows)` holds, it writes the missing rows for `served.ref`. If that write throws,
   it refuses `owner_ledger_pending` before any render or swap, naming the served ref. Then the new
   change proceeds, and step 7's one email covers both, counted by id against the served map at send
   time as B5 requires. A refusal alone is not acceptable: the finishing command is a promote re-run,
   so a promote that refuses whenever the ledger is unfinished can never finish it while any new
   approved photo waits, and U2 bars fixing it by hand.
2. **Unfinished is per photo, not per ref.** `ownerLedgerUnfinished` is true unless every id in
   `ownerChange.added` and `ownerChange.removed` appears on the same side of some row whose
   `payload.siteRef` is the ref. Today one row naming the ref reads as finished, so a two-grant
   promote whose second row failed is never listed and never finished. The finish writes only the
   missing ids, grouped by grant. CF2 and the regenerate's `owner_ledger_pending` share the function
   and inherit this.
3. **A late row carries the change's time.** A row written after its swap, by the finish or by the
   unchanged branch, has `performedAt` equal to that version's `generation.finishedAt`, not the time of
   the write, so the 36-hour alert runs from when the customer's site changed.
4. **Tests.** Version V1 put photo X up with no row, photo Y is newly approved: the promote writes V1's
   row (X, `siteRef` V1, performed at V1's finish) before the swap, V2's row for Y, one email saying 2
   up, and CF2 lists nothing. The finish write throws: the refusal is `owner_ledger_pending`, the served
   ref is V1, and nothing else is written. Two grants, one row written: CF2 lists it and the re-run
   writes only the missing grant's row.

**Status 2026-09-27, the promote ledger fix reviewed before push (rule 6, sprint gg, commit 2a7c355):
PASS WITH ONE CONDITION. Nothing blocks the push.** Reviewed from `git show 2a7c355`. Proof: a clean
worktree at 2a7c355 ran `promote-ledger-finish`, `promote`, `dashboard-owner-ledger`,
`regenerate-owner-photos` and the uploads banners (5 files, 70 of 70), and all of `app/_lib/photos`,
`ops/dashboard*`, `sites/regenerate*` and `ops/uploads` (256 passed, 8 skipped). No em dash added.
Items 2, 3 and 4 are met as ruled: `ownerLedgerMissing` is per id and side and shared by CF2, the
regenerate backstop and the finish; late rows carry the version's `generation.finishedAt`; the finish
writes only missing ids by grant and a throw refuses `owner_ledger_pending` with nothing rendered,
swapped or sent. The fixture's "3 of your photos are up" is true by id (X plus the pair Y) and is
accepted. The two banner lines are operator-only and accurate.

- **CF4, joins CF2, before the first real owner photo promote.** Item 1 said the finish runs after the
  served read; it runs after the preflight instead, so `inputs_changed` (and `no_email_sender`,
  `no_reply_to`, `no_recipient`, `no_site_link`) refuse before any missing row is written. A tenant
  whose facts changed after an unlogged photo change is then stuck: the promote CF2 names refuses
  `inputs_changed`, the regenerate refuses `owner_ledger_pending`, and U2 bars a hand write, so the
  photo stays on his site with no row on its grant and no email. Fix: read the served site first and
  run step 1b directly after it, before every other refusal. Writing a row needs neither facts nor a
  sender; a row that cannot yet be told stays unnotified, where B3's alert sees it. Test: facts
  edited after V1's unlogged change, the promote writes V1's row at V1's finish, then refuses
  `inputs_changed`, and CF2 lists nothing. **CF2 stays open on CF4 alone.**

**Status 2026-09-27, CF4 reviewed before push (rule 6, sprint gg, commit e034323): PASS. CF4 and CF2
are closed.** Reviewed from `git show e034323`; the working tree's `src` matches it. Proof:
`promote-ledger-finish` and `promote` ran 37 of 37. No em dash added. The promote now reads the served
site and runs the finish before the sender, reply-to, recipient, site link, inputs and facts checks.
Tests prove it: facts edited after V1's unlogged change writes V1's row on X's grant at V1's finish,
unnotified, then refuses `inputs_changed` with nothing swapped or sent and CF2 empty; no sender writes
the row and refuses `no_email_sender`; a throwing finish refuses `owner_ledger_pending` naming V1 ahead
of `inputs_changed`, with no row written. The stuck loop is gone: once the row exists the regenerate's
backstop no longer refuses. U2, U7 and W3 still gate the first real owner photo promote.

**Ruling 2026-09-27, half a before/after pair withdrawn (INV-1, INV-2, B1, B4, B5; sprint hh,
platform-engineer builds).** Found as the backlog item of that name. Read against
`src/app/_lib/photos/promote.ts` (step 3's B1 loop, `removalAsked`, `writeActions`), the regenerate's
shared use of `removalAsked`, `withdraw.test.ts` ("B1 holds for half a served pair"), the approved B5
composer in `copy.ts`, and ADR-0019 decision 7 ("a half pair never renders"). Today a half-pair
withdraw marks the row withdrawn and deletes its bytes, then the promote refuses
`unrequested_removal`. For a real customer that is worse than either outcome this ruling could
choose: the media route already refuses the withdrawn half, so his live site shows a broken frame
beside a lone partner, with no ledger row and no email, until someone intervenes, and U2 bars
intervening by hand. B4 exists to prevent exactly that.

1. **The partner comes down, as a consequence of the owner's request, and B1 counts it as asked.**
   The consent promises "Ask, and we take any photo down." The only takedown the renderer can carry
   out for half a pair is the pair, because half a pair is not proof and a lone after beside an empty
   before frame implies a job the site cannot show. Taking a photo down never exceeds a grant: the
   grant permits showing, it does not oblige it. What B1 guards against is a removal the owner did not
   cause and is then told something false about; neither holds here, because he caused it and the
   email below says what happened. The exemption is narrow and it is the only one: a served photo
   leaves without refusal when it is withdrawn or its grant is missing or revoked (unchanged), or when
   it is the other half of the served pair and that half is itself asked on those terms. It never
   reaches the hero, a single, or a pair whose half left for any other reason: a floor miss still
   refuses `owner_photo_below_floor` and an unrequested drop still refuses `unrequested_removal`. A
   storage failure never blocks a takedown the owner asked for: a served partner of an asked half
   whose variant cannot be read does not refuse `variants_unreadable`, since it is leaving anyway.
2. **The partner's approval, grant and bytes are untouched.** Its row stays `approved` with its
   `reviewedAt` and `reviewedBy` unchanged; it is never marked withdrawn; its `consent_grant_id` is
   never rewritten; its grant is not revoked; its stored bytes and variants are kept, which "keep
   copies" covers. It goes back up only through the normal map, beside an approved photo in its own
   job's other slot, and that promote tells him it is up with the takedown line, as any photo going up
   does. If he asks for it down too, that is an ordinary withdraw.
3. **Ledger: one row per grant, as today; every removed id on its own grant's row.** The partner's
   removal is a change to his site, so it is recorded on the partner's own grant in force, through the
   unchanged `writeActions` grouping. Same grant (the usual case): one row, `removed` naming both ids.
   Different grants: two rows, each naming its own photo. Each row that carries a partner removal also
   records why, in its payload: `pairPartners: [{ removed: <partner id>, because: <asked half id> }]`,
   so the data says what B5's removal email once could not, and `ownerLedgerMissing` (CF2) reads the
   partner id like any other removed id.
4. **The email: the approved B5 composer, counts unchanged, plus one approved line.** The counts stay
   net by id at send time, so the usual case reads "2 photos are off your site" and "Hi, 2 of your
   photos are off {business}'s site now:", which is true. After the site link, when a pending row
   carries a `pairPartners` entry whose partner, at send time, is still approved, unrevoked and not
   served, the composer adds the one line below for that half, verbatim. **Approved verbatim as the
   pair partner line**, the first when the asked half was the before, the second when it was the after:

   > One of the photos that came off was a before photo. We show before and after photos only in
   > pairs, so its after photo came off too. We kept the after photo, and it can go back up later
   > next to a new before photo of that job.

   > One of the photos that came off was an after photo. We show before and after photos only in
   > pairs, so its before photo came off too. We kept the before photo, and it can go back up later
   > next to a new after photo of that job.

   With the pair line, `PHOTOS_TAKEDOWN_LINE` rides too ("If you want any photo taken down, now or
   later, reply to this email and tell us which one."), because a photo he did not ask about is off
   but kept and may return, and he must be told how to have it gone. The line says "came off", never
   "you asked", because a revoked grant also triggers it. It names no id, path or image (rule 2). If
   the partner was withdrawn, revoked or put back up before the send, the pair line drops, because "We
   kept ... can go back up" would then be false or stale; the counts still tell the truth by id. One
   pair is served in v1, so at most one pair line; the composer refuses a pair line with fewer than 2
   removed.
5. **The operator is told before he acts.** The `photo-link --withdraw` output and the /ops/uploads
   withdraw confirm name the partner that comes off and say it stays approved. Operator-only text,
   truthful, not a customer surface.

**Platform builds:** a shared `pairPartnerAsked` (or an extended `removalAsked` returning the reason)
used by both the promote's B1 loop and the regenerate's carry-forward, so the two never diverge; the
`variants_unreadable` exemption for an asked half's partner; the `pairPartners` payload field in
`writeActions`; the pair line and the takedown-line rule in `photosUpEmail`, keyed from `notify` on
unnotified rows and the live partner row at send time; the operator line.

**Tests (replace the pinned refusal in `withdraw.test.ts`):** (a) served pair on one grant, withdraw
the before: promoted, neither id in the served pages, one row on that grant with `removed` both ids and
`pairPartners` naming the after, the after row still approved with `reviewedAt` unchanged, its bytes
readable, the grant unrevoked, one email "2 photos are off your site" carrying the before-variant pair
line and the takedown line verbatim, CF2 lists nothing; (b) the after withdrawn, the after-variant
line; (c) halves on two grants: two rows, each its own photo, `pairPartners` on the partner's grant's
row, one email; (d) the before's grant revoked, the after on a live grant: same outcome and line; (e) a
new before approved later in that job's slot: both go up, "2 of your photos are up" with the takedown
line and no pair line; (f) another complete approved pair waiting: 2 up, 2 off, the mixed email with
the pair line; (g) the partner's variant unreadable with its half withdrawn: the takedown finishes;
the same unreadable partner with its half not asked still refuses `variants_unreadable`, and a half
under its floor still refuses `owner_photo_below_floor`; (h) regenerate with an unfinished half-pair
withdraw: the partner is not carried, the row lands on its own grant, and the removal email carries
the pair line; (i) a failed send, then the partner withdrawn, then a re-run: "2 photos are off" with
no pair line; (j) `copy.test.ts` pins both pair lines verbatim and asserts the composer refuses a pair
line when fewer than 2 are removed.

This lifts the backlog item's hold when it lands; U2, U7 and W3 still gate the first real owner photo.

**Status 2026-09-28 (sprint hh), rule 6 on 7a18cf0: PASS.** Built as ruled. `removalCause` is the one
B1 check shared by the promote and the regenerate; the exemption reaches only the served pair's other
half whose own half is withdrawn or grant-revoked, and the `variants_unreadable` exemption only that
partner. The partner row, `reviewedAt`, grant and bytes are untouched; `pairPartners` rides on the
partner's own grant's row, on `ownerChange` too, so the CF4 finish writes it. The pair lines are pinned
verbatim against this document, the composer refuses one under 2 removed, and `pairLineHalf` decides
at send time from a live read of the partner (approved, grant unrevoked, not served). Tests (a) to (j)
pass, plus a partner-back-up case and an unreadable-partner regenerate case. The operator line is
shown by `photo-link --withdraw` and the /ops/uploads confirm, and an unreadable read says so.

**Ruling 2026-09-28, a first generation places approved owner photos (INV-1, INV-2, B1, B5, CF2,
CF4; sprint ii, platform-engineer builds): PASS WITH CONDITIONS.** Reviewed against `git show
0132bd0`, `src/app/_lib/sites/generate.ts`, `regenerate.ts`, the promote's steps 1, 1b and 2, CF2's
`ownerLedgerGroup` and ADR-0019 decision 6 ("with no served version yet, approval only records, and
the next generation's DRESS stage reads approved rows"). The design: DRESS places the live approved
map, the version records it as `ownerChange {added, removed: []}`, and `promoteOwnerPhotos` runs right
after the write, its step 1 writing one `site_photos` row per grant at the version's
`generation.finishedAt` and its step 7 sending the approved photos-up email and stamping `notified_at`.
Before offering a source, the generation runs step 1b's email preflight and, on any miss, generates
without photos.

1. **INV-1's amendment and INV-2 are met.** Consent precedes the act: each photo was sent under its
   own `site_photos` grant and approved, and showing it on that business's website is what the grant
   says. The row is the record of the act, on the photo's own grant, written by the promote's own
   `writeActions`, so a generation that places photos is logged exactly as a promote that places them.
   The sprint gg line, new photos go up only through "the photo promote, which tells the owner", holds
   in substance: the promote's ledger and email finish every photo a generation puts up, and the
   preflight means a photo goes up only when that email can be sent, the slice B condition.
2. **The write-to-promote gap is accepted, as CF4's swap-to-ledger gap was.** A crash between the
   write and the promote leaves a served version whose `ownerChange` has no row. CF2 lists it, the
   regenerate refuses `owner_ledger_pending`, and the finishing command (`photo-link --approve` on the
   placed ids) writes the rows at the version's finish and sends the email. One difference from CF4
   binds (GP5): a CLI promote has an operator reading its output, and a generation started by a
   preview visit has nobody watching, so a surface he must open is not enough on its own.
3. **A preview visit may cause the photos-up email, for a claimed tenant only.** The visitor is not
   the actor. The act is showing photos the owner consented to and the operator approved, and the
   email is INV-2's notice of it: transactional, the approved B5 text, to the account's own address,
   with only the site link, at most once per first generation because a stored site is never
   regenerated by a visit. Who opened the link changes none of that. It must be limited to claimed
   tenants: owner photos exist only there, and the email needs an account to tell.
4. **Conditions, platform builds and tests; none reaches a real owner before U2, U7 and W3.**
   - **GP1, first generation only.** A source is offered only on the generate-on-request path, where
     nothing is stored and nothing is served, including the regenerate's `first_generation` branch.
     Never from the regenerate's served branch, pinned or unpinned: the candidate's guard catches only
     a pin, and an unclaimed tenant's regenerate is unpinned. Test: a served-branch regenerate passes
     no source.
   - **GP2, claimed and preflighted, else no photos.** The source is offered only when the tenant is
     claimed (the same `claimed` check the regenerate uses) and the promote's step 1b email preflight
     passes, through one exported function shared with the promote, never a copy. A miss generates
     without photos and is not an error. Tests: unclaimed with approved photos places none, writes no
     row and sends nothing; each of the four preflight misses does the same and the site still serves.
   - **GP3, live rows only.** The source is the promote's step 2 builder, shared, never a stored map.
   - **GP4, the promote is part of the generation.** It is awaited inside the generation's own promise,
     after the write and the re-read, never fire and forget, and it runs whenever the served version's
     `ownerChange` is unfinished, whoever wrote it. A promote throw or refusal never reaches the
     generation's `writeFailure`: a served site must not be recorded as a failed generation. The outcome
     is recorded naming the slug. Test: the promote throws after the write, the site serves ready,
     there is no failure record, CF2 lists the version, and `photo-link --approve` then writes the row
     at the version's finish and sends one email.
   - **GP5, before a generation places a real owner's photo (joins U2, U7, W3).** The scheduled INV-2
     check that reaches the operator (B3) also reports a served version whose `ownerChange` is
     unfinished 36 hours after its `generation.finishedAt`, since the 48 hours run from that change and
     B3 cannot see a row that does not exist. Test: an unfinished generated version older than 36 hours
     alerts, a finished one does not.
   - **GP6, the race.** A photo withdrawn, or its grant revoked, after the source is read and before
     the promote: the post-write promote takes it down as asked, rows land per grant, and the one email
     counts net by id at send time. The media route refuses it in the meantime, so it never shows.
   - **GP7, records.** The architect's ADR-0019 addendum states decision 6 as built, and the
     `generate.ts` module comment names the promote run after the write. No new customer copy.

**Status 2026-09-28 (sprint ii wave C), rule 6 on the working tree: GP1 to GP4, GP6 and GP7 PASS; GP5
built but not met (builder owed). Nothing blocks the push.** Reviewed `git diff` and the new files
named in the platform journal entry of this date. The tests run here: `first-generation-photos.test.ts`
11/11, and across `src/app/_lib/ops`, `src/app/_lib/sites` and `src/lib/providers` 1320 passed before
the provider's in-flight GP5 edits; after them, 7 GP5 cases are red while the builder is written.

- **GP1 PASS.** The source is offered only inside `runGeneration`, which the regenerate's
  `first_generation` branch reaches through `requestSite`. The served branch's `build` call carries no
  `ownerPhotos` key, and the test proves it both pinned (claimed) and unpinned (unclaimed).
- **GP2 PASS.** `tenantClaimed` (`sites/claimed.ts`) is the one check, now also the regenerate's.
  `photoEmailPreflight` is step 1b lifted out and called by the promote itself, not a copy. Unclaimed
  and each of the four misses place nothing, write no row, send nothing, and the site serves.
- **GP3 PASS.** The offer reads `liveOwnerRows` at generation time and hands DRESS `buildOwnerMap`
  over those rows. No stored map is read.
- **GP4 PASS.** The finish runs after the write and the re-read, outside the `try` that writes
  `writeFailure`, is awaited in the generation's promise, never throws, and logs naming the slug with
  the error class only. A throw and a refusal both leave the site ready with no failure record, CF2 and
  the GP5 loader list the version, and `--approve` finishes it at the version's `finishedAt` with one
  email.
- **GP6 PASS.** Withdraw and revoke between offer and promote: the promote takes the photo down as
  asked, rows land per grant (generated and promoted versions each on their own), and one email goes.
  It reads "2 up, 1 off" because `pendingChange` counts by id against what is served at send time, the
  rule already approved for a later undo. That is true: the photo was on a served version and the
  owner asked for it to come down.
- **GP7 PASS.** The ADR-0019 addendum (ab675cc) states decision 6 as built, and the `generate.ts`
  module comment names the promote run after the write. No customer copy was added.
- **The two edits outside the named paths are acceptable.** `generation-write.ts` swaps an inline
  copy for `tenantClaimed`, the same logic. `promoteDepsFor`'s new `roots` is optional, and when it is
  undefined every store call falls to its default, so existing callers are unchanged.
- **GP5, built and not met at this read (met at the second read below).** The loader is read only
  (served read plus the tenant's own
  `action_log` read over the fenced slug list), lists an unreadable finish time, fails the check if any
  slug read fails, and runs in the same 6-hourly route as B3, with a 500 when either check fails (O4,
  O5). At this review the builder was the stub `ownerLedgerAlertNotWired`, so a late version failed
  the run visibly but reached nobody. Superseded: the builder landed and GP5 is met, see the GP5a
  status below. **Why this blocks nothing today:** under `DATA_BACKEND=postgres` with no SMTP
  env, `transactionalEmailFromEnv` returns null, the preflight misses `no_email_sender`, and no first
  generation places a photo. The first working sender is what turns placement on.

**O1 and O2 for the GP5 alert, ruled from its data shape.** A second `kind` of `ops_alert` rather
than a tenth template is the right design: the O1 recipient rule, the no-reply-to rule, the O3
caller scan and the INV-8 separation scan all key on the one template name, and the union stays
nine. **O1 holds** if the builder's `to` comes only from `opsAlertRecipient(env)` and is null when
that is unset, with the validator refusing any other `to` for either kind. **O2 holds** for
exactly these fields: `kind`, `thresholdHours`, `checkedAt`, `count`, `oldestAgeHours`, and per version
`slug`, `siteRef`, `finishedAt`, `unlogged`. A site ref (a `sites` uuid, or a 64-hex digest in files
mode) is an identifier, not content. No photo id, photo URL, customer address, facts text, consent
wording or token link, and no reply-to. The provider draft under way in `src/lib/providers/email/`
(`buildOwnerLedgerAlert`, per-kind closed key sets, `SITE_REF` and `SLUG` patterns, a fixed subject
with only a count, a body pointing to the dashboard with no link) meets O1 and O2 as written.
Because its tests are red mid-edit, it is not verified here.

**Conditions:**
- **GP5a, before the production SMTP env is set, since that is what turns placement on (joins U2, U7,
  W3).** `buildOwnerLedgerAlert` is the default `ownerLedgerAlert` in `defaultUnnotifiedAlertDeps`,
  the stub is gone from the default path, and every GP5 test is green in the provider, the ops loader
  and the route, including an unfinished version over 36 hours sending one `ops_alert` to `OPS_ALERT_TO`
  and a finished one sending nothing.
- **GP5b, same commit.** The platform maps an unreadable `finishedAt` to `null`. Today
  `new Date("")` is an Invalid Date, the validator would refuse the whole alert, and every other late
  version would go unreported with it. `oldestAgeHours` is taken from the oldest readable version, not
  from `versions[0]`.
- **GP4a, with the go-live proof for U2, U7 and W3.** The site route answers `pending` after 2.5
  seconds and nothing keeps the in-flight promise alive past the response, so on a serverless host the
  write can land and the promote can be cut off. CF2 and GP5 catch that, and ruling item 2 accepted
  the gap. Proof: one first generation with a synthetic owner photo on the deployed host, started
  through a preview visit, that shows its rows and its email. Otherwise the route keeps the entry alive
  (`after` or `waitUntil`). Recommended, not required: do both.
- **Push hygiene.** Push wave C either as the platform verified it (stub, GP5 tests green) or with
  the builder landed and every GP5 test green. Do not push a tree with red GP5 cases.

Noted, not a condition: two instances generating one slug at once could each run the finish, which
could send two emails and write duplicate rows. This is the ADR-0006 single-flight caveat already on
record. A duplicate notice is not an INV-2 miss.

**Status 2026-09-28 (sprint ii wave C, second read): GP5 and GP5a met, GP5b met on both halves. GP4a
open.** Read on the working tree: `src/lib/providers/email/{templates,validate,smtp,index}.ts`,
`ops-alert.test.ts`, `src/app/_lib/ops/unnotified-alert.ts` and the cron route.

- **O1 holds.** `buildOwnerLedgerAlert` and `buildOpsAlert` share one helper whose `to` is
  `opsAlertRecipient(env)` and nothing else, null when it is unset, blank or a list. The validator
  refuses any other `to` for either kind, refuses a reply-to, and answers `not_configured` when the
  variable is unset. Tested through both adapters.
- **O2 holds.** The validator checks the kind first, then an exact key set per kind: data is `kind`,
  `thresholdHours`, `checkedAt`, `count`, `oldestAgeHours`, `versions`; each version is exactly
  `slug`, `siteRef`, `finishedAt`, `unlogged`. `siteRef` must be a uuid or 64 hex, the slug must be a
  slug, `finishedAt` a valid Date or null, `unlogged` whole and positive. A photo id, photo URL,
  address, facts text, consent wording or link has no key to ride in, and 16 widened payloads are
  refused by both adapters. The subject carries only a count; the body lists
  `slug | ref | finished | count` and points to the dashboard with no link.
- **GP5a met.** The stub, the injectable `ownerLedgerAlert` dep and `no_template` are gone, and
  `runOwnerLedgerAlert` calls `buildOwnerLedgerAlert` directly, which is stronger than a default: no
  deps object can substitute another builder. A version unfinished past 36 hours sends one
  `ops_alert` to `OPS_ALERT_TO`; the same version with its row sends nothing. Over HTTP, a real
  files-mode site 40 hours unlogged answers 200 with one outbox alert and no photo id, address or
  link, 30 hours sends nothing, and with `OPS_ALERT_TO` unset the run answers `no_recipient` with a
  500 and one log line (O5).
- **GP5b met.** The loader lists an unreadable finish time (tested), and the run maps it to `null`,
  rendered as `unreadable`, so one bad time no longer refuses the whole alert. `oldestAgeHours` comes
  from the oldest readable time, the threshold when none is readable.
- **Verified:** `ops-alert.test.ts` 43, `separation.test.ts` 9, `unnotified-owner-ledger.test.ts` 9,
  `unnotified-alert.test.ts` 9, cron `route.test.ts` 8: 78 passed, 0 failed. The template union is
  still nine.
- **What remains for U2, U7 and W3 on this ruling:** GP4a only (deployed-host proof, or the entry
  kept alive with `after` or `waitUntil`), which the platform has in flight. GP5 no longer blocks
  setting the production SMTP env.

**Status 2026-09-28 (sprint ii wave C follow-up): GP4a met in code, by the condition's second
branch. Every GP item is now met.** Read `git diff` of `src/app/_lib/sites/generate.ts` and
`src/app/site/[[...path]]/route.ts` and the new `generate-keepalive.test.ts`.

- **GP4a met.** A request that answers `pending` hands the generation to `keepAlive`, by default
  Next's `after()`, which on the host passes the promise to `waitUntil`. The promise handed over is
  `settlingOf`, which never rejects and logs the slug and error class only. The promote is awaited
  inside that same promise, after the write, so keeping the promise alive keeps the promote alive.
  `/site` now carries `maxDuration = 300`, the act route's value. A refusal of `after()` other than
  "outside a request scope" is logged, not swallowed. The `.finally` chain that could re-reject a
  thrown generation as an unhandled rejection is replaced with `.then(clear, clear)`.
- **Residual, accepted under ruling item 2, not a condition:** a first generation that runs past
  300 seconds is still cut off, and CF2 and the GP5 alert catch the version. The deployed-host
  walkthrough (a preview-started first generation with a synthetic owner photo, showing its rows
  and its email) stays recommended as part of the U2, U7 and W3 go-live proof; it no longer gates.
- **Verified:** `generate-keepalive.test.ts` 6/6 (including through the real site route: 200
  pending page, generation handed to `after()`, a later throw never an error response),
  `first-generation-photos.test.ts` 11/11.

## INV-15: Generated location pages must earn their existence

**Sources:** Google spam policies, scaled content abuse and doorway abuse, last updated 2026-08-28;
`docs/08-seo-standard.md` section 4.

**Implementation:** `canPublishCityPage` requires a real local job, a local review or photo, a
service detail true of that city, and a link from navigation. `cityPageCap` bounds page count to the
confirmed service area and the tenant's tier cap from `TIER_PAGE_CAPS`. Shared subdomains stay `noindex` until a custom domain is
connected, because tens of thousands of template-derived pages under one registrable domain is a
machine-detectable fingerprint and enforcement precedent is domain-wide.

## INV-16: Accessibility is shipped, never claimed

**Sources:** DOJ Title III guidance; *FTC v. accessiBe* (2025).

**Implementation:** WCAG 2.1 AA is enforced by the theme contrast test and the renderer's semantics.
We never render an "ADA compliant" badge and never use an accessibility overlay widget. Both create
liability rather than reducing it.

## INV-17: A derivation function reads only tenant identity, confirmed facts and owner-supplied material

**Source:** ADR-0010, decision 1 and invariant INV-17.

**Implementation:** `derivePresentation(seed, themeId)` reads the tenant's stable identity, the slug
in Phase 1, plus `business_facts` and media the owner supplied or authorized under INV-14. It makes
no model call and reads no model output other than the theme id, which stays the only design field
`SitePlan` may carry. It is pure: no network, no clock, no randomness. The same seed returns the
same presentation permanently.

**Enforcement:** the golden rendezvous-selection test pins the resolved presentation for a fixed
list of slugs, so any change to the hash, the inputs or the option sets appears as a visible diff in
review rather than as a silent restyle of the live fleet. Rendezvous selection is required and `%`
is forbidden on these axes, because a modulus reshuffles every existing tenant when a set grows.

**Boundary with INV-6:** derivation from Google-supplied media is additionally governed by the
ruling recorded under INV-6. A derived index is Google-derived data and expires with its source.

## INV-18: A derivation function returns option ids, never computed values

**Source:** ADR-0010, decision 2 and invariant INV-18.

**Implementation:** a derivation function returns option ids drawn from version controlled sets in
`src/lib/design/`. It never returns a hex value, a pixel, a font stack, a ratio, or markup, and it
performs no arithmetic on tokens. Every option was hand built, contrast tested, and rendered at 390
and 1280 before merge. No option arrives at runtime from a database, a config file, an environment
variable, or a model response. When logo and photo color extraction arrives, extraction selects the
nearest member of the pre-tested accent set. **An extracted color is never a rendered color.**

**Enforcement:** the design test suite, `src/lib/design/themes.test.ts`, with its contrast and
single-family assertions iterating over presentations rather than themes, plus the distribution
assertion that no option takes less than half or more than double its fair share across synthetic
seeds.

**Why this is an invariant and not a preference:** nobody reviews a generated site before a
stranger's customers see it. ADR-0007 bounded that risk by giving the model one design decision.
This rule is what keeps the bound: every path to the screen still runs through a set a person built
and a machine verified. A pull request adding "just one small computed value" is reversing ADR-0007
and ADR-0010 at once, and is refused rather than debated.

## INV-19: Variation never touches the nine structural signature dimensions

**Source:** ADR-0010, decision 3 and 7, and invariant INV-19.

**Implementation:** density, header, hero, list style, section marker, radius, heading case, type
stack and hero inversion are theme identity, not variation axes, now or later. Neither are accent
duets or triads, since `docs/05-design-system.md` holds that a theme has exactly one accent and
nothing in ADR-0010 is a reason to overturn it.

**Enforcement:** a type-level guard makes a variation axis unable to name a signature dimension, and
the pair separation test in `src/lib/design/themes.test.ts`, which keeps every pair of themes at
least seven structural choices apart, retains its meaning only while these dimensions stay theme
level. If a variation axis reached one of them, that test would still pass while silently measuring
nothing.

## INV-20: A published site's presentation is pinned, not recomputed

**Source:** ADR-0010, decision 5 and invariant INV-20.

**Implementation:** at publish, the resolved presentation is written to the site record and reused
on every regeneration. The renderer reads the pinned record and never a fresh derivation. An unknown
option id falls back to the theme default, so retiring an option needs no migration.

**Why compliance owns this and not design:** a paying customer's site changing appearance because we
shipped a new accent on a Tuesday is a change made to their property without their knowledge. That
is the same shape INV-1 and INV-2 govern for Google Business Profile actions, and the answer is the
same: do not do it silently. A deliberate fleet-wide restyle is a customer-notified event, not a
deploy. Indices covered by the INV-6 ruling are never pinned, because pinning them would defeat the
30-day purge.

**Status of enforcement, 2026-09-20:** the golden rendezvous-selection test and the presentation
level assertions named in INV-17 through INV-19 do not exist yet, because implementation follows
this registration. **No derivation code merges until they do.** Registering an invariant whose
enforcement is unwritten is how an invariant becomes a comment.

## INV-21: Places is an identity resolver, never a content source

**Source:** Google Maps Platform Terms of Service 3.2.3(a) and 3.2.3(b); Service Specific Terms A.3
and 14.3; Places API policies, attribution and third-party data provider sections. Read 2026-09-21.
Supersedes the `fact_candidates` decision in ADR-0003 and the DISCOVER stage output in
`docs/02-architecture.md`.

**Implementation:**
- A Places lookup answers one question, which business is this, and yields one durable value, the
  `place_id`. Everything else in the response is rendered to the prospect and then discarded.
- **`fact_candidates` is not a holding table for Places data, under any TTL.** There is no cache
  window that makes it lawful: the only Places time allowance in the terms is 30 days for latitude
  and longitude, and 3.2.3(a)(iii) names saved business names and addresses directly. The table may
  exist for non-Google sources, in which case it carries a CHECK constraint forbidding
  `source = 'google_places'`, so the rule sits in the database rather than in caller discipline.
- The allowed shape is request scoped. The confirmation screen fetches on render, renders, and holds
  nothing. Across steps of a wizard the session carries the `place_id` only and the next step
  re-fetches.
- **"Stored" covers more than a table.** Forbidden: any module-scope or process-level cache, a
  memoized or `revalidate`d fetch, an edge or Redis entry, a log line or error report carrying a
  response body, `localStorage`, `sessionStorage`, IndexedDB, a cookie, a file under `out/`, and a
  committed fixture. Allowed: a local variable inside one request handler, and the live DOM of the
  page being viewed. The adapter logs the place ID and the HTTP status, never the body.
- **Confirmation writes a provenance record.** An append-only `fact_attestations` row per field:
  provenance (`typed`, `adopted_from_suggestion`, `own_website`, `operator`), suggestion source,
  whether a suggestion was shown, the exact wording shown, the actor, a SHA-256 of the **confirmed**
  value, and a `suggestion_match` outcome. Nothing derived from the suggested value is stored.
  Storing the suggested value in plaintext "for audit" is `fact_candidates` under another name.
- **Ruling 2026-09-21, the ledger stores a match outcome and never a hash of the suggestion.**
  ADR-0011 departed from an earlier draft of this bullet, which called for a
  `suggested_value_sha256`. The departure is accepted and the earlier draft was wrong, for two
  independent reasons, either one sufficient. **First, the hash is not one way in practice.** A
  business name and address is low entropy and enumerable, so a stored digest is a verification
  oracle that anyone holding a candidate list can invert by enumeration, and a candidate list of
  local businesses is the easiest artifact in this industry to obtain. The draft asserted that "a
  hash is not the content and cannot be reversed to it", which is true of high-entropy inputs and
  false of these. **Second, it contradicts the reading this document just adopted.** If an option
  index derived from Google-supplied media is Content under the 2026-09-20 ruling, and if 3.2.3(c)
  forbids creating content based on Google Maps Content, then a durable digest of a Google
  suggestion is a durable derivative of one. Holding otherwise would make the derivation rule mean
  whatever is convenient in the sprint that cites it.
- **The match outcome is a coarse enum and stays coarse.** `matched`, `differed`,
  `no_suggestion_shown`, and nothing finer. **No edit distance, no character or token diff, no
  per-field similarity score, no "differed in 3 characters".** Any of those is a partial encoding of
  the suggested value and reintroduces exactly what this ruling removed, in a shape that looks like
  telemetry rather than like storage. The comparison happens in request memory against the live
  response and the comparison input is never written anywhere.
- **The confirmed-value hash stays**, because that value is customer-provided and is already durable
  in `business_facts`. Its purpose in the ledger is tamper evidence for the ledger itself, not
  provenance. The audit question this ledger has to answer is "did the customer supply this, and did
  they agree with what we showed them", and provenance plus `suggestion_was_shown` plus the match
  outcome answers it completely. The suggested value adds nothing to that answer and adds the whole
  of the risk.
- **Confirmation is not an action taken on a customer's behalf.** It does not enter `action_log` and
  does not mint a `consent_grants` row. INV-1's classes are Business Profile action classes and
  widening them to mean "the customer clicked a button" is how a NOT NULL foreign key becomes a
  formality.
- **Content authored by Google or by Google's users never enters `business_facts` under any
  confirmation.** Review text, ratings, rating counts, photos, editorial and AI summaries, popular
  times, price level, place types. No adoption theory reaches these, and each carries its own
  display duties (author attribution, source link, `flagContentUri`, ordering and verification
  notices). v1 requests a field mask narrow enough that they never arrive.
- **Display duties when a suggestion is on screen.** Google Maps logo, or the text "Google Maps" in
  Roboto at 12sp to 16sp in white, `#1F1F1F` or `#5E5E5E`, unlocalized, unwrapped, with
  `translate="no"`. The suggestion sits in a visually distinct region, because the policy requires
  distinguishing Google Maps Platform Content "from other content by using UI cues such as a border,
  background color, shadow, or sufficient whitespace" and forbids mixing it "with content from other
  sources". **Our form inputs are therefore not pre-filled from the response**, which is also what
  makes the provenance record above honest rather than decorative. No non-Google map on or near that
  screen, per 3.2.3(e). Service Specific Terms 14.1 permits Places content with no map at all, which
  is the simplest compliant answer.

**The scraped lead table is Places content that arrived by another road.** `public.leads` was
confirmed by Brendan on 2026-09-23 to have been scraped from Google Maps, so every rule in this
invariant about what a Places response may leave behind applies to those 546 rows unchanged. The
pointer-use ruling that says what is left is recorded at the end of INV-22.

**Enforcement:** the Places adapter returns a `PlaceSuggestion` type that is not structurally
assignable to any `business_facts` insert type; the CHECK constraint on `fact_candidates.source`;
and the repository marker scan described under INV-22.

**Status of enforcement, 2026-09-21:** none of the three exist yet. The adapter is unwritten, the
table is unmigrated, and the scan is in progress with the pipeline-engineer this sprint. **No
DISCOVER or CONFIRM code merges until the enforcement named for the path it touches exists.** This
is the INV-20 standard applied unchanged: registering an invariant whose enforcement is unwritten is
how an invariant becomes a comment.

## INV-22: A speculative preview is seeded only from non-Google sources

**Source:** Google Maps Platform Terms of Service 3.2.3(c), "Customer will not create content based
on Google Maps Content", and 3.2.3(d)(iii), which bars use "to create or augment an advertising
product". Read 2026-09-21. Reconciles ADR-0002 with INV-6 as amended.

**Implementation:**
- A preview is seeded from the prospect's own website crawled with `robots.txt` respected, from a
  public registry or licence lookup, from operator research, or from what the prospect typed. Places
  contributes the `place_id` and the answer to "which of these is you". Nothing else.
- The generated site is our content and persists under INV-10's 90-day unclaimed deletion. That
  resolves cleanly only because, under the rule above, no field in it traces to a Places response.
- `sites` can therefore exist before `business_facts` does. No schema may add a NOT NULL foreign key
  from a site to a confirmed facts row, or the preview-first motion in ADR-0002 breaks on day one.
- **The handoff channel is the live hazard.** ADR-0009 writes prompts to `out/handoff/` and a person
  pastes them into a Claude session, and the recorded output lands in a committed fixture. A
  Places-derived value on that path does three forbidden things at once: writes Google Maps Content
  to disk, transmits it to a third-party AI service, and publishes it in a repository.
- **A real-prospect fixture may contain** name, address, phone, hours, services, differentiators,
  licences and photographs where every value came from the prospect's own website, the prospect's
  own typing, a public registry, or the owner's written supply, with provenance recorded per field
  before recording begins.
- **A real-prospect fixture may not contain** any value whose only provenance is a Places response,
  nor a `place_id`, a latitude or longitude, a rating, a rating count, review text, a Google photo or
  photo reference, an editorial or AI summary, or a Google Maps URI. Not in `facts.json`, not in an
  emitted `.prompt.md`, `.system.txt` or `.user.txt`, not in a recorded `.response.json`.

**Ruling 2026-09-21, review bodies in a proof feed.** The pipeline-engineer's scan catches shapes,
not sentences. A place ID has a form a regex can hold; a copied review is ordinary prose and no
pattern distinguishes it from invented prose. So this rule is enforced by declared provenance and by
review, and the enforcement gap is stated here rather than papered over.

A proof feed, in a fixture or in a preview, may carry review text from exactly two places:

1. **Invented composite content, marked as invented.** It is never attributed to a real named person
   at a real business, and it never carries a rating, a count or a date presented as measured.
2. **Content the owner supplied in writing from their own records**, such as a testimonial given to
   them directly or their own copy of what a customer wrote. Provenance is recorded the same way
   INV-14 records imagery provenance, and the owner's written supply is the artifact.

Nothing else. **Review text is never copied from a Google surface, and "by hand" is not an
exception.** 3.2.3(a)(iii) bars "copy and save business names, addresses, or user reviews" and says
nothing about mechanism: a person retyping a review out of a browser is copying and saving it. The
API is not the boundary, the content is.

`averageRating` and `reviewCount` follow the review bodies. When real they are Google-authored
aggregates, so in a fixture they are invented and marked, and on a live site they are Business
Profile Content under the 30-day rule above and a factual claim under INV-9.

**Once the GBP connection exists,** live review content flows only through the consent-ledger path,
is purged at 30 days, is never pinned under INV-20, and never lands in a fixture, an emitted prompt
file, or anything under `out/`. A fixture is a development artifact with an indefinite life, which
is the one thing Business Profile Content may not have. INV-12 governs how any of it renders on a
health practice site.

**Required change to the proof schema, and it is a merge gate.** Every review object carries a
`provenance` field, zod-constrained to `invented_composite`, `owner_supplied` or `gbp_live`, with
`gbp_live` structurally rejected by the fixture loader. `platform: "google"` is not a provenance
claim and must stop standing in for one. `src/lib/pipeline/__fixtures__/vandenberg-roofing/proof.json`
carries three composite bodies labelled `"platform": "google"` with a `fetchedAt` date, which asserts
a fetch that never happened and labels invented text as Google's. The bodies are clean, the labels
are not. **No real-prospect fixture is recorded until that schema field exists and that file is
corrected**, because the label is the only thing that will tell the next person which kind of text
they are looking at.

**Enforcement:** a marker scan over `src/lib/pipeline/__fixtures__/**` and `out/handoff/**` failing
the build on place ID shape (`ChIJ` prefixed and the `places/` resource-name form), `maps.google.com`
and `google.com/maps`, `googleMapsUri`, `photo_reference`, `photos/`, and latitude and longitude
float pairs. `scripts/check-style.sh` is the working pattern to copy, hook included.

**Status of enforcement, 2026-09-21:** the scan is being built by the pipeline-engineer in this
sprint and does not exist at the time of writing. **No DISCOVER or CONFIRM code merges, and no real
prospect fixture is recorded, until it runs in CI and in the hook.** Both fixtures in the repository
today were checked by hand and are clean, carrying no place ID and no Google field of any kind, and
`out/` is gitignored so no emitted prompt has ever been committed. That is luck plus the fact that
no Places call has ever been made, not a control, and it stops being true the first time one is.

**Ruling 2026-09-21b, backlog 10l: WRITE may not author review content, on any surface, for real
businesses.** The open design question the pipeline-engineer and the designer put to this office:
an invented review ("Dale R., St. Clair Shores, June 2026", a star rating, a date) on a composite
demo fixture is harmless; the same object on a real business's preview is a fabricated consumer
testimonial presented as genuine, 16 CFR Part 465 territory at up to $53,088 per violation, whatever
the JSON provenance field says. Ruled per surface, as asked.

- **Composite demo fixture, no real business attached, never emitted through the handoff or live
  channel.** Unchanged. `InventedReview` with disclosed `provenance: "invented_composite"` is
  exactly what case 1 above already permits, and nothing about it names a real business or reaches a
  real reader.
- **A real prospect's unpublished, noindex, share-token preview.** Dies. Two reasons, either
  sufficient. First, the audience is not nobody, it is the one person best placed to notice the
  fraud: the business owner, who has no customer named Dale R. and who reads the card as either a lie
  told about their own business or a capability being sold to them that the product cannot lawfully
  ship once it is real. Noindex defeats a crawler, not a person holding the link, and a share token is
  a bearer credential the owner can forward to anyone. Second, nothing between an unpublished preview
  and a published site strips this content: publish is a payment event, not a regeneration, and
  INV-20 pins presentation, never page copy. An invented review tolerated in a preview because "it is
  not live yet" becomes, on the first missed step, the paradigm 16 CFR 465 violation on an indexed
  site. Treating the unpublished state as a safe harbor requires a control that is not built and is
  not proposed.
- **A published site.** Dies, for the reason INV-4 and 16 CFR 465 exist.

**Net rule: `Section.reviews`, the WRITE stage's authority to write review-shaped content (an author,
a town, a rating, a date, a body) into a page it is generating, is withdrawn entirely, for every
run.** Not "for real businesses only": a schema cannot know at parse time whether the business behind
a WRITE call is fictional, and the one legitimate use of invented review content, demonstrating the
reviews section's layout, already has a home that does not require the model to write it, a
hand-authored `ProofFeed` fixture carrying `invented_composite` entries, exactly as
`vandenberg-roofing/proof.json` does today. Reviews reach a rendered page through the proof feed
alone (`owner_supplied` today, `gbp_live` once the consent ledger exists), never through generated
page copy.

**Enforcement, both, and both are the merge gate for backlog 10l:**
1. **Schema.** `Section` in `src/lib/schemas/site.ts` drops the `reviews` field. `SectionKind =
   "reviews"` becomes a layout marker whose content is supplied at render time from the `ProofFeed`,
   never from the `SitePage` the model returns. A WRITE response carrying a `reviews` array fails the
   parse, the same way a stray `platform` field does today.
2. **QA gate.** `src/lib/pipeline/qa.ts` gains the check the backlog item itself asked for: a
   "reviews" section fails the gate unless it is backed by a `ProofFeed` whose entries carry a
   provenance valid for the surface being built, a preview may carry `invented_composite` or
   `owner_supplied`, a publish run may carry `owner_supplied` or `gbp_live` and never
   `invented_composite`. This is "the QA gate receiving the proof feed" and it is load bearing, not a
   nice to have: the schema change alone cannot stop an `owner_supplied` or `gbp_live` claim from
   reaching a publish run before the consent ledger and the 30-day purge exist to back it.

**Visual replacement is the designer's**, per the brief. The card the pipeline-engineer flagged, an
invented star rating, author, town and date with no disclosure, no longer exists once
`Section.reviews` is gone. What the reviews section shows for a real business with no `ProofFeed`
entries yet, which is every real business before backlog items 8 and 9 ship, is a design decision,
not a compliance one, and the section should not silently vanish from a pack's word budget and layout
rhythm without the designer deciding what replaces it.

This closes backlog 10l. The 25-prospect send, backlog 11, stays blocked, but now on enforcement
landing rather than on an open ruling: the ruling is done here, the schema change and the QA gate
check are not yet built.

**Ruling 2026-09-23, the Maps-sourced lead table. Pointer-use is permitted, content-use is not.**

**The fact that forces this ruling.** Brendan confirmed in writing on 2026-09-23 that `public.leads`,
the 546 rows carried by the north-leads project since before Northlight existed, was scraped from
Google Maps. Every value in those rows is therefore Google Maps Content inside Terms of Service
3.2.3(a)(iii), which names our exact case: "copy and save business names, addresses, or user reviews".
The 181 rows in `public.outreach_drafts` are content created from that content, which is 3.2.3(c).

INV-21 and INV-22 already answer whether Maps content may seed a preview. It may not, and the answer
does not change because the copying happened earlier, by a different tool, for a different purpose.
This ruling answers the question those invariants leave: what, if anything, the rows may still be used
for. The growth motion for the top-25 batch will follow it literally, so it is written to be followed
literally.

**The distinction, and the one-sentence test.** *Pointer-use* reads a value as a location and then goes
to that location to obtain the fact from a lawful source. *Content-use* treats the value itself as the
fact. **The test: does any byte whose provenance is the lead row survive into something we store,
render, send, or hand to a model? If yes, it is content-use and it is forbidden.** A URL used to decide
which website to open leaves nothing behind; a business name copied into a field leaves the name behind.
That is the entire line and there is no third category.

**Permitted, pointer-use, and this list is exhaustive.**

1. **`website_url`, read in process, to decide which origin an own-site crawl or an operator's browser
   visits.** The URL is an address, what comes back is the business's own publication, and the facts we
   end up holding are the site's, not Google's. The URL itself is never written into a Northlight table,
   never rendered on a preview, never placed in an email, never emitted to `out/handoff/`, and never
   sent to a model on either channel.
2. **Row selection.** Which businesses we look at, and in what order. The lead table may order the
   queue. Selection produces no stored value and no rendered word.
3. **`tenants.lead_id`, the existing nullable foreign key from migration 0004.** A uuid minted by the
   scraper carries no Maps Content, and it is genuinely useful for deduplication and for keeping the
   suppression story straight. It is an operator key only: **no application code path may join through
   it to read a content column of `public.leads`.**

**Forbidden outright.**

- **Every other column, as a value.** `business_name`, `city`, `vertical`, `phone`, any address,
  category, `verification_status`, `tier`, the pitch analysis, and anything not listed above whether or
  not this document names it. Not into `tenants.business_name`, `tenants.city`, `tenants.vertical`,
  `tenants.preview_facts`, `tenants.preview_proof`. Not into `fact_candidates`, which INV-21 already
  closes with a CHECK constraint, and not into `business_facts`. Not into an email subject or body, a
  fixture, an emitted prompt, a screenshot, or anything under `out/`. Not to a model on the handoff
  channel or the API channel.
- **The 181 `outreach_drafts`.** They are content created from Google Maps Content, which 3.2.3(c)
  forbids without reference to how long the source was held. They are not sent, not edited into
  something sendable, not mined for a subject line or a phrase, and nothing in them is copied into
  Northlight. Anyone reaching for them as a shortcut on the top-25 batch is reaching for the finished
  form of the violation. Note also, for the record, that whatever produced them already transmitted
  Maps Content to a model, which is the open counsel item on 3.2.3(c)(vii).
- **Any growth of the copy.** No re-scrape, no re-run of the scraper, no new columns, no enrichment
  pass, no export, no third copy. `northlight_backup_20260921` already holds a second copy of the 546
  rows; it is a backup and stays one, and nothing reads from it.
- **Directory or advertising-product use**, which remains the open counsel item already on the checklist
  under 3.2.3(d)(iii) and is widened below.

**The four questions the growth motion actually asked, answered directly.**

- **May a scraped row's `website_url` point a crawl at the business's own site, given the URL was
  learned from Maps?** **Yes**, on the terms in item 1 above and nowhere wider. This is the narrowest use
  the table supports: it adds no copy, no storage, no publication, and no derivation, and everything that
  reaches a customer or a model comes back from the prospect's own server under INV-23. It is not a clean
  use, because holding the URL at all is the 3.2.3(a) act that already happened, and this office is not
  pretending otherwise. It is the use with the least exposure that still lets the batch exist.
- **May the scraped business name address an outbound email?** **No.** A name in a subject line or a
  greeting is the name rendered to a third party, which is reshare, and it is the plainest content-use
  there is. The name we use is the one the own-site crawl, the operator's independent research, the
  prospect's own typing, or a permitted registry produced. **The independent-derivation rule, stated
  plainly because it is the part people get wrong in both directions:** if the prospect's own site says
  "Vandenberg Roofing", then the name we hold is an `own_site` fact with an `own_site` provenance record,
  and the fact that a scraped row happens to carry the same string is irrelevant and is not recorded. A
  fact is not owned by anybody, per *Feist*, 499 U.S. 340, and INV-23 already rests on that. What is
  forbidden is not knowing the name. It is *copying our value from the Maps row*.
- **Phone and address?** **Neither, in v1.** Content-use is forbidden for the reason above. No pointer-use
  exists for either: there is no calling motion in v1, Michigan telemarketing is an unresolved backlog
  item, and an address points at nothing we crawl. They are simply not used.
- **Category and vertical?** **Forbidden, and this one is load bearing rather than tidy.** The industry
  pack decides section order, required proof, conversion action, word budget and reading grade, per hard
  rule 6. A pack chosen from a Maps category produces a generated site created based on Google Maps
  Content, 3.2.3(c), in the most direct form this product is capable of producing. `tenants.vertical` is
  populated from the crawled services and the planner picks the pack from those. The same reasoning
  covers `city`, which drives copy and gates city pages under INV-15.

**The no-backfill rule, which is the one that will actually get broken.** A gap in the crawl is a gap.
The lead row is never consulted to fill a field the prospect's own site did not state. The moment an
operator opens the lead row to find a phone number the website did not carry, the phone number in our
database is Google Maps Content and the preview is in violation. If the own site yields too little for a
preview, that prospect is not in the batch.

**No comparison ledger.** Do not record whether an own-site value agreed with the lead row, in any shape:
no match flag, no diff, no similarity score, no "confirmed against lead". INV-21's coarse match outcome
exists for a live Places suggestion rendered on screen to a customer, and it answers an audit question
about that customer's confirmation. There is no such question here, and a match column over the scraped
table is a partial encoding of Maps Content wearing telemetry's clothes, which is exactly what the
2026-09-21 ruling under INV-21 removed.

**Amendment 2026-09-23b, the column list is pinned, and the line runs through the query rather than
through the column.**

The queen read `public.leads` through the Supabase MCP and supplied the definitive column list, which
closes the caveat this ruling carried. Pinning it changes the shape of the rule rather than merely
filling it in, because obvious queue machinery and obvious derived marketing copy sit in the same row,
and a flat allow list of columns would have to answer "may I read `tier`" with either a no that makes
the batch impossible or a yes that lets `pitch_angle` in behind it. **The line that holds is the
difference between a predicate and a projection.**

- A column in a `where` or an `order by` is a **predicate**. It narrows a set. No value leaves the
  database, reaches a screen, enters a table, a message, a fixture or a model. That is permitted use 2
  above, row selection, unchanged.
- A column in the `select` list is a **projection**. A value leaves. That is the act the one-sentence
  test above governs.

This is the same line as before, drawn in a shape a reviewer can check by reading a query, which is
worth more than a list somebody has to keep current.

**The pinned classification. Three classes, 39 columns, nothing unclassified.**

**Class P, pointer. Projectable.** `id`, `website_url`, `domain`.

`id` is a scraper-minted uuid carrying nothing, per permitted use 3. `website_url` is permitted use 1.
**`domain` takes the same pointer status as `website_url`, and that is a ruling rather than an
inference:** it is an address in normalised form, it is the field INV-23's one-request-in-flight-per-
domain rate limit actually keys on, and it is the correct dedup key for the queue. Its limits are
`website_url`'s without exception, never written into a Northlight table, never rendered, never in a
message. **In particular, any domain we ever hold for a tenant comes from the customer under ADR-0013
decision 4, never from this column.**

**Class K, queue keys. Predicate, `order by`, and projection into an ephemeral operator queue view
only.** `created_at`, `updated_at`, `run_id`, `batch_week`, `tier`, `priority_score`, `depth`,
`status`, `owner`, `next_action_date`, `verified_at`, `verification_status`,
`verification_checked_at`, `source_quality`.

This answers the first question put to this office with a yes, and names them: selecting "verified
A-tier" requires reading them, and a ruling that made an obviously necessary operation impossible
would be obeyed by being ignored. Two limits are what make the yes safe.

- **A class K value carries no recoverable fact about the business.** `tier = 'A'` and
  `priority_score = 8` describe our opinion of a row in our own queue. Nothing about the business is
  reconstructable from them, which is precisely why they may appear on an operator's screen when
  `city` may not.
- **They are still derived from Google Maps Content and are still in-process only.** The 2026-09-20
  ruling under INV-6 holds that a value derived from Content is Content, and this office does not get
  to suspend that reasoning because the derived value is convenient. So: never copied into a Northlight
  table, never rendered to a prospect, never in a message, never in a fixture or an emitted prompt,
  never sent to a model. A queue view that exists while the operator is working and is not persisted is
  the same act as an `order by`.

**Class C, content and derived content. Predicate only. Never projected, to anything or anyone.**
`business_name`, `city`, `county`, `state`, `vertical`, `niche`, `phone`, `phone_digits`, `email`,
`contact_name`, `contact_source`, `est_ticket_label`, `est_ticket_low`, `est_ticket_high`, `weakness`,
`weakness_tags`, `competitive_pressure`, `pitch_angle`, `best_channel`, `social`,
`verification_notes`, `notes`.

Predicate use is permitted here for the reason it is permitted anywhere: `where state = 'MI'` copies
nothing. **Projection is forbidden for every one of them without exception, including onto an
operator's screen.** The earlier rulings on `business_name`, `city`, `phone` and `vertical` are
unchanged and the rest join them. `county` and `state` fall with `city`; `niche` falls with `vertical`
and is load bearing for the same reason, it would pick the pack; `phone_digits` falls with `phone`.

**Two sub-rules inside class C, neither redundant.**

**(a) The prose columns are not read by a human at any point in building or writing a prospect
record.** `weakness`, `competitive_pressure`, `pitch_angle`, `verification_notes`, `notes`, and any
free-text member of `social`. This answers the second question put to this office and confirms the
reading behind it: these are commentary formed by looking at a Maps listing, which makes them content
created based on Google Maps Content under 3.2.3(c), the same clause that kills `outreach_drafts`.
They need a bar beyond "do not project" because they are the one part of the row directly usable as
copy. An operator who reads `pitch_angle` and then writes an email has laundered it through a person,
which is the `outreach_drafts` violation with one extra step, and **`pitch_angle` is in all
likelihood what produced those 181 drafts, so it is the same artifact one stage earlier.** The test is
INV-23's own, applied to a different source: a clause built around a verb doing rhetorical work is not
a fact, and here it is not even ours.

**(b) `est_ticket_label`, `est_ticket_low`, `est_ticket_high`, `weakness_tags` and `best_channel` are
derived judgments in enumerable form.** Predicate use is permitted and "no-website leads first" is a
legitimate queue filter. **No estimated ticket value ever reaches a price, a tier recommendation, a
proposal, or any sentence shown to a prospect.** That is Google Maps Content derived into an
advertising product, 3.2.3(c) and 3.2.3(d)(iii) in the same act, and it is the most expensive-looking
thing this column list makes possible.

**Superseded by amendment 2026-09-23c below, which closes all three: class C, forbidden, not read.**
The paragraph that follows is kept as the record of why they were held open.
**`email`, `contact_name` and `contact_source` are held open rather than resolved, and are forbidden
until they are.** They are the one place in this table where a non-Maps provenance is genuinely
plausible, because a Maps listing does not generally carry an email address or a named contact, and
`contact_source` is itself a provenance column that may record where each one came from. The door is
therefore not nailed shut. It does not open on a guess either: it opens on a recorded read of the
actual `contact_source` values, held to this document's citation discipline, **and** on an answer to
the INV-8 question in recipe step 7 below, because an address that came from a crawl rather than from
Maps is still "scraped contact data" under the acceptable use language INV-8 quotes and still has to
clear the outbound provider. Until both are recorded, the outbound address comes from recipe step 4
and these three columns are class C. This is now a checklist item.

**The canonical query shape.** One query, copyable, and a reviewer can check a proposed query against
it in seconds:

```sql
select id, website_url, domain
from public.leads
where tier = 'A'
  and state = 'MI'
  and website_url is not null
  and verification_status not in ('defunct', 'not_found', 'duplicate', 'wrong_location', 'off_spec')
order by priority_score desc
limit 25;
```

**Corrected 2026-09-23c.** The first version of this query carried `verification_status = 'confirmed'`,
which was an illustrative predicate and not a compliance requirement, and it is what produced the
three-row result recorded below. The scraper's verification is a judgment formed against the Maps
listing and is worth nothing to us as proof of anything. **The verification that counts is the INV-23
visit to the business's own site**, which either yields facts or drops the row. Excluding statuses
that say the business is gone or out of scope is a sensible queue filter; requiring the scraper's
`confirmed` is not.

Three columns in the projection, anything in the predicate, nothing else. **A `select *` against this
table is a violation on its own, whatever is done with the result**, and it is the cheapest thing for
a reviewer or a scan to look for.

**A predicate is never adopted as a fact.** Selecting on `vertical = 'roofing'` does not make the
prospect a roofer as far as our records are concerned. The pack still comes from the crawled services
under the category ruling above, and **if the crawl contradicts the predicate, the crawl wins and the
row is reclassified or dropped.** Without this sentence, filtering becomes a back door to the adoption
this whole ruling forbids.

**Amendment 2026-09-23c, the contact columns close, and the no-website rows are unusable. The answer
is (b).**

**Recorded reads this amendment rests on:** queen, Supabase MCP, 2026-09-23, two reads made at this
office's request under amendment 2026-09-23b. Read 1, `contact_source` grouped with counts: 480 of 546
rows carry a null `contact_source`, and 18 of those null rows carry an `email` with no recorded
provenance at all. Roughly 66 rows carry a value, nearly all `depth = 'verified'`, and the values are
researcher-authored prose citing sources: the business's own website, contact or About page; Better
Business Bureau profiles naming principals; chamber of commerce member directories; Justia and
Martindale; manufacturer dealer locators; BuildZoom licence records; and in one row, "Business own
website + Google Business Profile". One value is an inference rather than a citation, of the form
"Probable - inferred from published email local-part [redacted]@; site never states a full name".
Read 2, the batch arithmetic: the canonical query as first written returned three rows. Of tier A, 228
are `unchecked` with 26 carrying a website, 64 are `confirmed` with 3 carrying a website, and the rest
are defunct, not found or similar. The scraper deliberately sought businesses without websites.

**Personal data is deliberately not reproduced here.** The verbatim read named individual principals
and quoted email local parts. This document is committed to a repository, and copying a named person
out of a Maps-derived table into version control is the act the ruling forbids, performed by the
ruling. Values are quoted above with personal identifiers redacted, and that is the standard for any
future quotation of this table.

**Resolution 1: `email`, `contact_name` and `contact_source` close. Class C, forbidden, and not read by
a human again.**

The queen's framing of the difficulty is right and deserves a direct answer. `contact_source` is
researcher-authored prose, which puts it under sub-rule (a) of amendment 2026-09-23b, yet it is the
only thing that could establish per-row provenance. **The answer is that per-row provenance of a lead
value never needs establishing, because we never use a lead value.** The one-sentence test at the top
of this ruling makes the question moot rather than hard. Taking the populations in turn:

- **The 18 emails with no provenance** are unprovenanced by the record's own admission. INV-22 requires
  provenance per field before anything is recorded. They are never mailed, never copied, never used as
  a pointer.
- **Rows citing the business's own website.** A researcher's prose assertion that an address was
  "printed on their homepage" is a claim about provenance, not provenance to this document's standard,
  which is field name, source URL and date read, recorded by us (INV-23). The recipe already sends us to
  that website. If the address is there, we read it ourselves and hold it under our own `own_site`
  record, and the lead column contributes nothing except the temptation to skip the visit. If it is not
  there any longer, the lead column is stale and we do not have an address.
- **Rows citing BBB.** Barred by BBB's own terms, read 2026-09-23 at bbb.org/terms-of-use (no revision
  date is displayed on the page). The licence grant, verbatim: "you may only use and access, download and
  copy the BBB Content for your personal, non-commercial use". The prohibited-conduct list, verbatim:
  "You further agree and warrant that you will not: ... Use the Sites for sales and marketing
  purposes". And: "you shall not directly or indirectly (a) use the Sites to create, supplement, or
  compile data for any service, website, application, or documentation that performs substantially the
  same functionality as the Sites". A principal's name or an address taken from a BBB profile to address
  a sales email is the prohibited use in its plainest form.
- **Rows citing chamber directories, Justia, Martindale, dealer locators or BuildZoom.** Each is a third
  party's compilation with its own terms, and none of those terms has been read. The INV-24 posture
  applies by extension, and this amendment extends it in terms: **a compiled directory whose terms are
  unread is not a source.** Unread is not permitted.
- **The row citing Google Business Profile.** Forbidden outright under INV-6 and INV-21.
- **Inferred values.** A name inferred from an email local part is not a fact, and putting it in a
  greeting is INV-25's banned "personalization token standing in for a fact we do not hold". INV-9
  forbids the same move on a site.

`contact_name` falls with the sources above. **`contact_source` is not read again by a human, per row or
in aggregate.** The queen's grouped read was the one audit read amendment 2026-09-23b asked for,
performed once for classification and recorded here; it answered its question, and repeating it per row
would be reading class C prose to decide how to use class C values, which is the thing this ruling
forbids. The checklist item that asked for the read is closed.

**Resolution 2: the no-website rows. The answer is (b), unusable, and it is not close.**

The question put: is there a compliant path from a no-website lead row to a prospect record, with
`business_name` used only as a handle for a person locating the business in non-Google sources, never
persisted or rendered, and every fact independently derived from what those sources publish? **No.**
Three independent grounds, each sufficient on its own.

**Ground 1: the justification for the URL pointer does not transfer to a name.** At the level of Terms
of Service 3.2.3(a), a scraped URL and a scraped name used as a pointer are the same act, extracted
Content used outside the Services, and this ruling said so when it permitted the URL. What earned the
URL its narrow permission was what happens next. Following a URL lands on the business's own
publication, which defines the business on its own authority: no identity question is left for Maps
Content to answer, nothing downstream depends on the row being right, and nothing is compared with
anything. A name has none of those properties. It is a search key into somebody else's index, the match
is probabilistic, and "Elite Roofing" returns dozens. **Resolving it requires comparing candidates
against the row's city, phone or address**, which is class C projection onto a person's screen, made
mandatory by the procedure rather than risked by it. The prospect record would then exist because a
third-party listing agreed with Google's. That is the comparison ledger this ruling forbade, performed
live in an operator's head, and an identity established by matching Maps Content is content created
based on Maps Content under 3.2.3(c). A carve-out for names distinctive enough to need no city fails in
practice: nobody knows a name is distinctive until the results are on screen, at which point the
temptation already is. A rule that works only for the operator who never glances does not work. It
would also reverse the pin for `business_name`, the very column 3.2.3(a)(iii) names first.

**Ground 2: even a clean pointer would lead to no lawful facts today.** A business with no website has
no first-party publication for us to read. Every fact reachable about it is a third party's
compilation. BBB, which the verified rows lean on most, forbids exactly this use in the terms quoted
above. The chambers, Justia, Martindale, BuildZoom and the dealer locators are unread and therefore not
sources. LARA is barred to automation and held pending counsel for manual use under INV-24. So the path
in (a) ends at a preview seeded from nothing.

**Ground 3: a preview with nothing lawful to seed it from has no facts, and generating one anyway is
invention.** INV-9 and INV-22 bar that directly. There is no version of a no-website preview built from
this table that is not either Maps-derived, BBB-derived in breach of BBB's terms, or made up.

**So: every lead row with no `website_url`, including 61 of the 64 scraper-confirmed tier A rows, is
unusable as a source of prospects.** What survives is the market fact that Metro Detroit trades without
websites exist in numbers. That is not Google Maps Content, it is the kind of general knowledge nobody
owns, and it carries no restriction.

**What (b) does not change.** Rows with a `website_url` remain usable under the recipe below exactly as
before, and the batch arithmetic is larger than three: the three-row result came from the illustrative
`confirmed` predicate corrected above, not from the rule. Read 2 records at least 29 tier A rows with a
website before tiers B and C are counted, and each either survives an INV-23 visit or is dropped. Whether
a business that already has a website is the buyer growth wants is a positioning question for growth,
not a compliance one, and this office notes only that the scraper hunted the opposite segment.

**What "fresh operator prospecting" must clear, because it is not clean by default.** The pivot the
queen named, `/api/interest` plus prospecting that never opens the lead table, is the right one. Three
conditions make the second half of it hold:

1. **Never seeded from the table, by list or by memory.** A business found independently that happens to
   also appear in `public.leads` is fine, and nobody needs to check. A business looked up because the
   operator remembers its name from the table is the name pointer by another road, and it is exactly what
   (b) forbids. The operators who have seen the table are the ones this sentence is for.
2. **Only from sources whose terms are read, recorded here, and permit it.** BBB fails on the terms quoted
   above. Every other directory is unread. Moving from Google's compilation to BBB's does not change the
   shape of the problem, only the owner of it.
3. **The first-party paths are the clean ones.** In order: the owner's own words through `/api/interest`,
   which is the cleanest source this product has because the owner is both the source and the person
   asking; the business's own website under INV-23; and the business's own advertising read by a person,
   a truck, a yard sign, a flyer, which is its own publication in the INV-23 sense, facts only. A
   business's own page on a social platform is not first-party in that sense: it sits under the
   platform's terms, which are unread, and INV-14 already bars that surface for imagery.

The INV-8 flag in recipe step 7 is unchanged and now applies to fresh prospecting as well: an address
collected by any route other than the owner giving it to us is "scraped contact data" until the outbound
provider's own terms say otherwise.

**Operational recipe for one compliant top-25 prospect record.** Follow it in order.

1. **Queue.** Run the canonical query above. Predicate on whatever is useful, project `id`,
   `website_url` and `domain`, and nothing else. **If `website_url` is empty, the lead is not a v1
   prospect.** Drop it; there is no compliant path from a row with no pointer, and inventing one is how
   the other columns get used. Ruled as answer (b) in amendment 2026-09-23c: `business_name` is not a
   pointer, and no third-party search may stand in for one.
2. **Close the lead row.** Everything after this step happens with that row not on screen. This is a
   control rather than a ritual: the failure mode is an operator with two windows open, typing from
   whichever one has the field.
3. **Visit the origin.** INV-23 governs from here: facts and never phrasing, `robots.txt` honoured, rate
   limited, atomic fields each carrying field name, source URL and date crawled. As of 2026-09-23 INV-23's
   enforcement is built, and the DISCOVER crawler may perform this step on the pilot conditions
   recorded under INV-23; a person reading in a browser remains permitted, except for an origin
   whose robots.txt stopped the crawler, which is dropped. That is also the only posture clean under INV-24 if any
   registry step is ever added.
4. **Record provenance per field**, `own_site` plus URL plus date, or `operator` plus the artifact for
   independent research. Every field, before anything is generated.
5. **Build the prospect record** in `tenants` from step 4 alone: `business_name`, `city`, `vertical`,
   `preview_facts`. `tenants.lead_id` may hold the foreign key.
6. **Proof feed:** `invented_composite` or `owner_supplied` only, per INV-22 and the 10l ruling. No
   rating, no review count, nothing presented as measured. The database CHECK from migration 0004 already
   refuses `gbp_live`.
7. **Outbound:** the recipient address and every word of the message come from step 4, under INV-25's
   content duties on INV-8's separate stack. **Flagged, not settled:** a contact address harvested from a
   crawl is "scraped contact data" in the same words INV-8 quotes from Resend's acceptable use policy, and
   a replacement outbound provider carrying that clause fails the same way. The outbound provider's own
   policy is read against the actual address source before the first send, and that is now part of the
   provider-selection item on the checklist.
8. **If steps 3 and 4 yield fewer than 25 usable prospects, the batch is smaller than 25.** It is never
   topped up from the lead rows. A batch of eleven clean prospects is a result; a batch of twenty-five
   with fourteen backfilled from Maps is an incident.

**Enforcement.** The INV-22 marker scan does not catch this and cannot: a business name is ordinary prose
and no regex distinguishes a crawled one from a scraped one. This is the same declared enforcement gap
INV-22 states for review bodies, and it is stated rather than papered over. One structural control does
exist and is required before any code reads the table: **no application code path selects a content column
of `public.leads`.** A scan over `src/` for those column names appearing alongside a database client call,
in the pattern of `scripts/check-style.sh`, is cheap and is the merge gate.

**Status, 2026-09-23.** No code reads `public.leads` today; the only reference anywhere in the repository
is the nullable foreign key added by `supabase/migrations/0004_lead_bridge_and_generation_fields.sql`,
which cannot read a lead column. This ruling holds trivially while that is true and becomes a live merge
gate the first time a query is written. **The column list is pinned** as of amendment 2026-09-23b
above, read from the live schema through the Supabase MCP, so every column in the table today has a
class. The default survives the pinning and still governs: **a column this document does not name, in
this table or added to it later, is forbidden rather than permitted** until it is classified here.
The enforcement scan is correspondingly simpler than first described: it checks the projection, which
is a short allow list of three, rather than trying to enumerate everything barred.

**Open for Brendan, and it is a business question rather than a code one.** The 546 rows are a wasting
asset under this ruling: their only lawful use is one column, as a pointer, and the copy itself is the act
3.2.3(a) forbids. This office does not order deletion of a pre-existing table Brendan owns and whose
creation predates the product. It does record that the exposure does not shrink with time, that it grows
with every additional copy and every additional system that touches it, and that once the top-25 batch has
taken its pointers there is no further lawful use for the rows. A decision to keep, freeze, or delete
belongs to him, and it should be made deliberately rather than by the table quietly persisting.


## INV-23: A crawl of a prospect's own website extracts facts, never phrasing

**Source:** 17 U.S.C. 102(b), "In no case does copyright protection for an original work of
authorship extend to any idea, procedure, process, system, method of operation, concept, principle,
or discovery"; *Feist Publications, Inc. v. Rural Telephone Service Co.*, 499 U.S. 340 (1991), which
holds that facts are never copyrightable and only original selection or arrangement of them is
protected. Internal: INV-9, and ADR-0011 open item 2, raised by the compliance officer 2026-09-21.

Two independent risks force this rule. Either alone would be enough.

**First, copyright.** DISCOVER runs before any consent moment: at speculative-preview time no
engagement exists and no license from the prospect covers use of their own words. A fact standing
alone, a phone number, a service offered, a license number, a founding year, is not protected
expression and may be extracted regardless of who wrote the page it sits in. A sentence, a run of
sentences, or a close paraphrase of one is somebody's expression, the prospect's or a prior web
vendor's, and landing it in a preview we generate and may later sell is reproducing that expression
without a license, before we have even asked the business for one.

**Second, the INV-9 laundering risk.** The QA gate traces a claim to a populated field and treats
that as sourced. It checks that a field exists, not that its content is true or independently
verifiable. If a crawler writes "Michigan's most trusted roofer since 1998" verbatim into a facts
field, the gate sees a claim with a `sourceField` and passes it, and an old site's unverifiable
superlative reaches the new site wearing the clothes of a fact the customer confirmed. The gate was
built to catch a claim with no source, not a copied claim wearing one. A crawler that lands phrasing
defeats it by construction, not by a gap someone forgot to close.

**Implementation:**
- A crawler may extract, into `fact_candidates` with `source: 'own_site'`: business name, street
  address, phone number, hours, a list of named services, license or registration numbers, and
  stated service area, each as its own field, atomic and short.
- A crawler may never extract, and no `fact_candidates` row may hold: a sentence or a near-paraphrase
  copied from the site, a superlative or ranking claim ("best", "most trusted", "number one"), or an
  unverifiable claim, an award, a certification, a years-in-business figure not independently
  corroborated by a structured field such as a founding date. The practical test: a value fit for
  `own_site` is a name, a number, a date, an address, or a short noun phrase drawn from an enumerable
  list. A clause built around a verb doing rhetorical work is not a fact and is never extracted.
- Each `own_site` candidate row carries the field name, the source URL, and the date crawled, per
  field, not per page: an About page yields a `foundedYear` candidate, never a paragraph.
- WRITE and the QA gate treat an `own_site` candidate the way INV-9 already requires of any
  candidate: the candidate licenses the fact, never the sentence. Generated copy may state that a
  business has operated since a given year; it may not reproduce the sentence the year was found in.
- `robots.txt` is read and honored before any request past what it allows. A `Disallow` is a hard
  stop, never a signal to route around. The crawler identifies itself with a real user agent naming
  Northlight.
- Rate limits are a hard rule, not a courtesy: one request in flight per domain, a minimum interval
  between requests to the same domain, and a hard page cap per crawl, because a small business's own
  site is often shared, unmetered hosting and a DISCOVER run must never be mistaken for an attack on
  it.
- This governs DISCOVER's crawl of a prospect's own site only. It narrows nothing in INV-21 or
  INV-22, which remain the controlling rule wherever they would overlap; a prospect's own site cannot
  supply a `place_id` or any value INV-21 reserves to Places.
- **Added 2026-09-23.** This crawl is the only lawful road from a scraped `public.leads` row to a
  prospect record, and it is a one-way road: the lead row supplies the URL to visit and nothing else,
  and a field the crawl did not produce is never backfilled from the row. The full pointer-use ruling,
  including the operational recipe for the top-25 batch, is at the end of INV-22.

**Enforcement:** the gate set at registration was: no DISCOVER crawler code merges until the field-versus-phrase boundary is enforced structurally, an extraction function that returns a typed fact record and never a string longer than an enumerable phrase, and until `robots.txt` compliance and rate limiting live in the fetcher itself rather than in caller discipline.

**Status of enforcement, 2026-09-23 (sprint j, ADR-0015, reviewed against c893531..5b7daa3): built, with three merge conditions and the review-only residuals below.** Read in code, suites run (195 passing):
- Typed extraction. `FactCandidate` (`src/lib/schemas/discover.ts`) is a closed strict union of twelve fields; every value is a number, a date, a digit string, an enum member, an `{days, opens, closes}` object, or a short string under a character cap, a word cap, and sentence-shape, rhetoric and superlative refusals. Refusals are logged by reason code, never by value. No model call; a test fails on any provider, prompt or database import. 37 CFR 202.1(a) excludes "words and short phrases such as names, titles, and slogans" from copyright, and nothing longer is admitted.
- robots.txt in the fetcher, per origin, before every request and redirect hop, no skip option; 4xx allows all, 5xx, timeout, network failure or an off-domain redirect disallows all; a group naming Northlight wins over `*`; a longer `crawl-delay` is honoured.
- Rate limits in the fetcher: one request in flight per registered domain process wide, 2 s end-to-start interval, 12 pages, 2 MiB per page, 8 MiB and 120 s per crawl, 15 s per request, HTML only.
- Refusal before any request of Google surfaces, the named social and directory platforms, BBB, `michigan.gov`, `state.mi.us`, and private hosts, on entry and on every redirect.
- The pointer is reduced to scheme and host on entry; the crawl log carries the registered domain once, paths, host labels and reason codes, never a full URL.
- The Maps-content scan runs on the output and again at write time; a hit throws and nothing is written.

**Merge conditions, fixed in-close and re-read by this office:** (1) fetcher config may only tighten (clamp interval up, caps and deadline down, redirects to five) and the user agent always names Northlight; (2) `MapsContentInCrawlError` carries marker classes and a count only, never the excerpt or the domain, in `discover.ts` and `store.ts`; (3) `writeCandidates` refuses a result with zero candidates.

**Review-only residuals.** **F4 done 2026-09-23 (sprint k, reviewed against 6548a3e..9ec8bd9):** the claim screen refuses licensed and licenced, insured, bonded, preferred, voted, favorite, winner, BBB, `A+`, warranty, owned and `since <year>`, plus the directory-badge vocabulary (Angi, Angie's List, HomeAdvisor, Super Service, Top Pro, screened); the nine probe strings are tests for services and displayName, and this office re-probed them and their variants through the schema directly. **F5, open, before any candidate seeds a preview:** the screen still admits, as a service or a name, "Lic & Ins", "Authorized Dealer", "Carrier Factory Authorized Dealer", "Energy Star Partner", "Presidents Club Dealer", "Platinum Contractor", "Master Plumber", "Houzz Pro", "5 Star Service", "Nextdoor Fave", "Est. 1972" and "Established 1972", being manufacturer programs, license classes, platform badges, star ratings and tenure; those strings become refusal tests. The origin refusal is a blocklist; unlisted directories are crawled as if own-site. Links are followed by registered domain, so shared hosts can cross businesses. DNS rebinding is not caught (closed 2026-09-28 by L5, 5e1bedc and the ADR-0015 addendum: every resolved address is vetted at entry and before every request and redirect hop, and the socket connects only to the vetted address).

**F5 re-probed 2026-09-28 (sprint ii): met.** Landed in 5f5c7c7. This office ran the twelve strings through `FactCandidate.safeParse` directly, each as a `services` and a `displayName` value, from a throwaway probe file outside the pinned tests (deleted after the run): all twelve refused, reason `superlative`, in both fields. Variants of this office's choosing also refused in both fields: case, punctuation and spacing forms of the twelve ("LIC & INS", "lic&ins", "Lic. & Ins.", "Lic/Ins", "Fully Lic'd", "Authorised Dealer", "Factory-Authorized", "Energystar Partner", "Energy-Star Partner", "Presidents' Club", "5-Star Service", "5.0 Star Rated", "Five-Star", "Nextdoor Faves", "Est. '72", "Est.1972", "EST. 1972", "Established in 1972", "Founded in 1972", "Houzz Pro" and "Lic & Ins" with no-break spaces) and adjacent programs and badges ("Lennox Premier Dealer", "Rheem Pro Partner", "GAF Master Elite", "Owens Corning Platinum Preferred", "Mitsubishi Diamond Contractor", "Generac Elite Dealer", "Thumbtack", "Google Guaranteed", "Google Screened", "Yelp Elite", "Best of Houzz"). "L&I Contractor" refuses only by accident, as `rhetoric` on the pronoun "I". Stored candidate files are re-screened on read, because `readCandidates` parses through the same schema. Sprint k run condition (a)'s "none seeds a preview until F5 lands" is lifted: internal previews and the ops console may seed from candidates, through CONFIRM as before.

**F6, open, the residuals the F5 re-probe found. Before the first preview seeded from crawl candidates is shown outside The North.** Admitted today as both a service and a name: tenure in words or abbreviation ("Estd 1972", "Fifty Years", "Over Five Decades", "Half a Century", "Three Generations", "Third Generation Roofers"); manufacturer programs outside the twelve ("Trane Comfort Specialist", "CertainTeed ShingleMaster", "CertainTeed SELECT ShingleMaster", "Kohler Registered Installer", "Generac PowerPRO", "American Standard Customer Care Dealer", "Carrier Dealer"); a certification body and platform badges ("NATE Technicians", "EPA RRP Firm", "BuildZoom", "Porch Pro"); and script tricks: a full-width "Ｈｏｕｚｚ Pro" and a "Houzz Pro" whose H is a Greek capital Eta both pass, because the charsets admit any `\p{L}` and nothing normalizes. Each of these is the F5 class: an unverifiable credential, endorsement or tenure that would reach a preview wearing a `sourceField`. The fix is the pipeline-engineer's, in `src/lib/schemas/discover.ts`:
1. Tenure: `estd` and `est'd` join the tenure pattern; a number word (one to one hundred, "a dozen") before years, decades or generations; "half a century"; `\bgenerations?\b` and `\bdecades?\b` alone.
2. Manufacturer programs: a closed brand list (Carrier, Trane, Lennox, Rheem, Ruud, Goodman, Bryant, American Standard, York, Daikin, Mitsubishi, Generac, Kohler, GAF, Owens Corning, CertainTeed, IKO, Tamko, Atlas, James Hardie, Andersen, Pella, Marvin) followed within three words by dealer, installer, contractor, specialist, pro, partner or member; and `shinglemaster` and `powerpro` alone. A brand followed by an ordinary service noun ("Carrier Furnace Repair") stays admitted, because servicing a brand is a service fact.
3. Bodies and platforms: `\bNATE\b` matched case-sensitively, so "Nate's Plumbing" survives; `\brrp\b`; `\bbuildzoom\b`; `\bporch\s+pro\b`, so "Porch Repair" survives.
4. Script: a value that differs from its NFKC normalization refuses as `charset`, and every letter must be `\p{Script=Latin}`, so accented Latin names ("José's Heating") still pass.
Every string named in this paragraph becomes a refusal test for both fields, with controls that must survive ("Nate's Plumbing", "Porch Repair", "Carrier Furnace Repair", "José's Heating", "Master Plumbing" as a name), and each new pattern is removed once in a mutation run that turns a test red. "Master Plumbing" is ruled acceptable in both fields: it is a common trade name, and the license-class pattern rightly keys on the person noun. This office re-probes F6 the same way before it closes. A blocklist is never complete: CONFIRM, a person checking each fact, stays the backstop, and the screen only narrows what reaches it.

**F6 re-probed 2026-09-28 (sprint ii, 5e1bedc): met, closed.** This office ran the nineteen strings named above (six tenure, seven programs, four bodies and badges, two script tricks; the "21" in the opening count was this office's miscount) through `FactCandidate.safeParse` directly, each as a `services` and a `displayName` value, from a throwaway probe file deleted after the run. All nineteen refused in both fields: the two script tricks as `charset`, the rest as `superlative`. Variants of this office's choosing also refused in both fields: "Est'd 1972" with straight and curly apostrophes and in capitals, "Forty-Five Years", "Twenty Five Yrs", "50+ Years", "A Dozen Years", "One Hundred Years", "2nd Generation", "Family Owned For Generations", "5 Decades", "Lennox Dealer", "Rheem Pro", "Daikin Comfort Pro", "Mitsubishi Diamond Elite Contractor", "Pella Certified Contractor", "Andersen Certified Installer", "Marvin Authorized Dealer", "James Hardie Elite Preferred Contractor", "Owens-Corning Preferred Contractor", "Certainteed Shingle Master", "NATE-Certified", "EPA Lead-Safe Certified", "Build Zoom", a Greek omicron inside "Houzz Pro", a ligature and a no-break space. The five controls survive in both fields, as do "Trane Furnace Installation", "Pella Window Replacement", "Generac Generator Installation", "Kohler Faucet Repair", "Zoë's Bakery" and "Nguyễn Heating". The pipeline-engineer's mutation run removed each new pattern once and turned a test red. The condition "before the first preview seeded from crawl candidates is shown outside The North" is lifted.

**F7, review-only, not a gate.** The re-probe still admits "Multi-Generational", "Power Pro" (spaced), "Porch-Pro" (hyphenated), "Trane TCS" and "Gold Star Dealer". Each is a near variant, CONFIRM catches it, and the pipeline-engineer folds them into the next change that touches the screen, as refusal tests in both fields. Over-refusals seen and accepted: an all-capitals "NATE'S PLUMBING", a name whose accent is typed as a combining mark, and a business name built on a listed brand word followed by a program noun ("Atlas Roofing Contractors"). An over-refusal only sends a true fact to CONFIRM by hand.

**Discovery breadth, 2026-09-23 (sprint k, ADR-0016, reviewed against 6548a3e..9ec8bd9): built, one merge condition.** Pages are found by nav, header, footer and body links; then the site's own sitemap, only when links missed about, contact or services; then a closed probe list (`/about`, `/contact`, `/services` and their `.html` forms), only when fewer than three pages were fetched. Hours pages join the target kinds. Every source goes through the one fetcher: sitemap documents are robots checked, laned, spaced and counted against the same 12-request page cap, XML only, 512 KiB each, at most two per crawl, never `.gz`, at most six pages taken; probes are robots checked and never route around a Disallow. The F1 clamp is unchanged and binds every request kind, so the worst case per crawl is what it was: 12 page and sitemap requests plus 6 robots requests. The Maps-content scan also runs per page before any candidate is announced to a watcher, and a hit stops the crawl before the next request. The operator CLI (`npm run discover`) echoes the typed URL once, prints refusals by reason code only, and prints a Maps hit as marker classes and a count. **Merge condition C1, fixed in-close:** the CLI's default slug is never derived from the domain; an operator-chosen or opaque slug only, because `/ops/prospects/[slug]` renders the slug (ruling 2026-09-23d condition 4) and a domain slug writes a slug-to-lead index to disk (pilot condition 5).

**Ruling 2026-09-23d, ADR-0015 item 7: `sourceUrl` may populate `fact_candidates.source_url`.** The one-sentence test asks about provenance, not bytes. `sourceUrl` is our own record of the page whose server answered, built by the fetcher from the request it sent and the redirects the site issued, recorded only on a candidate that page yielded. That is the provenance INV-23 requires and amendment 2026-09-23c defines ("field name, source URL and date read, recorded by us"); a reading of the pointer ruling that forbade it would make the one lawful road from a lead row unlawful. Byte identity with `public.leads.domain` is irrelevant for the reason it is irrelevant for a name. Four conditions: (1) filled only from a fetched 2xx HTML page that yielded the candidate, never from the caller's argument or a query; (2) a crawl with zero candidates persists nothing; (3) no code path compares or joins a `source_url` host or a candidate file's `domain` with `public.leads.domain` or `website_url`, including through `tenants.lead_id`; (4) `sourceUrl` and `domain` are never rendered, mailed, or placed in a WRITE prompt.

**Ruling 2026-09-23d, the queen passing `website_url` into `discover()` in process.** Matches permitted use 1 as written: it decides which origin the crawl visits, and "either channel" names ADR-0009's generation channels, which the queen's operator session is not; amendments b and c already treated that session as the operator's screen. Caveat: the session is a model context transcribed to disk, so "never sent to a model" holds for the product, not the operator tooling. Accepted for the pilot only. Before any other crawl the pointer travels from the canonical query into `discover()` inside one server process without passing through a model context, and no subagent prompt carries one.

**Pilot conditions, followed literally; any deviation stops the run.** (1) Origins: only `website_url` from the canonical query as corrected 2026-09-23c, projecting `id, website_url, domain`; no substitution of host, scheme or path; a pointer plainly not the business's own site is skipped and named for the refusal list. (2) `discover(websiteUrl)` with no options argument, one crawl at a time, no origin twice. (3) A robots stop or unavailable home page drops the prospect: no retry, no person sent in the crawler's place. (4) A Maps-scan hit stops the run, nothing is written, the error text is not copied anywhere, the marker class is reported to this office, which reviews before resuming. (5) Output only at `data/prospects/pilot-NN/candidates.json` via `writeCandidates`, only with at least one candidate; opaque slugs, no slug-to-lead mapping, no `facts.json`, nothing under `out/`, `src/` or a fixture tree. (6) The journal carries aggregates only. (7) Nothing committed. (8) Nothing downstream until the claim-screen condition lands.

**Sprint k run conditions, 2026-09-23.** (a) Re-crawl of the written pilot records: the origin is `https://` plus the record's own `log.domain`, our crawl's record and not a lead pointer, read inside the driving process and never placed in a model context; no lookup or join against `public.leads`; `discover()` with no options, one at a time, each record once, written to its own `pilot-NN` slug; pilot conditions 3, 4, 6 and 7 carry over; condition 8 is replaced by: candidates reach a site only through CONFIRM, and none seeds a preview until F5 lands. (b) Operator CLI: the URL is typed by hand, one at a time, never from a file or list; it is first-party and found independently, or it is `website_url` from the canonical query under the recipe with the lead row closed; an opaque slug; one re-run per previously dropped origin through the unchanged crawler, and its answer is final, with no retry, no changed agent or network and no browser visit in the crawler's place after a robots stop or bot-protection refusal; for lead-sourced crawls nothing but exit codes, reason codes and counts enters a model context; exit 3 stops all crawling pending this office.

## INV-24: State registry access requires read, recorded terms per registry before any code queries it

**Source:** Michigan.gov Terms of Use Policy, michigan.gov/som/footer/policies, updated December
2021, read in full 2026-09-21. Verbatim: "You specifically agree not to access, or attempt to access,
or allow any employee, agent, or contractor to access or attempt to access any of the website through
any automated means (including, but not limited to, use of scripts, web crawlers or screen
scrapers)... You agree not to use for commercial purposes, or resell, or allow your employees,
agents, or contractors to use for commercial purposes or resell any of the data derived from this
website unless you have been specifically allowed to do so in a separate, written agreement with the
State of Michigan." The same page states each department or agency may carry additional policies.
LARA's license verification (val.apps.lara.state.mi.us, statelicensing.apps.lara.state.mi.us) and
business entity search (the Corporations Online Filing System and the MiBusiness Registry, both under
LARA's Corporations, Securities and Commercial Licensing Bureau) run on state.mi.us application
subdomains that could not be reached this session to confirm a page-specific policy. Only the
statewide Michigan.gov policy is confirmed verbatim; the app-specific pages are unread and are not
assumed to be looser.

**What this bars outright, on the terms as read:** an automated crawler or script requesting LARA's
license verification or business entity search pages, at any rate, is the access the terms name first
and forbid without qualification. Whether an operator manually reading a search result in a browser
and hand-typing the extracted fact clears the second bar, commercial use or resale of data derived
from the site, is not settled by this text: the clause reaches "data derived from the website," not
the mechanism used to derive it, and building a fee-generating website around a license number pulled
from the search is commercial use by any ordinary reading. Counsel confirms before this source ships.
See the checklist.

**Implementation:**
- No registry, license lookup, or entity search operated by a government body is queried by automated
  code, a crawler, a script, a scheduled job, or a tool call hitting the site directly, unless that
  registry's own terms are read in full and recorded here or in a linked source of truth, verbatim
  quote and date read, and permit it.
- LARA license verification and LARA business entity search are not queried by automated code today.
  The Michigan.gov statewide terms forbid it without a separate written agreement, and none exists.
- **A per-registry allowlist with recorded terms is an invariant, not a checklist item**, for the same
  reason INV-21 is one: a third party's terms name the exact mechanism our own pipeline would use, a
  script or a crawler, and forbid it outright; the penalty side is asymmetric, a state agency
  terminating access to or pursuing a claim against a compliance-branded product is a cost out of
  proportion to one registry's data; and an invariant is read before every merge that touches
  DISCOVER's registry sources, where a checklist item is read once at launch and then forgotten. If a
  future registry's terms permit automated access, or a written agreement is obtained from a state
  agency, the registry is added to the allowlist here with the citation discipline INV-6 and INV-21
  use, never assumed clean because a scraper for it got written first.
- Manual, human-driven lookup, an operator typing a query into the state's own interface, reading the
  result on screen, and typing the extracted fact into our system by hand, is not the automated-means
  violation. Whether it is a commercial-use-of-derived-data violation is the open counsel question
  above, and no registry-sourced fact reaches `fact_candidates` by any mechanism, automated or manual,
  until that question is answered for the registry in question.

**Enforcement:** none yet, matching the INV-20/INV-21 posture. No DISCOVER code path calls LARA
license verification or LARA business entity search, and no registry-sourced `fact_candidates` row
exists, until a registry sits on the allowlist above with its terms read and recorded and counsel has
answered the manual-lookup question for that registry.

## INV-25: Commercial outbound carries the CAN-SPAM content duties, and the send path checks a suppression list

**Sources:** CAN-SPAM Act, 15 U.S.C. 7704(a), read 2026-09-22 at uscode.house.gov; the FTC's CAN-SPAM
Rule, 16 CFR Part 316, sections 316.2, 316.3 and 316.5; FTC, "CAN-SPAM Act: A Compliance Guide for
Business," ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business, edited January
2024, read in full 2026-09-22. Penalty stated by the FTC on that guide: "up to $53,088" per violating
message, and each separate email in violation counts separately. Registered per finding F5 of the
sprint-g compliance review, which recorded that this document governed only sending infrastructure
and said nothing about message content or opt-out.

**Evidence note on one source.** eCFR was unreachable from this session, so Part 316 was read from the
govinfo CFR annual edition XML rather than from eCFR's current text. The FTC compliance guide, which
is the FTC's own restatement of the same duties, was read live and agrees with it on every point
below. Re-verify Part 316 against eCFR before the first send, and treat the FTC guide as controlling
if the two ever differ.

**Why this is separate from INV-8, and why neither one covers for the other.** INV-8 is an
infrastructure rule: it decides which stack a message leaves on, and it exists because Resend's
acceptable use policy forbids cold outreach and terminates accounts over it. INV-25 is a content and
consent rule: it decides what a commercial message must say, who it may be sent to, and what happens
when someone asks to stop. Both apply to every outbound send. Moving a message onto the outbound
stack satisfies INV-8 and does nothing for INV-25. A perfect CAN-SPAM footer satisfies nothing in
INV-8 and does not license a cold send through the transactional provider.

**Scope, and the exemption that does not apply to us.** This governs every message whose primary
purpose is commercial and whose recipient has no active subscription record. The seam is the same
seam INV-8 uses, per the sprint-g ruling: mail to an unsigned prospect is cold. A preview offer, a
follow-up on an unanswered preview, a re-send of an earlier campaign, and a "your preview expires
soon" note to a prospect who never signed are all commercial and all in scope. 16 CFR 316.3 decides
primary purpose by content, so wrapping a sales message in transactional framing does not convert it.
The transactional or relationship exemption is defined at 15 U.S.C. 7702(17) and carried into the
Rule at 316.2(o), and it turns on an existing transaction, warranty, subscription, membership or
account relationship. A prospect who has not signed has none of those. **No outbound message is ever
classified transactional because classifying it that way removes a duty.**

**Implementation:**

- **Sending identity is accurate.** 15 U.S.C. 7704(a)(1) makes it unlawful to send a commercial
  message with "header information that is materially false or materially misleading." The FTC guide:
  "Your 'From,' 'To,' 'Reply-To,' and routing information ... must be accurate and identify the person
  or business who initiated the message." The from-name names The North or CustomerReady (ruling
  2026-09-27 below; Northlight no longer qualifies), the from-domain
  is one of the registered outbound domains, and reply-to resolves to a mailbox a person reads. No
  lookalike domain, no invented sender who does not work here, no reply-to that discards mail.
- **Subject lines describe the message.** 7704(a)(2) bars a subject heading "likely to mislead a
  recipient, acting reasonably under the circumstances, about a material fact"; the FTC guide states
  it plainly: "The subject line must accurately reflect the content of the message." Banned outright
  on a first-contact message: a "Re:" or "Fwd:" prefix, any phrasing implying prior correspondence, a
  fabricated referral, a fabricated deadline, and a personalization token standing in for a fact we do
  not hold. These are the cheap tricks an outbound copy task reaches for, so they are named.
- **Every commercial message discloses that it is an advertisement.** 7704(a)(5)(A)(i), "an
  advertisement or solicitation," clear and conspicuous. The statutory exemption for prior affirmative
  consent is unavailable to us by definition: cold means no consent.
- **Every commercial message carries a valid physical postal address.** 7704(a)(5)(A)(iii); the FTC
  guide: "Your message must include your valid physical postal address," being a street address, a
  registered post office box, or a commercial mail receiving agency address. Brendan supplies the
  address before the first send. A placeholder in a template is a failed build, not a TODO.
- **A working opt-out, honored fast.** 7704(a)(3)(A) requires "a functioning return electronic mail
  address or other Internet-based mechanism," functional for "no less than 30 days after the
  transmission." 7704(a)(4)(A) makes further sending unlawful more than 10 business days after receipt
  of the request. The FTC guide states both: the mechanism works "for at least 30 days" and requests
  are honored "within 10 business days." **Our implementation target is immediate, on receipt**, and
  the 10 business days is the legal ceiling we never plan against. The unsubscribe endpoint carries no
  expiry at all, which is cheaper than tracking one.
- **The opt-out costs the recipient nothing and asks nothing.** 16 CFR 316.5, verbatim: "Neither a
  sender nor any person acting on behalf of a sender may require that any recipient pay any fee,
  provide any information other than the recipient's electronic mail address and opt-out preferences,
  or take any other steps except sending a reply electronic mail message or visiting a single Internet
  Web page, in order to" submit or have honored an opt-out request. So: no login, no account, no form
  asking why, no multi-step preference center, no second confirmation page. One link, one page, one
  confirmation, done.
- **A suppression list that outlives every campaign.** Append-only, keyed on the normalized address
  (trimmed and lowercased), recording the address, the source of the request (link, reply, complaint,
  hard bounce, operator), and the timestamp. It survives campaign boundaries, re-sends, list rebuilds,
  prospect record deletion and prospect record re-creation. **There is no delete path in application
  code.** A deleted suppression row is an address that gets mailed again, which is the exact failure
  this invariant exists to prevent, and it is the failure a spreadsheet produces by default.
- **An opt-out does not require a prospect record.** The list accepts an address matching nothing in
  the database, because a forwarded message reaches people no list of ours ever named.
- **A suppressed address is never sold, transferred or released.** 7704(a)(4)(A)(iv) makes it unlawful
  to "sell, lease, exchange, or otherwise transfer or release the electronic mail address" of someone
  who opted out, except as necessary to comply with the law. The list exists to suppress and for
  nothing else, and it is not shared with any vendor for any other purpose.
- **A hard bounce and a spam complaint both enter suppression.** INV-8 owns the rate thresholds that
  end the account. This owns the fact that the address stops being mailed.
- **Delegation does not move the liability.** FTC guide: "you can't contract away your legal
  responsibility to comply with the law." If any part of the sending is ever run by a vendor, an
  agency or a contractor, The North is still the sender and every duty above is still ours to prove.

**Enforcement, and this is the merge gate for backlog 11:**

1. **The suppression check lives inside the send path.** `OutboundEmail.send` in
   `src/lib/providers/types.ts` today takes `{ to, subject, html, prospectId }` and performs no check
   of any kind. The adapter itself queries suppression on the normalized recipient immediately before
   handing the message to the provider, and refuses otherwise. **An operator consulting a list before
   pressing send is not an implementation of this invariant.** Neither is a check in a campaign builder
   that a re-send path can go around, which is the specific hole named in F5.
2. **The required footer elements are assembled structurally, never authored.** The postal address,
   the advertisement disclosure and the unsubscribe link are built by the outbound adapter, and a
   message that lacks any of the three fails to construct. This is the pattern `EmailMessage` already
   uses on the transactional side, where a closed template union makes a cold send unspellable, and it
   is chosen for the same reason: a copy edit must not be able to drop a legal element.
3. **A test that proves a re-send suppresses.** The named case, because it is the one that will
   actually happen: an address opts out after send 1, the same campaign is re-sent, and the send path
   refuses that address. Plus a test that suppression survives deleting and re-creating the prospect
   record, and a test that the adapter refuses an address suppressed under different casing or
   surrounding whitespace.
4. **The unsubscribe endpoint is reachable with no session and no cookie**, records the suppression
   synchronously before it returns a success page, and never expires.
5. **The suppression store is append-only in the schema**, not by convention, with the same posture as
   `consent_grants` under INV-1.

**Status of enforcement, 2026-09-24 (sprint l, reviewed against 6b4ce80..d6f4028 and 9ee9f57): items 1 to 4 exist with proof in both backends; item 5 is live in the schema and is not yet the read path.**
1. Exists, unchanged by the store swap. `createOutboundEmailProvider` is the one send path and the gate is a required constructor argument. `suppressionGate()` reads through `isSuppressed` on every call with no cache; in postgres mode a backfill guard refusal or a database error is a throw, and a throw is a refused send.
2. Exists, unchanged. `src/lib/providers/outbound/` is outside the swap.
3. Exists in every backing. `inv25-proof.suite.ts` runs from `inv25-proof.test.ts` (files, and the fake under `DATA_BACKEND=postgres`) and from `inv25-proof.pg.test.ts` (scratch Postgres with 0001 to 0007 through PostgREST and the real adapter, prospect deletion as a real `delete from tenants`).
4. Exists. `/api/unsubscribe` is outside the middleware matcher, reads and sets no cookie, and the token carries no timestamp. Under the 2026-09-24 ruling below, the append never waits on a successful read; a failed append returns 500 "Nothing was recorded".
5. Schema live, read path pending. 0006 was applied to the live project after the sprint-j review. In postgres mode `isSuppressed` throws `SuppressionBackfillRequiredError` until every event file id on its host is a table row, compared by id through `missingIds`, so an empty table, a partial backfill and a torn or foreign file all refuse. The db interface for this table offers insert, exists-by-address, count and missingIds, and no list, update or delete; the store's one mutator is `appendSuppression`, pinned by `store.test.ts`; `readSuppressionEvents` throws in postgres mode. The backfill inserts by id with ignore-duplicates only and prints counts only. This item reads "applied" when the journal records: 0006's triggers and revokes confirmed live, `scripts/backfill-suppression.ts --verify` exiting 0 in-process against live on every host holding a suppression tree, the flip, and a live unsubscribe round trip landing one row.

**Ruling 2026-09-23d, 16 CFR 316.5, the GET page with one POST button: permitted.** The rule bars requiring any step "except sending a reply electronic mail message or visiting a single Internet Web page", and the same sentence lets the sender ask for "the recipient's electronic mail address and opt-out preferences", which can only be given by acting on that page; a button that asks for nothing is less than the rule allows. The Statement of Basis and Purpose, 73 FR 29654, 29675-76 (May 21, 2008), read 2026-09-23 at govinfo, refused requiring recipients "to interface with more than one Internet Web page to opt out", extra personal information, passwords, and "sales pitches before the opt-out request is completed". The success page is the result of a request already submitted, not a page the recipient must visit to submit it. The button is this invariant's "one confirmation"; the banned second confirmation page is an "are you sure" after it, and there is none. RFC 8058 one-click is honoured with no page. The reason for the button is sound: a GET that records would unsubscribe every recipient behind a link-scanning gateway. Binding from now on: nothing is added to the GET page (no reason field, preference menu, retention offer, login or script dependency), and the POST response requires nothing further.

**Ruling 2026-09-24, the unsubscribe route's order: the write never waits on a read.** Item 4 requires the endpoint to record the suppression before it returns a success page, and the target is immediate, on receipt. A token-verified POST is a received opt-out request under 7704(a)(4)(A) whether or not our read path is healthy. A read that throws, including the backfill guard's deliberate refusal at cutover, must not stop the write: on RFC 8058 one-click there is no page, the mail client receives the 500, and the recipient believes the request succeeded. Binding: the read may only skip a duplicate append; a read that throws falls through to the append and is logged by error code, never by address; the success page depends on the append alone; an append that throws returns the 500 that says nothing was recorded. A host holding no event files cannot detect an unbackfilled or wrong table, so before the first real send postgres-mode `isSuppressed` also refuses while `count()` is below a configured floor set to the count verified at cutover; the table is append only, so the floor never goes stale. A real opted-out address is never moved by hand through a model session or MCP SQL; real addresses move only through `scripts/backfill-suppression.ts`, which prints counts.

**Ruling 2026-09-27, the from-name after the rename: CustomerReady in, Northlight out.** 15 U.S.C.
7704(a)(1)(B), read 2026-09-27 at law.cornell.edu: "a 'from' line (the line identifying or
purporting to identify a person initiating the message) that accurately identifies any person who
initiated the message shall not be considered materially false or materially misleading". That safe
harbor is where every from-name we send must sit. From 2026-09-26 the business a recipient meets is
CustomerReady: the preview he is sent to, the landing page, the unsubscribe page and the product
domain all carry that name, and The North is the company behind it. A from-name naming either
identifies the initiator and is inside the safe harbor. A from-name naming Northlight alone is not:
it is a name the business no longer trades under, it matches nothing the recipient sees when he
clicks through, and a recipient who searches it to learn who wrote to him will not find us. Whether
that is "materially" misleading turns on 7704(a)(6), the recipient's and investigators' ability "to
identify, locate, or respond to a person who initiated the electronic mail message", and this office
does not send mail that depends on winning that argument. No transition allowance is needed: no
outbound message has ever been sent under any name (the only transport in
`src/lib/providers/outbound/` is the fake), so no recipient knows us as Northlight.

Binding, for `src/lib/providers/outbound/compose.ts`: the from-name check is exactly
`/\b(customerready|the north)\b/i`; its refusal message names "The North or CustomerReady"; the
sender fixtures use CustomerReady; and a test proves "Northlight" and "Brendan at Northlight" are
refused while "CustomerReady", "Brendan at CustomerReady" and "Brendan at The North" pass. The
spaced "Customer Ready" is not accepted: the brand is one word, and the spaced form is ordinary
English that could sit in anyone's from-name. The pattern is a floor, not the whole duty: a
from-name that names us and also names someone else, such as "Google team at CustomerReady", passes
it and still breaks the no-invented-sender rule above, which stays a copy review item on every
template. The from-domain rule is unchanged: a registered outbound domain only, and no domain
carrying the retired name is registered for outbound.

**What still blocks backlog 11**, none of it in this sprint's code: Brendan's postal address, outbound domains and provider; growth-approved copy; a live transport that refuses `own_site_crawl` and `operator_verified` until the provider's acceptable use policy is recorded here as permitting that source (a crawled address is also within 15 U.S.C. 7704(b)(1)(A)(i), address harvesting by automated means, if the site carried a no-transfer notice); a from-domain allowlist of registered outbound domains refusing the transactional domain; a reply opt-out path and a read reply-to mailbox, since the template and the invalid-link page both point recipients to reply; hard bounce and complaint webhooks appending suppression; the store-swap cutover complete per docs/11 under the sprint-l conditions, item 5 recorded as applied; the suppression count floor; the reverse-export script ADR-0017 owes before the first real send. Same posture as INV-20, INV-21 and INV-24.

**Brendan-side prerequisites, none of which an agent can supply:** the physical postal address, the
separate outbound sending domains already on the critical path in `.claude/hive/STATE.md`, and an
outbound provider whose acceptable use policy permits cold outreach.

**What this invariant does not cover.** State law. CAN-SPAM is the federal floor for commercial email,
and whether any Michigan provision adds to it is the open backlog item on Michigan telemarketing,
which is not settled here and must be before any discovery call is dialed. Recipients outside the
United States are also out of scope: a send list carrying a Canadian or EU address raises CASL and
GDPR questions this document has never examined. v1 mails Michigan businesses only.

**Ruling 2026-09-29 (sprint kk), the preview link a visitor asks for on our own form (F1).** Sources
read today at law.cornell.edu:
- 15 U.S.C. 7702(1), affirmative consent: "the recipient expressly consented to receive the message,
  either in response to a clear and conspicuous request for such consent or at the recipient's own
  initiative".
- 7702(2), the definition of a commercial message, which "does not include a transactional or
  relationship message".
- 7702(17).
- 7704(a)(5)(B): "Subparagraph (A)(i) does not apply to the transmission of a commercial electronic
  mail message if the recipient has given prior affirmative consent to receipt of the message."

7702 was read through a fetch tool that summarized (17)(A)(i). Its full words, "facilitate, complete,
or confirm a commercial transaction that the recipient has previously agreed to enter into with the
sender", are this office's recollection and should be re-read against the page before wiring.

**The ruling, in two halves.**
- **It is not cold, so INV-8 does not keep it off the transactional stack.** A person who types their
  own address into our form and asks for a link has given affirmative consent at their own initiative.
  INV-8 separates cold mail from transactional mail because unsolicited mail draws complaints, and one
  message someone asked for is not that. The sprint-g standing ruling ("any mail to an unsigned
  prospect is cold; the seam is the subscription record") stays true for every address we found
  ourselves. This is its one exception, and only for the one message below.
- **It is still commercial, so INV-25 applies.** Asking for a free preview is not agreeing to a
  commercial transaction. The message delivers a sample of a paid product, so 7702(17) does not
  exempt it, and no message is classified transactional to shed a duty. Prior affirmative consent
  removes the advertisement label, 7704(a)(5)(B), and nothing else.

**The conditions, each by test in the commit that wires it (R1 to R8).**
- **R1, the request is clear and conspicuous.** Beside the submit button, before submission: what will
  be sent, how many times, and a link to the privacy page. A form without that line has asked for
  nothing and gets no send.
- **R2, one message, one template.** A new name in the closed union, reviewed here with its words
  pinned before its flag flips. It goes to the address typed on that submission and nowhere else, once
  per submission. There is no follow-up, reminder, "expires soon" note, re-send or second link. Any of
  those is commercial mail to an unsigned prospect and waits on backlog 11's outbound stack. A
  requester who claims and signs in becomes an account holder, and transactional mail then applies in
  the ordinary way.
- **R3, the INV-25 duties that survive consent.**
  - A physical postal address and a working opt-out, assembled structurally, so the template cannot be
    built without them.
  - The suppression check runs inside the send path before the provider is called, with the same
    tests as INV-25 item 3.
  - An opt-out from this message enters the one suppression list.
  - The from-name passes the 2026-09-27 check, and Reply-To is a watched inbox.
- **R4, the message says why it came.** "You asked for this on customerready.app on {date}. If you
  didn't, ignore this email. We won't write again." A typed address can be someone else's. The
  per-address throttle already on `/api/interest` stays.
- **R5, the requester must speak for the business.** A preview link is a claim credential (INV-10, the
  link contract), and a form lets anyone type any business. The send goes only when one of these
  holds; otherwise no link is sent:
  - the address's registered domain matches the business's own website domain found by the crawl, or
  - the address appears on the business's own website, or
  - an operator records, as an ops-audited act, that the address is the business's.

  When none holds, the one message carries no link. It says we could not confirm the address is the
  business's, and that a reply from the business's own address will get the link.
- **R6, the preview behind the link is lawful on its own.** It is seeded under INV-21 and INV-22,
  passes the QA gate, and is served under INV-10's token, noindex and 90-day purge. That the business
  asked does not relax any of those.
- **R7, a live sender.** The branded-domain transactional sender delivers for real (the INV-8
  amendment of 2026-09-27). An outbox file is not a send.
- **R8, no hand sends.** Brendan does not mail requested links by hand from any mailbox, personal or
  branded. A hand send skips the suppression check that INV-25 item 1 says an operator's own look
  cannot replace, and a personal gmail.com address fails INV-8's from-address condition besides.

**The form's words, ruled.** Until R1 to R8 hold, the form promises no email with a link. The
following interim pair is approved and replaces "We'll build your site and send you the link" and
"We'll send the link when your site is built" in the next platform commit to
`src/app/control/page.tsx`:
- Before submit: "Leave your business and your email. We're not building sites from this form yet.
  When we are, we'll email you once." Then the privacy link (R1's link, owed now, because the form
  already takes an address).
- After submit: "Thanks, we saved your request. Nothing is on its way yet. When we can build your site,
  we'll email you once."

Neither line says "link". Under R5 the one message may carry none.

"Once" binds R2 from today. Once R1 to R8 hold, growth drafts the live pair and this office reviews it
with the template. Neither may state a time unless Brendan commits to it in writing and it is measured.

## INV-26: The ownership claim is true at the registrar, or it is not made

**Sources:** ADR-0013 decision 5, which asks this office to register the clause at the next free
number; FTC Act section 5, 15 U.S.C. 45(a), unfair or deceptive acts or practices; ICANN Transfer
Policy, under which a change of registrant can attach a sixty day transfer lock;
support.google.com/business/answer/7353941 for the profile half, which is INV-5. Registered
2026-09-22 out of the sprint-h review of `docs/copy-funnel-spec.md`.

**Why this is an invariant and not a copy preference.** Ownership is the whole wedge, and it is the
one claim in the funnel a buyer can check himself in two minutes at a registrar. A claim that fails
that check is not a weak line, it is a deceptive representation on a money-bearing surface, made to
the exact audience best placed to catch it. The failure mode is cheap to reach: a sentence that says
"the domain is yours" survives an edit that removes the mechanism making it true.

**Implementation:**

- **No customer-facing surface states or implies that the customer owns, holds, or is the registrant
  of a domain unless the registrant of record on that domain is the customer.**
- **Amendment 2026-09-23, the open-question gate closes and takes its permanent form.** Open question
  2 in `.claude/hive/STATE.md` closed on 2026-09-23 with Brendan's written answer, the customer is the
  registrant, and ADR-0013 moved to accepted. The temporary rule this bullet carried, that the word
  "domain" may not appear in an ownership sentence on any shipped surface, is retired, and the word is
  correctly restored in `EXPORT_SITE`, `CANCELED_KEEPS` and `docs/copy-funnel-spec.md`. What replaces
  it is not weaker, it is conditional. **The domain ownership claim is permitted for exactly as long
  as ADR-0013 decisions 1, 2 and 5 hold in the implementation.** Decision 1, the registrant of record
  is the customer on every domain, with no convenience exception. Decision 2, registrant is set at
  registration and never changed later, so no change-of-registrant event and no sixty day Transfer
  Policy lock ever enters the domain's life with us. Decision 5, registered below as INV-27,
  transfer-out is never gated on payment status, a chargeback, a reason for leaving, or a call. Those
  three are the mechanism, and the claim is a description of the mechanism rather than a promise about
  it. **If any one of them is withdrawn, weakened, or made conditional, every sentence resting on it is
  withdrawn in the same commit**, not in a follow-up ticket and not after a discussion. Growth cannot
  keep the claim and lose the mechanism, and that coupling is the whole content of ADR-0013. The
  operational consequence for reviewers: a pull request touching registrant assignment, the unlock
  path, or the auth code path is a customer-facing copy change whether or not it edits a string.
- **A domain the customer already owns is theirs by fact, not by our promise.** A surface may say we
  ask for a DNS record and never for the name. ADR-0013 decision 4 is what makes that true: a domain
  the customer already holds is never transferred in, so the bring-your-own path never touches the
  registrar account at all.
- **No time window is ever attached to the site, the content or the domain export** until the export
  flow ships and someone measures it. The seven business day number is Google's rule for profile
  control only. The profile sentence and the site sentence render as two sentences, profile first,
  never merged, never joined by "and," never summarized as everything in seven days. The profile
  sentence never runs alone. This is the sprint-g standing ruling, moved here from
  `.claude/hive/STATE.md` so it outlives the sprint that made it.
- **Transfer-out is never gated on payment status.** Moved to its own invariant on 2026-09-23.
  ADR-0013 decision 5 asked for it at the next free number, and now that the ADR is accepted the
  clause has code it will gate rather than copy it will check. It is **INV-27**, and this bullet is a
  pointer, not a second copy. INV-26 governs what a surface may claim; INV-27 governs the mechanism
  that makes the claim true. A reviewer reaching this line for a transfer-out question reads INV-27.
- **Export is the customer acting, so it does not touch `action_log`.** No "domain export" consent
  class is added and INV-1 is not widened to fit it. This is the same boundary INV-21 draws for
  confirmation: `action_log` records what we do on a customer's behalf. ADR-0013 decision 6.

**Enforcement:** the exit sentences are code constants beside `DISCLOSURE_FEE` and `DISCLOSURE_GBP`
in `src/lib/render/html.ts` and `src/app/_lib/billing/copy.ts`, with a test that no surface renders
them concatenated and that the profile sentence never renders without the site sentence. Every
sentence claiming the customer owns a domain lives behind `EXPORT_SITE` and `CANCELED_KEEPS` and is
imported, never typed, so the claim has exactly one place it can be edited and exactly one place a
reviewer has to look.

**Updated 2026-09-23, what the constant gate now means.** Before Brendan answered, the gate was that
the constant did not exist. That form is spent. The gate now is the conditional in the amendment
above: `EXPORT_SITE` carries the domain word only while ADR-0013 decisions 1, 2 and 5 hold, and the
enforcement that is still missing is a check that no ownership claim reaches a surface outside these
constants. Until that scan exists this invariant is enforced by review.

**Status of enforcement, 2026-09-22: the six shipped violations are fixed; automated enforcement
does not exist yet.** The merged export claim and the unqualified domain claims in
`src/lib/render/html.ts`, `src/app/_lib/accounts/copy.ts` and `src/app/control/page.tsx` were
replaced the same day by the queen, in-close of sprint 2026-09-22-h: `EXPORT_PROFILE` and
`EXPORT_SITE` are now single-sourced constants in `src/lib/render/html.ts` beside
`DISCLOSURE_GBP`, imported everywhere they render, with the domain word absent while ADR-0013 is
open. What still does not exist is a check that would catch a regression (a scan for a number
attached to the site-export sentence, or for an ownership claim outside the constants). Until one
does, this invariant is enforced by review. Same posture as INV-20, INV-21, INV-24 and INV-25:
registering an invariant whose enforcement is unwritten is how an invariant becomes a comment.


**Ruling 2026-09-23, the registrar revenue share. Disclosure is owed, and disclosure is not the hard
part.**

**Sources, read 2026-09-23 from eCFR, 16 CFR Part 255, source note 88 FR 48102, July 26, 2023:**
255.0(b), an endorsement is "any advertising, marketing, or promotional message for a product that
consumers are likely to believe reflects the opinions, beliefs, findings, or experiences of a party
other than the sponsoring advertiser"; 255.0(d), "the term 'product' includes any product, service,
brand, company, or industry"; 255.0(f), the clear and conspicuous definition; 255.4(b)(3), the
paid-ranking example; 255.5(a), material connections; 255.5(b)(11), the affiliate link example.
FTC Act section 5, 15 U.S.C. 45(a). The Guides are administrative interpretations rather than a
rule, and 255.0(a) says so in terms, but they interpret section 5 and section 5 is the enforceable
thing.

Brendan's instruction, in writing 2026-09-23 and recorded in `.claude/hive/STATE.md`: "seek a
registrar that offers a kickback (revenue share)." Three duties follow, in severity order. The first
constrains the instruction as written, which is why this ruling is not a one-line "add a disclosure
sentence."

**1. The revenue share may not be the reason for the choice, and disclosure does not cure it if it
is.** 255.4(b)(3)(i), verbatim, on a site that ranks third-party products and takes money for
position: "Regardless of whether the website makes express claims of objectivity or independence,
such paid-for rankings are deceptive and the website operator is liable for the deception... **A
disclosure that the website operator receives payments from headphone manufacturers would be
inadequate because the payments actually determine the headphones' relative rankings.**" The
following sentence draws the line we have to land on the right side of: "If, however, the review
website does not take payments for higher rankings, but receives payments from some of the headphone
manufacturers, such as for affiliate link referrals, it should clearly and conspicuously disclose
that it receives such payments."

That is our case with the nouns changed. A defaulted registrar in a buy-or-bring flow is a ranking of
one. "Seek a registrar that offers a kickback" describes selection by payment, which is the branch
where the Commission holds disclosure inadequate, and no amount of well-drafted disclosure copy moves
it to the other branch. **The ordering is therefore fixed: merit first, revenue share as a tiebreak
among candidates already acceptable on the merits, never as a criterion.**

Binding on `docs/research/registrar-options.md` and on whichever provider it selects:

- The evaluation criteria are fixed and written down before revenue share is scored, and revenue
  share is not one of them. They are the criteria that serve the customer and INV-27: customer as
  registrant of record with no reseller-of-record intermediary; the registrant can obtain the auth
  code and the unlock from the registrar directly, without our cooperation; no change-of-registrant
  event in the ordinary flow, per ADR-0013 decision 2; API coverage for registration, unlock and
  nameservers; renewal price at or below the market rate; WHOIS privacy included; published
  transfer-out terms adding no friction beyond ICANN's.
- Revenue share breaks a tie between candidates that already pass. It may never lift a candidate above
  one that beats it on the criteria above. **If the only registrar offering a share loses on the
  merits, we take the winner and there is no share.** That outcome is acceptable and the research doc
  must say it is acceptable, or the doc is a rationalisation with citations attached.
- The ranking, the scores, and the point at which revenue share entered the analysis are recorded in
  the research doc with dates. That record is the only artifact that answers "were you paid to pick
  this," and an undocumented selection is indistinguishable from a paid one after the fact.

**2. Where the customer chooses or pays, disclose, adjacent and unavoidable. There are two branches
and which one we are in is a design decision, not a legal one.**

- **Procurement branch.** We register on the customer's behalf at a registrar of our choosing, we pay
  the registrar, and the cost sits inside the tier price per ADR-0013's consequences rather than as a
  pass-through. The customer makes no registrar choice and pays no registrar. There is no consumer
  purchase for a commission to attach to and no recommendation for the customer to weigh, so 255.5
  does not attach to the supplier choice itself. Duty 1 still applies in full, because it is a section
  5 question about our selection rather than an endorsement question, and so does duty 3.
- **Endorsement branch.** Any surface that names, recommends, defaults, links or offers a choice of
  registrar to the customer, and any structure in which the customer pays the registrar or the domain
  cost is itemised to them. It includes the bring-your-own path the moment that path suggests where to
  buy. Here Northlight is an endorser of the registrar under 255.0(b) read with 255.0(d), the payment
  is a material connection under 255.5(a), and disclosure is owed.
- **Which branch the shipped flow lands in is undecided today**, because buy-or-bring is unbuilt. The
  platform-engineer and the designer decide it by what they render. Note the asymmetry: naming the
  registrar on the domain step puts us in the endorsement branch even under a procurement structure,
  because the customer reads a named supplier as a recommendation. Not naming it is the cheaper
  compliant answer and is available.

**What the disclosure must say, in the endorsement branch.** 255.5(a): "A disclosure of a material
connection does not require the complete details of the connection, but it must clearly communicate
the nature of the connection sufficiently for consumers to evaluate its significance." The percentage
is not required. The fact that money moves is. A sentence shaped like "We earn a commission when you
register through [registrar]" satisfies it. "We work with selected partners" does not, because it
communicates a relationship and conceals the payment, which is the exact gap 255.5(a) closes.

**Where it must sit.** 255.0(f): a disclosure is "difficult to miss (i.e., easily noticeable) and
easily understandable by ordinary consumers", a visual disclosure "should stand out from any
accompanying text or other visual elements so that it is easily noticed, read, and understood", and
"in any communication using an interactive electronic medium, such as social media or the internet,
the disclosure should be unavoidable." Applied, and these are merge-blocking specifics rather than
guidance: the disclosure renders on the same screen and in the same visual region as the registrar
name and the control that acts on it, in body text at body contrast. **Not** in the terms of service,
**not** on a linked page, **not** behind a tooltip or a disclosure triangle, **not** in a footer,
**not** only on the receipt, **not** in smaller or lighter type than the line it qualifies. A
hyperlinked disclosure is avoidable by construction. It additionally renders on the receipt or invoice
if a domain line appears there, because that surface is read again later, but the receipt never
substitutes for the point of choice.

**3. The revenue share is never funded by the customer.** If the share is paid out of a renewal price
above the market rate, the customer funds our commission through a higher bill. That is a section 5
materiality problem on a money-bearing surface and it contradicts the no-invoice-surprise position the
entire funnel is built on. **Refuse that structure outright, whatever it pays.** The test is arithmetic
and is run before signing: the customer's total cost over three years at the candidate registrar is at
or below the total at the best non-paying candidate. If it is higher, the answer is no. The comparison
goes in the research doc.

**Interaction with INV-27, and this is the clause a future agent will slide past.** A revenue share
creates a standing financial interest in the domain staying where it is. Disqualifying contract shapes,
named because the first and fourth are ordinary reseller terms rather than exotic ones:

1. Any commission clawback, penalty, or reduced rate triggered by a transfer out, a cancellation, or a
   customer leaving.
2. Any share payable only while the name sits in our reseller or partner account, or that stops when
   the registrant takes direct control.
3. Any reseller-of-record structure in which our account, rather than the customer's registrant record,
   is what the registrar recognises for control purposes.
4. Any term requiring our action, approval, or silence for the registrant to obtain an auth code or an
   unlock.

**A candidate registrar's contract is read for all four before selection, and any one of them
disqualifies it regardless of the rate.** A revenue share that pays us to keep a customer is the Hibu
mechanic wearing our copy, and the ownership wedge is the one claim in this product a buyer checks
himself in two minutes.

**Also barred, as wording.** No customer-facing surface calls the registrar our "partner", "trusted
partner" or "recommended partner" in a way implying we evaluated it on the customer's behalf beyond
what the research doc records, and none implies the registrar endorses us. 255.4(a) governs what an
organisation's endorsement must rest on and we would have no expert evaluation to point at.

**Enforcement: none yet, and nothing to enforce until a registrar is selected and the flow is built.**
When it is: the disclosure sentence is a code constant beside `DISCLOSURE_FEE` and `DISCLOSURE_GBP`,
imported by every surface that names a registrar, with a test that no registrar name renders on a
customer-facing surface without it. That is the `EXPORT_PROFILE` and `EXPORT_SITE` pattern from INV-26,
chosen for the same reason: a copy edit must not be able to drop a legal element. **No registrar is
signed and no domain flow merges until duty 1's written ranking exists and duty 3's arithmetic has been
run.**

**Ruling 2026-09-27, the export sentence on a tenant's own surfaces, and `CANCELED_KEEPS`.** Growth
asked (`docs/copy/transactional-notices.md`, open item 5) what `EXPORT_SITE` says to a tenant on a
customerready.app subdomain only. The first rule of this invariant answers it: no customer-facing
surface states that the customer owns a domain unless the registrant of record is the customer. A
subdomain of customerready.app is ours. A tenant with no domain of his own who is told "the domain
... are yours" on his own account page or in his cancel email is told something false about his own
account, on a money surface.

Two kinds of surface, two rules.

- **Offer surfaces** describe the deal to a prospect or buyer before purchase: the preview owner
  block, the claim page, the landing FAQ. `EXPORT_SITE` stays verbatim there. The domain clause
  describes ADR-0013's mechanism, the conditional amendment above governs it, and it is withdrawn
  with the mechanism.
- **Tenant surfaces** describe one customer's current state: the account page, the receipt, both
  cancel notices, and any later lifecycle notice. The domain word appears there only when this
  tenant has a domain registered through us with the customer as registrant of record, read from the
  domain record. Every other tenant gets a new constant, single-sourced beside `EXPORT_SITE` in
  `src/lib/render/html.ts`. That includes a tenant who brought his own domain: we do not verify who
  its registrant is, and it may be his old web person, the ownership failure this product sells
  against.

  `EXPORT_SITE_NO_DOMAIN`: "The site and the writing are yours. Ask and we export them to you."

  It is `EXPORT_SITE` with the domain clause removed and nothing else changed: the same ownership
  scope (S7: never "content", never "the photos"), the same "Ask" flagged under INV-27, no time
  window. It is the site sentence of the pair, so the two-sentence rule and the no-concatenation
  test cover it, and like `EXPORT_SITE` it may run alone. Today no tenant has a registered domain,
  so every tenant surface renders it.

- **`EXPORT_PROFILE` on a tenant surface renders only when the tenant has a Google Business Profile we
  hold manager access to.** "Exclusive control ... comes back to you" presumes we held it; told to a
  tenant whose profile we never touched, it says we did. Offer surfaces keep it, where it describes
  the deal. Where it does not render, the site sentence runs alone, which this invariant permits.
- **`CANCELED_KEEPS` is withdrawn.** "You keep the domain, the Google Business Profile, and everything
  on the site as it stands today." fails three ways for a canceled tenant today. The domain clause is
  false for every tenant, since none has one. The profile clause presumes a profile we held. And the
  INV-29 S7 note let "everything on the site" stand on two conditions, that the export ships the
  stock files and that the customer may take the licence directly, and the first is not true while
  export is "ask" with no flow and no credits file (INV-29 P2 binds from the day the flow ships). That
  note said the line goes in the same commit if either stops being true; for a tenant today it never
  was. No sentence replaces its sweep. The canceled account state renders the state line (INV-28
  ruling 2026-09-27), the site line (the three `site_line` branches of the cancel notices, keyed the
  same way), `EXPORT_PROFILE` where the rule above allows it, then `EXPORT_SITE` or
  `EXPORT_SITE_NO_DOMAIN`. From this ruling the domain ownership claim lives behind `EXPORT_SITE` and
  the receipt's `domain_line.registered` only, and the enforcement paragraph above reads that way.

**Required before `BILLING_LIVE_ENABLED` is first set (INV-28 L10), each by test:**
`EXPORT_SITE_NO_DOMAIN` exists and is imported, never typed; every tenant surface chooses between the
two site sentences from the domain record; a tenant with no registered domain sees no domain word on
any tenant surface; `EXPORT_PROFILE` renders on a tenant surface only with a manager link;
`CANCELED_KEEPS` is gone from the code.

**Amendment 2026-09-27, sprint gg: offer surfaces switch too, until the domain is in the purchase.**
The offer-surface rule above keeps `EXPORT_SITE` on offer surfaces. Once the tier ladder says the
domain is "Coming, not included yet", as the approved ladder line does, a domain claim in the present
tense on the same page contradicts it. Offer surfaces therefore render `EXPORT_SITE_NO_DOMAIN` until a
buyer's purchase includes the domain flow, and every present-tense domain claim on a priced surface
becomes the conditional "If we register a domain for you, it goes in your name, not ours." That
sentence is coupled to ADR-0013 decisions 1, 2 and 5 like `EXPORT_SITE`. Detail, approved text and
the L10 items: INV-28, ruling 2026-09-27 (sprint gg), items 5, 7 and 8.

## INV-27: Transfer-out and export are unconditional, and only legal compulsion gates them

**Sources:** ADR-0013 decision 5, accepted 2026-09-23, which asked this office to register the clause
at the next free number. ICANN Transfer Policy, Section I.A.3.7, the reasons a Registrar of Record may
deny a transfer, Section I.A.3.9, the reasons it may not, and the AuthInfo code delivery requirement,
icann.org/en/contracted-parties/accredited-registrars/resources/domain-name-transfers/policy, read
2026-09-23. FTC Act section 5, 15 U.S.C. 45(a) and the unfairness standard at 45(n). Internal: INV-26,
which is the claim this invariant makes true, and INV-5, which is the same shape for the Google
Business Profile.

**The rule. Transfer-out and export are never gated on payment status, a chargeback, the reason for
leaving, or a conversation with anyone.** Not on an unpaid invoice, not on a disputed one, not on a
cancellation in progress, not on a retention offer having been declined first. The only permitted gate
is legal compulsion: a court order, a UDRP or URS proceeding, or a documented law-enforcement demand.
Nothing else qualifies, and "our terms say so" is not legal compulsion.

**This is deliberately stricter than ICANN permits, and that gap is the whole invariant.** Transfer
Policy I.A.3.7 lets a Registrar of Record deny a transfer for, among other listed reasons, "No payment
for previous registration period", and I.A.3.9 bars denial only for "Nonpayment for a pending or future
registration period". So a registrar may lawfully hold a name over an unpaid past period. **We never
use that power, at any registrar, for any customer.** An invariant that restated ICANN's floor would
permit exactly the thing INV-26's ownership claim tells a buyer cannot happen to him, and a buyer who
reads "the domain is yours" and then cannot move it over a disputed invoice has been deceived within
15 U.S.C. 45(a). The policy floor bounds what a registrar may do to us. It is not a menu we draw from.

**Evidence note on the ICANN citation, labelled rather than assumed.** The two quoted denial
phrases were read from ICANN's published Transfer Policy on 2026-09-23 and are reliable. The section
lettering is less so: the policy was revised in February 2024 with a compliance deadline of August
2025, a further Transfer Policy Review reported to the GNSO Council in February 2025, and the
retrieved text numbered the AuthInfo delivery requirement inconsistently across two reads.
**Confirm the section lettering against the then-current Transfer Policy before citing it to a
customer, a registrar, or counsel**, the same discipline INV-11 applies to the MRPC subsections.
Nothing in this invariant turns on the lettering: it turns on the fact that ICANN permits a
nonpayment denial and we refuse it.

**Registrar-agnostic by construction.** This binds whichever provider `docs/research/registrar-options.md`
selects, and it binds the DNS provider, the site export and the account area equally. Read every
occurrence of "auth code" below as the control artifact the selected registrar actually uses, whether
that is an AuthInfo code, an EPP auth code, a Transfer Authorization Code, or a successor. A registrar
whose own terms make any clause below unimplementable is disqualified at selection time rather than
accommodated afterwards.

**What must exist:**

- **The unlock and the control artifact are self-serve in the account area**, reachable by an
  authenticated customer with no human in the loop, at every subscription status including `past_due`
  and `canceled`. A path that works only while the subscription is active is the same failure as no
  path at all.
- **Preferred, and a selection criterion rather than a nice-to-have: the customer obtains the artifact
  from the registrar directly.** The strongest form of this invariant is one where our cooperation is
  not on the critical path, so an outage, an insolvency, a lapsed API key or a bad actor at The North
  cannot gate a customer.
- **Nothing sits in front of the unlock.** No retention interstitial, no exit survey, no "tell us why",
  no delay timer, no "our team will be in touch". A single confirmation naming what is about to happen
  is a control; anything that collects information or buys time is a gate.
- **No fee.** Not a transfer fee, not an administrative fee, not an export fee, not a fee described as
  covering our costs. Not in the tier price and not on the final invoice.
- **No leverage in any form.** The auth code is never withheld, delayed, throttled, rate limited, or
  routed through support. Registrar lock is not left on as a passive gate: if the account area cannot
  clear it, it was not implemented.
- **Site and content export sits on the same footing.** The domain is the part a buyer checks, but the
  same rule governs the generated site, its pages, owner-supplied images and confirmed `business_facts`.
  Export is available at any subscription status, is never conditioned on payment, and is a real export
  rather than a licence to their own copy, which is the Hibu term the wedge attacks.
- **Google Business Profile control follows INV-5 and its seven business day rule, and the two never
  merge.** INV-26's two-sentence rule governs how they are said; this invariant governs the mechanism
  for both. Neither mechanism may gate the other: a customer may take the profile back without exporting
  the site, and the reverse.
- **No time window is attached to the site, the content or the domain export** until the flow ships and
  someone measures it. INV-26 says this about the claim. It is repeated here because the implementer of
  the mechanism is the person who will be tempted to put a number in a template.

**What this forbids, named so it cannot be slid back in:** registrant set to The North for any reason;
an auth code held pending payment; release "after the final invoice clears"; a chargeback flagging the
account into a state that blocks unlock; a fraud hold whose criteria include non-payment; an export path
that requires a human to answer; a retention offer rendered between the customer and the unlock control;
a registrar contract term that would require any of these.

**Interaction with the registrar revenue share, per the ruling under INV-26.** A revenue share is a
standing financial interest in the customer not leaving, and that interest may not reach this mechanism.
The four disqualifying contract shapes are listed in that ruling and are checked at selection, not after
signing. Additionally: **no metric, target, alert, or operator dashboard treats a transfer-out as a loss
event to be intervened on.** An operator who sees "domain transfer initiated" and reaches for the phone
is the retention interstitial reimplemented in a human. ADR-0013 clause 7's renewal at our cost inside a
thirty day expiry window is a protection for the departing customer and is never a reason to retain
control or to contact them for any purpose beyond the expiry notice itself.

**Export is the customer acting, so it does not touch `action_log`.** ADR-0013 decision 6, and the same
boundary INV-21 draws for confirmation. A self-serve unlock is recorded in the ordinary audit log. No
"domain export" consent class is added and INV-1 is not widened to fit one: `action_log` records what we
do on a customer's behalf, and this is the customer acting on their own.

**Enforcement: none yet, same posture as INV-20, INV-21, INV-24, INV-25 and INV-26.** No registrar is
selected, no domain is registered, no unlock path exists, and nothing in the codebase today can violate
this. What must exist before the first domain is registered for a customer:

1. The unlock and auth code path reachable in the account area, proven by test at `past_due` and
   `canceled` as well as `active`. The named case, because it is the one that will actually happen: a
   customer with an unpaid invoice and an open chargeback completes an unlock with no human touching it.
2. No subscription status, feature flag, or account state is an input to the unlock path. Enforced by the
   path not reading the subscription record at all, rather than by reading it and ignoring it.
3. The selected registrar's contract checked against the four disqualifying shapes in the INV-26 ruling,
   recorded with the date read.
4. A test that no retention, survey, or offer component renders on or before the unlock screen.

**One shipped sentence to revisit when the flow is built, flagged and not blocked.** `EXPORT_SITE` in
`src/lib/render/html.ts` today reads "Ask and we export them to you." That is honest about the manual
present and it breaks nothing while no export flow exists, but "ask" describes a human answering a
request, which is the shape item 1 above forbids. When the export path ships, the sentence changes with
it, in the same commit, to describe the self-serve mechanism that will then exist. A surface that
promises a request-and-response while the code offers self-serve is harmless; the reverse is the
violation, and leaving the word in place is how a copy constant quietly becomes the spec.

**No domain registration code merges until 1 through 4 exist.** Registering an invariant whose
enforcement is unwritten is how an invariant becomes a comment.

## INV-28: The operator credential never rides in a URL, and the back house writes nothing but its own session

**Sources:** This office's ruling of 2026-09-22 (journal, sprint-h review), which accepted the
raw-token cookie only while `/ops` stayed read only and committed to register this invariant the day a
POST, form action or control landed there. Brendan in writing, 2026-09-24: the back house sits behind a
login (STATE.md, sprint 2026-09-24-n). ADR-0018, accepted 2026-09-24, and ADR-0008 for the 404 refusal
posture. RFC 9110, HTTP Semantics, section 17.9, Disclosure of Sensitive Information in URIs,
rfc-editor.org/rfc/rfc9110, read 2026-09-24: "URIs are intended to be shared, not secured, even when
they identify secure resources... Many servers, proxies, and user agents log or display the target URI
in places where it might be visible to third parties. It is therefore unwise to include information
within a URI that is sensitive, personally identifiable, or a risk to disclose." NIST SP 800-63B-4,
pages.nist.gov/800-63-4/sp800-63b.html, read 2026-09-24, under "Password Verifiers": "Verifiers SHALL
store passwords in a form that is resistant to offline attacks. Passwords SHALL be salted and hashed
using a suitable password hashing scheme," and under "Rate Limiting (Throttling)": "the verifier SHALL
limit consecutive failed authentication attempts using a specific authenticator on a single subscriber
account to no more than 100 by disabling that authenticator." **Label:** NIST binds federal agencies,
not us. This office adopts those two sentences as the bar because they are what a reviewer holds an
operator console to after an incident, and no lower bar has a source. We adopt the bound of 100, not
the mechanism: disabling the one operator credential would hand any stranger a lockout of the back
house, so a throttle that holds failures under the bound satisfies this invariant.

**Why this office owns a login screen.** The back house is not customer facing, but it displays
credentials that act on customers: `/ops/outbox` lists `magic_link` bodies, and a magic link signs a
customer in and can cancel their plan. Whoever holds the operator credential holds every customer's
account. That is the customer harm, and it is why the gate is held to an invariant and not to taste.

**The rule, five clauses.**

1. **The operator credential is never read from a URL, on any surface.** Not a query parameter, not a
   path segment, not a fragment handed to script, not a redirect target. It enters only as the
   urlencoded body of a POST to `/ops/enter`. A request that carries it in a URL is answered exactly
   as if it did not, and the retired `?t=` entry grants nothing. This binds documents and tooling as
   well as routes: no instruction in the repository, CLI output included, tells an operator to put the
   credential in a URL.
2. **Sessions are signed, expiring, and revocable by rotating the credential.** The session cookie
   never contains the credential in any form; it carries an expiry and a signature and nothing else;
   it is httpOnly, Secure on https, SameSite lax, scoped to `/ops`, and lives at most 12 hours, and a
   validly signed value claiming a longer life is refused. The signing key is derived from the
   credential through a password hashing scheme with a cost factor (scrypt or stronger), never the raw
   credential, so one stolen cookie is not a fast offline guessing oracle. Changing the credential
   invalidates every outstanding session at once. Any replacement design keeps all of this, and adds
   per-session revocation rather than trading any of it away.
3. **Every ops surface other than the sign-in form fails closed to 404.** No session; a malformed,
   tampered or expired one; an unset credential or one under the 24 character floor: each gets the
   same 404 with `noindex` and `no-store`, never a 401 or 405 that confirms a console exists. The check
   runs before any store read. Route handlers under `/control/ops` do not pass through the layout, so
   each one makes the session check itself, first. The sign-in form is the only 200 without a session;
   it answers identically whether or not a credential is configured, and fails identically for every
   failure reason.
4. **Guessing is bounded.** Every secret comparison is constant time over equal-length digests. A
   failed sign-in waits a fixed delay. At most 100 passphrase comparisons happen in any rolling 24
   hours, counted once for the whole deployment, not per client, region or instance, by the
   gate-state counter that clause 5 permits and no other mechanism. The bound holds under
   concurrency: before the request body is read, each sign-in reserves one row in the counter and is
   compared only if a count taken after its own reservation is within the cap, so requests that
   arrive together, or hold their bodies open, cannot all pass a count none of them has yet added
   to. A compared attempt keeps its row whatever the outcome, a success included, and nothing resets
   the count. At the cap every sign-in is refused with the same response and delay as any failure,
   without the presented value being read or compared. If the counter cannot be read or written, the
   sign-in is refused. A per-client edge rule, such as a Vercel firewall rate-limit rule, is welcome
   as depth and never counts toward this clause. **Label:** this is this office's reading of the NIST
   bound, adopted as a rate and not as NIST's letter, which is 100 consecutive failures and then
   disabling the authenticator. Over a year the cap admits at most 36,500 comparisons, the
   operator's own sign-ins among them, and against a 24 character floor behind the scrypt key of
   clause 2 this office accepts that. It also lets a stranger hold the back house shut by spending
   100 attempts a day. That is accepted too: it fails closed, it denies only the operator console,
   and no customer is touched. The way back in is Brendan deleting the counter's rows by hand,
   recorded in the journal.
5. **Sign-in and sign-out are the only writes under `/ops`.** Sign-out clears its cookie and, for a
   write-capable session, revokes the one `ops_sessions` row its own signed cookie names (amendment
   2026-09-28), and nothing else. Sign-in writes, below the cap, one row of gate state before the comparison, described
   below, and one cookie on success, and nothing else: no other store, table or file, and no
   outbound message. No other POST, PUT, PATCH or DELETE handler, no server action, and no form
   submitting anywhere but those two paths exists under `/control/ops` or is imported into it, until
   a change adding one has been reviewed by this office and this clause amended. A write that acts on
   a tenant also needs a named actor, which a shared passphrase cannot supply (ADR-0018, revisit
   trigger), so that change is Phase 2 operator accounts, not a new POST behind this gate.

   **Gate state, the one carve-out, closed.** The table `ops_signin_failures`, created by migration
   0009, has exactly two columns: `id` (identity primary key) and `failed_at timestamptz not null
   default now()`. It has no IP address, user agent, presented value or digest of one, no `org_id`,
   tenant, account, prospect or email column, and no foreign key. Row level security is on with no
   policies, and all privileges are revoked from `public`, `anon` and `authenticated`, the 0007
   pattern; `service_role` holds `select`, `insert` and `delete` and nothing else (accepted stricter
   than first registered, see amendment 2026-09-24c). It is reached only through the db provider
   (ADR-0005), as a table interface with exactly three methods: count rows since an instant, insert
   one row carrying no values, and delete rows older than 24 hours. The only caller is the sign-in
   path, which on each POST, before reading the body, deletes expired rows and counts; refuses at the
   cap without writing; and otherwise inserts one row and counts again, comparing only if that second
   count is within the cap. The table therefore never holds more than the cap plus the requests that
   passed the first count together. Nothing reads it for display, nothing updates it, and nothing
   else writes it. This is the gate's own state, and it qualifies because it holds nothing about any
   customer, tenant or prospect and its only possible effect is a refusal. That is the test for any
   future carve-out, and it is not met by a write that changes what the operator sees or what
   happens to a customer. The carve-out is closed: a second gate-state table, a third method, a
   column beyond the two, or any privilege for `service_role` beyond those three is a clause 5
   amendment reviewed by this office.

**Rotation, once.** The `OPS_TOKEN` value in use before 2026-09-24 was built to ride in `?t=` URLs, so
by RFC 9110's reasoning it is disclosed: browser history, the dev server's request log, and any agent
session that ran a walkthrough. The raw-token `nl_ops` cookie at path `/` also lingers in any browser
that has not visited sign-in or sign-out since the change. Both stop mattering only when that value is
gone. It is replaced in every environment where it is set, and the new value has never appeared in a
URL, a journal, a transcript, a screenshot or a commit.

**Enforcement as of 2026-09-24, refreshed after e5d3bed.** Clause 1 is pinned by
`enter/route.test.ts` (the `?t=` URL grants nothing and is never echoed; a POST ignores its query
string) and by scan (e) of `src/app/_lib/ops/inv28.test.ts` (no `searchParams`, `nextUrl`,
`.search` or `.hash` read in the gate, the session modules or the sign-in path). Clause 2 by
`gate.test.ts` (tampered, malformed, expired and overlong sessions refused; rotation fails every old
session; since 26499c0 the scrypt-derived key, with a v1 cookie refused) and `enter/route.test.ts`
(the cookie is not the passphrase; attributes asserted). Clause 3 by the layout, `requireOperator` in
every page, the route tests, and scans (c) and (d): every route handler but sign-in, sign-out's GET
included, checks the session before anything else, and every page and the layout begin with
`await requireOperator()`. Clause 5 by scans (a), (b) and (f): no write handler but sign-in and
sign-out; no server action, function-valued form action or stray form, including through imported
modules; gate state used only by the sign-in path, the db provider and tests; the sign-in path
reaching no other table or provider and sign-out reaching none. Thirteen planted mutations, each
clause at least once, fail the scan. Clause 4 by `enter/cap.test.ts` (the 101st attempt refused with
zero comparisons, the correct passphrase included; any counter error refuses; expired rows stop
counting; the insert carries no request value), by `enter/gate-state.pg.test.ts` against scratch
Postgres with 0009, and by the queen's live walkthrough recorded with d826d30 (0009 applied; RLS on,
no policies, `service_role` limited to select, insert and delete; two failures wrote two rows).
**Clause 4 under concurrency, pinned since 3534605.** This office's probe, run 2026-09-24 against the
e5d3bed sign-in route, compared all 300 of 300 simultaneous sign-ins against a cap of 100; amendment
2026-09-24c required reserve-then-recount before the body is read. Re-run against 3534605 it compared
0 of 300, with bodies held open and without. `enter/cap.test.ts` (fake) and
`enter/gate-state.pg.test.ts` (scratch Postgres with 0009) pin at most 100 minus k comparisons for N
sign-ins started together over k rows, an insert error refusing with no comparison, and a success
keeping its row; four planted mutations of the order bite. The queen's live walkthrough (bd37d1c)
refused the correct passphrase at the cap and left one row for a success; that no row is written at
the cap rests on the unit and scratch-Postgres tests, not a live count.

**Status 2026-09-24, audit of 5c9ee4f: PASS WITH CONDITIONS.** The 2026-09-22 merge condition is met:
the raw-token cookie became a derived, expiring session in the same commit that added the first POST,
and the only POSTs are sign-in and sign-out. Nothing in the change acts on a customer's behalf, touches
reviews, renders third-party content or sends mail. Conditions:

- **C1, rotation (Brendan).** As above. The control host is already reachable on its vercel.app
  address, so the deadline is not the Vercel import but the moment `OPS_TOKEN` is set in any
  deployment reachable from the internet, and it is not set there until C3 and C4 have landed.
  Unset, every sign-in fails closed, which is the safe state to wait in.
- **C2, derived session key (platform-engineer).** Clause 2's scrypt key committed with tests before
  the Vercel import. It exists in the working tree today, uncommitted: scrypt N 16384, r 8, p 1, fixed
  purpose salt, message tag `v2` so every v1 cookie fails, derived once per process. That shape
  satisfies clause 2 when it lands with a test that a v1 cookie is refused.
- **C3, the counter (platform-engineer).** Clause 4's cap and clause 5's gate-state table, migration
  and provider methods, with tests that: the 101st failure in 24 hours is refused without the
  passphrase being verified, including when the passphrase is correct; a success writes no row; a
  store error on count or insert refuses; rows older than 24 hours stop counting; and the insert
  carries no value from the request. The fake implements the same three methods. In the same commit,
  `src/app/control/ops/enter/sign-in-form.ts`, the comment on `SIGN_IN_FAILURE_DELAY_MS`, stops
  saying `OPS_TOKEN` is "at least 24 generated characters": it is a remembered passphrase, and that
  sentence was the stated reason no rate limit was needed. Due before `OPS_TOKEN` is set in any
  internet-reachable deployment.
- **C4, the scan (platform-engineer).** Before the next change under `/ops` merges, and in any case
  before `OPS_TOKEN` is set in any internet-reachable deployment, a scan test in the manner of
  `src/app/_lib/ops/fence.test.ts` that fails on: (a) an exported `POST`, `PUT`, `PATCH` or `DELETE`
  in any `route.ts` under `src/app/control/ops` other than `enter/route.ts` and `sign-out/route.ts`;
  (b) a `"use server"` directive under `src/app/control/ops` or `src/app/_lib/ops`, or a function
  passed to a form `action` or `formAction` prop there; (c) a `route.ts` under `src/app/control/ops`
  other than `enter/route.ts` whose handlers do not call `checkOperatorSession`; (d) a `page.tsx`
  there that does not call `requireOperator`; (e) any `searchParams` or `nextUrl` read in `gate.ts`,
  `require-operator.ts`, `session-cookie.ts` or `enter/`; (f) any use of the gate-state table's
  interface outside the sign-in path, the db provider, its fake and tests, or any other db table
  reached from the sign-in or sign-out path. Prove it bites by mutation. The layout comment that
  today says the invariant is owed names INV-28 instead.

**Queen's note, same day.** C2 landed as commit 26499c0, after this audit read the tree: the scrypt
derivation exactly as described, with the v1-refused test and both half-migrated forgeries pinned.

**Amendment 2026-09-24b, the throttle and clause 5.** As registered, clause 4 offered a store-backed
counter that clause 5, read literally, forbade, and it offered a Vercel firewall rule that cannot do
the job. Vercel's WAF rate-limiting page (vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting,
last updated 2026-08-28, read 2026-09-24) gives the counting keys on Hobby and Pro as "IP, JA4
Digest", a counting window of "Maximum: **10mins**", and states "Rate limit counters are tracked on a
per-region basis." A rule keyed to the client counts nothing across a spread of clients, forgets
within ten minutes, counts requests rather than failures, and lives in a dashboard no test or agent
can read. So the ruling is neither of the two offered shapes as written: clause 5 gains one closed,
named carve-out for the gate's own state, the counter becomes the only qualifying mechanism, the
edge rule is demoted to depth, clause 4 states the cap as the rate it actually is rather than as
NIST's consecutive-failure letter, and the deadlines move from the Vercel import, which has in
effect already happened for the vercel.app host, to the moment `OPS_TOKEN` is set on an
internet-reachable deployment. Clauses 1 to 3 and C2 are unchanged.

**Amendment 2026-09-24c, the cap under concurrency, and 0009's grants.** As registered in
2026-09-24b, the sign-in path counted, then compared, then inserted on failure, and clause 5 called
the slack "the cap plus requests in flight." That slack is the attacker's to choose: requests that
arrive together, or that hold their bodies open after the count, all pass a count none of them has
yet added to. This office's probe compared 300 passphrases against a cap of 100. The error was this
office's drafting, and e5d3bed built what the text said. Clauses 4 and 5 now require the
reservation before the body is read and the second count after it, with the same three methods;
the cost is that the operator's own successful sign-ins count toward the 100, about two a day. The
correct-passphrase-at-the-cap case, fail-closed on every counter error, and the empty insert stand
as built. Separately, 0009 is stricter than clause 5 as first registered: every privilege is revoked
from `service_role` and only `select`, `insert` and `delete` granted back, so no role, ours included,
can update or truncate the table (verified live, d826d30). Accepted, and made the floor: clause 5 now
states it, and re-granting any other privilege is a clause 5 amendment.

- **C3, status 2026-09-24d: met** (3534605; this office's re-run probe compared 0 of 300).
- **C4, status 2026-09-24c: met** (e5d3bed, `src/app/_lib/ops/inv28.test.ts`).
- **C1, status 2026-09-24d: unblocked.** C2, C3 and C4 are met. Brendan may set a fresh `OPS_TOKEN`
  on the internet-reachable deployment, on the terms of the rotation paragraph: a value never used
  before, typed by him into the deployment's environment settings, and never placed in a URL,
  journal, transcript, screenshot, commit or agent session. Checked off in the pre-launch checklist
  when done.

**Amendment 2026-09-26, clause 5 permits named console writes under a write-capable session. This is
the condition set the Phase 2 write slices must meet, ratified now so those slices have their terms;
it approves no specific write control.** ADR-0022 (proposed 2026-09-26) proposes that the operator
console gain write controls and asks this office to amend clause 5 before any write control merges.
This amendment is that ruling, and it ratifies a condition set, not a feature. Clause 5 no longer
reads that sign-in and sign-out are the only writes under `/ops`. It now permits a bounded, named,
audited class of console writes, and only under every condition below. Clauses 1 to 4 stand
unchanged: the credential never rides in a URL, the session stays signed and short-lived and now
per-session revocable, every surface but sign-in fails closed to 404, and guessing stays bounded by
the gate-state counter, which remains the one carve-out to the counting rule and is untouched here.

**The load-bearing rule, stated first because everything else rests on it: the shared passphrase is
read-only, forever; only a write-capable named session may write.** `OPS_TOKEN` mints a read-only
session that authorizes no write, ever, and no amendment reopens that. A write is authorized only by
a write-capable session, which is minted only by a named-operator sign-in against an `ops_operators`
row (a per-operator secret, scrypt-hashed, verified constant-time, never `OPS_TOKEN`, no email).
Write capability is a server-side property of the `ops_sessions` row the signed-pointer cookie
references (clause 2), read from that row, which carries the operator identity, and never a claim the
cookie asserts on its own. A session with no named operator is read-only by construction. This is the
separation that lets the shared, unnamed passphrase keep serving the read-only console while never
gaining the power to change a customer's site, photos, generation or subscription.

**The conditions every console write meets. Each is a merge gate for the slice that adds the write; a
slice that misses one does not merge, and each write slice (ADR-0022 decision 6, stages a through d)
is reviewed on its own by this office under rule 6.**

1. **Write-capable named session, checked first.** Every write handler checks a write-capable session
   before it reads or writes anything, and refuses a read-only session with the same 404 clause 3
   gives every other refusal. A write attempted under the shared passphrase is refused with no
   mutation. The refusal-under-a-read-only-session case is proven by test and bitten by a planted
   mutation, not merely asserted; it is the proof that the load-bearing rule holds in code.
2. **The operator is named in `ops_audit`.** Every console write records one row in the append-only
   `ops_audit` ledger naming the acting operator, the action, the target and the time. This ledger is
   distinct from and additional to `action_log`. It answers "which operator did this", which a shared
   passphrase never could, and it is the reason a named account is the prerequisite for a write.
   `ops_audit` is the operator-accountability record, never a substitute for `action_log`, and it
   carries no `consent_grant_id`.
3. **The consent ledger is not bypassed.** A console write that acts on a customer still writes an
   `action_log` row with a `consent_grant_id` wherever INV-1 or its `site_photos` amendment requires
   one. A button in `/ops` is not a path around the ledger. Where INV-1 requires no grant, such as an
   operator-attested stock approval under INV-29 or a `qa_failed` clear that touches no customer
   property, none is invented and `ops_audit` alone records the act. The owner-photo promote's
   existing duty stands unchanged: one `action_log` row on the `site_photos` grant in force, per the
   INV-1 amendment and the INV-14 slice B ruling.
4. **The outbox stays redacted.** INV-14 condition B2 stands: every `/u/` upload link and every
   query-carrying URL is reduced to its origin in every operator view. A write surface adds no
   exception.
5. **CSRF protection on every write, and confirm on destruction.** Every mutating request carries an
   origin check and a per-session token bound to the write-capable session. Every destructive action
   carries a confirm step, and a destructive action on a customer's live property (a subscription
   cancel, a site regeneration, a photo withdraw) requires typing the tenant slug to proceed. A
   subscription cancel also sends the customer the notification the change warrants.
6. **The C4 scan widens to permit these handlers and no others.** The clause 5 scan in
   `src/app/_lib/ops/inv28.test.ts` (scans a, b, c) no longer fails on the mere presence of a write
   handler under `/control/ops`. It fails instead on: any write handler outside a named allowlist;
   any allowlisted write handler that does not assert a write-capable session before acting; any
   ungated route (clause 3); any credential read from a URL (clause 1, scan e, unchanged); and any
   path by which a read-only session could reach a write. The allowlist is exactly the set of handlers
   a ratified write slice adds; a write handler that lands outside it fails the scan as one does
   today, so a new write behind this gate still cannot ship without this office. Each addition to the
   allowlist is a clause 5 review. Prove each of these bites by mutation, as the current scan does.

**What this amendment does not do.** It approves no specific write control. It does not touch the
gate-state carve-out, the counting rule, or the 404 posture. It does not permit a write under the
shared passphrase, now or ever, and it does not permit any second shared credential to gain write
capability; write capability comes only from a named-operator row. It does not weaken clause 2:
per-session revocation is added and nothing is traded away.

**Status 2026-09-26: conditions ratified, no write control approved.** The Phase 2 slice 2 foundation
(named `ops_operators` accounts, the read-only-versus-write-capable session distinction, the
`ops_sessions` rows the pointer cookie references, and the append-only `ops_audit` table with its
write helper) is the account model clause 5 already permitted to land, because its only writes are
its own sessions. Each later write slice merges only when it meets conditions 1 through 6 above.

**Status 2026-09-26, stock approve/reject/withdraw reviewed before merge (clause 5, ADR-0022 slice
6a, the first console write control): PASS WITH CONDITIONS.** The load-bearing rule holds in code:
`/ops/stock/act`'s first statement is `requireWriteOperator`, a read-only `OPS_TOKEN` session is
refused with the clause 3 404 and mutates nothing, and that refusal is bitten by a planted bypass
(condition 1). One `ops_audit` row names the operator per completed write, with no `consent_grant_id`,
since a stock approval is operator-attested and INV-1 requires none (conditions 2 and 3). CSRF is an
origin check plus a per-session token bound to the write session; reject and withdraw carry a confirm
step and approve gates on the affirmed bound-3 attestation, recorded on the row (condition 5). The C4
scan widened by exactly this one route and its form target, and the new bites (ungated route, URL
credential, off-allowlist handler, stray form) pass (condition 6). The verbs reuse the CLI's
`approveStockPhotos`, `rejectStockPhotos` and `withdrawStockPhotos` unchanged, so approval, P3 and the
attestation are identical to the reviewed CLI path (condition 4 of the slice; the outbox is untouched,
no email in this slice). approve and reject carry no live blast radius: reject acts only on a pending
photo, which is never placed.

**Two conditions, both on withdraw, which is the only verb that reaches a live customer site.**

- **W1, this merge: the withdraw confirm page shows the blast radius.** A stock withdraw marks the
  library row and every tenant copy withdrawn, and `resolveStockVariant` then refuses the row, so the
  photo stops serving on every site using it at once, before any re-dress. The confirm page must show
  the count of tenants currently using the photo (the handler already fetches `tenantsUsing`) so the
  operator sees how many live sites a confirm touches. A cross-tenant takedown is not a bare "are you
  sure".
- **W2, standing, restating INV-29 P3: a withdrawal that takes a placed photo off a live site owes the
  customer notice and a re-dress.** Until P3's re-dress and customer email exist, a console or CLI
  withdraw of an in-use photo leaves a gap on the live site and sends no notice. That is acceptable
  only for an urgent takedown (a photo that must come down now), never for routine curation, and the
  confirm page says so. P3 stays a registered condition before the first published site carrying stock,
  and a withdrawal of an in-use photo is not routine until it is built.

**Condition 5's typed-slug does not apply to a stock withdraw, and that is deliberate.** The typed
tenant slug is friction for a destructive action on one customer's own live property, a subscription
cancel, a site regeneration, an owner-photo withdraw. A stock photo is never the customer's (INV-29),
and a stock withdraw is cross-tenant, so a single slug is meaningless for it. The blast-radius count
(W1) is the proportionate friction here. Typed-slug binds when the customer-property write slices
arrive.

**Status 2026-09-26, owner-photo write controls reviewed before merge (clause 5, ADR-0022 slice 6b,
approve, reject, withdraw and mint): PASS.** All six conditions are met, verified in the tree and by
the tests (`act/route.test.ts`, `photo-write.test.ts`, `inv28.test.ts`, 41 passing). The load-bearing
gate holds: `requireWriteOperator` is the first statement on `/ops/uploads/act`, a read-only, revoked,
expired or disabled session gets the clause 3 404 and mutates nothing, and the planted bypass bites on
all four verbs (condition 1). Owner photos are the customer's, so a customer-affecting write carries
the dual ledger: the consent-bound `action_log` row on the `site_photos` grant, written by the promote
unchanged (INV-1 amendment), plus one `ops_audit` row naming the operator (conditions 2 and 3). The
takedown friction is exactly where this office ruled it belongs: withdraw requires typing the tenant
slug, enforced server-side (`typedSlug !== slug` bounces and writes nothing), because it is a takedown
of the customer's own live property (condition 5). reject carries a plain confirm, which is right:
`rejectPhotos` structurally acts only on a pending photo, which was never served, so no live property
is touched and typed-slug would be friction without a matching risk. approve carries an explicit
confirm; it is not destruction but changes the live site through the promote. CSRF is origin plus a
per-session token on every write, and the C4 scan widened by exactly this one route and its form
target, bites intact (conditions 5 and 6). Every verb reuses the reviewed pipeline unchanged: approve
fires the ADR-0019 decision 6 re-dress and promote (no model call, full QA gate, atomic swap), reject
removes the object (decision 3), withdraw runs the B4 promote, and mint keeps the postgres-mode
`no_email_sender` refusal and never prints the token.

**The stock W2 gap does not recur here.** A stock withdraw stopped serving with no customer notice;
an owner withdraw runs the B4 promote in the same request, which drops the frame and sends the removal
email and writes the `action_log` row together, so the takedown carries its notice in band. This
remains subject to U2 and U7 and a live transactional sender, which still gate the first real owner
promote, exactly as slice B set.

**Status 2026-09-26, generation controls reviewed before merge (clause 5, ADR-0022 slice 6c,
regenerate and clear_failed; the postgres part that makes regenerate replace a live site): PASS WITH
CONDITIONS.** The six conditions are met, verified in the tree and by the tests
(`act/route.test.ts`, `inv28.test.ts`, 38 passing): `requireWriteOperator` is the first statement on
`/ops/generation/act`, a read-only, revoked, expired or disabled session gets the clause 3 404 and
mutates nothing, and the planted bypass bites both verbs (condition 1); one `ops_audit` row per
completed write, and a no-op clear writes none (condition 2); no `consent_grant_id`, correctly, because
a regeneration rebuilds the tenant's own site from its own confirmed facts and a `qa_failed` clear
touches nothing served (condition 3); regenerate takes the typed-slug confirm, server-enforced
(`typedSlug !== slug` writes nothing), and clear_failed a plain confirm, since a failed row never
replaced the served version (condition 5); CSRF is origin plus the per-session token, and the C4 scan
widened by exactly this one route and its form target (conditions 5 and 6). INV-9 holds: regenerate
reuses `requestSite` unchanged, so every claim on the rebuilt site still traces to a confirmed fact or
the build fails. clear_failed is clean and touches no live site.

**Condition G1, before the first operator regeneration of a claimed customer's live served site in
production: the customer is notified.** A regeneration takes the customer's own live site down and
rebuilds it in place, a change to their online presence made by us without their asking. INV-2's
letter is scoped to `action_log` rows and does not reach a rebuild, but its principle, that the client
learns of changes to their presence, does. A full-site replacement is exactly the change that
principle exists to surface, and the product's trust wedge rests on no silent changes. So a
regeneration of a claimed customer's served site sends that customer a transactional notice to the
account address that their site was rebuilt, with the site link, on success. This does not reach an
unclaimed prospect or a speculative preview (no customer, INV-10) or a tenant with nothing served;
those regenerate freely. It is not a merge blocker, because no claimed customer has a live production
site yet (the product domain and the publish path are unshipped), the same posture as P3 and U7. It
binds before the first such regeneration.

**Ruling 2026-09-27, the transactional notice wording (G1 and slice 6d) and the slice 6d merge
conditions.** Reviewed from growth's draft `docs/copy/transactional-notices.md` (sprint
2026-09-27-ff) against condition G1 above, clause 5 condition 5, ADR-0022 decision 6d, ADR-0023
decisions 2 to 7, INV-2's principle, INV-8 and its Workspace SMTP amendment, INV-9, INV-26 and
INV-27, and Stripe's own documentation read 2026-09-27. docs.stripe.com/billing/subscriptions/pause-payment:
"Invoices created before you pause subscriptions continue to be retried unless you void them", and
for `void`, "Invoices are voided. No record of charges is created for these periods."
docs.stripe.com/billing/subscriptions/cancel: "When you cancel a subscription, all `open` and
`draft` invoices for that subscription have their `auto_advance` property set to `false`. This
pauses automatic collection for these invoices ... You can still manually attempt to collect
payment", and "If you set the subscription to cancel at period end, any pending prorations are left
in place and still collected at the end of the period."

**The queen's four decisions, ruled.**

- **An operator pause keeps the site up: approved.** It is the only site branch the pause notice may
  carry, and it is what Stripe's pause is for ("Your customer retains access to the service during
  this time"). Taking a paused site down would be a change to the customer's presence of the G1 kind
  and needs its own reviewed notice first. Growth's offline pause branch is not approved.
- **Operator reasons from a closed reviewed list, no free text: approved and binding.** Free text an
  operator types reaches a customer under the product's name without passing this office; it is how
  a promise, a price or an accusation lands in an inbox. The lists are below.
- **Stripe pause with `void`: approved, and not sufficient alone.** `void` makes "You won't be
  charged for the time it's paused" true for invoices made during the pause. It does nothing for an
  invoice already open when the pause starts, which Stripe keeps retrying. L4 closes that.
- **The magic link made single use in wave 2: approved.** "It works once" returns only as `magic_link`
  version 2, approved and pinned here, in the same commit that lands single use with a test that a
  second use of the same link is refused and signs nobody in. That commit also corrects the false
  claim in the comment at `src/app/_lib/accounts/magic-link.ts:9`. Until then no surface says the
  link works once, including `magicLinkBody` in `src/app/_lib/accounts/copy.ts`, which retires, with
  `receiptBody`, when the payload copy below is wired, with a test asserting their retired lines
  absent.

**How the approved text is pinned.** Each notice is approved as the fenced block after its bold
marker. A line is `key = value`. `subject` is the subject line. `body.N` are the paragraphs, in
order, joined by one blank line. A `body.N` whose value is a single `{slot}` is filled by exactly one
of that slot's branches, listed as `slot.branch = text` and chosen by the named system fact; a slot
named optional below is dropped with its blank line when no branch applies. Every other
`{placeholder}` is a system fact or an imported constant, never typed. The pin is the SHA-256, UTF-8,
of the block's lines joined by one newline, no trailing newline. The copy module exports each
notice's entries in this order; its test renders them as `key = value` lines, finds this block by
its marker (which appears once), asserts the two byte-equal, and asserts the hash equals the pin: the
W3 shape of the photo consent. A text change is a new version, a new block and a new pin here, and
the old block and pin stay as the record. The provider adds nothing but the sender headers and the
`[TEST] ` subject marker on a test-mode billing notice. Template names are the ones in
`src/lib/providers/email/templates.ts`.

Growth's rules for every notice are accepted as written, rule 9 as amended by L3: plain text; the
footer is `EMAIL_FOOTER` with no personal sign-off (an operator's `display_name` is an internal
handle); dates read "Sunday, September 27" in America/Detroit, the year only when not the current
one, never "soon" and never UTC; a missing fact throws in the composer and nothing sends; the banned
result words stay banned. A display name, where one is set, is exactly `CustomerReady`.

**1. `site_rebuilt`, the G1 notice: approved with two amendments.**

- "Your site's look did not change." is cut. It contradicts growth's own note beneath it: PLAN and
  the stock placement run again, so layout and photos can change, and "look" covers both. What stays
  is what ADR-0023 decision 6 guarantees: the theme id and `inputs.presentation` are pinned, so the
  colors and fonts are the same.
- "Some of the wording may read a little differently" is replaced. The system does not know the
  change is little; WRITE can rewrite every page. And G1 exists so the customer learns what changed
  on his presence, so a notice silent on photos while the stock placement reruns tells him less than
  we know. The replacement makes no claim about size and names the photos.

Everything else stands, for growth's reasons: "passed our checks" is true on `promoted` by
construction and names no check; "has replaced the old version" rather than "live"; no reason for
the rebuild is given, because none is recorded.

**Approved verbatim as transactional notice `site_rebuilt`, version 1**

```text
subject = We rebuilt your website
body.1 = Hi,
body.2 = We rebuilt {business_name}'s website on {rebuilt_on}. It passed our checks, and it has replaced the old version:
body.3 = {site_url}
body.4 = The colors and fonts are the same. Other parts may be different, like the wording and the photos.
body.5 = Your plan and your bill did not change. You don't need to do anything.
body.6 = If something looks wrong, reply to this email and tell us what you see.
body.7 = CustomerReady, a product of The North.
```

Pin `91a7c4a736138bb41723bde7e957720b16786fb6f2b286a423da924056fd4373`. Facts: `{business_name}` from
confirmed `business_facts`; `{rebuilt_on}` from the promoted row's `created_at`; `{site_url}` passes
`isSiteLinkOnly` and is the INV-14 B5 site link (the share link to the account's own address while
unpublished, the public URL with no token once on its domain), never a sign-in or `/u/` link;
Reply-To `NORTHLIGHT_REPLY_TO`.

**`G1_NOTICE_APPROVED` flips to true only in a commit where all four hold, each by test:** (a) the
composer's entries are byte-equal to the block above, read from this document by its marker, and
hash to the pin; (b) the candidate's theme id and `inputs.presentation` equal the served version's
(ADR-0023 decision 6 through PL1's `pinTheme`), because body.4 rests on it, and a claimed regenerate
that cannot pin refuses before spending; (c) the composer throws on any missing fact and on a site
link that fails `isSiteLinkOnly`; (d) the notice sends only on `promoted`, never on a discard, a
stale swap, a byte-equal candidate or a first generation. The flag is the wording half of the
ADR-0023 preflight and nothing more. The first real G1 notice also needs a sender that delivers
(an outbox file is not delivery) and Brendan's written journal line that `NORTHLIGHT_REPLY_TO` is an
inbox he reads; that one line serves U2, U7, G1 and the lifecycle notices together. Until the flag
flips, `notice_unapproved` stands.

**2. `subscription_paused_by_operator`: approved with changes.** The free-text `stated` reason is refused and
the closed list replaces it. "You won't be charged while it's paused" becomes "You won't be charged
for the time it's paused.", which is what `void` makes true, now and later, under L4. The offline
site branch is not approved. "Billing starts again when it's back on" and "billing starts again
then" are replaced: resuming collection charges nothing on the resume date, and the next charge falls
on the existing billing date, which `pause_collection` does not move. `test_line` is optional,
present only on a `test: true` billing result (L3).

**Approved verbatim as transactional notice `subscription_paused_by_operator`, version 1**

```text
subject = Your CustomerReady plan is paused
body.1 = Hi,
body.2 = {reason_line}
body.3 = You won't be charged for the time it's paused.
body.4 = Your site stays up while your plan is paused.
body.5 = {resume_line}
body.6 = If you have a question, or this looks wrong, reply to this email.
body.7 = {test_line}
body.8 = CustomerReady, a product of The North.
reason_line.customer_request = We paused {business_name}'s {tier_name} plan on {paused_on}, as you asked.
reason_line.billing_question = We paused {business_name}'s {tier_name} plan on {paused_on} while we look into a question about your bill.
resume_line.until_resumed = To turn your plan back on, reply to this email. Once it's back on, you're charged on your usual billing date again.
resume_line.resumes_on = Your plan turns back on by itself on {resumes_on}. After that, you're charged on your usual billing date again. To turn it back on sooner, reply to this email.
test_line.test = This is a test. No real card was ever charged.
```

Pin `24b9619e16d85646d51dd003b978a8c272af6b531f9d7a2087d7c8ffb3eae9a5`. Facts: `reason_line` from the
operator's reason code, recorded in `ops_audit`; `{tier_name}` via `tierById`; `{paused_on}` from the
provider's confirmation; `resume_line` by whether the provider's pause carries a resume date, and
`{resumes_on}` from it.

**3. `subscription_canceled_by_operator`: approved with changes.** The free-text `stated` reason is
refused; closed list. `site_line` gains the branch that is true today: no takedown of a canceled
tenant's site exists in the code, so neither drafted branch is true for a cancel sent now, and
"Your site is still up. If that changes, we'll email you first." is. That sentence binds us: **no
canceled or offboarding tenant's served site is taken down, or has a takedown scheduled, until a
transactional notice naming the date has been sent, and that notice is reviewed here before it
exists.** `takedown_scheduled` and `offline` are approved for when the platform builds them, each
keyed on the platform's own record, never an operator's choice. `export_profile` is optional and is
`EXPORT_PROFILE` only when the tenant has a Google Business Profile we hold manager access to
(growth's rule, accepted; today no tenant). `export_site` is `EXPORT_SITE` or `EXPORT_SITE_NO_DOMAIN`
per the INV-26 ruling of today. Two paragraphs, profile first, never merged, both imported. "You
won't be charged again" and "You won't be charged after that" are true under L6.

**Approved verbatim as transactional notice `subscription_canceled_by_operator`, version 1**

```text
subject = Your CustomerReady plan is canceled
body.1 = Hi,
body.2 = {reason_line}
body.3 = {ends_line}
body.4 = {site_line}
body.5 = {export_profile}
body.6 = {export_site}
body.7 = To get your export, or if this looks wrong, reply to this email.
body.8 = {test_line}
body.9 = CustomerReady, a product of The North.
reason_line.customer_request = We canceled {business_name}'s {tier_name} plan on {canceled_on}, as you asked.
reason_line.payment_failed = We canceled {business_name}'s {tier_name} plan on {canceled_on} because the payments for it did not go through.
ends_line.immediately = Your plan has ended. You won't be charged again.
ends_line.at_period_end = Your plan ends on {plan_ends_on}. You won't be charged after that.
site_line.takedown_scheduled = Your site stays up until {site_off_on}.
site_line.up = Your site is still up. If that changes, we'll email you first.
site_line.offline = Your site is offline now.
test_line.test = This is a test. No real card was ever charged.
```

Pin `8a3dbd58422d64a0f308702459ece7ce5508934b2903a64ffa7a2dfc8af9d6cc`. Facts: `reason_line` from the
reason code; `{canceled_on}` and `{plan_ends_on}` and the `ends_line` branch from the provider's
cancel confirmation (`timing`, `effectiveAt`); `site_line` from the platform's record; `test_line` as
in item 2.

**4. `magic_link`: approved as drafted.** The branded subject and the cut of "works once" are both
right. `{ttl_minutes}` is `MAGIC_LINK_TTL_SECONDS / 60`, and the composer throws when that is not a
whole number rather than rounding. `{business_name}` from confirmed `business_facts`. The link is
never logged, never shown to an operator (B2 redacts it in the outbox view) and never written to
`ops_audit`.

**Approved verbatim as transactional notice `magic_link`, version 1**

```text
subject = Your CustomerReady sign-in link
body.1 = Hi,
body.2 = Tap this link to sign in to {business_name}'s CustomerReady account:
body.3 = {link_url}
body.4 = It expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens.
body.5 = CustomerReady, a product of The North.
```

Pin `800901619e3f8b7b8acad89d4676c3337781d4cf4c3bcb7e6614f6588ae07bbd`.

**5. `receipt`: approved with changes.** Both disclosures stay, imported, which is INV-5's invoice
duty. The paid line and the next-charge date are right and accepted. Two changes. The next charge is
its own optional paragraph, dropped when the provider reports no scheduled charge (a cancel set for
period end, a pause): a receipt does not announce a charge that will not happen. And the domain line
gains a branch and a new no-domain line. `registered` renders only when a domain registered through
us names the customer as registrant of record, read from the domain record, which INV-27 already
holds back until its items 1 to 4 exist. A domain the customer brought is not one we have verified as
his; it may sit in his old web person's name, the exact failure this product sells against, so it
gets `brought`, which claims only what ADR-0013 decision 4 makes true. Growth's no-domain line, "When
this goes live, the domain is registered in your name.", is false for a customer who later brings
his own domain or stays on the subdomain; the replacement is true in every case. The same checkout
sentence in `docs/copy-funnel-spec.md` section 4 has the same defect and is growth's to re-cut; not
blocking while no real customer can pay.

**Approved verbatim as transactional notice `receipt`, version 1**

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

Pin `ac4692039291530812de58ece5461416e1c679d378f141135821b68cd8be6b2d`. Facts as growth's source
note, plus: `next_charge_line` from the provider's next scheduled charge, `{amount_paid}` from the
paid invoice, never the tier price; `domain_line` from the domain record, `none` when there is none.

**6. `subscription_canceled`, the customer's own cancel: approved with the same branch changes as
item 3.** "You're welcome to come back any time" stays out of the email, for growth's reason. Two
binding conditions: this template sends only from the customer's own cancel (`cancelAction`), never
from a billing webhook; and it carries the `NORTHLIGHT_REPLY_TO` reply-to, because it tells the
reader to reply. A cancel that arrives from billing (Stripe's dunning after failed retries, a
dashboard cancel) sends no "You canceled" email; its own notice is reviewed here before
`BILLING_LIVE_ENABLED` is first set.

**Approved verbatim as transactional notice `subscription_canceled`, version 1**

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

Pin `9dc2bd93fc4e7513440d1e46f0357708b147812c0053b298416be14381c93862`.

**The pins, for code.** One entry per approved notice and version; an entry is never edited or
removed once added.

| Template | Version | SHA-256 of the approved block |
|---|---|---|
| `site_rebuilt` | 1 | `91a7c4a736138bb41723bde7e957720b16786fb6f2b286a423da924056fd4373` |
| `subscription_paused_by_operator` | 1 | `24b9619e16d85646d51dd003b978a8c272af6b531f9d7a2087d7c8ffb3eae9a5` |
| `subscription_canceled_by_operator` | 1 | `8a3dbd58422d64a0f308702459ece7ce5508934b2903a64ffa7a2dfc8af9d6cc` |
| `subscription_canceled_by_operator` | 2 | `fc5a31047985156d3689f54e338c0732e5e8e564b78ac72dc5b960a18f745c26` |
| `subscription_canceled_by_operator` | 3 | `b195395d43092b8e0f3ab0a30014b6e6515960d9330155035c57707cd606bf26` |
| `magic_link` | 1 | `800901619e3f8b7b8acad89d4676c3337781d4cf4c3bcb7e6614f6588ae07bbd` |
| `receipt` | 1 | `ac4692039291530812de58ece5461416e1c679d378f141135821b68cd8be6b2d` |
| `receipt` | 2 | `73887c383774202fa359491a479898a99170e73ed604f6571310bbc67ba49750` |
| `subscription_canceled` | 1 | `9dc2bd93fc4e7513440d1e46f0357708b147812c0053b298416be14381c93862` |
| `magic_link` | 2 | `6ba41739a6615e2d5ceef865130c48263eb5b8199a7dbec7a4ee252c066fbb44` |
| `stock_photo_removed` | 1 | `e3d648ddce500c50dd922f56a30e017e230dc1a145d29a563c3ea305a9ac51ef` |
| `subscription_paused_by_operator` | 2 | `488168ec3304b615da9770ede7b8a25f09469e833ddd2a16932d12617831316e` |

**The closed operator reasons.** Pause: `customer_request`, `billing_question`. Cancel:
`customer_request`, `payment_failed`. The form offers these and nothing else; the server refuses any
other value and writes nothing; no free-text field exists in the form, the handler, the payload or
`ops_audit`; each code maps to exactly its approved `reason_line`. `payment_failed` is offered only
when the provider's record shows the subscription `past_due` at preflight, and only with timing
`immediately`. A new reason is a new approved line and a new pin, reviewed here.

**Slice 6d merge conditions: pause, cancel, resend sign-in link.** Clause 5 conditions 1 to 6 bind
unchanged. In addition, each by test:

- **L1, typed slug.** Pause and cancel require typing the tenant slug, enforced server-side: a
  mismatch writes nothing, calls no provider and sends nothing. A pause is not destruction, but it
  changes what a customer is billed, which is his own live property. Resend takes a plain confirm.
- **L2, one `ops_audit` row per completed write**, naming the operator, the action, the tenant, the
  reason code, the timing or resume date, the billing gate mode (`test` or `live`) and the notice
  outcome (`sent`, or the failure code). No link, token, address or free text in it. A refused write,
  or a provider result of `changed: false`, writes no row and sends no notice.
- **L3, preflight before any billing call**, each miss refused by name with nothing written: under
  `DATA_BACKEND=postgres`, `no_email_sender` unless `transactionalEmailFromEnv` returns a live
  adapter; `no_reply_to` unless `NORTHLIGHT_REPLY_TO` is set; `no_recipient` without the account
  address; `billing_not_live` unless `billingGateOf()` is `live` (so `unconfigured`, `test` and
  `live_disabled` all refuse); `notice_unapproved` unless that notice's approval flag is true,
  flipped under the rule for `G1_NOTICE_APPROVED` (byte-equal to its block, hash equal to its pin).
  The fake and test-mode paths run in files mode and tests only; their notices carry the `[TEST] `
  subject and `test_line`, and none can reach a real address because the database refuses them.
- **L4, pause preconditions.** Refuses `open_invoice` when the subscription has any open invoice,
  because Stripe retries it through a pause and the notice would be false. Refuses a canceled or
  cancel-scheduled subscription. The paused tenant's site keeps serving and nothing keyed on the
  paused state takes it down or withholds any customer function. The account page shows the paused
  line below, and the customer's own cancel stays available while paused.
- **L5, the notice follows the confirmation.** It composes from the provider's confirmation (dates,
  test flag) and sends after it. A failed send leaves the billing change in place, is recorded on the
  `ops_audit` row, and shows in needs-attention until a send succeeds: the customer is always told.
- **L6, cancel.** Timing explicit, no default. `immediately` passes neither `invoice_now` nor
  `prorate`, and voids the subscription's open invoices, as built. On `invoices_not_voided` (the
  cancel landed, a void did not) the notice does not send: "You won't be charged again" is not yet
  true, so the row shows in needs-attention until a repeat call returns clean, then the notice sends.
  No code path and no operator runbook collects, retries or re-finalizes an invoice on a canceled
  subscription: the line rests on the void, on Stripe setting `auto_advance` to false, and on our
  never undoing either. `at_period_end` refuses `pending_charges` when
  the subscription carries pending invoice items, which Stripe would collect at period end. Nothing
  keyed on the canceled state gates export, transfer-out or the account page (INV-27).
- **L7, no `action_log` row.** Pause, cancel and resend act on The North's own billing and sign-in.
  None is an action on the customer's Google presence (INV-1's five classes) or a use of owner photos
  (`site_photos`), so no grant applies and none is invented; `ops_audit` alone records them (clause 5
  condition 3). A lifecycle act that ever reaches a Google Business Profile, such as offboarding that
  releases manager access, is a separate act under INV-1 and INV-5 with its own review.
- **L8, resend sign-in link.** Sends only the approved `magic_link`, only to the account's stored
  address; the handler takes no address from the request, and the operator never types, sees or
  chooses one. The link is never shown to the operator, logged, or written to `ops_audit`. Rate limit:
  at most one resend per account per 10 minutes and at most 3 per account per rolling 24 hours,
  counted from `ops_audit` rows for that action and account; over the limit refuses `rate_limited`
  and writes nothing; no override. It refuses `no_email_sender` under the database like the others.
  Until single use lands, every resend is one more live credential in the customer's mailbox for its
  whole lifetime, which is why the limit is tight.
- **L9, the C4 scan widens by exactly the one route and form target the slice adds**, every bite
  proven by mutation.
- **L10, `BILLING_LIVE_ENABLED`.** A `sk_live_` or `rk_live_` key moves no money on any lifecycle call
  unless `BILLING_LIVE_ENABLED` is exactly `true`, read at call time, as built in
  `src/lib/providers/billing/lifecycle.ts`. Brendan alone sets it, in the deployment's environment
  settings, with a written journal line; no agent sets it. It is not set before: the INV-26
  tenant-surface export switch and the account lines below land; the billing-initiated cancel notice
  is reviewed; and the `receipt` and `subscription_canceled` payload copy is wired with its pins.

**The signed-out `/account` sign-in link form, 2026-10-28 (issue #85, Brendan approved building it
2026-10-27): owed this office's review before merge.** A returning owner types an address and asks
for a link; there is no other customer path back in without the claim email. Who gets a link: only an
address that is already the stored `owner_email` of a claimed site, one approved `magic_link` per
owned site, to that address and no other, skipping samples (SG1) and held sites (PB1). It never
writes an owner; `/account/verify` alone does that, unchanged. The reply is one line for every
address ("If that email owns a CustomerReady site, a sign-in link is on its way." plus the wired
works-once sentence), with one redirect, and the lookup and send run after the response, so neither
the words, the status, the target nor the time says whether an address owns a site. Throttles: three
requests per address and ten per client address per hour, on the claim form's insert-if-absent store;
over either, nothing is looked up or sent. The link is unchanged: 15 minutes, single use, the owner
check in verify. L8 above is not changed by this: the operator resend keeps its own limits.

**The account page lines in `src/app/_lib/accounts/copy.ts`.** Growth is right on both.
`ACCOUNT_STATE_COPY.canceled`, "We've stopped writing, posting, and watching your profile.", is
false: no posting or profile work exists before Phase 3, and none was ever done for any tenant. It
becomes "Your plan is canceled. You won't be charged again.", true under L6. A line naming stopped
work returns only when that work exists, reviewed here. A `paused` state is added: "Your plan is
paused. You won't be charged for the time it's paused, and your site stays up." `CANCELED_KEEPS` is
withdrawn under the INV-26 ruling of today. The canceled line is live now on test accounts only;
it is owed in wave 2 by whichever agent the queen gives `copy.ts`, with a test asserting the retired
strings absent, and in any case before L10.

**What blocks.** Nothing blocks wave 2 from building. The first real G1 notice waits on the flag's
four tests, a delivering sender and Brendan's journal line. Slice 6d merges only on L1 to L10 and
this office's review of the built slice. `BILLING_LIVE_ENABLED` waits on L10's list.

**Status 2026-09-27, wave 2 reviewed before push (rule 6, sprint ff): c071803 PASS WITH CONDITIONS,
3ae2f71 PASS WITH CONDITIONS, 6ac4b77 PASS, 5b5ddcf PASS. Nothing blocks the push.** Reviewed from
`git show` of each commit, not the working tree. Proof: a clean worktree at 5b5ddcf ran
`rebuilt-notice`, `regenerate`, `customer-write`, `customer-write-copy`, `inv28`, the subscriptions
act route, accounts `notices`, `customer-notices`, `magic-link-use`, verify and status, all of
`providers/email`, `providers/billing`, `separation` and `fence`: 27 files, 320 tests, 0 failed.
No em dash in any added line.

- **c071803, regenerate and G1.** `G1_NOTICE_APPROVED = true` is backed by all four tests: (a) and (c)
  in `rebuilt-notice.test.ts` (block read by marker, byte-equal, pin; seventeen missing-fact and
  non-site-link throws), (b) and (d) in `regenerate.test.ts` (served theme and presentation carried,
  `pin_refused` before any model call; exactly one notice on `promoted`, none on qa_failed,
  unchanged, stale or a first generation). Preflight refuses by name before spending; no
  `action_log` row; notice outcome by class in `ops_audit`. **G2, before the first real G1 notice:**
  ADR-0023 decision 5 says a failed send "shows in needs-attention", and today it shows only in the
  one redirect banner, and nothing can send it again short of a second paid regenerate, which may
  discard as unchanged and send nothing. A failed `site_rebuilt` lists in needs-attention and a
  console act sends the owed notice from the pinned composer and the stored `created_at`, without
  regenerating, audited like slice 6d's follow-up.
- **3ae2f71, slice 6d.** L1 to L10 hold as built, several stricter than asked: the operator cancel
  refuses `notice_not_wired` outright, at-period-end refuses `pending_charges_unchecked` off the fake,
  and a missing ledger reader refuses every act. `PAUSE_NOTICE_APPROVED`, `CANCEL_NOTICE_APPROVED`
  and `MAGIC_LINK_NOTICE_APPROVED` are justified: each rests on byte-equality to its block, its pin
  and the pin table, with a planted edit shown to break it, which is the G1 rule. L7: no
  `action_log` write anywhere in the slice. L8: the handler reads no address; the confirm page,
  banners, audit row and Owner column never show one; 1 per 10 minutes and 3 per 24 hours from
  `ops_audit`, no override. L8's "never sees" governs the resend flow; the prospect detail page's
  Owner email and the files-mode outbox are not a resend surface and are not reopened. One accepted
  gap: a resend whose audit insert fails (ADR-0024) is not counted, so a persistently failing ledger
  lets the limit slip; the harm is extra single-use links to the owner's own inbox, and
  `audit=failed` shows. **The route under `/ops/subscriptions/act` is correct and is the rule:**
  clause 2 scopes the session cookie to `/ops`, and clause 3 and condition 6 require the scan to see
  the handler. A console write under `/api` would carry no session and sit outside the scan, so it is
  forbidden; STATE.md's `src/app/api/ops/**` ownership rows are stale.
- **6ac4b77, accounts.** Single use: the verify route records first use before any session, a second
  use signs nobody in, postgres fails closed `single_use_unavailable`, and 0015 stores a hash with
  insert and select only. `magic-link.ts` no longer claims single use. `subscription_canceled` is built
  only from `cancelAction`, with the reply-to required. INV-26: `EXPORT_SITE_NO_DOMAIN` is imported,
  chosen from the domain record (a brought domain gets it), `EXPORT_PROFILE` only with manager
  access, `CANCELED_KEEPS` and the retired lines asserted absent.
- **5b5ddcf, ADR-0025.** Accepted as written, with the two rulings below.

**ADR-0025 rulings.**

- **`BILLING_LIVE_ENABLED` trimmed, case sensitive: that is "exactly `true`" for L10.** Trimming only
  forgives a pasted newline; the word itself must match. `lifecycle.test.ts` pins `TRUE`, `True`,
  `1`, `yes`, `on` and `truee` refused. No case folding or synonym is ever added.
- **A pause refuses `draft_invoice`: required, L4a, before L10.** Stripe's pause page
  (docs.stripe.com/billing/subscriptions/pause-payment, read 2026-09-27): `behavior` governs
  "invoices created while payment collection is paused", and "Invoices created before you pause
  subscriptions continue to be retried unless you void them." A draft renewal made before the pause
  is on the "before" side, so `void` does not reach it: it finalizes and charges for the paused
  period, and "You won't be charged for the time it's paused." is false. **Label:** this office's
  reading of the text; a test-mode run may confirm it, and only an amendment here relaxes the
  refusal. Any draft on the subscription refuses; a failed invoice list refuses; no code deletes or
  voids the draft to get past it (a money decision this interface does not make); pinned in both
  adapters.

**Before `BILLING_LIVE_ENABLED` is first set, added to L10's list:** L4a above; L4's cancel-scheduled
refusal in both adapters (the platform's `ops_audit` check misses a cancel set anywhere else);
`pauseOf` reads a real pause record, so the account page shows the paused line as L4 requires (it is
a stub returning null); the `ops_audit` postgres reader for the ledger; and `lifecycleNeedsAttention`
on the dashboard, not only on `/ops/subscriptions`.

**Status 2026-09-27, wave 3 reviewed before push (rule 6, sprint ff): dacf6a5 PASS, b173f73 PASS WITH
CONDITIONS, ad8c571 PASS. Nothing blocks the push.** Reviewed from `git show` of each commit. Proof: 32
test files, 421 tests, 0 failed, run at ad8c571 (G2, cron, alert, dashboard, customer-write, account
view, pauseOf, promote, regenerate, rebuilt-notice, `inv28`, CSRF, all of `providers/email` and
`providers/billing`, `separation`). No em dash in any added line.

- **G2, PASS.** `resend_notice` sits behind `requireWriteOperator` and the shared origin plus token
  CSRF check, bounces to a plain confirm without `confirm=1`, composes from the pinned `site_rebuilt`
  composer with the stored `rebuiltAt`, and makes no model call and no store write. A refusal writes
  nothing; each attempted send writes one `site.rebuilt_notice` row naming the ref and the outcome
  by class. `not_served` refuses unless the served ref equals the recorded one. The G1 preflight
  checks run again. G2 is met. Two notes, not conditions: a regenerate whose own audit insert failed
  leaves its failed notice unlisted (the ADR-0024 gap already accepted under L8; `audit=failed`
  shows). A "tell the customer by hand" row goes from the watched `NORTHLIGHT_REPLY_TO` inbox, as
  Brendan's own mail, and states nothing beyond the approved block's facts.
- **Slice 6d preflight on `inspect`, PASS.** `past_due` comes from the provider now. `cancel_pending`,
  `open_invoice`, `draft_invoice` (L4a) and `pending_charges` (L6) refuse by name, and both adapters
  refuse again at write time. A failed read refuses. Nothing posts `/pay` or `/finalize`. With this
  commit, all five items this office added to L10's list on 2026-09-27 are built: L4a, the adapter
  cancel-scheduled refusal, a real `pauseOf`, the `ops_audit` postgres reader, and lifecycle
  needs-attention on the dashboard. L10's earlier items are not re-ruled here.
- **Operator cancel notice, PASS.** `site_line.up` is the only branch wired. The composer throws on
  any other case, and the validator refuses an unapproved case even past a cast. No takedown code
  exists, so the sentence is true.
- **Account page `pauseOf`, PASS.** On "unknown" the page shows no state line and no renewal date.
  The INV-5 fee disclosure and the customer's own cancel stay (L4, INV-27).
- **Photo promote on `gateServedBytes`, PASS.** It runs the same four calls in the same order, plus
  the owner-image rule. The `site_photos` ledger write is unchanged.
- **B3 and O1 to O6, verified as built.** O1: `buildOpsAlert` is the only builder. The validator reads
  `OPS_ALERT_TO` at send time and refuses any other `to`. Unset, it sends nothing and has no fallback.
  O2: the provider renders the alert from exactly six data keys and four row keys, validated as
  uuid, slug, class and time. It carries no reply-to, no address and no link. O3: `separation.test.ts`
  and a scan of the caller paths. O4: `0 */6 * * *`. Nothing sets `notified_at`. O6: one fenced,
  read-only select of id, slug, class and time.
- **O5 is satisfied.** O5 asks for a class-only log line and a needs-attention list of every late row
  whether or not the email went. Both are built, plus a 500 that marks the Vercel run failed and a red
  line when `OPS_ALERT_TO`, the sender or `CRON_SECRET` is missing. Persisting to `ops_audit` was never
  part of O5. `operator_id NOT NULL` is correct: a cron is not an operator, and that column is not
  relaxed to make room for one. Recommended, not required: a stored last-run outcome, so the dashboard
  can say "the last alert failed".
- **The dashboard line "INV-2: the owner must be told within 48 hours" is faithful in substance but
  looser than INV-2.** INV-2's implementation reads "a real email to the business owner". Only the
  owner's notice email stamps `notified_at`. A phone call neither meets INV-2 nor clears the row, and
  "told" invites one. Condition W1 below.

**Conditions (none blocks this push):**

- **W1, by the next change to `dashboard.ts`.** The `cli` text reads "INV-2: the owner's notice email
  must go within 48 hours of the action; the 6-hourly alert lists it too (B3)".
- **W2, before any `action_log` writer of a class other than `site_photos` exists.** `listForOps`
  filters on `site_photos`. INV-2 and O6 cover every `action_log` row. Today the only insert is the
  `site_photos` one in `photos-postgres.ts`, so nothing is missed yet. A Phase 3 Google-class writer
  would be missed silently. Before that writer lands, widen the read in the same commit, with a
  contract test that every class the schema admits is listed.
- **W3, before the first real owner photo promote (joins U2/U7).** Production has `OPS_ALERT_TO` and
  `CRON_SECRET` set, and one scheduled run is seen returning 200 in the Vercel cron log. Vercel Hobby
  runs crons at most once a day and fails a deployment with a more frequent schedule
  (vercel.com/docs/cron-jobs/usage-and-pricing, read 2026-09-27). If the project is on Hobby, the fix
  is Pro or another scheduler calling the same route at least every 6 hours. A daily schedule breaks
  O4 and is never the fix.

**Ruling 2026-09-27 (sprint gg), the funnel copy divergences, the priced-surface rule, and additions
to L10.** Reviewed from `docs/copy-funnel-spec.md` at 8b06ef4 (sections 2, 4, 6, 8.5, 8.6, 9 and 10)
against the shipped strings in the working tree, growth's journal entry of 2026-09-27 (sprint gg),
INV-4, INV-5, INV-14, INV-21, INV-26, INV-27, INV-29 S7 and the notice ruling above. One source read
today. 15 U.S.C. 8403 (ROSCA), read 2026-09-27 at law.cornell.edu: it is unlawful "to charge or
attempt to charge any consumer for any goods or services sold in a transaction effected on the
Internet through a negative option feature" unless the seller "(1) provides text that clearly and
conspicuously discloses all material terms of the transaction before obtaining the consumer's
billing information; (2) obtains a consumer's express informed consent before charging ...; and (3)
provides simple mechanisms for a consumer to stop recurring charges". A plan that renews monthly
until canceled is a negative option feature. Whether an owner buying for his business is a
"consumer" there is not settled here, and the result does not turn on it: FTC Act section 5, 15
U.S.C. 45(a), reaches a feature named on a price card that the buyer does not get, whoever he is.
**Label:** ROSCA's reach is this office's reading; section 5 carries every item below alone.

**1. Checkout line, `src/app/control/checkout/fake/[sessionId]/page.tsx:58`: approved.** "If we
register a domain for you, it goes in your name, not ours." replaces "When this goes live, the domain
is registered in your name." It is the receipt's `domain_line.none` and is imported from
`RECEIPT_NOTICE`'s entries in `src/app/_lib/accounts/notices.ts`, or from one exported constant both
read, never typed; the receipt block and its pin do not change. The comment at `:53-56`, which calls
the retired line primary and gated, changes in the same commit. A test asserts the retired line absent
from `src/`. Wherever this sentence renders (checkout, receipt, and items 5 and 8 below) it is coupled
the INV-26 way: it describes ADR-0013 decisions 1, 2 and 5 and goes in the same commit as any of them.

**2. Landing FAQ "What if I cancel?", `src/app/control/page.tsx:239-240`: the shipped sentence is
withdrawn; growth's proposal A is approved; B is not.** The answer becomes, as three paragraphs as
today: "Cancel from your account. No fee, no notice period.", then `EXPORT_PROFILE`, then the site
sentence (`EXPORT_SITE` until item 8's switch moves every offer surface at once). A claims strictly less than the withdrawn line and
nothing untrue: the customer's own cancel is on the account page, with no fee and no notice period. B
("If your site is ever going to come down after that, we email you the date first.") is true as an
internal rule, item 3 of the notice ruling above, but on a buyer surface it is a promise with no
content, because no minimum lead time exists: a notice a minute before the takedown satisfies
"first", and the buyer hears weeks. B returns only with a decided lead time, reviewed here with the
takedown notice it needs anyway. **This item does not wait for L10.** The withdrawn claim sits on the
public landing page, and the S7 note required it gone in the commit its condition failed, a condition
it never met (see the corrected INV-29 amendment). It lands in the next platform commit to
`page.tsx`, and in any case before sprint gg closes, with a test asserting "everything on the site
as it stands" absent from `src/`.

**3. Account published panel, `src/app/control/account/view.tsx:126-129`: approved with one
condition.** "For now your site is at the private link below. Only people with the link can see it."
Both sentences are true today: the link is the ADR-0008 share-token preview, noindex and 404 without
the token, and the operator's gated view is internal handling, not a person with the link. Condition:
the line renders only when `previewLink` is non-null. `safePreviewLink` returns null when
`PREVIEW_SHARE_SECRET` is unset, and "the link below" would then point at nothing. When a paid site
becomes public this line gains branches read from the domain record, reviewed here, as the receipt's
`domain_line` did. It is a tenant surface making a false promise to test tenants today, so it goes in
the next platform commit to `view.tsx`, and in any case before L10.

**4. Claim page sent state, `src/app/control/claim/[slug]/page.tsx:103-109`: approved.** Heading
"Check your email" unchanged, then: "We sent you a link to sign in. It expires in {ttl_minutes}
minutes. No link yet? Check spam, or ask again below." `{ttl_minutes}` is `MAGIC_LINK_TTL_SECONDS /
60` through the helper the `magic_link` composer uses, throwing on a part minute, never typed. "Ask
again below" is true: the email form renders under the sent state.

**"It works once" is approved as `magic_link` version 2; wiring it is optional.** The condition set in
item 4 of the notice ruling is met: 6ac4b77 records first use before any session and a second use
signs nobody in, postgres fails closed without the store, and the queen proved `consume` live after
0015 (first use true, second false). Version 2 is version 1 with "It works once and " before
"expires", and nothing else. Version 1 stays approved and true, so wiring version 2 is the queen's
call, not a condition. The binding part: the claim page says "It works once" only from the commit
that wires version 2 into the email, and then its middle sentence reads "It works once and expires
in {ttl_minutes} minutes." The page and the email never disagree about it.

**Approved verbatim as transactional notice `magic_link`, version 2**

```text
subject = Your CustomerReady sign-in link
body.1 = Hi,
body.2 = Tap this link to sign in to {business_name}'s CustomerReady account:
body.3 = {link_url}
body.4 = It works once and expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens.
body.5 = CustomerReady, a product of The North.
```

Pin `6ba41739a6615e2d5ceef865130c48263eb5b8199a7dbec7a4ee252c066fbb44`, computed the way the version 1
pin reproduces. Wiring follows the pin rule above: composer entries byte-equal to this block, hash
equal to the pin, `MAGIC_LINK_NOTICE_APPROVED` resting on both, the version 1 block kept as the record.

**5. Landing 8.6 answer 1 (`page.tsx:230-232`) and 8.5 step 3 (`page.tsx:206-210`): re-cut; approved
text below.** Growth is right that offer surfaces describe the offer, and the INV-26 ruling of today
lets the domain clause describe ADR-0013's mechanism there. These two lines do more: they tie a
registration to an event every buyer reaches. "Registered in your name from the day your site goes
live" and "it goes live ... on a domain registered to you" tell every buyer that going live brings a
registration in his name. A buyer who brings his own domain gets none from us, a buyer on a subdomain
gets none at all, and no domain flow exists. That is the checkout line's defect, and the checkout's
fix applies. Step 3 has a second defect under item 7: "pick a plan, and it goes live" is false while
a paid site stays at a private link.

- 8.6 answer 1, question unchanged: "If we register a domain for you, it goes in your name, not ours.
  You can check that at the registrar yourself. If you bring your own, it stays where it is. We never
  hold it. The site and the writing are yours too, and every photo you send us stays yours."
- 8.5 step 3, heading: "It's yours when you say so." Body: "Like it, pick a plan, and it's yours. If
  we register a domain for you, it goes in your name, not ours. Don't like it, close the tab. Nothing
  happens either way." "Goes live" returns to this step, reviewed here, in the commit that makes a
  paid site public at purchase.

**6. Section 9 of the spec, the owner photo upload.** Already approved, with the ruling that did it:

- 9.2, the consent: `site_photos` wording version 1 (INV-14, ruling 2026-09-25) and version 2 (INV-14,
  ruling 2026-09-27), applied.
- 9.6, the dead-link page: approved with its one changed line (INV-14, ruling 2026-09-25, "One line
  changes, in 9.6"), shipped as changed.
- 9.7, the link email: the recommended variant (INV-14, ruling 2026-09-25, condition U7; restated under
  B5, "The link email is already approved (9.7)"). The alternate is not sent. The hand-sent text stays
  held under INV-7 and is not ruled here.
- 9.3's location small print, and 9.5's review sentence with "We'll email you when they're up" (INV-14,
  ruling 2026-09-25, "Growth's two moves are accepted", and the slice B condition).

Ruled now, against `src/app/_lib/photos/copy.ts`, which matches the spec word for word:

- **9.1: approved as drafted.**
- **9.3: approved as drafted**, the six pack lines included; `medical_dental`'s "No patients in any
  photo." stays (INV-12).
- **9.4: approved with one change.** `business_full` reads "Your site already has {n} photos, the most
  we hold. Tell us which ones to take down and we'll make room." `countLive` counts pending and
  approved rows (`photos-postgres.ts`, `review_status in (pending, approved)`), so "your site already
  has" is false while any photo waits for review, and "take down" does not fit a photo that was never
  up. Approved: "We already have {n} photos for your site, the most we hold. Tell us which ones to
  remove and we'll make room.", with `{n}` from `LIVE_OWNER_PHOTOS_PER_TENANT`, never typed. The two
  platform lines outside the spec are approved as shipped: `no_file`, "Pick a photo first, then tap
  Send this photo.", and the unavailable page, "Photo uploads are not switched on yet." and "Nothing
  was sent. Try this link again later."
- **9.5: approved as drafted.** "Reply to the email this link came in, and it comes down" and "ask us
  for a new link" rest on U2 and U7, which already gate every real owner link.

Nothing in section 9 now waits on this office except the 9.7 text message. Growth updates the markers.

**7. The priced-surface rule.** It binds every surface that shows a price or leads to a charge (the tier
ladder wherever it renders, the claim page, the landing page, the preview owner block, the checkout,
the account plan picker) and the receipt.

- **PS1, only what ships at purchase.** A priced surface states as included only what a buyer of that
  tier has on the day he pays, from code live in production that day. The test is the buyer's: if he
  paid now, would he have it now.
- **PS2, later features are labeled, never implied.** Anything planned is left out, or named in a
  separate element beginning "Coming, not included yet:", visibly secondary to the ship line and never
  merged into it.
- **PS3, a Coming line names features and nothing else.** No number, quantity, cadence, date or "soon".
  It names only a feature on `docs/04-roadmap.md` whose path this office has ruled or can rule, and it
  comes off in the same commit that drops the feature or turns its blocker into a refusal: a refused
  Google Business Profile API application removes every Google item from every card.
- **PS4, a higher price names what it adds.** A tier whose ship line adds nothing to a cheaper tier's
  says so on its card, verbatim "Everything in Foundation. Nothing more is included yet." A ladder of
  rising prices otherwise tells the buyer each step buys more.
- **PS5, no recommendation on nothing.** "Our recommendation", or any mark singling out a tier, never
  sits on a tier whose ship line is PS4's. A recommendation is a representation that the tier is the
  better buy, and a tier that costs more and delivers nothing more gives it no basis. **Label:** the
  reasonable-basis requirement is the FTC's advertising substantiation doctrine under section 5, known
  to this office and not re-read today.
- **PS6, the page never contradicts its own card.** No line on a priced surface states as present
  what a card or the ladder line on that surface labels Coming.
- **PS7, the checkout repeats the terms.** The checkout's order summary carries the chosen tier's ship
  line, and the ladder line while it renders, before any billing information is taken (ROSCA (1)).

Growth's section 10.1 rules are PS1 to PS3 in its words and are accepted; PS4 to PS7 are added.

**Section 10.3, ruled.**

- **Ladder line: approved with a change, as two elements.** Ship: "Every plan, today: your site stays
  at a private link. Only people with the link can see it." Coming: "Coming, not included yet: your
  own domain, and your site public on it." Growth's "that only you can share" is not true: anyone with
  the link can forward it, and we hold it. The replacement is item 3's approved sentence, so the two
  surfaces agree. It renders once, above the cards, and comes off in the commit that makes a paid site
  public, which re-rules the domain lines with it.
- **Foundation: approved with a change.** Ship: "A site written for your business from the facts you
  confirm. We host it. We send you a link so you can add photos from your phone." Growth's "your own
  photos" goes: the consent takes photos the owner has the right to share, not only photos he owns,
  and S7 keeps ownership words out of photo lines except its one phrase. Growth's condition binds: if
  L10 is reached before U2 and U7 are met, the photo sentence is cut, not softened. Coming, approved as
  drafted: "Coming, not included yet: your Google Business Profile kept current and posted to, review
  requests to your customers, and a report of your calls and clicks." Review requests, when built, are
  INV-4's: identical wording to every customer, no pre-screen, no incentive, and no SMS before INV-7.
- **Growth: approved as drafted.** Ship: "Everything in Foundation. Nothing more is included yet."
  Coming: "Coming, not included yet: new service pages, drafted replies to your Google reviews, your
  business listed the same way on other directories, and articles for your site."
- **Command: approved with a change.** Ship: "Everything in Foundation. Nothing more is included yet."
  Coming: "Coming, not included yet: sites for more than one location, and more articles." "A report
  of where you show up in map searches around town" is struck under PS3. No data source for it is
  ruled, and the obvious ones are barred or unread: scraping Google search or Maps results is barred
  by the Google terms INV-6 rests on, Places is an identity resolver only (INV-21), and a grid
  vendor's data derives from Google under terms nobody has read. It returns when a source is ruled
  here.
- Growth's note on "review recovery" is binding: that name never reaches a customer surface.
- Shape: `TIER_SUMMARIES` gains a Coming field; the ladder renders the two as separate elements; a test
  asserts the three retired placeholder strings absent from `src/`.

**8. The section 10.5 lines: the rule reaches them, and their domain halves too.** Under PS6 a priced
page cannot say "We do the work" or "we work on it as your manager" while its own ladder labels the
profile work Coming. Growth's note kept the ownership halves whole, but the approved ladder line labels
"your own domain" Coming, so "You own the domain", "Registered in your name, not ours" and "The domain
is registered to you, not to us" on the same page state as present what the page says is not
included. Approved replacements:

- Hero headline, `src/app/control/page.tsx:71`: "The site is yours, and so is your Google profile. We
  build the site and host it."
- Hero panel Domain row, `page.tsx:90`: "If we register a domain for you, it goes in your name, not
  ours."
- Hero panel Google profile row, `page.tsx:98`: "Stays yours. We never ask to own it." INV-5 makes it
  true today and permanently: we request manager access, never owner.
- Claim pitch, `src/app/_lib/accounts/copy.ts:28`: "If we register a domain for you, it goes in your
  name, not ours. The site and the writing are yours, and every photo you send us stays yours. Your
  Google Business Profile stays yours the whole time. Any work we do on it, we do as your manager and
  never as its owner, which is how Google requires anyone who works on your profile to do it."
- Preview owner block, `src/lib/render/html.ts:952`: "If we register a domain for you, it goes in your
  name, not ours. The site and the writing are yours too, and every photo you send us stays yours."

Growth re-cuts, and this office reviews, the proof strip's first cell (`page.tsx:151-152`, "In your
name" and "The domain is registered to you, not to us.") and the panel title "Yours from day one" now
that its Domain row is conditional.

**`EXPORT_SITE` on offer surfaces, amending the INV-26 ruling of today.** "The site, the writing and the
domain are yours." fails PS6 the same way on a page whose ladder says the domain is not included.
Offer surfaces render `EXPORT_SITE_NO_DOMAIN` until a buyer's purchase includes the domain flow
(ADR-0013 built, a registrar selected under the INV-26 revenue-share ruling, INV-27 items 1 to 4), and
then `EXPORT_SITE` returns to them in one commit. One switch, read in one place, so the offer choice
and the tenant choice cannot drift. The ladder line, this switch and the replacements above land in
one commit, so no page ever says both.

**9. Section 10.4: what is a compliance precondition and what is Brendan's.** Prices, and whether
Growth and Command can be bought, are Brendan's. Four things in 10.4 touch this office. (a) PS5: while
Growth's ship line is PS4's, "Our recommendation" comes off it before L10. (b) PS4 and PS7: any tier
left purchasable at a higher price for nothing more carries the PS4 line on its card and on the
checkout. With (a) and (b), three prices for one product is a pricing decision and not a deception.
(c) Billing live before a paid site is public is not barred here, provided the ladder line and item
3's panel line render and nothing on a priced surface says the site goes live or public at purchase
(items 5 and 8). Growth's view that it is a poor deal is a business case, and it is Brendan's.
(d) Foundation's price: nothing.

**Added to L10's list before `BILLING_LIVE_ENABLED` is first set, each by test or by screenshots at 390
and 1280 reviewed here:**

- **L10-gg1.** Items 1, 3, 5 and 8 wired verbatim (item 2 is owed sooner), with every retired string
  asserted absent from `src/`.
- **L10-gg2.** The section 10.3 ladder line and cards as ruled in item 7, ship and Coming as separate
  fields and elements, the placeholders asserted absent; PS4 and PS5 hold for whatever tiers Brendan
  leaves purchasable; PS7 on the checkout; the Foundation photo sentence cut if U2 or U7 is unmet.
- **L10-gg3.** The offer-surface `EXPORT_SITE` switch in item 8, in the same commit as the ladder line.
- **L10-gg4, growth's item 5, the fixed test-mode lines.** Each gets a live version keyed on the billing
  record's own live or test flag, never on an environment guess, and reviewed here: the active state
  line "Billed in test mode. Your site is built and paid for." (`src/app/_lib/accounts/copy.ts:63`);
  "Next renewal (synthetic, test mode): {date}" (`view.tsx`), which becomes the provider's next
  scheduled charge and drops when there is none, as `next_charge_line` does; the receipts list's
  `TEST` marker and tier price (`view.tsx:103`), which become the amount actually paid, as `paid_line`
  does; and the checkout's `TEST_MODE_BANNER`, `CHECKOUT_BUTTON_LABEL` and disabled-card line, whose
  live versions come with the real checkout path. The banner's "starts your site" meets PS1 or goes.
- **L10-gg5, growth's item 6, past due.** "Update your card and we'll try again." (`copy.ts:66`) asks for
  an act the page does not offer. Either a working update-card control ships, proven in Stripe test
  mode, or growth re-cuts the line so it asks for nothing the page cannot do, reviewed here. "Nothing
  on your site changes while we retry." stays only while nothing keyed on `past_due` touches the served
  site (INV-27).
- **L10-gg6, ROSCA (3).** The customer's own cancel, `cancelAction`, stops the subscription through the
  same adapter and gate the live key uses, proven in Stripe test mode, so "Billing stops the moment you
  confirm" is true on the first live charge.
- **L10-gg6 and L10-gg5, amended 2026-10-23 on Brendan's decisions of 2026-10-18 (issue #52; he
  signs off on the wording and migration 0035 on the PR, and this office reviews before merge).** The
  owner's cancel now runs to the end of the paid period: `cancelAction` schedules
  `timing: "at_period_end"` through the same adapter and gate, fires no `subscription.canceled`, and
  the site comes down when Stripe's `customer.subscription.deleted` arrives at the period end and the
  webhook unpublishes. "Billing stops the moment you confirm" is retired everywhere it stood. On a
  failed payment the site stays up while Stripe retries (0035 lets both serving functions answer for
  `past_due`), so L10-gg5's "Nothing on your site changes while we retry." is now true by the serving
  rule. The lines that say so, kept in step (X1):
  - Terms section 8: "Cancel from your account page, any time. No fee, no notice period. You are not
    charged again. Your plan and your site stay up until the end of the period you already paid for,
    then your site comes down." The no-refund line stays as it was.
  - Terms section 9: "If a charge fails, Stripe tries again for about 2 weeks. Your site stays up while
    it does. Update your card from your account page to stop the retries. If the last try fails, your
    plan ends and your site comes down."
  - `CANCEL_TERMS_LINE` at checkout: "Cancel anytime from your account. Your plan and your site run to
    the end of the month you paid for. We do not refund any part of a month you already paid for."
  - Under the account page's cancel button: "Month to month, no retention offer, no fee for canceling.
    You are not charged again. Your plan and your site stay up until the end of the period you already
    paid for."
  - While a cancel is scheduled, the account page shows the approved `site_line.takedown_scheduled`
    line ("Your site stays up until {site_off_on}.") with Stripe's `cancel_at` date, and no second
    cancel button.
  - `AFTER_LAST_RETRY` stays null until Brendan sets "cancel" in the Stripe Dashboard and records the
    date.
  - Open for this office: the `subscription_canceled` notice composes only for a canceled record, so
    no email goes out at the click any more. Whether its approved `at_period_end` and
    `takedown_scheduled` branches go out at the click is a separate decision.
- **Checkout Terms acceptance, added 2026-10-23 (issue #55; Brendan signs off on the wording and
  migration 0036 on the PR).** Directly above the pay button, whenever there is one, in every mode:
  "By paying you agree to our Terms and Privacy notice." with both words linked to
  customerready.app/terms and /privacy. Stripe's own required Terms checkbox
  (`consent_collection[terms_of_service]=required`) is asked for only while `STRIPE_TERMS_URL_SET` is
  `true`, which is set only after the Terms URL is in the Stripe account's public details. The webhook
  stores `consent.terms_of_service`, the checkout's completion time and the Terms version (the
  effective date printed on /terms) in `terms_acceptances` before it saves the plan. Privacy "When you
  pay" names the record.

**What blocks.** Item 2, in the next platform commit to `src/app/control/page.tsx` and before sprint gg
closes. Everything else waits on L10, not on a merge.

**Status 2026-09-27, the sprint gg copy and wave A reviewed before push (rule 6, commits 0854047
and eb059de).** Read against items 1 to 9, PS1 to PS7, L10-gg1 to gg6, the `magic_link` version 2
pin, INV-2, INV-8 O6, W2 and INV-29. The ten named vitest files ran: 193 passed, 21 skipped
(`photos.pg.test.ts`, no scratch database here; the integrations journal records 131 of 131 scratch).
The version 2 block hashes to `6ba41739...fbb44` here as well. Nothing blocks the push.

- **eb059de, PASS WITH CONDITIONS.** Item 2, the blocker, is met: the withdrawn sentence is gone from
  `src/` by test and the answer is proposal A, `EXPORT_PROFILE`, then `OFFER_EXPORT_SITE`. Items 1, 3,
  4, 5, 6 and 8, the ladder line and the three cards are byte-equal to this ruling, each read from one
  constant; item 3's line renders only with a link. PS2: Coming is its own element, smaller and muted,
  under a rule. PS4 and PS5: Growth and Command carry the PS4 line, `mayRecommend` refuses both, and no
  badge or highlight renders, hidden spacer included. PS7: the checkout repeats ship, Coming and the
  ladder line before the button. `magic_link` version 2 is what the email composes, and single use is
  live: the verify route consumes before it creates a session and fails closed without the store. The
  claim page's middle sentence is cut from the wired body.4, so the two cannot disagree.
- **0854047, PASS WITH ONE CONDITION.** W2: no class filter in either adapter, the enum is derived
  from the migrations and parsed with `z.enum`, an unknown class fails loud, and the contract proves
  exactly id, slug, class and performedAt for every class with a canary in payload, action and target.
  Stock deletes: `removeRejected` re-reads the row itself, deletes only a `rejected` row's own keys
  (0011's CHECK puts every library path under its own id; 0011's trigger makes rejected terminal and
  never approved; delete of the row is refused, so its provenance stays). The sweep takes only
  master-less, variant-only directories over an hour old with no row in any status. Deleting rejected
  Pexels bytes is consistent with INV-29: the licence imposes no retention, the record the invariant
  requires is the row, which stays, and a rejected photo is most often a person or a mark we should not
  hold. The two discard reasons change nothing served, so INV-2 owes no notice.

**Conditions (none blocks this push):**

- **GG-H1, before the first stock render (joins S2 to S8).** "Can never delete served bytes" rests on
  `stockMedia.insertFromLibrary` being handed the approved row's own `storagePath`; neither the insert
  nor the schema binds `media.storage_path` to `media.stock_photo_id`. One additive CHECK on `media`,
  `license <> 'pexels' or storage_path like 'stock-photos/' || stock_photo_id::text || '/%'`, with a
  scratch test, closes it. The uncommitted `removeRejected` wiring in `src/app/_lib/media/` is a
  separate rule 6 review.
- **GG-M1, next change to `customer-write-copy.ts`.** Its resend test and comment still prove version
  1; `MAGIC_LINK_NOTICE_APPROVED` rests on the wired block, so they move to `MAGIC_LINK_NOTICE_WIRED`.
- **GG-P1, before L10 (joins L10-gg1).** The three flagged lines, ruled:
  - Preview banner (`html.ts` ~2092), "Not live yet. It goes live when you say so.": reached. The
    preview is a priced surface (the owner block carries the price), and item 9(c) bars any line there
    saying the site goes live at purchase; to a paid tenant on the private link it is false today.
    Approved: "Not public. Only people with the link can see it." The second sentence is
    `PRIVATE_LINK_ONLY`, moved to `html.ts` and re-exported by billing copy, as `DISCLOSURE_GBP` is.
  - Claimed state, "Pick a plan to publish your site.": reached. It sits over the ladder whose line says
    every plan stays at a private link. Approved: "Pick a plan below when you're ready."
  - `DISCLOSURE_GBP`, "the ongoing work": reached by adjacency. In the one sentence about the profile,
    beside a card that labels profile work Coming, "ongoing work" reads as that work. The first
    sentence (INV-5) stays byte for byte. Approved second sentence: "This fee is for the site, the
    writing, and the hosting, not for the profile itself." "The ongoing work" returns, reviewed here,
    in the commit that ships the first Google item off a Coming line.
  - Found in the same pass: the landing FAQ's "We keep your existing pages and their addresses where
    we can, and point the old addresses at the new ones where we cannot." states as present a move onto
    the buyer's domain, which the ladder labels Coming (PS6). Growth re-cuts it or it comes off.
- **Growth's two re-cuts (copy-funnel-spec 8.2 and 8.3), approved verbatim, option A each.** Panel
  title and aria-label: "What we never own". It is true of every row as worded, and for stock photos
  "never own" is exactly INV-29's position. Proof strip cell one: "Yours, not ours" over "The site and
  the writing are yours. We never ask to own your Google profile." No domain word; both claims are true
  today (EXPORT_SITE_NO_DOMAIN's clause, INV-5). Growth's couplings bind as written. Until these land,
  the landing page says both "The domain is registered to you" and "Coming: your own domain"; it is not
  served outside The North until they do.
- **The landing FAQ rankings answer (copy-funnel-spec 8.6, `src/app/control/page.tsx` ~267-269),
  ruled 2026-09-27: growth's proposal A approved verbatim; B is not needed.** The retired sentence, "We
  keep your existing pages and their addresses where we can, and point the old addresses at the new
  ones where we cannot.", becomes: "Today, signing up moves nothing. We don't change anything on your
  current site, and the site we build for you stays at a private link." Each clause is true today:
  purchase publishes nothing and no feature writes to a customer's current site (DISCOVER only reads,
  INV-23); the private link is the ladder line's claim, so PS6 holds. It states what we do, not a
  ranking outcome, so it guarantees no ranking, and "Today" anchors it without implying a date. It
  lands in the platform's next commit to `page.tsx` with a test asserting the retired sentence absent
  from `src/`, and it is part of the gate on serving the landing page outside The North above.
  Coupling: A comes off in the commit that makes a paid site public, with the ladder line; the retired
  sentence returns then only if carrying old addresses and writing redirects are built, reviewed here.

**Ruling 2026-09-27 (sprint hh), the live billing lines and the past-due control
(`docs/copy-funnel-spec.md` 4.1, 6.1, 6.2).** Read against items 5 and 7 of the sprint gg ruling, PS1 to
PS7, L10-gg4 to gg6, the `receipt` block, INV-27 and growth's journal entry of today. No source re-read
today: the Stripe behavior below is growth's reading, dated in the spec, and every point a line rests on
is made a test-mode proof here rather than taken on trust. The uncommitted `portal.ts` is integrations'
rule 6 review, not this one.

**The key: approved.** Each line is chosen by its own object's flag, copied from Stripe's `livemode` on
that object when it is written: the checkout session for 4.1, the subscription record for the state and
renewal lines, each receipt for its own row. Never `BILLING_LIVE_ENABLED`, the key prefix, `NODE_ENV` or
the host. A missing flag renders neither version, and a checkout without one cannot be submitted.
Conditions: (a) the column is added nullable and never defaulted, and a backfill writes it only from
Stripe's own object; (b) a missing flag drops only the mode-worded line, never the cancel control and its
line, `DISCLOSURE_FEE`, `DISCLOSURE_GBP`, the past-due line or the update-card button, which do not vary
by mode and which ROSCA (3) does not let wait on a column; (c) tests for live, test and missing on every
line, and a test record never renders a live line.

**Approved verbatim.**

- **Active state line: live A.** "Your plan is active. Your site is built and paid for." B is not
  approved: it adds a claim about the last payment the page has no need to make. "Paid for" rests on
  `active` being reached only through a paid invoice; the first path of ours that marks an invoice
  uncollectible, adds a trial or applies a credit or coupon brings this line back here.
- **Renewal line.** "Next charge: {next_charge_on}." Byte-equal to `next_charge_line.scheduled`, same
  provider source and `noticeDate`, never computed, dropped in each case growth lists.
- **Receipt row: live A.** "Paid {amount_paid} on {paid_on}, {tier_name} plan." `{tier_name}` is the tier
  of that invoice's own price, never the tenant's current tier; a price that maps to no tier renders the
  row as `paid_line.live` alone, "Paid {amount_paid} on {paid_on}." B is not approved: the row and the
  email say the same thing in the same words.
- **Checkout banner: A,** in body colors. "Next, you enter your card on Stripe's checkout page. Nothing is
  charged until you confirm there." It retires "starts your site" on the live path, which answers gg4's
  last sentence. Embedded checkout, a trial or a deferred first charge brings it back here.
- Amended 2026-11-28, issue #300: the live checkout banner no longer names the card processor. Approved: "Next, you enter your card on a checkout page run by the company that takes card payments. Nothing is charged until you confirm there."
- **Checkout button: A, Continue to Payment.** No live card-fields line, accepted.
- **Back without paying.** "You left the payment page. Nothing was charged." Only when the provider read
  on the cancel return says the session is `open` or `expired`; never on `complete`, a failed read, or a
  URL parameter alone.
- **Past due, retry scheduled: as drafted,** `{next_try_on}` from the open invoice's
  `next_payment_attempt` through `noticeDate`. If the gg5 proof shows a portal card update itself charges
  the open invoice, "on {next_try_on}" becomes "by {next_try_on}", pre-approved, nothing else changed.
- **Past due, read failed: the shipped line,** only while Brendan's after-last-retry setting is cancel or
  unpaid, under which a plan still past due has a retry left. Under left past due a failed read renders
  the no-retry branch. The setting is one constant beside the copy, with the date Brendan set it in
  Stripe, and the fallback reads it.
- **Past due, no retry scheduled.** "Your last payment didn't go through." Approved under cancel or
  unpaid, where it is a short window; under left past due see below.
- **Button, Update your card, and under it** "This opens a page run by Stripe, which handles our card
  payments." Past due only. On return from the portal no "card updated" message renders; the state line
  moves on the webhook alone.
- Amended 2026-11-28, issue #300: the line under Update your card no longer names the card processor. Approved: "This opens a page run by the company that takes card payments."
- **Portal failure: A.** "We couldn't open the card update page. Nothing was changed. Try again later." On
  any refusal or error from the portal session call, the live gate included. B is not approved: we do
  not read the card on file, so "Your card on file is the same" is a claim we cannot check.

**Portal conditions (gg5).** (1) Payment method update on; subscription cancel, subscription update (plan
or quantity), customer information update and any pause feature off. Read-only invoice history may stay.
A portal cancel is a second cancel that skips our confirmation, L6 and `subscription_canceled`; a plan
switch has no approved copy (PS4, PS7). (2) The configuration is checked before every session is created
and a miss refuses; the Dashboard toggle alone is not the control. (3) The lifecycle's live gate, and a
return URL of ours on the control domain. (4) Proof in Stripe test mode: fail a renewal, update the card
in the portal, advance a test clock to the retry, see the new card charged and the record go active; and
the portal page screenshotted at 390 with no cancel or plan control on it.

**ROSCA (2): satisfied by hosted Checkout plus our summary, on checks.** Our summary gives the terms before
billing information (ROSCA (1), PS7), and the click on Stripe's subscribe button, on a page stating the
recurring charge, is express informed consent. Before L10, a session created by the production code and
account settings is screenshotted at 390 and 1280 and reviewed here, showing: (a) the tier name and a
monthly recurring price equal to `DISCLOSURE_FEE`'s, in USD; (b) a total with no tax, fee or line the
summary does not state (if Stripe Tax or anything else adds one, the summary gains a line reviewed here
first); (c) no trial, no promotion code field, no pre-selected add-on; (d) a subscription submit button,
not a one-time "Pay"; (e) text by the button saying future payments are charged until canceled, or, if
Stripe prints none, a `custom_text.submit` line drafted by growth and reviewed here; (f) CustomerReady as
the business name on the page and in the statement descriptor. Brendan checks the first live session
against the screenshots.

**Brendan's decision, after the last retry: all three are compliant, none is free.** Each keeps the
customer's own cancel working from that state (ROSCA (3)) and "Nothing on your site changes" only while
nothing keyed on the state touches the served site (INV-27).

- **Cancel:** the billing-initiated cancel notice, already on L10's list (`subscription_canceled` stays
  `cancelAction` only), and proof that the failed invoice is not collected after the cancel, so the
  canceled line's "You won't be charged again." is true. Fewest new words.
- **Unpaid:** an `unpaid` state in the record and state machine (none today, so the page would misreport),
  its own state line and notice reviewed here, cancel and update-card rendered in it, and no invoice
  accrued while unpaid collected on a card update without a line saying so first.
- **Left past due:** the no-retry branch replaced by a line reviewed here saying what happens to later
  monthly invoices, proven in test mode, and that canceling below stops them; the read-failed fallback
  dropped as above; and a notice each time a renewal fails.

**What this closes.** gg4 and gg5 wording: closed. gg4 closes when the lines are wired on the flags with
tests (a) to (c) and screenshots of live, test and missing at 390 and 1280 reviewed here, the ROSCA (2)
checkout screenshots joining it. gg5 closes on the portal conditions and proof above and the recorded
retry setting. gg6 is untouched. Growth moves the markers in 4.1, 6.1 and 6.2.

**Status 2026-09-27 (sprint hh), rule 6 on da70dcc, the portal session: PASS WITH CONDITIONS.** Portal
conditions 1 and 2 are met in code: the configuration is read before every session (pinned by
`STRIPE_PORTAL_CONFIGURATION_ID` or the account default), held to an allowlist (payment method update
on, invoice history the only other feature tolerated, cancel, plan switch, customer update and any
other enabled feature refuse `portal_misconfigured`), a failed or incomplete read refuses, the checked
id is always sent on the create and a session opened under another is not handed out. Condition 3 is
met: `gatedSecretKey` and `liveBillingEnabled`, the lifecycle's own gate, checked on the id, the
session, the configuration and the answer, and the return URL is https on `CONTROL_DOMAIN` only, with
localhost refused under a live key. Carried to platform's wave B, not blocking this push: the
`sessionId` comes from the signed-in account's own record, never from the request; every refusal,
`live_disabled` included, renders Portal failure A; no "card updated" line on return. Condition 4, the
test-clock proof and the 390 screenshot, is still owed and gg5 stays open. a88ca3c (owner image rule
in `gateRenderedSite`): PASS, recorded under INV-14's standing slice B conditions, which it strengthens.

**Status 2026-09-28 (sprint hh), rule 6 on 7a18cf0 and c382f2d, the live lines and the portal wiring:
7a18cf0 PASS, c382f2d PASS WITH ONE CONDITION.** Every line is verbatim and chosen by its own object's
flag: the record's for the active and renewal lines, each receipt's for its row, the checkout context's
for 4.1; null renders neither, never hides cancel, the disclosures, the past-due line or the button,
and a flagless or test session cannot reach Continue to Payment. Receipts show the invoice's own
`amount_paid` and the tier of its own subscription-line price (null on no match, more than one, or
`has_more`). `openCardUpdate` takes no request, reads the session id from the signed-in slug's record,
and a forged form value is ignored (pinned); every refusal lands on Portal failure A. The Stripe
`invoicePaidEvent` reads only the event type and invoice id and re-reads the invoice and its session.
0018 is nullable, no default, no backfill. `AFTER_LAST_RETRY` null drops the read-failed and no-retry
lines, which is compliant. **Condition, before L10:** `/api/billing/webhook` is unsigned, outside the
middleware, and takes tenant, amount and tier from the body for test events, and `handleBillingEvent`
writes `record.live` from every event, so a forged test POST can set a record's flag and move it from
past due to active. Before BILLING_LIVE_ENABLED that route refuses under DATA_BACKEND=postgres (or goes
when the signed Stripe route lands), the Stripe route hands only the envelope to `invoicePaidEvent`, and
a record's flag, once set, is never changed by an event of the other mode (refuse). **Still owed.**
gg4: the live, test and missing screenshots at 390 and 1280 reviewed here, the ROSCA (2) screenshots of
a production-code session (Stripe `createCheckoutSession` is unbuilt), signed webhook delivery, and the
postgres store holding invoice rows (it refuses them today, the safe side). gg5: condition 4 (test clock
retry after a portal update, portal at 390), which settles "on" or "by", and Brendan's after-last-retry
setting recorded with its date and that branch's needs. gg6: untouched, `cancelAction` through the
Stripe adapter behind the live gate, proven in test mode.

**Amendment 2026-09-28, sign-out revokes its own session row (security M4, 0e8ad5c): PASS, one
condition.** Sign-out now revokes the `ops_sessions` row a write-capable cookie points at, as well as
clearing the cookie, so a copy of that cookie stops admitting at once instead of living out its 12
hours. Clause 5 is amended in place to say so. This is not a new console write and needs no
`ops_audit` row: it acts on no customer, tenant or prospect, it touches only the row that the
presenter's own validly signed cookie names, it can only set `revoked_at` where it is null (the
postgres filter is `id = $1 and revoked_at is null`, a malformed id is a no-op), and its only possible
effect is a refusal. It is the per-session revocation clause 2 asked any replacement design to add,
and the 2026-09-26 foundation already counted a session's own row as a permitted write. The gate on
sign-out stays the signature only, so a revoked or disabled session can still clear its own cookie;
a read session writes nothing but the cookie, as before. A failed revoke still clears the cookie and
logs without the session id. The three read routes now make the same row check as every page
(`operatorSessionIsLive`, second statement), and scan (c) pins it with bites. **Condition S1, before
the next change under `/control/ops` merges: scan (f) pins the method, not only the table.** Today it
lets sign-out's closure reach `accounts-db.ts` and the db entry and bars every `Db` table, but a later
edit calling any other `OpsAccounts` method from sign-out (create a session, disable an operator,
append an audit row) would pass it. The scan fails unless the only `OpsAccounts` call reachable from
the sign-out closure is `revokeSession`, through `revokeSignedOutSession`, with a planted bite. The
code as reviewed calls nothing else, so S1 does not block this push.

**Status 2026-09-28 (sprint ii wave C follow-up): S1 met.** `inv28.test.ts` scan (f) now fails
unless the only `OpsAccounts` call reachable from sign-out is `revokeSession`, through
`revokeSignedOutSession`: no method call elsewhere in the closure (S1a), only that import from
`accounts-db` (S1b), and the revoker's own reach is that one call (S1c). The bites plant an extra
`appendAudit`, a second import, a namespace import, a direct backing call and a raw
`postgresOpsAccounts()` call, and each is refused. Run here: `inv28.test.ts` 35/35.

**Operator Publish and Take offline, `/ops/publishing/act` (clause 5 allowlist addition, issue #98, the ADR-0034 amendment): Ruled 2026-10-28, CustomerReady Product.** Approved as a clause 5 allowlist addition, on these conditions:
- (a) the route's first statement stays `requireWriteOperator()`, and the scan keeps enforcing it;
- (b) same-origin plus the session CSRF token run before any field is read;
- (c) both actions keep the typed-slug confirm;
- (d) one `ops_audit` row per publish attempt and per site taken offline, never including requester contact details;
- (e) only the actions `publish` and `take_offline`, and only the causes `operator_hold` and `owner_takedown_request`. Anything new on this route needs a new entry here.

This ruling covers only the write gate. It does **not** settle the legal questions at the end of this entry (publishing before the business agreed, from preview facts the owner has not confirmed; the notice and take-down wording; the SLA; retention). Those stay with Brendan and block turning `PUBLISH_LIVE` on. Added to the scan's named write routes and form targets with the commit that builds it. The handler (`src/app/_lib/ops/publish-write.ts`) runs `requireWriteOperator`
as the route's first statement, then a same-origin check and the session CSRF token, before it reads
a field. Both verbs change what the public sees, so both take the typed-slug confirm (condition 5); a
mismatch writes nothing.
- `publish`, unclaimed (subscription `none`): the outreach publish, `publishOutreach`. No plan and no
  owner review, because there is no owner yet. Still refused by `PUBLISH_LIVE` before any read, and
  still the QA gate on the publish surface (INV-9, INV-11, the 16 CFR Part 465 review rule), a
  dialable phone (#54), never over a honored take-down (`takedown_requested`), and the outreach content rule: no reviews, no rating, no owner photos. Writes
  `publishing`, `live` and one `publish_events` row, result `outreach`, actor `operator:<id>`.
- `publish`, claimed: the owner's path, `publishSite`, actor `operator:<id>`. Refused unless the
  owner's latest review names this version and these bytes, so ops can republish after a fix and
  never over a stale review.
- `take_offline`: `unpublishTenant` with `operator_hold` or `owner_takedown_request`, to `paused`.
  Billing is not read or written. A request honored this way closes the slug's open
  `takedown_requests` rows.

One `ops_audit` row (`site.publish`, `site.take_offline`) per publish attempt that reached the publish
step and per site taken offline, naming the operator, slug, path and outcome, never a requester's name
or address. No action on a customer's Google, email or SMS, so INV-1 needs no grant (condition 3). The
mutation proof is `publishing/act/route.test.ts`: with the route's gate weakened to `requireOperator`,
five tests go red.

Questions for this office before `PUBLISH_LIVE` turns on, from the amendment: publishing a business's
site before it agreed (use of its name, address and phone, all from preview facts the owner has not
confirmed, ADR-0003); the disclosure and take-down words in `outreach-notice.ts` and
`src/app/control/takedown/[slug]/copy.ts`, both drafts pending legal; the take-down SLA; and a
retention window for `takedown_requests`, which holds a requester's name and email.

**Ruling 2026-09-29 (sprint kk), three prices while two tiers add nothing.** Brendan decided in writing
on 2026-09-29 to keep three prices. Item 9 of the sprint gg ruling already answers whether that is
lawful. With PS4 on the higher cards and at checkout, PS5 keeping any recommendation off them, and PS7,
three prices for one product is a pricing decision and not a deception. Nothing here reverses that. The
landing rebuild opens new places to break it, so the rule gains three clauses and one gate. Section 5
of the FTC Act carries all of it. INV-26 reaches a card only through its domain lines, already ruled.
- **PS8, no step-up framing.** While a tier's ship line is PS4's, nothing on any surface frames it as a
  step up. That covers:
  - "upgrade", "grow into", "for growing businesses", "most popular", "best value" or a crew-size fit;
  - an order, size, colour or position that singles it out;
  - a strike-through, discount, annual price or "save".
  "Plans start at $149" stays approved, because the cards beside it say what the higher prices add.
- **PS9, a tier that is not for sale says so.** A tier may instead be shown "Not open yet" with no
  button. Its price shows only if Brendan has committed to it in writing, and its Coming line obeys
  PS3.
- **PS10, outbound and the page sell the same thing.** The sprint-g standing ruling "Growth is the tier
  outbound sells" is suspended while Growth's ship line is PS4's. No outbound message, landing line or
  FAQ answer pitches or recommends a tier whose ship line is PS4's. PS5 reaches outbound.
- **PS11, the paying buyer sees the same line.** A subscriber on Growth or Command today sees the PS4
  line on the account page and the receipt, not only at checkout. A price change for existing
  subscribers is a material term: it is emailed before the renewal it affects, and it states the cancel
  path.

**What must be true before a higher tier stops carrying the PS4 line (T1 to T5), reviewed here in the
commit that changes its card.**
- **T1.** At least one feature named on its new ship line is live in production for that tier on the
  day of purchase. It is gated by an entitlement read from the subscription's tier, not by an operator
  remembering, and a test proves a Foundation subscriber does not get it and a subscriber to that tier
  does from the first day.
- **T2.** That feature's own invariants hold:
  - Google items need the API approval, INV-1 grants per class, INV-2 notice, INV-3 and INV-5 manager
    access.
  - Drafted review replies need the `reviews` class, and INV-4 governs any review request.
  - Articles and new pages pass INV-9 and INV-15.
  - Directory listings need a provider ruled here (Yelp is out in v1, INV-6).
  - More than one location needs a consent grant per business.
- **T3.** The ship line names that feature and nothing more. Checkout (PS7), the receipt and the account
  page change in the same commit. The Coming line drops the item in that commit (PS3).
- **T4.** Subscribers already on that tier get the feature at the same moment. Nobody pays the higher
  price again to receive it.
- **T5.** Proof that it was delivered to a test tenant end to end: a walkthrough or screenshots, per
  rule 5.

**Amendment 2026-11-16, a sign-in screen instead of the 404 on a signed-out page GET (issue #195):
PENDING this office's review.** Brendan in writing, 2026-11-16 1:13 AM ET, on issue #195: "yes, show
a sign-in link instead of a 404". CustomerReady Product's acceptance is on the issue. **Label:** a
product decision by the owner, not a measured finding; no outside source is cited because none
governs it. It changes clauses 1 and 3 as follows, and nothing else in this invariant.

- **Clause 3, the one new answer.** A GET or HEAD of an ops page (a `page.tsx` under `/control/ops`,
  reached through the `/ops` rewrite) from a visitor with no live operator session gets a sign-in
  screen with a 401: one heading, one line and one link to `/ops/enter`
  (`src/app/control/unauthorized.tsx`). It holds no ops data, no tenant name and no count, imports
  nothing that reads a store, and carries `noindex` as a robots meta and as `X-Robots-Tag`. The check
  still runs first and still reads no store behind the console. Every other refusal is the 404 it
  was: every route handler (the stored-site viewer, its media, the upload thumbnails, every `act`
  write route, sign-out), every method but GET and HEAD, an unsafe or missing page-GET mark, and a
  visitor who carries a well-formed customer account session cookie (the product's "signed-in
  non-operator keeps today's refusal"). `unauthorized()` is called by `requireOperator` alone, and the
  scan pins that. The screen confirms that a console exists at `/ops`; the sign-in form at
  `/ops/enter` already did, and Brendan accepted that in the decision above.
- **Clause 1, the one URL read.** The page asked for rides to the form as `/ops/enter?next=<path>`,
  then in a hidden form field, and a successful sign-in 303s there instead of to `/ops`. It is a page
  path and never a credential: the credential still enters only as the urlencoded body of a POST to
  `/ops/enter`, and the form is still plain HTML with no script. Every reader passes the value
  through `safeOpsReturnPath` (`src/app/_lib/ops/return-path.ts`), which answers a same-origin `/ops`
  path or nothing: an absolute or scheme-relative URL, a backslash, a control character, a fragment,
  any percent escape in the path, a dot or empty segment, a path outside `/ops`, the form itself and
  sign-out are all refused, and a refused value sends the sign-in to `/ops`. The middleware sets the
  page-GET mark itself on every `/ops` request and drops any client-sent copy. The scan's clause (e)
  permits exactly one URL read under `enter/`, written as
  `safeOpsReturnPath(req.nextUrl.searchParams.get(OPS_RETURN_PARAM))`, once, inside GET; a second
  read, a read in POST, an unwrapped read or another parameter fails it, and each is a planted case.
- **Clause 4 and the uniform failure, unchanged.** A refused POST re-renders the plain form without
  the return path, byte for byte the failure it was before. A refusal at the cap never reads the body,
  so carrying the field only on other failures would tell a guesser which refusal they got. The
  400 ms delay, the cap of 100 comparisons in any rolling 24 hours, the shared `OPS_TOKEN` read-only
  path and the absence of any web reset are untouched.
- **Tests.** `require-operator.test.ts` (the sign-in screen for a signed-out page GET, the 404 kept
  for every other case), `return-path.test.ts` (the open-redirect cases), `enter/route.test.ts`
  (carried, honored, dropped, and the failure unchanged), `middleware.test.ts` (the mark on GET and
  HEAD only, never passed through from a client) and `inv28.test.ts` (clause (e) as amended, and the
  `unauthorized()` caller and screen-import pins).

**Ruling 2026-11-17 (issue #251), a paused plan's site is offline: the pause notice version 2 and
the paused account line.** Status: **PROPOSED on the #251 draft PR, pending Brendan's legal approval
(`approval: legal`).** The PR does not merge without it. Until it merges, version 1 above stays the
wording on main.

Why. ADR-0034 decision 9 takes a paused plan's site off its public address, and the operator pause
has done that since publishing shipped (`customer-write.ts`, `unpublishTenant(slug, "paused")`).
Issue #251 makes a pause started in Stripe do the same, through the billing webhook, and brings the
site back on resume through the one publish step. Version 1's body.4 and the account page's paused
line say the site stays up, which is false of the public address once `PUBLISH_LIVE` is on. This
supersedes the 2026-09-27 ruling's "An operator pause keeps the site up: approved" for the public
address: the private link keeps working, the public site does not. Nothing about charges changes:
the pause is still `pause_collection` with `void` (L4), and body.3 is unchanged.

The return is conditional, and the words say so. The resume brings the site back only through the
publish step, which accepts the owner's existing review only while it names the same version and
bytes. If the site changed while paused (a regenerate, a photo, a fact), the step refuses until the
owner reviews the new version, and the business record shows the refusal to ops. So the lines say
"offline until your plan turns back on" and "If your site changed while it was paused, it can go back up
after you review it." A site ops took offline during the pause (a hold or a take-down request), or one
with a take-down request still open, does not come back on resume at all. That is ops' decision. The
lines promise only that the site is offline at least until the plan turns back on, not a return in
every case.

**Approved verbatim as transactional notice `subscription_paused_by_operator`, version 2**

```text
subject = Your CustomerReady plan is paused
body.1 = Hi,
body.2 = {reason_line}
body.3 = You won't be charged for the time it's paused.
body.4 = Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link to the site still works.
body.5 = {resume_line}
body.6 = If you have a question, or this looks wrong, reply to this email.
body.7 = {test_line}
body.8 = CustomerReady, a product of The North.
reason_line.customer_request = We paused {business_name}'s {tier_name} plan on {paused_on}, as you asked.
reason_line.billing_question = We paused {business_name}'s {tier_name} plan on {paused_on} while we look into a question about your bill.
resume_line.until_resumed = To turn your plan back on, reply to this email. Once it's back on, you're charged on your usual billing date again.
resume_line.resumes_on = Your plan turns back on by itself on {resumes_on}. After that, you're charged on your usual billing date again. To turn it back on sooner, reply to this email.
test_line.test = This is a test. No real card was ever charged.
```

Pin `488168ec3304b615da9770ede7b8a25f09469e833ddd2a16932d12617831316e`. Only body.4 differs from
version 1. The email's site fact becomes `offline_while_paused`, the only branch; `stays_up` is
retired and not representable.

**The account page's paused line** (`ACCOUNT_STATE_COPY.paused`, `src/app/_lib/accounts/copy.ts`)
becomes: "Your plan is paused. You won't be charged for the time it's paused. Your public site is
offline until your plan turns back on. If your site changed while it was paused, it can go back up
after you review it. Your private link still works." It replaces "Your plan is paused. You won't be
charged for the time it's paused, and your site stays up."

**The cancel fine print while paused** (`CANCEL_BUTTON_FINE_PRINT_PAUSED`, same file, shown under the
cancel button only when the account reads paused): "Month to month, no retention offer, no fee for
canceling. You are not charged again. Your plan ends at the end of the current billing period, and your
public site stays offline." Every other state keeps `CANCEL_BUTTON_FINE_PRINT` unchanged, whose
"Your plan and your site stay up until the end of the period you already paid for." is false of a
paused plan. A cancel while paused runs to the period end (the account page's cancel is
`at_period_end`, issue #52), nothing is charged meanwhile (`void`, L4), and the site stays at the
private link only.

The Help tab's cancel card (`src/app/control/account/portal/portal-view.tsx`, from #247) shows the
same paused line while the plan is paused, and the general line otherwise. Both cancel lines also show
the paused line while the plan runs but ops holds the public site offline (the held cases below),
since "your site stay up" is false then too.

**The owner's held lines** (`HELD_HEADING` and `HELD_LINES`, `src/app/_lib/publish/copy.ts`, shown on
/account in place of the review form, and as the answer to a refused Confirm and publish). After a
resume, the owner's publish refuses while ops holds the site, while it is down at the business's
request, or while a take-down request is open; only an operator puts it back up. Heading: "Your public
site is offline". Lines:

- ops hold: "We took your site offline for now, so it can't go public from here. Your private link
  still works. If you have a question, contact us."
- take-down: "We took your site offline because we got a request to remove it. It can't go public
  from here. Contact us to put it back up. Your private link still works."
- open take-down request: "We got a request to take your site down, and we're looking into it. Your
  site can't go public from here until we're done. Your private link still works."

None names who asked (the request may not be the owner's), and none says when it comes back.

**Where these lines also show** (no new wording). The account portal's Overview shows the paused line
under Plan, as Plan & domain does, and while a site is held its site card reads the same held line as
My site's offline box (My site says it once, in that box). On Overview a paused plan or a held site
has no next step other than confirming facts an operator changed, and no change request link.

**When the pause notice goes out** (compliance conditions 2 and 3 of the review at 35d6427). The
console's pause holds the notice when the take-down fails (`held_unpublish_failed`), because the
notice says the public site is offline; the repeat pause retries the take-down and sends it once the
site is down. A pause made in the Stripe Dashboard sends nothing; ops Home lists it as a pause notice
owed, and the console's pause sends the same approved notice. Ops pauses only from the console
(`docs/12-go-live.md` section 5, ADR-0034 decision 24).

**This office's review.** The compliance officer reviewed head 35d6427 on the #251 PR (PASS WITH
CONDITIONS); a review at the final head is owed. The "Compliance read" in the PR body is the
implementing session's own read, not this office's. This entry stays PROPOSED until Brendan approves
it in writing.

**Amendment 2026-12-09, the domain line (approved by Brendan via SIC).** We do not offer domain
registration, so `DOMAIN_IF_WE_REGISTER` (sprint gg items 1, 5 and 8, and the receipt's
`domain_line.none`) no longer promises where a domain we register would go. Before: "If we register a
domain for you, it goes in your name, not ours." After: "We do not offer domain registration yet." It
matches Terms section 7 as amended on 2026-12-09 (#537). Every surface reads the one constant, so the
checkout line, the billing page, the receipt email, the claim pitch and the preview owner block change
with it, and every other word around it is unchanged. The homepage answer "Who owns the domain?" now
reads: "We do not offer domain registration yet. You can check that at the registrar yourself. If you
bring your own, it stays where it is. We never hold it. The site and the writing are yours too, and
every photo you send us stays yours." The claim pitch's first paragraph now reads: "We do not offer
domain registration yet. The site and the writing are yours, and every photo you send us stays yours.
Your Google Business Profile stays yours the whole time. Any work we do on it, we do as your manager
and never as its owner, which is how Google requires anyone who works on your profile to do it."
`domain_line.registered` is unchanged and still unused: no domain is registered through us.

The receipt changes with it, as a new version: `receipt` version 2 is version 1 with
`domain_line.none` changed to the new line, and nothing else. Version 1 stays below its marker as the
record; the receipt email composes version 2.

**Approved verbatim as transactional notice `receipt`, version 2**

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
domain_line.none = We do not offer domain registration yet.
```

Pin `73887c383774202fa359491a479898a99170e73ed604f6571310bbc67ba49750`, computed the way the version 1 pin reproduces.

## INV-29: Stock photography is Pexels only, self-hosted, credited, never representational, and never called the customer's

**Sources, all read 2026-09-25.** The method is given for each source because it sets the label.
"Raw" means the page's own HTML was downloaded and read as text. "Fetch tool" means the page refused
direct download (an HTTP 401 or 403 bot wall) and was read through a tool that returns extracted
text, with the quoted clauses requested word for word.

- Unsplash API Guidelines, help.unsplash.com/en/articles/2511245-unsplash-api-guidelines, and its
  four sub-articles (attribution 2511315, high-quality authentic experiences 2511256, hotlinking
  2511271, triggering a download 2511258), each dated "July 27, 2026" on the page. Raw.
- Unsplash API documentation, unsplash.com/documentation, "Guidelines & Crediting" and
  "Hotlinking". Raw.
- Unsplash API Terms, unsplash.com/api-terms, sections 4 to 10 reproduced in full, plus 11 and 19.
  Fetch tool. The page carries no "last updated" date.
- Unsplash Terms and Unsplash License, unsplash.com/terms and unsplash.com/license. Fetch tool. No
  date on either.
- Unsplash+ License, unsplash.com/plus/license. Fetch tool, summary only. Unsplash+ Subscription
  Terms: **unread**.
- Pexels Terms of Service, pexels.com/terms-of-service, "Last updated: November 15th, 2024". Fetch
  tool: the grant paragraph reproduced in full, the prohibited uses as exact short quotes.
- Pexels License summary, pexels.com/license. Fetch tool.
- Pexels API documentation, pexels.com/api/documentation, the Guidelines section, and pexels.com/api.
  Fetch tool. **This office found no separate Pexels API terms document.** Neither page links one,
  and pexels.com/api points to the general Terms of Service, so the API is governed by those Terms
  plus the Guidelines. Help article "Can I use the photos and videos for a commercial project?":
  **unread** (403).
- Pixabay API documentation, pixabay.com/api/docs. Raw.
- Pixabay Terms of Service, pixabay.com/service/terms, "Last updated: November 18, 2024". Fetch tool,
  exact short quotes only; the tool declined a full reproduction. Pixabay Content License summary
  and FAQ: fetch tool.
- 17 U.S.C. 1202(b) and (c), law.cornell.edu/uscode/text/17/1202. Fetch tool.
- Internal: INV-9, INV-12, INV-14, INV-15, INV-26, INV-27; ADR-0007; ADR-0019 decisions 5, 6 and 7
  (proposed; if Brendan rejects it, the fields and the review step below bind whatever replaces it);
  docs/05 rule 6; docs/09; `src/lib/photos/slots.ts`.

**Labels.** Verified: quoted from a source above as read that day. Reported: stated by a source this
office read only in summary, or by a secondary source. Inferred: this office's reading, which counsel
may overrule.

### The ruling by provider

**Unsplash: refused for v1, through the API and through website download alike.** Verified, API
Terms section 6: "you must directly use or embed the related image URLs returned by the API in your
Developer Apps (generally referred to as "hotlinking")", and "Failure to do any of the foregoing in
this Section 6 will constitute a material breach of these API Terms." Section 9: "each time you or
your Developer App displays an Image, your Developer App must attribute Unsplash, the Unsplash
photographer, and contain a link back to the photographer's Unsplash profile." Section 8: images come
under the Unsplash License "except that, if you receive Unsplash's prior written consent, you
additionally have the right to sublicense your rights". Section 11, as returned: "Your right to access
and use the APIs is a privilege, which may be revoked at any time, with or without notice." The
Guidelines add "The API is to be used for non-automated, high-quality, and authentic experiences",
and name one exit from hotlinking: "contact our API team for a potential photo views beacon
alternative."

Four conflicts, any one of them sufficient:

1. Hotlinking breaks ADR-0019 decision 5 (no third-party URL is ever a media pointer) and decision 7
   (AVIF and WebP variants served from our own origin), and spends the performance budget on
   someone else's CDN.
2. It breaks the customer's independence after export. A hotlinked image is served by Unsplash under
   our API application's identifier, on access Unsplash may revoke "with or without notice". A
   customer who leaves keeps a site whose photos hang on an account that is ours. INV-27's "a real
   export rather than a licence to their own copy" cannot be met by an image the customer does not
   hold.
3. On a `medical_dental` site it is a third-party tracker. Verified, section 6: Unsplash "may track
   user views, downloads, searches and likes of Images within your Developer Apps via the image URLs",
   and links its identifier with "Client IP address". INV-12 bars third-party tags on any page
   carrying a condition, a symptom or an appointment form, and a hotlinked image there is one.
4. Our selection is automated, and the Guidelines say non-automated.

Downloading from unsplash.com under the website licence instead is not a way round this. A product
that selects programmatically, fed by manual downloads so as not to carry the API's duties, is
avoiding the terms written for programmatic use (inferred). **The path back** is the one backlog 8c
already names: Unsplash's written consent to self-hosting with a view beacon, to a sublicense under
section 8, and to an attribution form on customer sites. **Unsplash+** is paid, so it sits outside a
brief for free photos; its licence reportedly bars use "in digital templates", and its subscription
terms are unread. It is not considered further here.

**Pexels: approved for v1, on the conditions below.** Verified, Terms of Service: "when you download
any Content that is not CC0 Content from the Service, we grant you an irrevocable, worldwide,
perpetual (or as long as allowed by law), non-exclusive and royalty-free right to download, use,
copy, modify or adapt the Content for commercial or non-commercial purposes ("Content License" or
"Pexels License"). The rights granted are non-exclusive, meaning that we may also grant other users
the same rights in the same Content." Nothing in the API documentation or on the API page requires
hotlinking or says where files must be served from (absence verified on both pages as returned).
API Guidelines, verified: "Whenever you are doing an API request make sure to show a prominent link
to Pexels" and "Always credit our photographers when possible (e.g. "Photo by John Doe on Pexels")."
Prohibited uses, verified, four of which reach us: "If Content depicts any trademarks, logos or brands
(whether two- or three-dimensional), you cannot use that Content for commercial purposes"; "You cannot
use Content in a misleading or deceptive way"; no use "suggesting that any depicted person, brand,
organization or other third party endorses or is affiliated with you or your goods or services,
unless permission has been granted"; and "You cannot sell or distribute the Content (either in digital
or physical form) on a Standalone basis", Standalone meaning "where no creative effort has been
applied to the Content and it remains in substantially the same form as it exists on the Service."
Pexels also warns that content may carry rights it does not license, "including but not limited to
identifiable people, logos, brands of all kinds (whether two- or three- dimensional), goods or
services, buildings and architecture".

**Pixabay: not approved for v1. Deferred, not refused on licence grounds.** Its content terms read
substantially as Pexels' do (verified short quotes: the same irrevocable, perpetual grant; the same
Standalone, trademark and misleading-use bars), and its API wants what we want on storage, verified:
"permanent hotlinking of images (using Pixabay URLs in your app) is not allowed. If you intend to use
the images, please download them to your server first." Two things defer it. Verified: "the API is
made for real human requests; do not send lots of automated queries. Systematic mass downloads are not
allowed", which a pipeline searching once per generation does not plainly meet. And the default API
returns at most `largeImageURL`, "a maximum width/height of 1280px"; full resolution needs an account
"approved for full API access", and 1280 is under ADR-0019's 1600 px hero floor and its 1920 variant.
Revisit when Pixabay grants full API access in writing and either confirms pipeline use in writing or
selection becomes operator-initiated. A second free provider adds no legal reach Pexels lacks, so
nothing waits on it.

### Our shape, answered for Pexels

1. **The North placing a photo on a customer's site.** The grant runs to whoever downloads, for
   "commercial or non-commercial purposes", with no carve-out for work done for another business.
   Placing a photo on a site we build and operate for a customer is use within that grant (inferred).
   Pexels' help center reportedly says the same of commercial and client work; the article itself
   returned 403 and is unread.
2. **Sublicense.** Pexels grants none to downloaders. Every "sub-license" in its Terms concerns
   uploads to Pexels or Pexels' own software (verified). **So our shape must not need one, and it
   does not have to.** The Content License is offered free to anyone who downloads the photo, so the
   customer's continuing right after leaving is theirs to take directly from Pexels, one download from
   the photo's own page, and the export tells them so. While we operate the site the use is ours,
   under our grant (inferred; counsel item P1).
3. **Handing the files over in an export.** "Distribute" is not among the granted verbs, and the bar
   is on distribution "on a Standalone basis". Photos shipped inside the exported site, as part of a
   work into which creative effort went, are not standalone (inferred from the definition). **The
   export never ships stock as a separate photo pack**, a loose folder, or a gallery of originals.
4. **What the customer is told.** Stock photos are neither theirs nor ours. They are licensed from
   Pexels, non-exclusively, so a competitor may use the same photo. The licence clears no person, mark
   or building a photo shows. Any claim that the photos on the site belong to the customer is
   withdrawn wherever a stock photo is present; see the copy coupling below.
5. **If Pexels changes its terms.** The grant is "irrevocable" and "perpetual". Revised Terms bind
   whoever continues to use the Service (reported, fetch tool summary). No clause addresses content
   already downloaded (absence verified as returned). **This office's position, labelled as a
   position:** each photo is held under the terms version recorded at its download, which is why the
   version is recorded. A changed "Last updated" line stops new downloads until this office has re-read
   the Terms; photos already placed stay.

### Placement bounds

The queen's prior is confirmed and tightened. The test, applied to every stock photo in every
position: **would a reasonable visitor read this image as showing this business's own work, results,
people, customers, premises, vehicles, equipment or location?** If yes, it is refused wherever it
would sit. That is INV-9's harm in pixels, an invented proof, and it is Pexels' own bar on misleading
use and on implying a depicted person "is affiliated with you".

1. **Stock never fills an owner slot and is never a fallback for one.** Every `SlotKind` in
   `src/lib/photos/slots.ts` (hero, job_before, job_after, crew, person, interior, exterior, product)
   asks for the business's own truck, crew, premises, work or people. An unfilled owner slot stays the
   designed plate. docs/05 rule 6 stands: never a stock photo of a stranger's house.
2. **Stock fills only positions that exist for it:** a non-representational slot kind the architect
   names (atmosphere, texture, section backdrop), placed by the renderer's fixed per-pack map. A model
   never picks the photo, the query or the position (ADR-0007). Search subjects come from a per-pack
   allowlist.
3. **Barred content, in any position:** any identifiable person, at any size, because on a small
   business's site every person reads as staff or a customer; any visible trademark, logo, brand or
   lettering, on vehicles included; any identifiable building, home or storefront; any finished result
   of the trade the site sells (a new roof on a roofer's site, a clean install on a plumber's); anything
   that could pass for a before or an after; any work of art.
4. **Never beside a claim.** No stock photo sits in, beside or as the visual of a review, testimonial,
   quote, person's name, licence number, certification, service-area town, job caption or statistic.
   Alt text for stock comes from a template, describes only what is in frame, and never contains the
   business name, "we", "our", a place name or a claim; never from a model (ADR-0019 decision 5).
5. **Never counted as proof.** A stock photo never satisfies `localPhoto` in `canPublishCityPage`
   (INV-15), a pack's required proof or photo readiness; never enters JSON-LD `image` or `logo` or the
   `og:image`; and is never pushed to a Google Business Profile.
6. **Credited on the page.** Every page rendering a stock photo carries a visible credit, "Photo by
   {photographer} on Pexels", linking to the photo's Pexels page, because crediting on a web page is
   possible and the Guidelines ask for it when possible. The "prominent link to Pexels" the Guidelines
   tie to an API request goes on the back-house surface where search results are shown.

   **Amendment 2026-09-26, no visible credit on customer pages.** Brendan, in writing, 2026-09-26:
   "No credit is needed on the images; I'm not reselling them and it adds too much bloat to the
   website." Accepted, and not as a rule 6 override: the line was this office's choice, not a term of
   the licence. The Pexels Terms, read 2026-09-25, say "You do not need to credit Pexels or the
   contributor of Content when you use it", and the Guidelines' "Always credit our photographers when
   possible" is a request, not a condition of use. From this date no rendered customer page carries
   the "Photo by {photographer} on Pexels" line. What the line stood beside stays, because it carries
   the real duties: the photographer's name and the Pexels page URL written into every stock variant
   (S8), which is where the author information lives for 17 U.S.C. 1202; the full provenance on every
   `media` and `stock_photos` row; and the "prominent link to Pexels" on the back-house and CLI
   surfaces where search results show, which is what the Guidelines tie to an API request. The export
   credits file is unchanged, and it is now the only place the customer is told which photos are stock
   and not his, so P2 is the load-bearing disclosure. The credit template stays the one credit string
   wherever a credit is composed, the export file included. Bounds 1 to 5, 7 and 8 do not move: the
   visible line was never what kept a stock photo from posing as the business's own. If The North ever
   asks Pexels to lift the default rate limit, which the API page reportedly ties to showing
   "acceptable attribution", this office re-reads the terms before that request goes out.

7. **Reviewed before render.** Stock goes through ADR-0019 decision 6 unchanged: only `approved`
   renders, approval is a named operator act, and approving a stock photo attests that item 3 holds. A
   face in the background, a logo on a distant truck and a house number are not reliably machine-caught.

   **Ruling 2026-09-25, bound 7 and ADR-0020's library.** Per-photo, per-pack approval copied onto
   each tenant row meets bound 7. Every clause of item 3 but one is a property of the photo alone, so
   one careful review is the same review as many hurried ones, and it is recorded: the tenant row
   carries `reviewed_at`, `reviewed_by` and a non-null `stock_photo_id` pointing at the library row
   whose attestation names the operator, the pack and its trades. Rows are minted only from library
   rows `approved` at mint time, and a later withdrawal reaches served sites through P3. The one
   clause relative to the tenant is "a finished result of the trade the site sells", which the pack
   attestation covers only for the pack's example trades, while the planner places tenants whose
   trade is not among them. The addition, mechanical and with no per-tenant human act: each allowlist
   subject declares the nouns naming what is in its frame, and DRESS skips a library photo for a
   tenant when any of that tenant's confirmed service names in `business_facts` contains one of those
   nouns as a whole word, case-insensitive; the position then renders without stock. Tested with a
   tenant whose service matches (skipped) and one whose does not (placed). It lands with the
   placement stage, before the first stock render.

   **Clarification 2026-09-25, T1 order.** The filter runs on the candidate set before the rendezvous
   pick: a library photo that matches is never picked, the pick runs over the approved photos that
   clear T1, and the position renders without stock only when none clears.
8. **Stock enters a site at generation, before publish.** Adding or swapping stock on a published site
   is a change to a live customer site made by us. That path is not built in v1; when it is designed it
   records the customer's agreement the way ADR-0019 records a photo grant, as a consent class on the
   ledger with an `action_log` row, and this office reviews it.

### What `media.license` records, per stock photo

`license = 'pexels'`, the existing value in 0001, and for that value, NOT NULL by CHECK so that an
insert missing any of them fails:

- `provider_photo_id`, the Pexels id, indexed across tenants so that a takedown finds every site using it;
- `provider_page_url`, the photo's page on pexels.com;
- `photographer_name` and `photographer_url`, as the API returned them;
- `license_name`, "Pexels License", or "CC0 1.0" where Pexels marks the photo CC0;
- `terms_url`, https://www.pexels.com/terms-of-service/;
- `terms_version`, the Terms' own line, today "Last updated: November 15th, 2024", pinned as a constant
  in the adapter and changed only with this office's re-read;
- `terms_read_on`, the date this office read that version, today 2026-09-25;
- `retrieved_at`, when the bytes were downloaded;
- `source_url` and `source_sha256`, the URL fetched and the hash of the bytes as received, before
  re-encoding. Provenance only: never rendered and never a pointer, so ADR-0019 decision 5's CHECK
  holds;
- `review_status`, `reviewed_at` and `reviewed_by`, per ADR-0019 decision 5.

`consent_grant_id` stays null: a stock row never borrows an owner's `site_photos` grant. Columns or a
checked jsonb is the architect's call; the fields and the refusal are this invariant's. A cross-tenant
cache of downloaded files is permitted if each tenant's media row carries its own full record.

**Metadata.** ADR-0019's re-encode copies no metadata, which is right for an owner's photo. For a stock
photo, the embedded author and source can be copyright management information: 17 U.S.C. 1202(c)
includes "The name of, and other identifying information about, the author of a work", and 1202(b)
bars removing it "without the authority of the copyright owner or the law". The knowledge element in 1202(b) keeps the exposure small (inferred). Since 2026-09-26 no visible
credit sits beside it, so the embedded author and source below are the whole answer, and S8 stays
mandatory. The cure is smaller: after the
sanitizing re-encode, the pipeline writes the photographer's name and the Pexels page URL into every
stock variant from our own record. Nothing uploader-chosen is copied, so the sanitizer property holds.

### What the export carries

The stock photos, inside the site, as served. Beside them one plain file listing each stock photo with
provider, photographer, Pexels page, licence name, terms version and download date, and saying, in these
terms or plainer: these photos are not yours and not ours; they are licensed from Pexels under the
Pexels License, which is free and not exclusive, so others may use the same photos; the licence does not
cover any person, logo or building a photo shows; to hold the licence in your own name, download each
photo from its Pexels page listed here, which is free. Owner photos are listed separately, as the
customer's. Export documentation never calls a stock photo the customer's. INV-27 governs the export
mechanism, and nothing here gates it.

### The ownership claim, coupled the INV-26 way

"The photos are yours" is false for a stock photo, and so is the claim that everything on the site goes
in the customer's name. Four shipped strings make that claim today: `src/lib/render/html.ts:712`, the
owner block on every preview home page ("So does the site and everything on it.");
`src/app/_lib/accounts/copy.ts:29`, the claim pitch ("The site, the writing and the photos are
yours."); `src/app/control/page.tsx:73`, the "Yours from day one" card ("The pages, the writing, the
photos."); and `src/app/control/page.tsx:172` ("The site, the writing and the photos are yours too.").
**Before the first stock photo renders on any preview, growth rewrites those four to claim the owner's
photos only, and this office reviews the rewrite.** The wording is growth's. The rule is that no surface
says or implies the customer owns a photo they do not own. The "you keep ... everything on the site as
it stands today" lines (`copy.ts:125`, `page.tsx:180`) may stand, because the export ships the stock
files and the customer may take the licence directly (inferred); they are withdrawn in the same commit
if either stops being true. docs/copy-funnel-spec.md sections 1, 2 and 8.6 change with the strings.

**Amendment 2026-09-25, S7 reviewed.** A fifth string makes the same claim and was missing from the
list above: `EXPORT_SITE` in `src/lib/render/html.ts`, "The site, its content and the domain are
yours.", which renders directly after the rewritten line on the preview owner block, the claim page
and the landing FAQ, and on the account page and cancel confirmation. "Its content," read the way a
buyer reads it, includes every image on the site. It becomes "The site, the writing and the domain
are yours. Ask and we export them to you." The domain clause and its INV-26 gating on ADR-0013
decisions 1, 2 and 5 are untouched, no time window is added, and the INV-27 flag on "Ask" stands.
The only photo claim any funnel surface makes is "every photo you send us stays yours." It rests on
the `site_photos` consent wording taking a permission and never ownership, with takedown on request
(ADR-0019 decision 4, proposed; if rejected, whatever consent wording replaces it). If that wording
ever takes more, every such line is withdrawn in the same commit. The funnel never calls a stock
photo the customer's; this does not reach the bound 6 credit line or the export credits file, which
name Pexels by rule. The proposed 8.6 sentence "Every photo of your work or your people came from
you." is held: it states as a guarantee what bounds 1 and 3 enforce by per-pack human attestation,
and "your work" and "your people" are wider than bound 3's finished result and identifiable person.
It returns only as its own commit, reviewed by this office, after S4 and S5 are merged and green.

**Amendment 2026-09-27, `CANCELED_KEEPS` withdrawn.** The "may stand" allowance above for the
`copy.ts:125` line is spent; see INV-26, ruling 2026-09-27. **Corrected 2026-09-27, sprint gg: this
amendment said the `page.tsx:180` line it also named no longer existed in the tree. That was wrong.**
It moved, and it still ships as the landing FAQ answer to "What if I cancel?" at
`src/app/control/page.tsx:239-240`: "You keep the domain, the Google Business Profile, and everything
on the site as it stands that day." It is withdrawn on the same ground. The allowance rested on the
export shipping the stock files and a credits file, and that condition does not depend on the
surface: it fails on an offer surface for the reason it fails on a tenant surface. Its replacement is
approved under INV-28, ruling 2026-09-27 (sprint gg), item 2, and is owed before sprint gg closes. No
"you keep ... everything on the site" line ships anywhere until INV-29 P2 and the export flow exist
and this office reviews the line again.

### Conditions

**Before the first stock photo renders on any preview shown outside The North:**

- **S1, adapter review (rule 6).** This office reviews the built adapter before merge. Pexels is the only
  live provider; Unsplash and Pixabay exist, if at all, as stubs that refuse. The key is
  `PEXELS_API_KEY`, server-only, never `VERCEL_`-prefixed, never in a client bundle. An Unsplash or
  Pixabay key is not wired. **Status 2026-09-25: met on the adapter as read in the working tree**
  (`src/lib/providers/stock/` pexels, guard, live, provenance, types, fake, index, log and their
  tests; `.env.example`), conditional on the terms-age refusal (amendment below) landing in the same
  commit. `RULED_PROFILES` is exactly `pexels`; `STOCK_PROVIDER` naming Unsplash or Pixabay refuses
  with every plausible key set; the key is read from `PEXELS_API_KEY` alone, sent only to
  api.pexels.com, never to the image host, and never appears in an error or a log; bytes come from
  images.pexels.com with redirects refused and are stored, never hotlinked; every record carries the
  pinned terms URL, version and read date, the fetched URL and its hash. The suite (118) and this
  office's ten probes passed. S1 covers the adapter only: S2 to S6 and S8 still gate the first stock
  render.
- **S2, no third-party image URL reaches a page.** The QA gate fails any `img`, `srcset`, `picture`
  source or CSS `url()` whose host is not our origin, proven with a planted Pexels URL.
- **S3, provenance refuses.** A `pexels` media row missing any field above fails to insert, by test
  against the migration.
- **S4, review.** Only approved stock renders; approval is a named act carrying the item 3 attestation;
  no auto-approve path exists, by test.
- **S5, placement.** Tests that no stock media resolves into an owner `SlotKind`; that stock never
  enters JSON-LD `image` or `logo`, `og:image`, `canPublishCityPage` or readiness; that no stock image
  renders inside a review or testimonial component; and that the stock alt template never yields the
  business name, "we", "our" or a place.
- **S6, credit.** Retired 2026-09-26 by the bound 6 amendment. The rendered gate drops only the credit
  anchor requirement. Its other stock checks stand: images only inside the band, a placement record
  for every band, and a media row match on id and alt. Generated copy that names Pexels still blocks
  (`stock-credit-in-copy`), because a model never writes a credit.
- **S7, the ownership strings** rewritten and reviewed, as above. **Status 2026-09-25: wording
  approved** for the four strings and `EXPORT_SITE` (amendment above). Met when the designer's
  wave-2 commit applies the approved text verbatim to the owner block and `EXPORT_SITE` in
  `html.ts`, `copy.ts:29`, and `page.tsx:66-74` and `:172`, with the pin at `html.test.ts:305`
  updated to assert the retired string absent. No stock photo renders on a preview shown outside
  The North before that commit lands.
- **S8, metadata.** Photographer and source written into every stock variant, by a test that reads them
  back.

**Before the first published site carrying a stock photo:**

- **P1.** Counsel answers the checklist item for this invariant, or stock is stripped at publish and
  those positions render without it.
- **P2.** The export carries the credits file above from the day the export flow ships (INV-27).
- **P3.** A takedown path: one command lists every tenant using a given `provider_photo_id`, removes the
  photo through ADR-0019's re-dress, and sends each affected customer a transactional email saying which
  photo came down and why.

**Standing.** This office re-reads the Pexels Terms and API Guidelines before any change to the adapter
and at least once a quarter, recording the "Last updated" line and the date. A changed line stops new
downloads until the re-read lands.

**Amendment 2026-09-25, the quarterly re-read is mechanical.** Nothing in code can see Pexels'
version line change: the Terms page refuses automated reads and the adapter never scrapes it. So the
adapter refuses every Pexels call, search and download alike, once more than 92 days have passed
since `PEXELS_TERMS_READ_ON`, with no request made. The last usable day for the 2026-09-25 read is
2026-12-26 UTC. The refusal reaches calls to Pexels only: approved library photos, tenant rows
already minted, and rendering are untouched, because each carries the version recorded at its
download. Only this office's re-read moves the date, in a reviewed diff, and a re-read that finds a
changed version line moves the version pin with it.

**Enforcement: none yet.** No adapter exists. S1 to S8 are the enforcement, and no stock photo renders
until they land. Same posture as INV-20, INV-24, INV-25, INV-26 and INV-27.

**Ruling 2026-09-28 (sprint jj), P3's customer notice: approved with changes.** Reviewed from
growth's draft, `docs/copy-funnel-spec.md` section 11, against P3, bound 8, INV-28 W2, ADR-0020
decision 3, INV-8, INV-9's standard of truth, INV-10, the notice rules and the pin rule under INV-28
(ruling 2026-09-27), and the tree: `withdrawStockPhotos` in `src/app/_lib/media/stock-store.ts`
records `withdrawnBy` and `withdrawnAt` and no reason; every entry in `STOCK_POSITIONS` sits on `/`
after `faq` and before `cta`; `ACCOUNT_STATE_COPY` has a `claimed` state with no plan.

- **`replaced` is struck, not held.** Bound 8 and ADR-0020 decision 3 forbid a re-dress that adds or
  swaps, and the queen has told platform to build removal only. A held branch in a pinned block is a
  line waiting for a code path this invariant forbids. The outcome slot goes with it and body.6 is
  fixed text. A swap returns only with bound 8's consent class, as a new version reviewed here.
- **"stock" stays.** The funnel's photo rule item 2 binds funnel surfaces, and says so. This is a
  notice to an account holder about his own site, P3 requires saying which photo came down, and
  point 4 of "Our shape" wants him told that stock photos are not his. The fallback body.4 is not
  adopted. The word does not travel into funnel copy on the strength of this ruling.
- **The three codes are kept; none is added.** Each line claims nothing past its code. A code is the
  operator's attestation of the reason actually acted on, like an approval's bound 3 attestation.
  There is no code for taste: an in-use photo is not taken off live sites because we like it less.
  A code for withdrawing a photo no tenant uses is platform's to propose and this office's to review;
  it maps to no `reason_line` and is refused whenever any tenant uses the photo.
- **`rights_request` is kept, with its own action line.** Its reason line is neutral and true: it
  says nothing on whether the claim is valid, whether anyone infringed, or who is liable. The
  exposure was the next line. Rights claims over free-library photos commonly go as demand letters
  to the site's owner, not to us, and "You don't need to do anything" beside a rights reason can read
  as advice to ignore one. That branch instead asks him to tell us if anyone contacts him. The claim
  itself (letter, claimant, amount) goes to Brendan, never into a template, payload, `ops_audit` or
  log; a claim that names a customer or asks for money goes to counsel before any reply beyond this
  notice.
- **body.9 is split and made optional.** "Your plan and your bill did not change" presupposes a plan,
  and a `claimed` tenant may have none; to a canceled tenant it describes a bill he no longer has.
  `plan_line` renders only when the stored subscription is `active`, `paused` or `past_due`, and
  rests on SR4. "You don't need to do anything" is scoped to the photo, because unscoped it
  contradicts a `past_due` tenant's card line.
- **Grade and length, measured.** `readingGrade` from `src/lib/pipeline/qa.ts` on every composition:
  4.3 to 5.1, 86 to 99 words with the footer line and the link. Growth's hand count of 3 understated
  it; the notices run grade 4 to 8, so this sits in range. No em or en dash, no AI tell.

Every other line stands for growth's reasons in section 11.4, checked against the tree: the withdraw
stops the photo serving at once, so the withdraw date is the day it came off; every position is the
full-width band between the questions section and the closing section of the home page; stock never
fills an owner slot (bound 1), so "not one you sent us" is true; the notice sends only on the
re-dress's `promoted`, so every sentence describes the site as it is at send time.

**Approved verbatim as transactional notice `stock_photo_removed`, version 1**

```text
subject = We took a photo off your website
body.1 = Hi,
body.2 = We took a photo off {business_name}'s website on {withdrawn_on}.
body.3 = {position_line}
body.4 = It was a stock photo we added, not one you sent us.
body.5 = {reason_line}
body.6 = We did not put another photo in its place.
body.7 = Your site:
body.8 = {site_url}
body.9 = {plan_line}
body.10 = {action_line}
body.11 = If you have a question, reply to this email.
body.12 = CustomerReady, a product of The North.
position_line.home_after_faq = It was the wide photo near the bottom of your home page.
reason_line.broke_photo_rules = We looked at it again, and it broke one of our rules for photos on customer sites.
reason_line.rights_request = We got a request about the rights to it, so we took it down.
reason_line.source_removed = The photo library we got it from took it down, so we did too.
plan_line.unchanged = Your plan and your bill did not change.
action_line.none = You don't need to do anything about this photo.
action_line.tell_us = If anyone contacts you about this photo, reply to this email and tell us.
```

Pin `e3d648ddce500c50dd922f56a30e017e230dc1a145d29a563c3ea305a9ac51ef`, computed the way the
`site_rebuilt` pin reproduces. Facts: `{business_name}` from confirmed `business_facts`;
`{withdrawn_on}` from the library row's `withdrawnAt` by the notice date rule; `position_line` from
the placed image's `positionId`, `home_after_faq` for exactly `te-home-faq`, `tr-home-faq`,
`am-home-faq`, `pb-home-faq` and `md-home-faq`; `reason_line` from the withdraw's recorded code;
`{site_url}` as in `site_rebuilt`, passing `isSiteLinkOnly`, never a sign-in, `/u/` or photo link;
`plan_line` optional, present only when `plan` is true (SR4); `action_line` is `tell_us` for
`rights_request` and `none` for the other two codes. Reply-To `NORTHLIGHT_REPLY_TO`.

**`STOCK_REMOVED_NOTICE_APPROVED` flips to true only in a commit where SR1 to SR7 hold, each by
test.** Until then the P3 command may withdraw and re-dress, and every notice it owes lists as unsent
under SR6.

- **SR1, the reason is recorded.** The withdraw, CLI and console, requires exactly one of
  `broke_photo_rules`, `rights_request`, `source_removed`, refuses a missing or other value and writes
  nothing, and records the code on the library row (and on the console's `ops_audit` row). No
  free-text field exists in the CLI, form, handler, payload, row or log.
- **SR2, recipients.** A claimed tenant whose served version at the withdraw rendered the withdrawn
  row, read from that version's placement record, not from a `media` row existing; to the stored
  account address only; once per tenant per withdrawn photo, recorded, so a rerun sends nothing new;
  only after that tenant's re-dress returns `promoted`. An unclaimed tenant gets nothing (INV-10).
- **SR3, the re-dress removes and never adds or swaps.** The promoted version has no stock at the
  withdrawn position, and places no library row the served version did not already carry. body.6
  rests on it.
- **SR4, no billing.** The re-dress and the notice path import nothing from
  `src/lib/providers/billing/` and call no billing method, by scan. `plan` is read from the stored
  subscription status, true only for `active`, `paused` or `past_due`.
- **SR5, the composer.** Entries byte-equal to the block above, read from this document by its
  marker, hashing to the pin. It throws, and nothing sends, on an unknown `positionId` or code, on
  more than one withdrawn photo for one tenant in one send, on any missing fact, and on a site link
  that fails `isSiteLinkOnly`. Nothing from the photo record reaches the text.
- **SR6, an unsent notice is visible.** A tenant whose re-dress fails, or whose notice throws or
  fails to send, lists in needs-attention by slug and photo until a promote and a send succeed. The
  withdraw is never held for the notice: an urgent takedown comes down first. The command runs each
  re-dress in the same run as the withdraw, and the target is INV-2's 48 hours from the withdraw.
- **SR7, preflight.** Under `DATA_BACKEND=postgres` the send refuses `no_email_sender`,
  `no_reply_to`, `no_recipient` and `notice_unapproved` by name, as L3 does; each refusal is an
  unsent notice under SR6, not a silent drop.

W2's "not routine until it is built" lifts only when the flag is true and a delivering sender and
Brendan's `NORTHLIGHT_REPLY_TO` journal line (U2, U7, G1) are in place. The same presupposition in
`site_rebuilt` version 1 body.5 is noted for growth as a version 2 with the same optional
`plan_line`; not in this ruling's scope.

**Status 2026-09-28 (sprint jj), the P3 takedown reviewed (rule 6): PASS WITH CONDITIONS. It may merge with `STOCK_REMOVED_NOTICE_APPROVED` false. The flag stays false.** Reviewed in the working tree: `src/app/_lib/media/{stock-takedown,stock-takedown-wiring,stock-cli,stock-store}.ts` and their tests, `scripts/redress-stock.ts`, `supabase/migrations/0020_stock_withdraw_reason.sql`, `src/app/_lib/ops/{stock-write,dashboard}.ts`, `src/app/control/ops/stock/{banners.ts,page.tsx,confirm/page.tsx,confirm/reason-fields.tsx}`, `dashboard-sections.tsx`, `src/lib/providers/email/{stock-removed,templates,validate,smtp,errors,index}.ts`, `src/lib/providers/db/{stock-withdraw-reason,types,postgres,fake}.ts`, `separation.test.ts`, and the screenshots in `out/screenshots/ops-jj/`. This office ran 24 files in files mode with the live keys unset: 381 passed. The pin reproduces from the block above (e3d648dd...51ef). The provider's runtime import closure is `stock-removed.ts`, `templates.ts`, `photos/copy.ts`, `photos/token.ts` and `sites/rebuilt-notice.ts`, and none of them reaches `providers/outbound`.

- **SR1, met in code.** The CLI, the console handler and `takedownStockPhoto` each refuse a missing or unknown code before any write, and none echoes the value. The console form has three radios and no text field. The code is written to `stock_photos.withdraw_reason`, closed by 0020's CHECK, and to the `stock.withdraw` ops_audit row. The row half is live only once 0020 is applied.
- **SR2, not met on one path.** Recipients come from the served version's placement record (`inputs.stock`), the notice goes to the stored account address after `promoted`, an unclaimed tenant is recorded `not_claimed` and gets nothing, and a recorded `sent` is final. The gap is the open question below.
- **SR3, met.** The re-dress filters the photo's refs out of the served inputs and adds nothing. `stillDrawn` blocks, and the test with a second approved photo in the pack shows nothing swapped in.
- **SR4, met.** The TypeScript-parsed closure scan reaches nothing under `src/lib/providers/billing/` and no `stripe` package. `plan` comes from `loadSubscription(...).state` alone, true only for `active`, `paused` or `past_due`.
- **SR5, met.** Integrations' composer and validator, pin test, and eleven mutations.
- **SR6, not met on one path.** Failed, refused, stale and qa_failed re-dresses and unsent or failed notices list by slug and photo. A redress entry clears on `not_on_site`, though, and that can happen without a promote and a send. See below.
- **SR7, met.** `no_email_sender`, `no_reply_to`, `no_recipient` and `notice_unapproved` are named refusals, as are `no_site_link` and `compose_refused`, and each lists.

**Platform A's open question, ruled: the notice is owed.** A tenant whose served version at the withdraw drew the photo had it taken off their live site on the withdraw date. That holds whether a re-dress, a regeneration or a concurrent promote later rebuilds the site without it. P3 says "each affected customer", and W2 says the same. The G1 `site_rebuilt` notice is not a substitute, because it does not say which photo came down or why. This is not an edge case. Every `no_inputs`, `inputs_changed` and `inputs_mismatch` refusal tells the operator to regenerate, and after that the re-run returns `not_on_site`, the entry clears, and nothing records that the customer was never told. The regeneration's DRESS may also put a different approved photo in the same band, and then body.6 is false for that tenant. The fix, before the flag flips:
  1. The first run records the position for every tenant whose served placement record carried the photo, whatever the outcome, not only when a notice was attempted. Where there is no placement record (`no_inputs`), the tenant is still recorded as owed.
  2. On a re-run, `not_on_site` for a tenant recorded as owed with no settled notice sends v1 only if the served version's `inputs.stock` has no ref at that position. Otherwise it records `unsent:position_refilled` (or `unsent:no_position`), which lists and has no send path until growth drafts a variant and this office approves it. The existing retry after an earlier promote gets the same body.6 check.
  3. `stockTakedownAttention` keeps such a tenant listed until a send is recorded.
  4. Tests: a refused re-dress, then a regeneration with no stock at the band, then a re-run sends once; the same with another photo in the band records `unsent:position_refilled` and lists.

**0020, ruled.** A nullable column with a closed CHECK and no required-reason trigger is accepted for deploy order: an urgent takedown must never fail because the app and the schema land in different orders. **A later migration must require the code.** It should be a BEFORE UPDATE trigger (or a NOT VALID CHECK) that refuses a move into `withdrawn` with a null `withdraw_reason`. It lands after the adapter that writes the column is live, and before the flag flips. In the same commit, `reason` becomes required in `withdrawStockPhotos` and in `StockWithdrawal`, so that no new caller can withdraw without it. Rows withdrawn before 0020 keep null. The re-run's reading of the ledger's code and then an operator's `--reason`, recorded as `reasonSource`, is accepted for those rows only.

**Operator copy.** The reason labels, the W2 urgent-only line, the blast-radius line, the banner and the needs-attention rows are true as written while the flag is false, and none of them carries an address, a claim or free text. There are four changes:
  - **(a) Merge.** The rights line gets the ruling's second half: "For a rights request, do not write the claim down anywhere here. Send the letter or message to Brendan. If it names a customer or asks for money, it goes to counsel before anyone replies."
  - **(b) Flip.** The confirm page's "That email is not approved to send yet ... use this only when a photo must come down now" sentence is keyed to `STOCK_REMOVED_NOTICE_APPROVED` or rewritten in the flip commit, because on the flip it becomes false.
  - **(c) Flip.** A `refused:*` row names its real remedy (regenerate, or run the photo promote first) and then the re-run. Today every row points at `stock:redress`, which cannot clear an `inputs_changed`. The note "The re-run rebuilds and retries" is qualified the same way.
  - **(d) Flip.** The confirm page's "In the same step each of those sites is rebuilt without it" gains "where it can be; any that cannot is listed under Needs attention".

**INV-8 and the provider's first runtime import from app code.** There is no breach today. `isSiteLinkOnly`, `EMAIL_FOOTER` and `noticeDate` are pure, and the closure is clean. The `separation.test.ts` scan reads direct imports only, however. Once the email tree imports `src/app`, a later edit to `photos/copy.ts` or `sites/rebuilt-notice.ts` could carry it into `providers/outbound` without the scan seeing it. **Before the flip**, either the scan follows the email tree's value imports transitively and fails on any file under `providers/outbound` (with a planted crossing to prove it bites), or the three values move into `src/lib` (the architect's call).

**Merge conditions.** (M1) 0019 and then 0020 are applied to the live project by Brendan before this merges to anything run against it. Every stock read selects `withdraw_reason`, so the adapter without the column breaks every stock read, the takedown included, and a rights takedown that cannot run is the worse outcome. (M2) The rights line in (a) above.

**What must be true to flip `STOCK_REMOVED_NOTICE_APPROVED` to true, in one commit reviewed here.** (F1) The open-question fix and its tests, so that SR2 and SR6 hold on every path. (F2) The required-reason migration is applied and `reason` is required in the store and the type. (F3) Copy changes (b), (c) and (d). (F4) The INV-8 transitive scan, or the move. (F5) The CLI's and the banner's `audit=failed` text says that re-running before the row is restored by hand can send a customer a second email. (F6) What W2 and U2/U7 already require: a delivering transactional sender on the branded domain, and Brendan's journal line that `NORTHLIGHT_REPLY_TO` is an inbox he reads. The flip commit changes the constant, the confirm-page sentence and `stock-removed.test.ts`'s pin of the false value, and nothing else.

**Noted, not a condition now.** The console withdraw runs every re-dress inside one request and writes the ops_audit row at the end. On a host with a request time limit, a killed request would leave a withdrawn photo with no row (INV-28 clause 2). This must be settled before the console runs on Vercel.

**Ruling 2026-09-29 (sprint kk), a texture image in the hero (Q1) and moving the atmosphere band (Q2).**
Read against bounds 1 to 8 above, the T1 ruling, docs/05 section 12 and the designer's sprint kk audit.
No new source was read; every point below is an application of bounds already ruled.

**Q1: allowed with conditions.** A close-up of a material or natural surface with no people, no
building, no finished work and no lettering is the non-representational kind bound 2 already
anticipates ("texture, section backdrop"). The designer's own worry is right, and the conditions below
are what answers it: shingles on a roofer's site are a finished result of the trade the site sells
(bound 3) at any crop. They read as his roof.
- **H1, a named kind on the fixed map.** The architect names it, for example `texture`, beside
  `atmosphere` in `StockSlotKind`. The per-pack map places it. No model picks the photo, the query or
  the position (ADR-0007).
- **H2, never an owner slot and never a fallback for one (bound 1).** The texture never occupies the
  frame, crop or position where an owner hero photo renders. A page never swaps one for the other in
  the same box. An empty owner hero frame stays the designed plate, or the type-led hero has no photo
  frame at all.
- **H3, the material test, extending T1.**
  - Each texture subject in the allowlist declares its material nouns.
  - The industry-analyst keeps, per pack, the materials that pack's trades install, repair, clean, sell
    or make. For `trades_replacement` that includes shingle, slate, asphalt, metal roofing, siding,
    gutter, brick, stone, wood and glass.
  - A subject whose material is on the tenant's pack list is never approved for that pack.
  - T1's whole-word check on the tenant's confirmed service names still skips a photo per tenant.
  - The crop shows no edge, object, structure, tool, product or skyline that makes the surface
    something in particular.
- **H4, bound 4 in the hero.**
  - No text of any kind is set over the texture, as with the band.
  - The texture draws only when the hero block passes the skip rule's "carries a claim" test, applied
    unchanged, with only the business name and the phone number exempt. A licence, certification,
    tenure line ("since 1998"), statistic, review or service-area town in the hero means no texture,
    byte for byte, unless the designer moves that item out of the hero block.
- **H5, alt, proof and metadata.**
  - The texture is decorative: empty alt, or the bound 4 template. Either way it never carries the
    business name, "we", "our", a place or a claim.
  - Bound 5 holds: not `og:image`, not JSON-LD, not proof, not a Business Profile photo.
- **H6, approval.** Bound 7's per-photo approval gains the attestation "no reasonable visitor would
  read this as a close-up of work or materials of any trade in the packs it is approved for".
- **H7, when.** At generation only (bound 8). A published site gains a texture only through regenerate
  and its G1 notice. INV-30 holds.
- **H8, gate.** Rule 6 review of the built kind with screenshots of every pack that carries it, at 390
  and 1280, before it renders on any preview shown outside The North. S2 to S8 bind it as they bind the
  band.

**Q2: position is design, and the neighbour rule does not move.** Where the band sits is docs/05's call.
This office objects to no position, including above the FAQ, on these conditions:
- **N1.** At every position the neighbour rule and the skip rule apply unchanged. Both neighbours are
  safe kinds, and neither carries a claim under the wide test, digits included. A home FAQ carrying a
  price answer fails as a neighbour, as the service-page FAQs did in sprint ee.
- **N2.** The claim test is never narrowed, and no neighbour is re-labelled safe, to make a position
  fit.
- **N3, four-fact sites.** A band on a four-fact site is allowed only where two safe, claim-free
  neighbours already exist. The hero is never a safe neighbour, because it carries the name, the town
  and the phone. Adding a section to a thin site in order to manufacture neighbours is refused: a
  section with no confirmed facts behind it is INV-9's risk and the pack's word budget's, bought for a
  photograph.
- **N4.** A change to `STOCK_POSITIONS` takes effect at generation. It never re-dresses a published site
  on deploy (bound 8, INV-20). Published sites move only through regenerate with the G1 notice.

## INV-30: A generated page makes no third-party request on load, and its fonts are self-hosted

**Sources:** Google Fonts FAQ, fonts.google.com/faq, privacy section, read 2026-09-28. The page renders client-side, so it was read through a search excerpt rather than as a rendered page, and this office re-reads it by hand before the build merges. It says a request to the Google Fonts Web API carries "the IP address used by the user to access the Internet", "the requested URL on the Google server", and "HTTP headers including the user agent and the referer". Google states it does not use that data to profile end users or target ads. SIL Open Font License 1.1, openfontlicense.org, read 2026-09-28: a "Modified Version" includes a derivative made "by changing formats or by porting the Font Software to a new environment"; condition 2, each copy "contains the above copyright notice and this license"; condition 3, "No Modified Version of the Font Software may use the Reserved Font Name(s) unless explicit written permission is granted by the corresponding Copyright Holder." The OFL.txt of each theme family at github.com/google/fonts, read 2026-09-28: IBM Plex Sans Condensed carries Reserved Font Name "Plex" and Lora carries "Lora"; Archivo, Inter and Source Serif 4 carry none. Internal: INV-29 S2, INV-12, INV-10, INV-27, backlog item "Compliance ruling owed: the themes load fonts.googleapis.com".

**Ruling 2026-09-28 (sprint ii): the Google Fonts embed is not acceptable. Fonts are self-hosted, and no generated page requests anything from a host other than its own on load.** Today `src/lib/render/html.ts` emits two preconnects and a stylesheet link to fonts.googleapis.com and fonts.gstatic.com on every page of every theme. These are the only third-party loads the renderer emits. The S2 gate exempts them in its header comment only because S2 was written for images. The reasons:

1. **The customer did not choose it and cannot see it.** On first paint, every visitor to a customer's site, and every prospect opening a private preview, has their IP address, user agent and the site's origin sent to Google, from a site we built in the customer's name. Disclosure instead of removal is rejected. Every customer's privacy policy would need a sentence about a dependency the customer never picked, and the only thing it buys is a font we can serve ourselves for nothing. Disclosure answers a transfer that has a purpose. This one has none.
2. **S2's spirit.** S2 bars a third-party image host because an off-origin load is both a data flow to someone else and a dependency we do not control. A stylesheet and a font file are the same thing in a different tag. The exemption is withdrawn.
3. **INV-12.** A font request is not an ad or analytics tag. After *AHA v. Becerra*, an unauthenticated page visit plus an IP address is not PHI on that basis alone. Even so, a third party learning that an IP address loaded a dental or medical practice's pages is exactly the flow OCR's guidance was about. A `medical_dental` page must make no third-party request at all. The cheapest way to hold that for one pack is to hold it for all five.
4. **INV-27.** A site the customer leaves with must run with no dependency on us or on Google. The font files and their licences travel with the export.
5. **Performance does not argue the other way.** Browsers now partition the HTTP cache by top-level site, so a font cached from someone else's site is never reused on ours. The Google path costs two extra connections and a render-blocking cross-origin stylesheet before the first font byte. A self-hosted face with one preload should be at least as fast. This is a consensus reading and was not measured here: B7 below measures it, and a regression there is a design problem to solve, not a reason to reopen this ruling.

EU exposure also exists: a German regional court awarded damages in 2022 over exactly this embed. That was not re-read this session, and nothing above relies on it.

**Scope.** Every page the renderer emits, on every host that serves one: the preview host, a tenant subdomain, a custom domain and the ops site route. Also the exported site. The product's own control-host pages load no third-party font either. Today they load none, and this ruling keeps it that way. Navigation is not a load: an anchor, the canonical link, `og:url` and JSON-LD values may name other hosts as before.

**Build list. The designer owns B1, B2, B4 and B6 to B8; the platform-engineer owns B3; the pipeline-engineer owns B5, the gate.**
- **B1, files.** woff2 only, for exactly the families, weights and axes `src/lib/design/themes.ts` names today (Archivo 600 and 800; Source Serif 4 opsz with 400 and 600; Inter 400, 500 and 700, amended 2026-09-28 to one variable file on the wght axis declared 400 to 700, see the fallback status below; Lora 500 and 700; IBM Plex Sans Condensed 600 and 700). The latin and latin-ext subsets are separate files, each with the `unicode-range` Google's own CSS uses, so an accented business name renders in the theme face and the extra subset is fetched only when a page needs it.
- **B2, provenance and licence.** Each file is byte-identical to one published by Google Fonts (a package that redistributes Google's files unmodified, such as Fontsource, qualifies) or by the family's copyright holder in its own release. No local subsetting, format conversion, instancing or renaming of any family. For Plex and Lora this is OFL condition 3; for the other three it keeps one rule for all five. A manifest records, per file, the family, weight, subset, source URL and SHA-256, and a test pins every hash. Each family's OFL.txt ships next to its files.
- **B3, serving.** The files are served from the page's own origin at one fixed path (for example `/_fonts/<hash>.woff2`) on every host in scope. Each response carries `Content-Type: font/woff2`, a long immutable cache lifetime, and `Access-Control-Allow-Origin: *`. The CORS header is required, not optional. The ops site route serves with `Content-Security-Policy: sandbox`, which gives the document an opaque origin, so there even a same-host font is a CORS fetch and fails without the header. The path passes the middleware on every host, needs no share token, and carries no tenant identifier: the files are public OFL fonts and reveal nothing about who is being previewed.
- **B4, markup.** `html.ts` loses the googleapis stylesheet and both preconnects. The theme CSS declares `@font-face` with root-relative `src` and `font-display: swap`. There is at most one preload per page: the heading face's primary weight, latin subset, with `as="font"`, `type="font/woff2"` and `crossorigin`.
- **B5, the gate.** `gateRenderedSite` fails any off-origin URL in a load position. That means a `link` whose rel is stylesheet, preconnect, dns-prefetch, preload, prefetch or modulepreload; a `script src`; an `iframe src`; any CSS `url()` including an `@font-face` `src`; and any CSS `@import`. These join S2's image positions under the same own-origin test. The "Google Fonts stylesheet and preconnects" exemption leaves the header comment. Planted failures are tested one by one: the current Google Fonts link, a gstatic `@font-face`, an `@import` and a third-party preconnect. Removing the check turns the tests red.
- **B6, proof of no third-party request.** A headless Chromium run loads a rendered site in all five themes, on the preview route and on the ops sandboxed route. It logs every request from navigation to load, plus two seconds idle. It passes only if every request's host is the page's own host, there are zero requests to googleapis.com or gstatic.com, and `document.fonts` reports each theme face loaded rather than a fallback. The log is saved under `out/`.
- **B7, proof it still looks and performs the same.** Screenshots of each theme at 390 and 1280, looked at against the current ones for face and weight. Lighthouse mobile on at least two themes, with performance and accessibility no lower than the current 97 to 100 and 100, and CLS no worse.
- **B8, export.** When the INV-27 export flow ships, it carries the font files, the `@font-face` CSS and each OFL.txt. An exported site served from a bare static host passes B6's network log.

**When it binds.** B1 to B7 land before the first preview is shown outside The North and before the first site publishes; B8 lands with the export flow. Internal work may continue on the current embed until then. Until B5 lands, this office treats any new third-party load in the renderer as a blocking finding at review.

**Enforcement: real, since 5e1bedc (sprint ii, reviewed against f35fb31..0e8ad5c).** B5 is the enforcement, and it has landed: `gateRenderedSite` fails any off-origin URL in every load position the build list names, plus frame, media and track sources and `base href`, and the Google Fonts exemption is gone from the header. `qa-rendered.test.ts` passes the rendered fixture in all five themes and plants each failure one at a time (the old Google stylesheet, a gstatic `@font-face`, `@import` by string and by `url()`, a third-party preconnect, dns-prefetch, off-origin font preload, prefetch, modulepreload, alternate and uppercase rels, `base`, script, iframe, video, and an `@import` in a style attribute); the pipeline-engineer's mutation run turned each red. Depth, not counted as enforcement: every `/site` answer now carries a CSP with `default-src 'none'` and `img-src` and `font-src 'self'`, and the ops view the same behind `sandbox`, so a load the gate missed would also be refused by the browser.

**Status by item, 2026-09-28:**
- **B1 met.** 20 woff2 files, exactly the theme families and weights, latin and latin-ext separate with Google's `unicode-range` (f35fb31).
- **B2 met.** Byte copies from Fontsource 5.3.0, which redistributes Google's files unmodified (Source Serif 4 from `@fontsource-variable`, the opsz file); no local subsetting, conversion or renaming. `manifest.ts` records family, weight, subset, source and SHA-256, `manifest.test.ts` pins every hash, and each family's OFL.txt ships beside its files, taken from google/fonts rather than npm because Fontsource's Plex licence omits the "Plex" Reserved Font Name line.
- **B3 met.** `/_fonts/<64 hex>.woff2` on every host, decided first in the middleware, no token and no tenant identifier; `font/woff2`, `public, max-age=31536000, immutable`, `Access-Control-Allow-Origin: *`; everything else under the path is a bare 404 (`out/fonts-b6/curl-probes.txt`, on the control host and a tenant host).
- **B4 met.** No googleapis stylesheet or preconnect; root-relative `@font-face` with swap; one preload, the heading face, latin, crossorigin.
- **B5 met,** as above.
- **B6 met.** `next start`, 22 page loads: five themes, home and a service page, on the preview route through the real share link and on the sandboxed ops route, plus a site with a synthetic owner photo. Every request on the page's own host, zero to googleapis or gstatic, fonts 200 with ACAO `*`, the h1 painted with the theme webfont in every case, zero CSP violations (`out/fonts-b6/network-b6.log`, `network-log.json`, `summary.json`).
- **B7 met except foundry.** Screenshots at 390 and 1280 in the intended faces, no overflow; accessibility 100 and CLS 0 to 0.0001 in all five. Performance over repeated runs: ironwood 98 to 99, heritage 100, harbor and dispatch 96 to 99 (one harbor 87 under load), foundry 95 to 97, so foundry alone sits under the 97 bar. With `/_fonts` blocked foundry scores 100, so the cost is the swap relayout of an all-Inter page. Per reason 5 this is a design problem, not a reason to reopen the ruling; the designer owns it. **Condition F1: foundry reaches 97 on repeated runs before a foundry preview is shown outside The North.** The other four themes are unconditioned.
- **B8 owed,** with the INV-27 export flow, unchanged.

**B1 to B7 therefore bind as met for ironwood, harbor, heritage and dispatch.** Foundry previews stay internal until F1. The Google Fonts FAQ re-read by hand, promised above, is still owed by this office and does not gate anything: the ruling no longer depends on the FAQ's wording now that no request is made.

**Status 2026-09-28 (sprint ii, designer's font-swap fix, working tree): PASS. F1 met; foundry is unconditioned and B1 to B7 bind as met for all five themes.** Reviewed the uncommitted diff under `src/lib/design/fonts/`, `themes.ts` and `render/html.ts`, and the evidence in `out/fonts-fix/`.
- **B1, Inter line amended.** Foundry sets its body in Inter, so the family now ships as the one published variable file per subset (`wght 100-900`, declared `font-weight: 400 700`) in place of three static weights. It serves 400, 500, 600 and 700, and 600 is a weight the renderer already asked for. Same family, same two subsets with Google's ranges, fewer files (16 in all). The narrower declared range is CSS matching, not instancing: the bytes are untouched.
- **B2 re-verified by this office, not taken from the journal.** Downloaded `@fontsource-variable/inter` 5.3.0 from registry.npmjs.org: the tarball's sha512 is `OupL48va...oUA==`, equal to the registry's `dist.integrity` and to the manifest; `files/inter-latin-wght-normal.woff2` hashes `3100e775...4c62` and `files/inter-latin-ext-wght-normal.woff2` hashes `34b9c504...c956`, equal to the manifest and to the files on disk. Package licence OFL-1.1. `inter/OFL.txt` is unchanged from google/fonts and ships beside the files (Inter carries no Reserved Font Name). The six static files and their manifest rows are gone together, and `manifest.test.ts` pins the new hashes.
- **B3 unchanged.** The route resolves by manifest hash and the tracing include is a glob, so the new files serve with no route change; the fonts route test passes.
- **B5, `local()` faces.** Each theme now declares metric-matched fallback faces whose `src` is `local()` only. `local()` names a face already installed on the visitor's device and makes no request, so it is not a load position and the gate rightly ignores it. A throwaway probe (deleted) of `cssLoads`: a `local()`-only face yields nothing, while a `url()` placed after a `local()` in the same `src`, including one after `local("a)b")`, is still caught as `@font-face url()`. CSP `font-src 'self'` governs fetches and does not touch `local()`; B6 below records zero violations with the faces in place.
- **RFN.** Fallback families are named `<theme> fallback arial|roboto|times`, never for the webfont, and a test fails if any fallback family matches Plex, Lora, Inter, Archivo or Source Serif. These faces are the visitor's own installed fonts with CSS descriptors applied at render time, not a Modified Version of any OFL font we distribute, so OFL condition 3 is not engaged; the naming keeps it that way. Roboto was used only by the dev-time measuring script, is not in the repo, and is not served.
- **B6 met on the new tree.** 22 loads on `next start`, five themes, home and a service page, preview and sandboxed ops routes, plus a photo site: every request on the page's own host, zero to googleapis or gstatic, fonts 200 with ACAO `*`, the h1 in the webfont, zero CSP violations (`out/fonts-fix/network.log`, written after the fallback faces landed).
- **B7 and F1, met.** Lighthouse mobile, read from the JSON files: foundry 91, 100, 100, then 100, 100, 100; heritage 98, 96, 98; ironwood 99, 100, 100; harbor 99, 99, 100; dispatch 98, 99, 98; accessibility 100 and CLS 0 in every run. Screenshots in the intended faces; foundry differs from the baseline only by the true 600 weight.
- **How a single sub-97 run is read, standing rule for B7 and F1.** The bar is met when a theme's median over at least three runs is 97 or more and no more than one run in the set falls below 97. A sub-97 run is recorded, never dropped. Two sub-97 runs in one set, or a sub-97 run for the same theme in two consecutive sets, fails the bar and reopens it as a design problem under reason 5. Under this rule foundry (median 100, five of six at 100; the 91 is the first run of the batch, cold, speed index 4009 against about 1050 for the rest) and heritage (median 98, one 96) both meet it.

**Conditions, carried with the commit, not blocking:** the font files, manifest, tests and the six deletions go in one commit, so no tree ever names a hash it does not ship. Any later change to a font file or its source package is a fresh B2 review. B8 remains owed with the export flow.

## Ruling 2026-09-29 (sprint kk): what the privacy and terms pages must contain

Growth drafts both in `docs/legal/`. This office reviews them, and counsel reviews the terms. This
ruling sets the floor: what each page must say, and what neither may say. Sources read today:
- Google API Services User Data Policy, developers.google.com/terms/api-services-user-data-policy,
  "Last Updated: February 15, 2024". Fetch tool, short quotes: "You must list the privacy policy URL
  in your OAuth client configuration"; the policy "must thoroughly disclose the manner in which your
  application accesses, uses, stores, or shares Google user data". Limited Use binds the "Sensitive
  and Restricted Scopes" only, and whether `business.manage` is one is **unverified**; it is checked
  at submission.
- Google Cloud help, support.google.com/cloud/answer/13807376. Fetch tool: "Every production
  application must have a homepage that includes a link to a privacy policy", and the homepage must be
  "Hosted on a verified domain you own".
- Cal. Bus. & Prof. Code 22575(b), CalOPPA, read through a fetch tool summary (the official page
  returned 403 to a second tool), so its items are **reported**. CalOPPA reaches any commercial site
  that collects personal information from California residents. Our form cannot tell who is typing,
  and meeting it costs a paragraph.

**Timing.** The privacy page publishes, and is linked beside the form's submit button and in the
footer of every control-host page, **before any traffic is sent to the landing page**, because the
form already takes an email (growth's F3). Both pages exist before the Business Profile API and OAuth
verification applications go in. The terms publish and pass counsel before `BILLING_LIVE_ENABLED`
(added to L10 as L10-kk1).

**Privacy page, must contain (PV1 to PV10).**
- **PV1, who.** The North's legal entity name, its postal address, and a contact address Brendan has
  confirmed in writing, in the journal, that he reads. A placeholder is a failed build, as under
  INV-25.
- **PV2, what is collected, by surface, as the code collects it.**
  - The form: business name, email, optional city.
  - Sign-in: email, session records, sign-in link use.
  - Billing, when live: Stripe identifiers and receipts. We never see card numbers, and the page says
    Stripe holds them.
  - Owner photos: the photos and the permission record.
  - Confirmed business facts and their attestations.
  - Consent grants and the action log.
  - The unsubscribe list.
  - IP addresses: our abuse limits key on them for an hour, and our hosting provider's logs hold them.
- **PV3, businesses we contact.** We build previews about businesses from their own websites, public
  registries and our own research, and we may email a business address. The page names the sources
  truly. No "we only collect what you give us". No "we never use Google Maps data" while any table in
  the project holds Maps-derived rows (`public.leads`, INV-22). The 90-day deletion of unclaimed
  previews is stated as fact only once the INV-10 purge executes on schedule (E4). Until then the page
  says what happens today.
- **PV4, who else handles it, by name and purpose.** Supabase (database), Vercel (hosting), Google
  Workspace (email), Stripe (payments, once live), and Anthropic (the model that writes site copy from
  business facts, once the API channel runs). A processor is added to the page in the commit that
  wires it. "We don't sell personal information" and "no advertising or analytics trackers" are
  allowed because INV-30 makes them true. They are withdrawn in the same commit as anything that makes
  them false.
  - **PV4 exception, Twilio (issue #12 follow-up 1).** Brendan, Nov 11 2026 (relayed by Helm): "Fix
    the Privacy/Terms wording before submitting the CR A2P brand". The carriers read the privacy page
    at brand and campaign review and can reject one that says the texting program is not running
    (error 30932), so the Twilio row is listed with no launch qualifier before texting is wired live.
    Conditions: Twilio receives no personal data of account holders or their
    customers from us until `SMS_TEXT_BACK_LIVE` or
    `GROWTH_SMS_ALERTS_LIVE` is flipped in a reviewed commit (S1, S2); the row comes out in the commit that drops
    texting from the roadmap; and no other processor gets this exception. Pending Brendan's own
    approval on the PR (label needs-brendan), since this is legal text.
- **PV5, cookies.** Each cookie by purpose: the account session, the preview access cookie, the
  confirm-place cookie, and the staff sign-in cookies grouped as such. All first-party, host-only and
  needed for the feature. No third-party cookies. A new cookie is added to the page in the commit that
  sets it.
- **PV6, Do Not Track (CalOPPA (b)(5) and (b)(6)).** We do no cross-site tracking and let no third
  party do it on our pages, so the signal changes nothing. True under INV-30.
- **PV7, retention, true to the code per category.**
  - The unsubscribe list is kept permanently, even after a deletion request, because keeping it is what
    stops the mail. It is used for nothing else and shared with no one (INV-25, 15 U.S.C.
    7704(a)(4)(A)(iv)).
  - Consent grants and the action log are kept (INV-1, INV-2). Receipts are kept as tax law requires
    (counsel sets the period).
  - Google Business Profile content is deleted within 30 days (INV-6), once connected.
  - Owner photos come down on request, and the permission record stays.
  - Form requests are kept for whatever period the code enforces, and the page states that period. If
    no deletion is built, the page says they are kept until the person asks.
- **PV8, access, correction and deletion (CalOPPA (b)(2)).** Write to the PV1 address. The page says
  what cannot be deleted and why: the PV7 legal records.
- **PV9, Google user data**, written before the OAuth verification request and matching the consent
  classes:
  - what is read, by class (profile information, reviews, performance, media);
  - that it is used only for the actions the owner granted;
  - that we act as manager, never owner (INV-5);
  - that it is stored no more than 30 days (INV-6);
  - that it is not sold, not used for advertising, not shared beyond PV4's processors, and not used to
    train or improve any model (our rule, from INV-6 and Maps Terms 3.2.3(c)(vii));
  - how to revoke access, both in the account and in the Google Account's permissions page.
  Before the first production Places call, the pages incorporate Google's own Terms and Privacy
  Policy, per the existing checklist item.
- **PV10, effective date and change notice (CalOPPA (b)(3) and (b)(4)).** A dated page. A material
  change is emailed to account holders before it takes effect.

**Terms page, must contain (TM1 to TM11).**
- **TM1.** The parties: The North's legal entity, its address and the PV1 contact.
- **TM2.** What each tier includes today: the PS1 ship lines, read from the same constants the cards
  use. Coming items are named as not included and not promised, with no dates (PS2, PS3).
- **TM3, the ROSCA material terms.** The monthly price. That it renews monthly until cancelled. How to
  cancel: from the account, no fee, no notice period. When billing stops. What happens to the period
  already paid: under Brendan's "cancel anytime only" there is no refund, and the page says so plainly.
  Price changes follow PS11.
- **TM4, INV-5.**
  - No guarantee of rankings, calls or results.
  - Not Google and not a Google partner.
  - A Google Business Profile is free to create and manage yourself.
  - We act as manager, never owner.
  - Control of the profile comes back within seven business days of notice. That number is stated for
    the profile only and never for the site, the content or the domain, in two sentences, never merged
    (sprint-g standing ruling).
- **TM5.** Consent per action class, notice within 48 hours of any change, and Google's suggested edits
  never discarded automatically (INV-1, INV-2, INV-3).
- **TM6, ownership, INV-26 and INV-29.**
  - The site and the writing are the customer's.
  - The domain sentence renders from the same `EXPORT_SITE` or `EXPORT_SITE_NO_DOMAIN` switch as the
    offer surfaces.
  - Owner photos stay the owner's under the `site_photos` permission and come down on request.
  - Stock photos are licensed from Pexels, are neither the customer's nor ours, and the page says how
    to take the licence directly.
- **TM7, INV-27.** Export and transfer-out are unconditional and gated only by legal compulsion. No
  clause withholds them for non-payment, a chargeback, a reason for leaving or a call.
- **TM8, INV-9 and INV-11.** The customer confirms the facts, and we publish only confirmed facts.
  Licensing disclosures the trade requires are shown.
- **TM9, INV-4.** We do not gate, route or reward reviews, and will not do so on request.
- **TM10, INV-7 as amended 2026-11-10.** The Terms may describe texting. Until 2026-11-12 this line
  read "No text messages"; it changed for issue #12 follow-up 5, after Terms section 14 (from #155)
  and the Privacy "Texts and calls" section lost their "not available yet" lines in #197 (Brendan's
  approval of that wording, Nov 11 2026, is in the journal from #200). What the Terms may and must say:
  - They describe the program as terms that apply when it is used ("This section applies if you use
    text alerts or texts from your site's number"). They never say texting is live, or name a launch
    date, while `SMS_TEXT_BACK_LIVE` and `GROWTH_SMS_ALERTS_LIVE` are false (INV-7 S1). Section 1 and
    the plan cards list texting only once it ships (PS1, PS2).
  - The alert program's frequency, rates, HELP and STOP lines and the carrier liability line are
    `SMS_LINES` word for word; the frequency, rates and HELP/STOP lines also appear in Privacy, the
    carrier line also appears on the client Terms page, and `tenant.test.ts` holds them together.
  - Texts are never a condition of buying a plan.
  - Texts a business sends its customers from its site's number: only about the request the customer
    made unless they agree in writing to more, no marketing or promotions, STOP never turned off or
    worked around, and the business's correct legal name, tax ID and contact details for carrier
    registration (S3 and S5 for consent and STOP, S7 for no marketing; the registration details
    follow ADR-0050).
  - They point to Privacy "Texts and calls" for how mobile numbers and consent are handled, and never
    allow sharing either for anyone's marketing.
  - No fee line names the provider (issue #12, Oct 24 2026; ADR-0050).
  - Any change to section 14 is a reviewed commit that this office rules on and Brendan approves,
    since it is legal text and its lines feed the carrier registration.
- **TM11.** Changes to the terms are emailed in advance and take effect no earlier than the next billing
  period, with the right to cancel first.

The DMCA notice path joins the terms when the checklist item for owner photos on a published site
comes due.

**Neither page may (X1 to X3).**
- **X1.** Contradict an approved string on any surface. "What this page says is the deal" on the
  landing page makes every conflict a deception.
- **X2.** Claim a certification or standard we have not met, such as "bank-level security", "GDPR
  compliant", "HIPAA compliant" or "ADA compliant" (INV-16).
- **X3.** Hold a clause that undoes an invariant in fine print. A unilateral "we may change anything at
  any time" is one. So is "we may withhold your site if you owe us".

Liability limits, governing law and disputes are counsel's. Generated tenant sites that carry a
contact form need their own notice. That is a separate question, and this office rules it before the
first published site takes a visitor's details.

## Ruling 2026-09-29 (sprint kk3): landing v2 copy, `docs/copy-funnel-spec.md` section 12

Read against PS1 to PS11, SG1 to SG9, F1 and R1 to R8, INV-5, INV-9, INV-26, INV-27, X1, the export
two-sentence rule, the standing rulings in `.claude/hive/STATE.md`, and hard rules 10 and 11. Section
12 carries no em dash, no Hibu claim, and no line joining the two export sentences. Checked in the code
today: the claim page shows a prospect's facts and records no confirmation; no claim, checkout or
account path writes a `fact_attestations` row; preview facts come from the business's own site,
registries and operator research (PV3); nothing stops one email from owning two tenants.

**Pinned text.** Each line below marked `Approved:` is approved verbatim, and platform builds only from
these strings. Each is one constant, imported and never retyped, and a test in
`src/app/control/page.test.ts` finds it here in the form `Approved: "..."` (whitespace collapsed). A
section 12 line not quoted here is not approved. Constants approved elsewhere (`DISCLOSURE_GBP`,
`LADDER_LINE`, `TIER_SUMMARIES`, `TIER_LINEUPS`, `DOMAIN_IF_WE_REGISTER`, `EXPORT_PROFILE`, `OFFER_EXPORT_SITE`,
`FOUNDATION_PHOTO_SENTENCE`, `SAMPLE_LABEL`, `INTEREST_BEFORE_SUBMIT`, `INTEREST_AFTER_SUBMIT`) are
imported and not pinned again.

**12.1, page order: PASS.** No claim. The Samples row and its nav link render only while
`SAMPLES_GALLERY_APPROVED` is on.

**12.3, hero.**
- K3-H1, eyebrow. Approved: "For contractors and local shops in Metro Detroit" Approved: "For contractors and local shops" Either may ship, and neither waits on Brendan's town: A names the reader, not us, and v1 mails only Michigan businesses (INV-25). No other line may say we are local unless 12.9 makes it true.
  Amended 2026-10-17 (Brendan's decision, issue #35, ADR-0033: CustomerReady serves local trade businesses anywhere in the United States). Approved: "For contractors and local shops across the US" This is the eyebrow that ships. It names the reader and where they are, and it is true of who we serve. The Metro Detroit line is retired. The headline does not repeat "across the US".
  Amended 2026-11-16 (issue #218, with the 13.2 amendment): no shop trade (flooring, furniture, kitchen and bath, lighting) can sign up at `/start`, and the only shops it accepts are auto repair and marine service. Approved: "For contractors and repair shops across the US" This is the eyebrow that ships from this date. The "local shops" line is retired with the showroom row.
  Amended 2026-11-16 (issue #240, Brendan's scope card: "CR: yes, open sign-up to any business"): `/start` takes any local business through its "Other business" choice, reviewed by hand (ADR-0032 decision 1 as amended), so the eyebrow no longer names trades. Approved: "For local businesses across the US" This is the eyebrow that ships from this date. "For contractors and repair shops across the US" is retired. The headline is unchanged by this amendment.
  Amended 2026-11-16 (issue #240, CustomerReady Product review 5924792743 on PR #241, gate on copy only): with the eyebrow no longer naming trades, the lines that still said "trade" would contradict it, so they lose the word. Each is a constant, imported, never retyped, and pinned by test. Hero headline (`HERO_HEADLINE`, src/app/control/_components/landing-copy.ts; it replaced K3-H2 on issue #26): Approved: "Websites for local businesses." in place of "Websites for local trade businesses.". Home title and description (`HOME_TITLE`, `HOME_DESCRIPTION`, src/app/_lib/page-meta.ts): Approved: "CustomerReady | Websites for local businesses" Approved: "Websites for local businesses anywhere in the US. Foundation is $149 a month, month to month." The price figure is unchanged and still read against the Foundation tier by `page-meta.test.ts`. Share image line (`OG_LINE`, src/app/_lib/og.ts): Approved: "Websites for local businesses across the US." Company signature tagline on system mail (`COMPANY_TAGLINE`, src/lib/email-chrome/index.ts): Approved: "Websites for local businesses" This changes the signature block only; no template, sender, domain or send path changes (INV-8 unaffected). `/start` (ADR-0032): the select's label Approved: "Type of business" in place of "Your trade", and its refusal Approved: "Pick your type of business." in place of "Pick your trade.". Unchanged by this amendment: the gallery description ("made-up trade businesses", true because every sample is a trade), the directory's `OWNER_TRADE_LABEL`, every price, and the Terms and Privacy text (Privacy's "trade" still covers the business-type answer; a wording change there is a legal gate).
- K3-H2, headline. Approved: "See your finished website before you pay for it." True because the claim admits only the site's own share token (security H1). Withdrawn in the commit that opens any path to checkout without a built preview.
- K3-H3, subhead, changed. Approved: "We write it from what is public about your business, and we host it. No setup fee. No long-term contract. No sales call." Refused in growth's A: "from facts you confirm", because no purchase path records a confirmation; and "No contract.", because the terms are a contract (X1).
- K3-H4, price line. Approved: "Plans start at $149/mo. Month to month. Cancel anytime." The figure is read from `tierById("foundation")`, then `DISCLOSURE_GBP`.
- K3-H5, interim button. Approved: "Ask for Yours" "See Yours First" returns only in the commit that ships version L, reviewed with it.
- K3-H5, amended 2026-10-23 (issue #53, Brendan signs off on the PR): the hero button and the Foundation card button are keyed on `START_FORM_LIVE`, so neither says "waitlist" beside a working form or offers a start with no form. While the flag is off: Approved: "Join the waitlist" Once it is on, both open /start: Approved: "Get your site started"

**12.4, sample sites.**
- K3-S1, intro A. Approved: "Every business below is made up. Each site uses the designs and page order we use for that trade. The words were written for this gallery. Each site passed the same checks a site must pass before its owner sees it. Tap one to look around." B is not needed. Coupling: sentence four holds only while no check in `runQaGate` or `gateServedBytes` is skipped or relaxed for `sample: true` (see the kk3 status under INV-10). Sentence three stays while any served sample's words came from outside the production channel.
- K3-S2, card link. Approved: "Look at this sample"

**12.5, what you get the day you pay.** Heading approved as drafted.
- K3-D1, changed. Approved: "A website written from what is public about your business, and you can see all of it before you pay. No made-up reviews, awards or licenses." Refused: "No fact goes on it that you didn't give us." It is false for every preview, whose facts come from the crawl, registries and operator research.
- K3-D2, changed. Approved: "Pages for your services, about your business and how to reach you, when there is enough to fill them." Refused: "A page for each service you confirm": the plan caps a site at 12 pages, and nobody confirms services. Ships after the pipeline-engineer's journal line confirming the page-set rule.
- K3-D3. Approved: "Your phone number on every page, and a button to call you on phones." Ships only with the designer's journal line (the phone in the header of every page, all five themes) and a test that claim or checkout refuses a tenant with no phone. Otherwise ship: Approved: "Your phone number on every page, if you have one, and a button to call you on phones."
- K3-D4. Approved: "Short pages in plain words. Every page is checked for reading level and length before you see it." Ships after the pipeline-engineer confirms the gate runs on every page of every site.
- K3-D5. Approved: "Hosting, with a secure connection. You never touch a server."
- K3-D6. Approved: "A link to add photos from your phone." Under `FOUNDATION_PHOTO_SENTENCE`'s condition (L10-gg2): cut, not softened.
- The pricing panel no longer repeats the two ladder lines; it renders the CustomerReady lineup imported from `TIER_LINEUPS`.

**12.6, how it works.**
- Growth's steps 1 and 2 are version L copy and are not ruled here. Until version L, the page runs 8.5 step 1, approved. The next step is 8.5 step 2 verbatim.
- K3-W1, live. Approved: "You pay, if you want it." Approved: "Pick a plan. You enter your card on Stripe's checkout page. Nothing is charged until you confirm there." Renders only when the lifecycle's live gate would create a live checkout session, never keyed on `NODE_ENV` or the host.
  - Amended 2026-11-28, issue #300: the body no longer names the card processor. Same card step; nothing else changes. Approved: "Pick a plan. You enter your card on a checkout page run by the company that takes card payments. Nothing is charged until you confirm there."
- K3-W2, test mode. Approved: "You pick a plan." Approved: "Billing is in test mode today. No card is charged."
- K3-W3, changed. Approved: "After you pay." Approved: "Today, your site stays at the private link." "For now" implied a change the step does not name; "Today" is the ladder line's word, and the Coming line beside it names the change. Then `FOUNDATION_PHOTO_SENTENCE`, imported, in place of growth's retyped photo sentence, under L10-gg2. Then: Approved: "You can cancel from your account any time, with no fee and no notice period." It rests on L10-gg6. The timing sentence waits on Brendan.
- Dropping 8.5 step 3 is accepted.

**12.7, pricing.** K3-P1. Approved: "CustomerReady is being built now. This is the plan lineup we are building toward, and each plan opens for sale when its items work." Approved by Brendan for the CustomerReady three-tier lineup. The lineup is imported from `TIER_LINEUPS`; Foundation is the only plan open for sale, and Growth and Command remain coming soon until their items work. **Amended 2026-10-18 on Brendan's go** (PR #50, comment 6256409578: the product no longer calls itself coming soon): the "being built now" opener comes off and the plan-level rule stays. Approved: "Each plan opens for sale when its items work." Growth and Command stay coming soon and not for sale.

**12.7a, pricing band redesign (2026-10-13, helm/pricing-redesign).** The band renders three separate cards (status, price, the lineup promise, the button, then the key items marked `key` in `TIER_LINEUPS`), then a comparison table, a trust row and pricing questions, all from `PRICING_PAGE` in `src/app/_lib/billing/copy.ts`. Every comparison row restates a `TIER_LINEUPS` item; Planned items render the Planned tag. Foundation's status reads "Open now" because it is the only plan open for sale; Growth and Command read "Coming soon" and keep the disabled button and the server-side refusal. No tier carries a recommendation (PS5). The lead-ins now read "Everything in Foundation, plus" and "Everything in Growth, plus". On the landing band the trust row replaces `LADDER_FOOTER`, which stays on /claim and /account.
- **Amended 2026-10-23 on Brendan's decision of 2026-10-18** (issue #53; he signs off on the screenshots on the PR): launch is call-only, so five unbuilt features come off Foundation rather than wait under a Coming soon tag: own domain, the tap-to-call bar, the quote form and request list, photos from the phone, and schema with sitemap. Their six comparison rows used `cells: all`, so they leave Growth and Command too. Foundation's promise becomes its former fallback, "A site written from the facts you confirm, hosted by us.", because "sends you every request" cannot become true on a call-only launch, and Foundation's card carries no Coming line. "Hosting and SSL" becomes a key item so the card keeps five. "Preview of your finished site before you pay" keeps its tag until the /start to preview path works. The open pill beside the landing's anchor button and over the table reads "For sale now" only while the billing gate is `live`; otherwise it stays "Waitlist open". Amended 2026-10-26 (issue #75, Brendan Ready via Helm): while the billing gate is not `live` and `START_FORM_LIVE` is on, the pill reads "Taking requests", Approved, so it never says "Waitlist open" beside "Get your site started". With the switch off it stays "Waitlist open". `openStatusLabel` chooses among the three.
- K3-P2, approved strings in `PRICING_PAGE`, pending Brendan's sign-off on this PR: "Compare every feature", "Feature", "Open now", "Included", "Not included", "Month to month", "No setup fee", "Your domain is yours", "Pricing questions", "What does Coming soon mean?", "Growth and Command are not for sale yet. Each plan opens for sale when its items work.", "What does Planned mean?", "A Planned item is one we are still building. It is not included until it works.", "Do I see the site before I pay?", "Yes. You see a preview of your finished site before you pay.", "Is there a setup fee or a contract?", "No setup fee and no contract. Plans are month to month.", "Your site", "Service pages", "Up to 5", "Up to 10", "Up to 15", "Town pages", "Up to 3", "Up to 8", "Preview of your finished site before you pay", "Written only from facts you confirm", "Your own domain, hosting and SSL", "Fast on phones, with a tap-to-call bar", "Reviews, license, insurance, warranty and financing shown from your facts", "Pricing ranges and FAQ sections", "Photos from your phone, checked before they go up", "Search-ready schema and sitemap", "Before and after gallery from your real jobs", "Seasonal offer or coupon banner", "Seasonal refresh of your pages each quarter", "Landing pages for your ad campaigns", "Requests and calls", "Quote request form with an email for each request", "Request list with CSV export", "An instant reply to each customer who asks for a quote", "A text to you for each new request", "Local tracking number with a log of every call", "A text back to callers you miss", "Two-way texting from your business number", "Reviews and Google", "Review request emails to your past customers", "Google Business Profile kept current, once Google grants API access", "Drafted replies to your Google reviews", "Changes and support", "Changes done by us", "1 a quarter", "2 a month", "4 a month", "Turnaround", "5 business days", "3 business days", "2 business days", "A quarterly call with your named contact", "Billing", "Month to month, no setup fee, the domain is yours"

**12.8, what we will not do.** Approved: "What we will not do"
- K3-N1. Approved: "We will not promise you a ranking or a number of calls."
- K3-N2. Approved: "We will not say we work for Google. We are not a Google partner."
- K3-N3. Approved: "We will not ask to own your Google profile."
- Then `DOMAIN_IF_WE_REGISTER`, imported.
- K3-N4, changed. Approved: "We will not make up a fact about your business. No made-up reviews, awards or licenses." Refused: "that you didn't confirm", on K3-H3's ground.
- K3-N5. Approved: "We will not show someone else's photo as your work, your crew or your shop."
- K3-N6. Approved: "We will not call you to sell you something." Coupling: while it renders, nobody at The North places a sales call to a prospect or customer. INV-25's open discovery-call item cannot proceed without withdrawing this line, the strip's "No sales call" cell and the form's "Nobody will call you" in the same commit.
- K3-N7. Approved: "We will not charge you to leave." Coupling: no fee on cancel, export or transfer-out (INV-27), and L10-gg6 before live billing.

**12.10, questions.** Answers 4 to 6 are unchanged and approved; answer 5 keeps the pair as two sentences, profile first.
- Answer 5, amended 2026-12-06 (issue #476, finding 8): the first paragraph now says what happens to the site, with the facts of Terms section 8. Approved: "Cancel from your account. No fee, no notice period. You are not charged again. Your site stays up until the end of the period you already paid for, then it comes down. There is no money-back guarantee." The export paragraphs under it are unchanged. K3-Q7 stays out: there is still no money-back question.
- Answer 5, amended 2026-12-09 (approved by Brendan via SIC): the site sentence now names the plan too. Before: "Your site stays up until the end of the period you already paid for, then it comes down." After: "Your plan and your site stay up until the end of the period you already paid for, then your site comes down." Approved: "Cancel from your account. No fee, no notice period. You are not charged again. Your plan and your site stay up until the end of the period you already paid for, then your site comes down. There is no money-back guarantee." Every other word of the answer is unchanged, including "You are not charged again." and "There is no money-back guarantee."
- Answer 5, amended 2026-12-26 (Brendan): the renewal sentence. Before: "You are not charged again." After: "Your plan does not renew. If you have an unpaid bill when you cancel, we still charge your card for it." Approved: "Cancel from your account. No fee, no notice period. Your plan does not renew. If you have an unpaid bill when you cancel, we still charge your card for it. Your plan and your site stay up until the end of the period you already paid for, then your site comes down. There is no money-back guarantee." Terms section 8 and the three trade pages take the same words. Every other word of the answer is unchanged.
- K3-Q1. Approved: "Do you work for Google?" Approved: "No. We are not a Google partner, and we can't promise you a spot on Google." Then `DISCLOSURE_GBP`'s first sentence, derived from the constant in code, never retyped.
- K3-Q2. Approved: "Will this get me more calls?" Approved: "We can't promise that, and we won't guess. We have no customer results to show you yet." Off the day it is false. Any result shown later comes here first.
- K3-Q3, changed. Approved: "Who writes the site? Is it AI?" Approved: "Yes. AI software writes it from what is public about your business. Every page is checked before you see it: plain words, short pages, and nothing made up." "Software writes it" did not answer the question the page asks, and the dodge is the misleading part. K3-D4's confirmation applies.
- K3-Q8. Approved: "How much of my time does it take?" Approved: "You look at your site, and you tell us if a fact is wrong. We haven't timed that with a real owner yet, so we won't give you a number." Only while a confirmed-read address renders on the page (12.9). Before that: Approved: "You look at your site. We haven't timed that with a real owner yet, so we won't give you a number."
- K3-Q9, changed. Approved: "I have more than one location, or I run an agency. Can I use this?" Approved: "One plan covers one location today, and no plan covers more than one yet. Each business signs up for itself, from its own private link." No code stops one email from holding two tenants. The per-business token is what the code enforces.
- K3-Q10, changed. Approved: "Can I read the terms first?" Approved: "Yes. The terms and the privacy page are linked at the bottom of this page." Refused: "They say the same thing this page does." Counsel's clauses will say more than this page does, and X1 already binds the pages not to contradict it. Ships only with both page flags on.

**12.11, form version T.** No placeholder: approved.
- Amended 2026-10-23 (issue #53, Brendan signs off on the PR): the band's heading and button are keyed on `START_FORM_LIVE`. While it is off the waitlist form renders as approved. Once it is on, the band links to /start, the interim pair (`INTEREST_BEFORE_SUBMIT`, `INTEREST_AFTER_SUBMIT`) retires with the old form, and heading and button both read: Approved: "Tell us about your business"
- K3-F1. Approved: "Want to see yours?"
- K3-F2. Approved: "Save My Request"
- K3-F3. Approved: "Nobody will call you. No card, no contract." It is true of submitting the form, and it is the 8.7 line. The Privacy link renders only while `PRIVACY_PAGE_APPROVED` is on, and the standing rule stays: no traffic before then.
  - Amended 2026-12-06 (issue #476, finding 3 of the Dec 6 wording recheck): the line says what is free and drops "No contract", which the terms are (X1). Approved: "Sending the form is free and needs no card. Nobody will call you. Plans are month to month." The button under the band's heading now reads the K3-H5 label (`HERO_BUTTON_START`), like every other button to `/start`; the heading is unchanged.
  - Amended 2026-12-26 (Brendan): Command owners can book a quarterly call, so the line names the sales call only. Approved: "Sending the form is free and needs no card. We will not call you to sell you something. Plans are month to month." The preview owner note and the Terms opening paragraph say "to sell you something" from the same date.
- K3-F4. Approved: "Got it."

**12.12, footer.** K3-G1. Approved: "CustomerReady is not affiliated with Google." It may render now, with the first line and the links.

**Found in passing, not in section 12: L10-kk2.** The approved Foundation ship line "A site written for your business from the facts you confirm." rests on a confirmation that no purchase path records. Before `BILLING_LIVE_ENABLED`, one of two things happens. Either the claim path gains an explicit confirm act that writes `fact_attestations` before checkout, or growth re-cuts the ship line, reviewed here, with PS7's checkout and TM2 in the same commit.

## Ruling 2026-09-29 (sprint kk4): landing v3 additions, `docs/copy-funnel-spec.md` section 13

Read against INV-5, INV-9, INV-10 (SG1 to SG9), INV-11, INV-16, INV-30, PS1 to PS11, the kk3 ruling
above, the B7/F1 run rule under INV-30, and hard rules 10 and 11. Checked in the code at HEAD, not the
working tree: `runQaGate` holds reading grade and word budget on the home page only, banned phrases on
every section of every page, `requiredData` and the pack's required sections as blockers, and a
pricing or fees section with no number as a blocker. It checks only claims the writer declares; it
cannot find an undeclared one. The pipeline's uncommitted `qa.ts` change extends reading grade to every
page and keeps the word budget on the home page by design, so K3-D4 and K3-Q3 stay off even after it
lands. Pinned in the form `Approved: "..."`; a section 13 line not quoted here is not approved.
Constants named are imported, never retyped.

**13.2, who we build for.**
- Approved: "Who we build for" Approved: "Each kind of business gets its own page order and its own must-haves."
- Approved: "Plumbing, drains, emergency heating and cooling, locksmiths." Approved: "The site has a section on when you answer calls. We don't build it without that." Changed: "near the top" is the pack's order, not a gate check.
- Approved: "Roofing, siding, windows, concrete, remodeling." Approved: "The site shows your price ranges and your past jobs. We don't build it without them, or without your license where your state requires one." (Amended 2026-11-10 by Brendan, issue #35: since #45 a roofer in a state with no license requirement can be built without one.) Changed: `licenses` passes with an entry that has no number unless its kind reads as builder or M&A, and the renderer shows a licence only with a number.
- Approved: "Auto repair, collision, marine service." Approved: "The site covers your diagnostic fee, your warranty and your techs. We don't build it without them." Changed: `warranty` is a free string, so "in months and miles" is unenforced, and no check finds the fee's figure on the page.
- Approved: "Flooring, furniture, kitchen and bath, lighting." Approved: "The site shows your hours and the brands you carry." Hours render from facts in the required showroom section.
- **The counsel hold.** It covers law only. The item is the MRPC lettering, and the MRPC governs lawyers. The `tallypine-bookkeeping` sample stays in the gallery, under G1 to G5 unchanged. This line may ship: Approved: "Bookkeeping." Approved: "The site names who does the work and posts your fees." (people and bios, priceRanges and a fees section with a number, all blockers). "Accounting" and "insurance" are refused: the CPA title rules and R 500.1379 are unread here, and the pack's insurer and SEC 206(4)-1 rules are not enforced by the gate. **Condition PB1, before `BILLING_LIVE_ENABLED` and before any outbound send to a professional business:** claim and checkout refuse, by test, a `professional_b2b` tenant whose business is law, insurance or financial advice, until counsel confirms the MRPC item and this office registers the other two rules.
- **Amended 2026-11-16 (issue #218, option A, approved for build by Brendan on Product's recommendation): the rows name only trades `/start` accepts.** `/start` is the only way in (ADR-0032 section 8), so a row naming a trade its select does not offer tells that owner "we build for you" and then turns them away. The rows that ship from this date, each trade in them an `INTAKE_TRADES` entry (src/app/_lib/intake/schema.ts), held so by test in `src/app/control/page.test.ts`: Approved: "Plumbing, drains, emergency heating and cooling, locksmiths." (unchanged) Approved: "Roofing, siding, windows, remodeling." Approved: "Auto repair, marine service." The second line of each row is unchanged. Under the rows, as one line: Approved: "Other trades: email" then the inbox as a mailto link, read from the page state, never retyped, and rendered only while the inbox renders (KK10-C1, `CONTACT_INBOX_LIVE`). Retired from the landing: "Roofing, siding, windows, concrete, remodeling.", "Auto repair, collision, marine service.", the showroom row ("Flooring, furniture, kitchen and bath, lighting." and its second line) and the bookkeeping row ("Bookkeeping." and its second line). Their approvals above stand as history and return only with a `/start` option for the trade (issue #218 option B, an ADR-0032 amendment). No price, Terms or Privacy line changes. 13.5 row 5 stays off: it was held off while the bookkeeping row shipped, and turning it on is its own review.
- **Amended 2026-11-16 (issue #240, Brendan's scope card: "CR: yes, open sign-up to any business").** `/start` adds one "Other business" choice with a required description, and every such request goes to ops for a manual yes or no; nothing is built, generated, published or charged from it (ADR-0032 decision 1 as amended). The three rows above stay as examples, unchanged, and the #218 rule stands for them: every trade a row names is an `INTAKE_TRADES` entry. After them, as a fourth card: Approved: "Any other local business" with one button, the K3-H5 label (`HERO_BUTTON`, imported, never retyped: "Get your site started" while `START_FORM_LIVE` is on, "Join the waitlist" while it is off), linking to `WAITLIST_HREF` (`/start` while the flag is on). The fourth card names no trade and makes no build promise, and its only link is that href, held so by test in `src/app/control/page.test.ts`. The #218 line "Other trades: email" and its inbox link are retired from the band; its approval above stands as history. On `/start`, the description's help line says a person reads the request and replies by email if we can build the site, so the form makes no build promise to an Other request. The new request alert to ops (ruling 2026-10-17, `intake_received`) names an Other request only as "Other business: manual review", never with the owner's description. (Amended 2026-11-24, issue #240: an Other request now sends `other_request_received` INSTEAD of `intake_received`, never both, still naming the trade only as "Other business: manual review" and never with the owner's description; see "Amendment 2026-11-24, second O2 exception" in the O2 section. `intake_received` is unchanged for every other trade.) No price, Terms or Privacy line changes.

**13.3, five designs.** Each line checked against `themes.ts` (surface, heading face, `headingTransform`, radius, list, heritage's centered crest), the `pack theme-mismatch` blocker and ADR-0010 (3 accents x 3 motifs x 3 rhythms per theme, counted in code: 27 each).
- Approved: "Five designs, made by hand" Approved: "The software picks the design that fits your trade. It does not make up colors or layouts. Each design comes in 27 versions."
- Approved: "A dark page with heavy capitals. For roofing, concrete, auto and marine."
- Approved: "A warm white page with serif headings. For showrooms and offices." Only with the bookkeeping line; without it: Approved: "A warm white page with serif headings. For showrooms."
- Approved: "A white page with rounded cards. It fits almost any business."
- Approved: "Warm paper and a centered crest. For family businesses with a long history."
- Approved: "Tight type and price tables. For call-out trades, where your hours decide the call."
- Conditions: swatches read the theme tokens in code, no accent, no business; "27" and 13.5's "135" are computed from the option sets, or a test fails when the sets change.

**13.4, listing and website: PASS.** Approved: "Your Google listing and your website are two different things" Approved: "Your Google Business Profile." Approved: "No plan includes work on your profile today." Approved: "Your website." Approved: "We build the site and host it." Imported: `DISCLOSURE_GBP`'s first sentence, `FAQ_RANKINGS.first`, `FAQ_RANKINGS.before` and `RANKINGS_NOTHING_MOVES`, K3-N1. The profile sentence comes off in the commit that ships profile work; the block inherits `RANKINGS_NOTHING_MOVES`' coupling.

**13.5, checked before you see it.** Approved: "Checked before you see it"
- Row 1 (accessibility 100) **refused, INV-16.** An unnamed score of 100 reads to a buyer as "accessible", which is the claim INV-16 bars. Row 3 stays because it names the one test it reports.
- Row 2. Approved: "Phone speed score, middle of three runs, for each design." **Condition C1:** the number prints only from a fresh run on the shipping build, five designs, three runs each, read under the B7/F1 rule, and the page prints that run's date; the run's files are cited in the commit and read here first. The 2026-09-28 figures do not ship (foundry had six runs, and the kk visuals postdate them).
- Row 3, "135 of 135". Approved: "Versions of our designs that pass the AA contrast test for readable text." Verified: `variation.test.ts` passes here today.
- Row 4, "0". Approved: "Files your site loads from another company's server." **C2:** re-measured in C1's pass on the shipping build (the 22-load record is 2026-09-28); off in any commit that adds an outside load.
- Row 5, "Grade 7". Approved: "The reading level we write your home page to. Past grade 9, it fails." True at HEAD for the four trade packs. Off if the bookkeeping line ships (that pack is grade 8, fails past 10) until re-cut here.
- Approved: "We measured these on a test site we built. We have no customer sites to measure yet."

**13.6, questions: PASS; the implied comparison is fair.** It names and describes no vendor, each question is one a buyer can check in his own contract, each of our answers is an approved constant true today, and each question rests on a primary text re-read 2026-09-29 (Hibu domain and copy licence, Birdeye 90 days). Approved: "Questions to ask anyone selling you a website" Approved: "Who is the domain registered to?" then `DOMAIN_IF_WE_REGISTER`. Approved: "How much notice do I give to cancel?" then `FAQ_CANCEL.a` (L10-gg6 before live billing). Approved: "If I leave, do I keep the writing, or a license to use it?" then `OFFER_EXPORT_SITE`, alone. Approved: "Can I see the price without a sales call?" Approved: "Yes. It's on this page." Only on a page that shows the price. Not adjacent to the ladder or the cards (8.4). The sources are re-read before any re-cut. Broadly's $350 never ships; the analyst corrects the landscape.

**13.7, what our check turns away.** Approved: "What our check turns away" Approved: "A roofing site with no price ranges." Approved: "An auto shop site built without the shop's diagnostic fee." (changed: no check finds the figure on the page). Approved: "A home page longer than we allow for that kind of business." (changed: 745 is four packs' ceiling, not the gate's). Approved: "Stock lines like “quality workmanship” and “years of experience.”" (both universal, every section, every page). "A claim we can't trace to a fact about your business." **refused**: the gate checks declared claims only, and K3-N4 already carries the promise. Approved: "A site that fails any of these is not shown to you."

**K3-D4 and K3-Q3 stay off** until every page is checked for both reading level and length. Growth's alternative is true today and may render in D4's place: Approved: "Your home page is checked for reading level and length before you see it."

**Status 2026-09-29 (sprint kk5, rule 6, designer's landing v3 working tree): the hero wireframe PASS WITH CONDITIONS, the theme showcase PASS WITH ONE CONDITION.** Reviewed `src/app/control/_components/landing.tsx` (`HeroArt`, `SiteWire`, `ThemeShowcase`, `showcaseVars`), the `LABELS` addition in `src/app/control/page.test.ts`, docs/05 10.2, and `out/kk-landing-v3/after/` at 390 and 1280.
- **The hero wireframe is not a product shot, so FX2 does not reach it.** FX2 governs a picture of a site that could be read as a real business, a real customer of ours or a real result. This one is empty elements and CSS in foundry's palette, `aria-hidden`, with no word, name, number, logo, image file or review shape, and no caption or alt text. Nothing in it can be read as anyone's business. FX1 is met: the only `<img>` on the page is our logo. **W1:** a test pins that `.hero-art` renders no text node, no `<img>`, `<svg>` with text, or `<picture>`, and stays `aria-hidden`. The rendered-sentence check does not cover this: a digit would pass it as a label. **W2:** no caption, alt text or adjacent line ever calls the art a customer's site, a finished site or a sample. **W3:** if a word, a name, a number, a star or rating shape, a photo or a raster capture of a rendered site enters the art, it becomes a product shot and FX2 applies in full.
- **The theme showcase is not a sample and states no fact.** It shows no business, phone, place or result, so SG1 to SG9 and INV-9 have nothing to reach. The five names are product labels read from `THEMES[id].label`, never retyped, and belong in `LABELS` with the tier names. That is not a pin-rule bypass, because the list still refuses anything ending in sentence punctuation. The 13.3 condition "no accent" means no ADR-0010 alternate and no business's color. Each theme's own default accent, read from `THEMES`, is a theme token and is allowed. "Aa" is a type specimen. It is not copy. **S1:** CSS generated content is invisible to the pin test, so a test pins that every non-empty `content:` value in the landing and chrome sheets is exactly "Aa". Any other string there comes here first. If a 13.3 sentence is later added to the band, it ships only as pinned, under 13.3's conditions.

**Status 2026-09-29 (sprint kk8, rule 6, designer's section 13 working tree): PASS WITH ONE MERGE CONDITION.** Reviewed uncommitted `src/app/control/_components/{landing.tsx,landing-copy.ts,landing-proof.ts}`, `src/app/control/page.test.ts`, docs/05 10.2, `out/kk-landing-v3/proof/` and `out/kk-landing-v4/`. Files mode, keys unset: `page.test.ts` 86 passed.
- **C1 read here, row 2 correctly off.** Fifteen Lighthouse 13.5.0 mobile JSONs, simulated throttling, 2026-09-29 22:12 to 22:15 UTC, one host each: ironwood 95, 99, 99; harbor 98, 99, 92; foundry 99, 100, 100; heritage 98, 95, 97; dispatch 99, 99, 98; accessibility 100 and CLS 0 in every run. Heritage ran 96 in `out/fonts-fix/lighthouse` on 2026-09-28 (98, 96, 98, read here), so it has a sub-97 run in two consecutive sets and fails the B7/F1 rule; one design failing takes the row off. Heritage's speed reopens as a design problem, the designer's. Ironwood's 95 and harbor's 92 are recorded and do not fail this set, but they carry: the next set passes only if ironwood, harbor and heritage each have no run under 97.
- **C2 met; row 4 prints "0" with the date September 29, 2026.** `network-log.json`: 60 loads (5 designs, 6 pages, 390 and 1280), 204 requests, every status 200, 0 off host, 0 CSP entries. The 15 Lighthouse loads add 54 requests, for the record's 75 and 258. **C2-R (next pass, not this merge):** the log has no origin or time per load, so its date rests on the file time and the Lighthouse fetch times. The next pass writes both into each load.
- **Lines.** Every rendered section 13 line is a kk4 pin or a named import (the rendered-sentence check and the kk4 pin test both pass, and the screens agree). The refused lines are absent and pinned absent.
- **Changed tests.** The build-promise list: PASS. It is still an exact list, and the three added entries are pinned or imported lines. The INV-26 pair check: moving it to every profile sentence is right, because 13.6 approves the site sentence alone. The between-text test `/>[^<\s][^<]*</` misses text in the same element or text after whitespace, so `EXPORT_PROFILE and</p><p>` passes. **KK8-P1, before merge:** assert `html.slice(at + EXPORT_PROFILE.length, next).replace(/<[^>]*>/g, "").trim()` is `""`, and plant one joined case that goes red.
- **Shipping order.** The landing may ship before the INV-9 offer work if its commit carries only the measured files (the three landing files, `page.test.ts`, docs). The offer diff to `render/html.ts` adds no outside load (read here), but it changes the measured renderer. **KK8-R1:** the commit that ships the offer work re-runs the C2 network pass on its own build and replaces `LANDING_PROOF_RUN`, or it turns row 4 off. It does not edit the number.

## Ruling 2026-09-29 (sprint kk6): the L10-kk2 confirm step, migration 0021, behind `FACT_CONFIRM_STEP_ENABLED`

Reviewed uncommitted: 0021, `src/app/_lib/sites/attestations*.ts`, `src/app/_lib/accounts/fact-confirm*.ts`, `src/app/control/account/{facts-step.tsx,actions.ts,page.tsx,view.tsx}`, the /ops "Owner fact reports" group, and `out/screenshots/fact-confirm-kk/`. Files-mode run, keys unset: 13 files, 100 passed, 1 failed (below).

**Merge with the flag off: PASS on two conditions.**
- **KK6-M1.** The pin in `attestations.test.ts` is red in the working tree: the uncommitted `BusinessFacts` gains `freeOffers` and `acceptsTexts`, and neither is confirmable. A free offer or "text us" is exactly the promise INV-9 exists for. Add both to `CONFIRMABLE_FACT_KEYS`, `FACT_LABELS`, `linesOf` (an offer shows with its terms), and both CHECK lists in 0021, in the same merge as the schema change. The pin holds the rule; the fix is to keep it green, not to weaken the pin.
- **KK6-M2.** `view.tsx` spreads `FACTS_ERROR_LINES` into `ERROR_LINES` without checking the flag, so with the flag off `/account?error=facts_held` renders placeholder text where it used to say "Something went wrong." Spread them only when the flag is true, and add a flag-off test for one facts code.

**0021, safe to apply after KK6-M1 is folded into the file (not in a later migration).** It is additive except for the widened CHECK, which is a superset of the old one. Apply it in one transaction so the drop and re-add of the CHECK cannot come apart. `fact_corrections` passes: RLS on with no policies, every privilege revoked from public, anon, authenticated and service_role, service_role granted select, insert and update of the three resolution columns only, a guard trigger that allows one resolution and no delete, and `on delete restrict`. Reversal: the hand reverse drops `fact_corrections`, and those rows are owner statements. Before that drop, the reverse refuses while any row exists.

**The record: PASS against INV-9, INV-21, ADR-0003 and ADR-0004.** Each row records the account id as actor, the facts digest (equal to the served site's `inputs.factsSha256`), one `confirmation_id` per act, the ticked label verbatim, and a per-fact sha256 of the value, never the value itself. It writes no `action_log` row and no `consent_grants` row, as INV-21 requires. Provenance `operator` is the honest value: the facts were compiled from non-Google sources (PV3), and no suggestion is shown. The note is read by no generation or render path.

**The owner's note: PASS for /ops.** It renders as escaped text, links that carry a credential are cut to their origin, and resolving it is a CLI act (INV-28 clause 5). Condition KK6-N1: the CLI `list` prints the note raw. Pass it through `redactLiveLinks` the same way.

**Before the flag flips (joins L10 as L10-kk2's list):**
- **KK6-F1.** Growth drafts every constant in `fact-confirm-copy.ts`, and this office approves each one. The tick label is an attestation of truth. It must not read as permission to act for the owner (INV-1).
- **KK6-F2.** The approved claimed line "Pick a plan below when you're ready." is false above a step that is unconfirmed, held or unavailable, because no plan button renders (screenshot 03). Growth drafts a claimed-state line for each of those gate states. The approved line renders only when the facts are `confirmed`.
- **KK6-F3.** PV2 gains a line for "reports you send us that a fact is wrong, and your note."
- **KK6-F4.** The integrations `Db` tables, 0021 applied, and the `scripts/` wrapper, as the flag comment lists.
- **KK6-F5.** "From the facts you confirm" becomes true at purchase once F1 to F4 hold. It stays true only if a regenerate or promote to a paid tenant's site with a `facts_version` the owner has not confirmed is refused, or asks the owner to confirm again first. Until one of those is built, the ship line is re-cut.

## Ruling 2026-09-29 (sprint kk7): INV-9 offers and capabilities, the gate, OFFER_RULE, and the heritage gap

Reviewed uncommitted: `src/lib/industry/{offers.ts,packs.ts}`, `src/lib/schemas/site.ts`, `src/lib/prompts/site.ts` (OFFER_RULE and the action lines), `src/lib/pipeline/{qa.ts,banned-phrase.ts}`, `src/lib/schemas/discover.ts`, the call bar in `src/lib/render/html.ts`, the re-recorded fixtures and vandenberg. Files-mode run, keys unset: 270 files, 4398 passed, 0 failed; tsc 0 errors under `src/`.

**Merge: PASS on four conditions.** Neutral defaults, `ctaFor`, the optional fields (no digest moves), the sms: link only with `acceptsTexts === true`, the label and action scans, `SECTION_FACTS` with `results` empty, and the shared DISCOVER matcher all pass. An sms: link on the customer's own site sends nothing from us, so INV-7 is not engaged. A probe of `unsupportedOffers` against a record with a licence and nothing else let these through:
- **KK7-M1.** `statements()` drops every sentence ending "?", so a title or heading "Need a free estimate?" passes. Keep the question exemption, but not for `free_offer` and `text_us`: a question can still make an offer.
- **KK7-M2.** "Licensed & Insured", "Licensed. Insured." and a bare "Insured" pass with no `insuranceLiability`. Match `\binsured\b` unless it is followed by patients, clients, drivers or vehicles.
- **KK7-M3.** "Call or text" and "Text or call" pass with no `acceptsTexts`. Add both to `text_us`.
- **KK7-M4.** "No job too small free estimates" passes, because a negation up to three words back switches the check off. In copy, skip a match only when the negation sits directly before it or before offer, provide, give or charge. Keep the full reach on the facts side. A false blocker is the safe direction.
Each condition needs a planted test that fails first. N1, not a condition: "Estimates at no cost" and "We never charge for estimates" pass. Add them when convenient.

**OFFER_RULE: PASS.** Its wording is accurate and uses no restricted words. Add "accepting new patients or clients", which the gate enforces but the rule leaves out. Add the heritage words when KK7-H lands.

**Before any record carries a `freeOffers` entry (today only the owner confirm step, flag off):** **KK7-F1.** 16 CFR 251.1(c) puts the conditions "at the outset of the offer", not merely somewhere on the page. Render `primaryTerms` as a structured element next to the primary action. Change the prompt's "on the same page as the action" to "directly beside the action". Tighten `free-offer-terms` from page scope to section scope.

**KK7-H, the heritage gap: a live INV-9 defect, not a new rule.** INV-9 already names "years-in-business". It did not come in with this change, so it does not block this merge. To close it, `offers.ts` gains claims for these:
- Tenure: since or est. or founded YYYY, N years in business or serving, over N years, decades. Supported only when `yearFounded` is set, the stated year equals it, and N is at most the current year minus `yearFounded`.
- Family owned or run, N generations, third-generation.
- Locally, veteran-, woman- or minority-owned.
- Award-winning.
Each of these needs a phrase in `description` or `differentiators`. `bare-listing` must list all three of its instances. It must be closed before the API channel generates a site for any real business, before any preview reaches a prospect, and no later than the close of sprint ll.

**KK6 conditions: met.** M1: both keys are in the keys, the labels, the lines and both CHECKs in 0021. M2: `view.tsx:240` is gated, and `facts-flag-off.test.ts:80` asserts "Something went wrong." N1: `attestations-cli.ts:74` redacts. F1 to F3 and F5 still stand before the flag flips.

**Status 2026-09-29 (sprint kk9, KK8-R1, C1 and C2 on the offer-work build): PASS. The whole working tree may merge as one change.** Read `out/kk-landing-v5/proof/` in full. The fifteen Lighthouse 13.5.0 JSONs (mobile, simulated, one host each at port 4840, fetched 22:45:21 to 22:48:04 UTC) give ironwood 100, 100, 100; harbor 99, 99, 99; foundry 100, 99, 100; heritage 99, 100, 100; dispatch 100, 100, 99. Accessibility is 100 and CLS 0 in every run, and no Lighthouse load makes an off-host request. `network-log.json` has 60 loads, 204 requests, all 200, 0 off host and 0 CSP entries. With the Lighthouse loads that makes 75 loads and 258 requests.
- **C1 met; row 2 prints "99 to 100".** No run is under 97, so ironwood, harbor and heritage, carried from the kk4 set, do not trip the consecutive-set clause. `priorSubBar` names those three, which is correct. No other preview-site set was taken between kk4 and this one.
- **C2 and KK8-R1 met; row 4 stays "0".** The export survives at the scratchpad `ship5`. Its `src` matches the working tree byte for byte, and its 29 untracked files hash to the fingerprint. The only files changed after the export are the record, its test and the journal, and no render path reads any of them.
- **The record matches the files**, and `page.test.ts` pins it. Files mode, keys unset: 5 files, 225 passed. kk6 M1 and M2 and kk7 M1 to M4 are met, and `supabase/migrations/0021_fact_confirmation.sql` carries both keys.
- **KK9-C1, the commit.** The commit message cites `out/kk-landing-v5/proof` and the fingerprint line. `out/` is gitignored, so the run files are kept until the next pass replaces the record.
- **C2-R missed, not a block.** The log still has no origin or time for each load. The date holds anyway, because the log's file time (22:45:18) falls between `started-at` and the first Lighthouse fetch on the same server. The next pass that replaces `LANDING_PROOF_RUN` writes both into each load. Without them, row 4 goes off.

## Ruling 2026-09-30 (sprint kk10): the founder note, the footer entity lines, and the contact block

Read against Brendan's written decisions of 2026-09-29 and 2026-09-30 (journal, queen), the kk3
ruling (K3-H1, K3-H2, K3-N4, K3-Q8, K3-Q10), kk4 13.6 (`OFFER_EXPORT_SITE` alone), PV1, TM1, X1,
INV-8, INV-26 and hard rules 10 and 11. Sources read today, fetch tool, Michigan Legislature:
- MCL 450.4206: an LLC "may transact business under an assumed name ... other than its name as set
  forth in its articles of organization" by filing "a certificate stating the true name of the company
  and the assumed name". Effective five years, renewable.
- MCL 450.4204(1): a Michigan LLC name contains "limited liability company", or "L.L.C." or "L.C.",
  "with or without periods or other punctuation". The state of organization is not in the repo; if it
  is not Michigan, counsel reads that state's equivalent.

**12.9, founder note, version A: PASS, pinned.** Brendan chose it verbatim. The new sentence is his
own statement of fact, and the note says nothing local, names no surname, claims no tenure and makes
no Google association.
- Heading. Approved: "Who is behind it"
- KK10-N1. Approved: "I'm Brendan, and I run CustomerReady at The North Consulting."
- Then, imported, never retyped: K3-H2's sentence "You see your finished website before you pay for
  it." as a statement (its coupling holds: withdrawn in the commit that opens checkout without a built
  preview), K3-N4's first sentence, and `OFFER_EXPORT_SITE` (approved alone, kk4 13.6; it becomes
  `EXPORT_SITE` in the same commit as every offer surface).
- KK10-N2, signature. Approved: "Brendan, The North Consulting"
- Coupling: withdrawn the day Brendan no longer runs CustomerReady. None of the three "left out" lines
  may join without the conditions growth wrote for each, reviewed here.

**12.12, footer.** The brand sentence identifies nobody at law unless the legal name sits beside it.
So exactly one line on the footer carries the suffix, and it is always present.
- KK10-E1, renders now, true with or without any filing. Approved: "CustomerReady is a service of The North Consulting LLC." It replaces "CustomerReady, a product of The North." on the control-host footer only. The pinned email bodies and `AD_DISCLOSURE` are unchanged, each a separate review.
- KK10-E2, the d/b/a line. Approved: "The North Consulting LLC, doing business as CustomerReady" It renders only after Brendan records in the journal the assumed-name certificate for "CustomerReady": the state, the filing date and the document number, or a copy under `docs/legal/`. "Doing business as" states that filing exists. Brendan's "it's a DBA" is a decision, not a filing. When E2 renders, E1 is replaced in the same commit by growth's line. Approved: "CustomerReady is a service of The North Consulting." It never renders without E2 beside it.
- If the filed name differs from "The North Consulting LLC" in any character other than punctuation, the filing governs, and E1 and E2 come back here.
- No address item renders. Brendan chose no town, and nothing ships with a bracket. PV1 still needs a
  postal address. The privacy page cannot publish without one, and no traffic goes to the landing page
  before it publishes (kk ruling, Timing). "No town for now" therefore keeps traffic off.
- The privacy and terms drafts follow the same rule: E1's form in PV1 and TM1 until the filing is
  recorded. Counsel confirms the contracting party before `BILLING_LIVE_ENABLED` (L10-kk1).

**The contact block, KK10-C1.** `support@customerready.app` is one constant, and it renders only
behind one flag, `CONTACT_INBOX_LIVE`, which defaults to false. The flag flips in a commit that cites
a journal line recording all three of these:
- (a) the Workspace mailbox exists as a user mailbox, not an alias or an empty group;
- (b) `customerready.app` MX resolves to Google, read live that day;
- (c) a message sent from an outside account reached that inbox and Brendan read it, with the date.
Brendan's written 2026-09-30 confirmation that he reads the address is the other half, and it is
recorded. The same flag gates every surface that shows the address: the landing footer, the form's
"Questions?" line, K3-Q8's long answer (the short answer renders while it is off), PV1, PV8 and TM1.
(The 13.2 other-trades line, issue #218, was gated here too until issue #240 retired it.)
With the flag off, the address is in no served HTML. There is no fallback address. A test proves both
states. INV-8: this is a receiving mailbox on the transactional domain. It is never a from or reply-to
address on cold outbound.

**Stale line, docs/legal/terms.md:9 to 11.** The draft preface still quotes the refused K3-Q10
sentence as a promise ("They say the same thing this page does"). Growth replaces it with: "The landing page links these terms (spec 12.10, answer 10, K3-Q10). X1 binds them never to contradict an approved string on any surface." This is a note, never published, but it misstates the ruling to counsel.

<!-- ANCHOR: append to the "## Pre-launch checklist, owner: Brendan" list, after the L10-kk1 item. -->
- [ ] **L10-kk10.** Record the assumed-name certificate for CustomerReady (state, date, document number) before "doing business as" renders anywhere (KK10-E2). Record the KK10-C1 delivery proof before `CONTACT_INBOX_LIVE` flips. Supply the postal address before the privacy page publishes (PV1).

## Ruling 2026-11-12: site offer amount and hero coupon (#67, #196)

Scope: the owner offer banner (#67, ADR-0037), the hero coupon on the offer-hero theme and the
owner Amount field `site_offers.price` (#196, ADR-0061, migration 0064). Review:
issue #196, comment 6840319309, NEEDS CHANGES; then CR Product reviews 5884993796 and 5885735513
on PR #207, GATE, which found bypasses in the offer and terms lines and four false refusals. The demo coupon ("Sample offer · made up")
passed as built. The Amount field did not: it rendered owner text verbatim with no form check, no
reference-price guard and no attestation. Measured against INV-9, INV-13, KK7-F1, 16 CFR 233.1 to
233.3 (former, comparison and list prices), 16 CFR 251.1 (free) and the Terms.

Conditions, all in force before any owner can save an offer with an amount:

1. **Folded text, plain characters.** Every rule reads the three fields after folding: Unicode
   compatibility forms become plain ones (NFKC), format characters (zero-width, soft hyphen) and
   combining marks (accents, the U+0336 strikethrough) are dropped, and Cyrillic and Greek letters
   that look like Latin ones become the Latin letter (`foldOfferText`). Separately, a field is
   refused as `characters` when it holds a format character, a combining mark, a compatibility
   form, a letter outside the Latin script, or `~~`.
2. **Amount form.** The amount takes only "$N", "from $N", "$N off" (N from 1 to 99,999, optional
   cents) or "N% off" (N from 1 to 90), any case. Anything else is refused as `price_form`. "$0",
   "0% off" and "free" are refused. (`isAllowedPriceForm`)
3. **No comparison, in any field.** "was", "reg.", "regular(ly)", "retail", "value", "valued at",
   "compare(d) at/to" with a space or a hyphen, "MSRP", "orig.", "original(ly)", "half price",
   "sale" and "sale price", "discount..." (except "other discounts", a no-stacking condition),
   any "was ... now" pair, and an arrow between amounts. "were", "usual(ly)", "normal(ly)" and
   "list" count only in a price context (followed by "$", a number, "price", "priced", "charge",
   "rate" or "cost"; "off list", "below list"), so "normal wear parts", "we were here first" and
   "a list of findings" pass. Bargain offers (16 CFR 251.1, 233.4): "BOGO...", "buy one/1 get
   one/1", "two for one", "2-for-1" and "N for N" with single digits. Former-price words (16 CFR
   233.1): "reduced", "markdown" or "marked down", "clearance", "price drop" or "price cut",
   "special price", and "from N to N" with two or more digits on each side. Two different dollar
   amounts in one field ("$269 $189") are refused; the amount the Amount field states does not
   count again, so "Furnace tune-up for $189" beside "$189", or an add-on price in the terms, is
   one amount. All refused as `comparison`. A reference price is a claim the owner cannot back in
   a banner (16 CFR 233).
4. **No urgency, in any field.** "today only", "tonight only", "this week only", "this weekend
   only" and "this month only" (a space or a hyphen), "N hours only" or "N days only", "limited
   time", "ends soon", "last chance", "last day", "hurry", "act now", "don't miss", "now or never",
   "going fast", "only N left", "N spots left", "few" or "limited" spots, slots or openings,
   "while it/they last", "ends" or "expires" followed by a weekday, a date, "soon" or "today", and
   "book by" or "book before" followed by a weekday or a date are refused as `urgency`. The end
   date is printed structurally on the coupon and the banner.
5. **Free only from the record.** "free" as a word (also "freebie" and "freeee", not "freezer",
   "freeze" or a hyphenated "hands-free"), letter-spaced "f-r-e-e", complimentary, gratis, no or
   without (extra or additional) cost or charge, on the house, on us (not "count on us"), for
   nothing, costs nothing, zero dollars or zero cost, gift (not a gift card or certificate),
   bonus, "100% off" and "$0", in any field, that is not a free offer the record carries
   (`freeOffers`, with its terms) is refused as `record` (KK7-F1, 16 CFR 251.1).
6. **Owner attestation, checked on the server.** Every save requires the box "This is my offer
   and it is true. I will honor it for every customer through the last day." (code `attest`).
   A second box is required when the amount is "$N off" or "N% off", or when the offer or terms
   line takes an amount off: "N% off", "N percent off", "N dollars off", "$N off", a fraction
   ("1/2 off", "half off", "quarter off", "third off"), a spelled-out amount ("fifty dollars
   off", "twenty percent off"), "save $N", "saving" or "savings". Its label: "The amount off is
   from the price I normally charge for this work, and I have charged that price recently."
   (code `attest_off`). Both labels are constants pinned by tests (`OFFER_ATTEST_LABEL`,
   `OFFER_ATTEST_OFF_LABEL`). The attestation is not stored: `set_by` and `updated_at` record who
   saved and when. Storing it is a migration and its own Brendan card.
7. **Terms.** `docs/legal/terms.md` section 5 carries "Offers you post": the owner is responsible
   for the offer being true, for any regular price an amount off is measured from, and for
   honoring it through its last day; we may refuse or take down an offer. Customer-terms copy,
   so it ships under needs-brendan. ADR-0037 carries the matching note. The Terms effective date
   and `TERMS_VERSION` stay 2026-11-12 in this change; moving them to the merge date is on
   Brendan's Terms card.
8. **Sample expiry.** The demo coupon is built once per deploy. A test holds every
   `SAMPLE_OFFERS` entry's end date at least 30 days past a build date fixed in the test, not read
   from the clock. Moving the sample's window moves that date with it.

The /account form's example no longer teaches the "off" form (it reads "Fall furnace tune-up"
and "from $189"), and its intro says the offer shows as the hero coupon on a home page with an
offer spot. Every probe string from both reviews is a test: those from #196 passed at 7b6783f8,
the offer and terms line bypasses from review 5884993796 passed at e49579dc, and the cases from
review 5885735513 failed at 36c14a01 (`src/lib/pipeline/offer-banner-bypass.test.ts`). The
refusals are refused now, and the legitimate offers that review found refused now save.

---

## Pre-launch checklist, owner: Brendan

- [ ] Google Business Profile API access application submitted (blocks everything in Phase 3)
- [ ] Google OAuth consent screen verification started for the `business.manage` scope
- [ ] Terms of service and privacy policy drafted, covering data ownership and offboarding
- [ ] Management services agreement reviewed by counsel, covering the Google third-party rules above
- [ ] Billing template includes the mandated fee disclosure
- [ ] Offboarding export flow tested end to end before the first paying customer
- [ ] **Counsel confirms the Michigan MRPC subsection lettering before the professional pack ships**
- [ ] **Counsel confirms, for Pexels: (a) that The North placing a Pexels photo on a customer's site is
  use within the Pexels Content License granted to The North on download, and (b) that a customer who
  leaves may keep that photo on the exported site, under our grant or by taking the free licence directly
  from Pexels. Before the first published site carries a stock photo. INV-29, condition P1**
- [ ] **Counsel confirms any negotiated platform stock licence (Unsplash written consent under API Terms
  section 8, or a paid library) permits end-client sublicensing, before that licence is used. INV-29**
- [ ] **Counsel confirms whether a value derived from Business Profile Content is itself Content under the 30-day storage cap. We currently assume it is. See the ruling under INV-6**
- [ ] Confirm whether R 338.1532 reaches websites specifically. No LARA ruling was found either way, and we currently assume it does
- [ ] **Counsel confirms whether a merchant's adoption of their own business facts from a Places suggestion removes those values from "Google Maps Content" for storage purposes. No published term says it does, and `docs/00-business-case.md` section 3.3 rests on it. See INV-6 as amended and INV-21**
- [ ] **Counsel confirms whether Northlight is "a listings or directory service" or "an advertising product" under Maps Platform Terms of Service 3.2.3(d)(iii)**
- [ ] **Counsel confirms whether transmitting Places content to a third-party LLM breaches 3.2.3(c), and whether a provider's no-training commitment satisfies 3.2.3(c)(vii)**
- [ ] Terms of Use and a Privacy Policy published and incorporating Google's own, before the first production Places call. Required verbatim by the Places policy page and not satisfied by the generic policy item above (blocks backlog item 9 reaching production)
- [ ] Brendan accepts that the outbound preview is seeded from the prospect's own website, registry data or operator research rather than from Places. This changes what the acquisition motion can generate from. INV-22
- [ ] Written agreement from the first real prospect that their business appears in development fixtures, separate from any Google question
- [ ] **Counsel confirms whether an operator's manual, non-automated lookup of a LARA license or
  entity record, transcribed by hand into `fact_candidates`, is "use for commercial purposes" or
  "resale" of data derived from a Michigan.gov-operated website under the statewide Terms of Use
  Policy. See INV-24**
- [ ] A written agreement with LARA or the State of Michigan is obtained, or the manual-lookup
  question above is answered clean, before any LARA-sourced fact reaches `fact_candidates`. INV-24
- [ ] Confirm whether the LARA license verification and business entity search application
  subdomains carry terms beyond the statewide Michigan.gov policy; they could not be reached this
  session for a page-specific confirmation. INV-24
- [ ] **Physical postal address for outbound recorded and wired into the outbound footer builder,
  before the first commercial send. INV-25**
- [ ] Outbound provider selected whose acceptable use policy permits cold outreach, on sending
  domains separate from the transactional stack. INV-8 and INV-25
- [ ] Re-verify 16 CFR Part 316 against eCFR before the first send. This session read the govinfo
  CFR annual edition because eCFR was unreachable. INV-25
- [ ] **Brendan decides what happens to `public.leads` and `public.outreach_drafts`: keep frozen, or
  delete.** Under the 2026-09-23 ruling at the end of INV-22 their only lawful use is `website_url` as
  a crawl pointer, and that use is exhausted once the top-25 batch has taken its pointers. The
  exposure does not shrink with time. INV-22
- [x] ~~Read and record the actual `public.leads.contact_source` values before any address in
  `public.leads.email` is used.~~ **Done 2026-09-23 (queen, Supabase MCP) and resolved closed**, not
  cleared: `email`, `contact_name` and `contact_source` are class C and are never used. Amendment
  2026-09-23c under INV-22
- [ ] **Any directory, association listing, or compiled source an operator proposes to prospect from
  has its terms read in full and recorded in this document, verbatim with the date read, before a single
  business is taken from it.** BBB was read 2026-09-23 and fails. Chamber directories, Justia,
  Martindale, BuildZoom and manufacturer dealer locators are unread. Amendment 2026-09-23c, INV-24 by
  extension
- [ ] **Counsel confirms whether using a pre-existing Google Maps-derived lead list as the target list
  for outbound marketing is "use ... to create or augment an advertising product" under Maps Platform
  Terms of Service 3.2.3(d)(iii), separately from the listings-or-directory question already on this
  list.** INV-22
- [ ] **The outbound provider's acceptable use policy is read against the actual source of the
  recipient address before the first send.** An address harvested from a crawl is "scraped contact
  data" in the same words INV-8 quotes from Resend's policy, and a replacement provider carrying that
  clause fails the same way. INV-8, INV-25 and the recipe at the end of INV-22
- [ ] **Registrar selection: the merit ranking required by duty 1 of the 2026-09-23 revenue-share
  ruling is written into `docs/research/registrar-options.md` before any registrar is signed, with
  revenue share scored last and recorded as a tiebreak only.** INV-26
- [ ] **Registrar selection: the three-year total-cost comparison required by duty 3 is run, and the
  candidate's contract is read against the four disqualifying shapes in that ruling, with the date
  read recorded.** INV-26 and INV-27
- [ ] Transfer-out and export proven end to end at `past_due` and `canceled`, with an open chargeback,
  no human in the loop, before the first domain is registered for a customer. INV-27
- [ ] **`OPS_TOKEN` replaced in every environment where it is set, with a value that has never appeared
  in a URL, journal, transcript, screenshot or commit, and not set on any internet-reachable deployment
  until INV-28 conditions C3 and C4 have landed.** The value in use before 2026-09-24 rode in `?t=`
  URLs by design. INV-28
- [ ] **Counsel confirms which legal entity takes the `site_photos` permission, since the consent
  names CustomerReady (Northlight in version 1), a product, and whether the wording must name The
  North's legal entity, and whether grants under versions 1 and 2 need anything more. Before the
  terms of service are published. A change is a new wording version, shown again at the next open.
  INV-1 and INV-14**
- [ ] **Counsel confirms whether a photo taken by an employee or a subcontractor in the course of the
  work is the business's to share with us, and whether the consent should say so. The version 1
  and version 2 wordings are deliberately silent. INV-14 and docs/09**
- [ ] **Designate a DMCA agent with the U.S. Copyright Office and publish the notice path on the
  product's site before the first owner photo renders on a published site. 17 U.S.C. 512(c)(2),
  read 2026-09-25: the hosting safe harbor applies "only if the service provider has designated an
  agent to receive notifications of claimed infringement". Counsel confirms that Northlight hosting
  owner-supplied photos on customer sites is storage "at the direction of a user" under 512(c)(1).
  INV-14**
- [ ] **Brendan supplies The North's legal entity name, postal address and a contact inbox he confirms
  in writing that he reads, before the privacy page publishes. The privacy page publishes before any
  traffic is sent to the landing page. Ruling 2026-09-29, PV1**
- [ ] **Counsel reviews the terms page before `BILLING_LIVE_ENABLED` (L10-kk1). Ruling 2026-09-29,
  TM1 to TM11**
- [ ] **Check whether `business.manage` is a Sensitive or Restricted scope at OAuth submission. If it
  is, add the Limited Use statement to PV9 first**

**Issue #103, 2026-10-28 (sign-in link limits, Product locked; compliance-officer PASS with one condition).**
Appends to the slice 6d L8 record and the #85 `/account` record above; the old text stands as history.
- Ops resend (L8): 1 per 2 minutes and 10 per rolling 24 hours, counted only from `ops_audit` rows whose
  send went out (`detail.notice === "sent"`). A `send_failed` row is recorded and no longer counts. The
  refusal states the wait ("about N minutes"). There is still no override: an `override` field is ignored.
- Signed-out `/account`: 5 per address per hour (the claim form's), 10 per client. The throttle is decided
  before the response; a throttled request redirects to `?link=wait&retry=N`. It counts requests, never
  owners, so the answer says nothing about ownership.
- Claim form: limits unchanged; a throttled request says when to try again.
- Condition, open before the first real send: a `send_failed` that the provider actually accepted is not
  counted, so repeated clicks during a timeout-style failure could place many live links in the owner's
  inbox. Single use and the 15-minute expiry bound the harm. The fix is an attempts ceiling that counts
  every row (for example 30 per 24 hours) beside the sent-only limit.
- Condition met (Product locked YES on PR #104, 2026-10-28): a hard ceiling of 30 attempts per rolling
  24 hours counts every `account.signin_link` row, `send_failed` included, beside the sent-only quota.
  Over it, the request is refused `rate_limited` with the same wait, and the banner names the ceiling.
  No override. The postgres ledger read pages through every row, so no row cap sits under 30.

**Amendment 2026-12-24, approved wording marked in code (issues #64 and #69).** Three markers now read `approved`:

| Marker | Words | Brendan's recorded approval |
| --- | --- | --- |
| `CONSENT_COPY_STATUS` | both `GBP_CONSENT_WORDING` texts | 2026-12-15 (above) |
| `REPLY_CONSENT_STATUS` | `REPLY_CONSENT_WORDING` | 2026-12-23 (above) |
| `OWNER_CONTROLS_COPY_STATUS` | the eight lines of 2026-12-24 (PR #940), and the put-back line and turn-on card lines | 2026-12-24; the second set at 9:29 PM ET |

`POSTS_CONSENT_STATUS`, `MANAGER_COPY_STATUS` and `CHANGE_NOTICE_COPY_STATUS` are unchanged.

Approval of words is not approval to switch on or send: `GBP_ENABLED`, `REVIEW_REPLIES_LIVE`, `LOCATIONS_LIVE`, `GBP_TEST_SITES`, `SOCIAL_POSTING_LIVE` and the email approval gates all stay as they are. Because two consent texts promise an email within 48 hours, the code still records no new `profile_info` grant while `GBP_CHANGE_NOTICE_APPROVED` is false, and no new `reviews` grant while `REVIEW_REPLY_POSTED_NOTICE_APPROVED` is false, and offers no box for either. `site_reviews` promises no email. Grants already on file are not touched, and every turn-off works as before.

Still owed: approval of both emails before those permissions can be given; approval of the manager steps words and the posting consent; and each switch, which is its own decision. The list under 2026-12-23 still applies to posting replies. The marker flip did not wait for it; the refusal above covers its first item.

**Amendment 2026-12-25, /privacy covers a connected Google Business Profile (issue #64).** Brendan approved the section "If you connect your Google Business Profile" and the changed Google row on 2026-12-24, and its first retention lines on 2026-12-25: "While you are connected, we refresh stored reviews once a day. We delete any copy we have not refreshed within 30 days. A draft is deleted with its review." The effective date moves to December 25, 2026. It is published before any profile is connected. The three limits behind it are 29 days each, and a test pins them. The AI paragraph changes in the same release that moves drafting to an AI model. No switch changes.

**Amendment 2026-12-26, cancel wording (Brendan).** The line under the account page's cancel button names an unpaid bill when there is one, and a line is added after a cancel; with no unpaid bill the button's line is unchanged. The words are in `src/app/_lib/accounts/copy.ts` (`cancelFinePrintPlanBill`, `cancelFinePrintSeparateBill`, `CANCEL_FINE_PRINT_BILL_UNKNOWN`, `canceledBillLine`). The operator cancel notice gains one branch, so it moves to version 2; every other entry is version 1's.

**Approved verbatim as transactional notice `subscription_canceled_by_operator`, version 2**

```text
subject = Your CustomerReady plan is canceled
body.1 = Hi,
body.2 = {reason_line}
body.3 = {ends_line}
body.4 = {site_line}
body.5 = {export_profile}
body.6 = {export_site}
body.7 = To get your export, or if this looks wrong, reply to this email.
body.8 = {test_line}
body.9 = CustomerReady, a product of The North.
reason_line.customer_request = We canceled {business_name}'s {tier_name} plan on {canceled_on}, as you asked.
reason_line.payment_failed = We canceled {business_name}'s {tier_name} plan on {canceled_on} because the payments for it did not go through.
ends_line.immediately = Your plan has ended. You won't be charged again.
ends_line.immediately_separate_bill = Your plan has ended. Your separate bill of {amount} is still due, and we will charge your card for it. After that, you won't be charged again.
ends_line.at_period_end = Your plan ends on {plan_ends_on}. You won't be charged after that.
site_line.takedown_scheduled = Your site stays up until {site_off_on}.
site_line.up = Your site is still up. If that changes, we'll email you first.
site_line.offline = Your site is offline now.
test_line.test = This is a test. No real card was ever charged.
```

Pin `fc5a31047985156d3689f54e338c0732e5e8e564b78ac72dc5b960a18f745c26`.

**Amendment 2026-12-26, plan-end wording (Brendan).** Approved for the account page after a plan ends (`ACCOUNT_STATE_COPY.canceled`): "Your plan is canceled and will not renew. If you have an unpaid bill, we still charge your card for it." Approved for the billing page while a cancel is scheduled: "Your plan ends on {date} and does not renew. If you have an unpaid bill, we still charge your card for it." The operator cancel notice's `ends_line.at_period_end` takes the same words, so it moves to version 3; every other entry is version 2's.

**Approved verbatim as transactional notice `subscription_canceled_by_operator`, version 3**

```text
subject = Your CustomerReady plan is canceled
body.1 = Hi,
body.2 = {reason_line}
body.3 = {ends_line}
body.4 = {site_line}
body.5 = {export_profile}
body.6 = {export_site}
body.7 = To get your export, or if this looks wrong, reply to this email.
body.8 = {test_line}
body.9 = CustomerReady, a product of The North.
reason_line.customer_request = We canceled {business_name}'s {tier_name} plan on {canceled_on}, as you asked.
reason_line.payment_failed = We canceled {business_name}'s {tier_name} plan on {canceled_on} because the payments for it did not go through.
ends_line.immediately = Your plan has ended. You won't be charged again.
ends_line.immediately_separate_bill = Your plan has ended. Your separate bill of {amount} is still due, and we will charge your card for it. After that, you won't be charged again.
ends_line.at_period_end = Your plan ends on {plan_ends_on} and does not renew. If you have an unpaid bill, we still charge your card for it.
site_line.takedown_scheduled = Your site stays up until {site_off_on}.
site_line.up = Your site is still up. If that changes, we'll email you first.
site_line.offline = Your site is offline now.
test_line.test = This is a test. No real card was ever charged.
```

Pin `b195395d43092b8e0f3ab0a30014b6e6515960d9330155035c57707cd606bf26`.
