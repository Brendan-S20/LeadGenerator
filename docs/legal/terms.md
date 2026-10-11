# Terms (draft)

**Draft, not legal advice, needs Brendan and counsel.** Written by growth, sprint 2026-09-29-kk, from
what the code does and what the funnel copy already promises on 2026-09-29. Nothing here is
approved, and nothing here may be published until Brendan fills every [BRACKET] and counsel reviews
it. Notes for Brendan and counsel are in blockquotes marked **Note** and are never published.

Rule for this draft: these terms promise nothing the landing page, the tier cards, the checkout or
the account page does not already say, and they say nothing those surfaces contradict. The landing
page links these terms (spec 12.10, answer 10, K3-Q10). X1 binds them never to contradict an
approved string on any surface.

---

**Last updated: [DATE]**

These are the terms for CustomerReady. They are the whole deal. Nobody here will call you, and no
one can promise you something that isn't written here.

CustomerReady is a service of The North Consulting LLC. "We" means The North Consulting LLC,
[STREET ADDRESS], [TOWN, STATE ZIP]. You can reach us at {{CONTACT_INBOX}}. "You" means the
business that signs up, and the person who signs up for it.

> **Note:** TM1: the parties, the address and the PV1 contact. docs/03 "Ruling 2026-09-30 (sprint
> kk10)": the party line takes KK10-E1's form until Brendan records the assumed-name certificate
> for CustomerReady (state, date, document number). Only then may this say "doing business as"
> (KK10-E2), and if the filed name differs from "The North Consulting LLC" in anything but
> punctuation, the filing governs and the line goes back to the office. `{{CONTACT_INBOX}}` is
> filled by the renderer from one constant, only while `CONTACT_INBOX_LIVE` is on; while it is off
> the page cannot serve. No fallback address. Still Brendan's: the postal address (PV1). Counsel
> confirms the contracting party before `BILLING_LIVE_ENABLED` (L10-kk1), and whether the person
> signing binds the business.

## 1. What you get today

When you pay for any plan, you get:

- A website written from facts you confirm.
- Hosting for that site, with a secure connection.
- A link to add photos from your phone.
- Your site and your writing sent to you when you ask (section 7).

Every plan, today: your site stays at a private link. Only people with the link can see it.

All three plans include the same thing today. Each plan's card on our website lists what it will
add later, under "Coming, not included yet." You are not paying for anything on a Coming line. We
add it to your plan only when it is built, and we tell you when that happens.

> **Note:** Section 10.2 of the funnel spec and the approved ladder line (`LADDER_LINE`). The photo
> bullet carries L10-gg2: cut if billing goes live before U2 and U7. "We tell you when that happens"
> needs the transactional sender. Counsel: whether adding a feature at no extra charge needs
> consent, and how a future feature that acts on a customer's Google profile is added to these
> terms (it needs its own consent under INV-1 in any case).

### Quote requests from your site

When your site is live, people can send you a request through its form. You collect those requests. We run the form and deliver them to you.

You use each request only to reply to that person about what they asked.

You do not call, text or email them to sell or market anything else unless they agree to it separately.

You do not sell a request or share it with another business.

When you reply by phone or text, you follow the laws that cover calls and texts.

We delete requests on the schedule in your site's privacy notice. You are responsible for the copies we email you.

## 2. Price and billing

| Plan | Price |
|---|---|
| Foundation | $149 a month |
| Growth | $299 a month |
| Command | $549 a month |

There is no setup fee. You pay by card, on a page run by Stripe, our payment company. We charge your
card once a month. Your receipt shows the date of your next charge.

Prices do not include [TAXES, IF ANY].

If we change a price, we email you at least [NUMBER] days before it applies to you. You can cancel
before then.

Billing runs in test mode today. No real card is charged.

> **Note:** Prices from `src/lib/providers/billing/tiers.ts`, never typed on a rendered page. The
> receipt's `next_charge_line` is the source for "shows the date of your next charge." Counsel: sales
> tax on this service in Michigan, and the notice period for a price change. The test-mode line comes
> off in the commit that turns live billing on.

## 3. A Google Business Profile is free

A Google Business Profile is free to create and manage yourself. This fee is for the site, the
writing, and the hosting, not for the profile itself.

We are not Google, and we are not a Google partner. Your Google profile stays yours. We never ask to
own it. If we ever work on it for you, we do it as your manager, only with your permission for that
specific work, and we tell you within 48 hours of any change we make.

> **Note:** The first paragraph is `DISCLOSURE_GBP`, verbatim (INV-5). The last sentence describes
> Phase 3, which is not built: INV-1 (specific, express consent), INV-2 (notice within 48 hours),
> INV-5 (manager, never owner). It is written as a condition so it states nothing as present
> (PS6). Compliance confirms that reading.

## 4. No promises about results

We do not promise rankings, calls, clicks or customers. Nobody can honestly promise those, and we
have no customer results to show you yet.

> **Note:** North-voice rule 4, INV-5, buyer research 4.6. The second half of the last sentence
> comes off the day it stops being true.

## 5. Your facts

We build your site only from facts you confirm. You are responsible for those facts being true. That
includes any license number, insurance, certification or price you give us. If you tell us a fact is
wrong, we fix it.

We may refuse to publish a fact we think is false or that would break the law.

> **Note:** ADR-0003, INV-9, INV-11 (licensing disclosures), INV-12 (health practices). "We fix it"
> is an operator correcting the fact and regenerating (ADR-0023). Counsel: the liability split for a
> false fact the customer confirmed.

## 6. Photos you send us

Every photo you send us stays yours. When you send one, you give us permission to keep copies, sized
and cropped to fit, and show them on your website and its private preview. Nowhere else. Ask, and we
take any photo down.

Only send photos you took or have the right to share. Anyone you can recognize in a photo has to be
OK with being on your site.

We look at every photo before it goes on your site, and we may not use all of them.

> **Note:** The approved consent wording, version 2 (spec 9.2, INV-14), in substance. The consent
> screen's exact words are the grant's evidence and control over this summary. If the consent
> wording ever changes, this section changes in the same commit. Counsel: whether a crew member's
> photos belong to the business (ADR-0019 names this question and the copy does not answer it).

## 7. What is yours

The site and the writing are yours. Ask and we export them to you.

If we register a domain for you, it goes in your name, not ours. If you bring your own, it stays
where it is. We never hold it.

Some photos on your site may come from a free photo library, and not from you. Those are not yours
or ours. We will tell you which ones they are.

Our software, our designs and our tools stay ours. You may keep using the design of your own site
after you leave, as part of your export.

> **Note:** The first paragraph is `EXPORT_SITE_NO_DOMAIN`, verbatim; it becomes `EXPORT_SITE` in the
> same commit as every offer surface (spec 0.1). No time window is ever attached to it (0.1 rule 2).
> The second is `DOMAIN_IF_WE_REGISTER` plus the approved 8.6 sentences (INV-26, ADR-0013).
> The third is INV-29; "we will tell you which ones" rests on the export credits file (B8, not built)
> and on INV-29 P2, so it is a condition before this ships. Counsel, three questions: what "yours"
> conveys for writing a model drafted (an assignment of whatever rights we hold, and what those
> are); whether the design license in the last paragraph should be written out, and for how long;
> and whether a customer may keep using a library photo after export (INV-29 P2).

## 8. Canceling

Cancel from your account page, any time. No fee, no notice period. Billing stops the moment you
confirm.

There is no money-back guarantee. We do not refund any part of a month you already paid for.

When you cancel, your site stays up for now. If that changes, we email you first, at least [NUMBER]
days before it comes down.

If your plan included work on your Google profile, exclusive control of your Google Business Profile
comes back to you within 7 business days of your notice. That is Google's rule for anyone who manages
a profile for a business, not a favor from us.

> **Note:** "Billing stops the moment you confirm" is the account page's line and rests on L10-gg6
> (the customer's own cancel proven through the live path). "No money-back guarantee" is Brendan's
> decision of 2026-09-29. **"We do not refund any part of a month" is a separate decision** that
> growth has inferred from it and that Brendan must confirm: the cancel is immediate, so a customer
> who cancels on day 2 loses 28 days of a month he paid for. Counsel: whether that needs to be stated
> at checkout too (ROSCA). The takedown lead time is Brendan's number; compliance refused "we email
> you first" without one (spec 8.6, proposal B). The last paragraph is `EXPORT_PROFILE`, verbatim,
> behind a condition, and stays a separate paragraph from section 7's site sentence (spec 0.1 rule 1).

## 9. If a payment fails

If a charge fails, we try again. Your account page shows the date of the next try and a button to
update your card. Nothing on your site changes while we retry.

If the last try fails, [WHAT HAPPENS AFTER THE LAST RETRY].

> **Note:** Spec 6.2. The bracket is `AFTER_LAST_RETRY` in `src/app/_lib/accounts/copy.ts`, not
> decided (cancel, unpaid, or left past due). Growth recommends cancel. Whatever Brendan picks needs
> its own words, reviewed by compliance. "Nothing on your site changes" holds only while nothing
> keyed on `past_due` touches the served site (INV-27).

## 10. Things you agree not to do

- Don't ask us to publish anything false, or anything that breaks the law.
- Don't send photos you don't have the right to share.
- Don't use CustomerReady for a business that is against the law where you work.
- Don't try to get into anyone else's account or site.

If you do, we may stop work on your site, take it down, or close your account. If we close it for
this reason, [WHAT HAPPENS TO THE CURRENT MONTH].

> **Note:** Counsel writes the enforcement terms. Brendan decides the bracket.

## 11. Our part

We host your site and keep it running as well as we can. We don't promise it will never go down.

> **Note:** Counsel: uptime disclaimer, warranty disclaimer, limit of liability, indemnity. None of
> these is drafted here, because each is a legal choice and not a copy choice. Whatever counsel
> writes must not contradict section 4 or the landing page.

## 12. Changes to these terms

If we change these terms, we change the date at the top and email you at least [NUMBER] days before
the change applies to you. If you don't agree, you can cancel before then.

> **Note:** Needs the transactional sender.

## 13. The law that applies

These terms are governed by the laws of [STATE]. [WHERE DISPUTES ARE HEARD].

> **Note:** Counsel.

## 14. Contact

The North Consulting LLC
[STREET ADDRESS]
[TOWN, STATE ZIP]
{{CONTACT_INBOX}}
