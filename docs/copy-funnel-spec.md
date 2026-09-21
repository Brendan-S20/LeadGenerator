# Funnel copy, canonical

Written by growth, sprint 2026-09-21-e. These words are the source of truth for every
money-bearing surface. Implementers wire them; nobody paraphrases them. The two disclosure
constants are defined once in code and filled only from the subscription record.

## Disclosure constants, verbatim everywhere money is shown

- `DISCLOSURE_FEE`: "Northlight fee: ${price}/mo, {tier} plan. Month to month. Cancel anytime."
- `DISCLOSURE_GBP`: "A Google Business Profile is free to create and manage yourself. This fee
  is for the site, the writing, and the ongoing work, not for the profile itself."

## 1. Owner block (end of a preview home page, previewBanner only)

> This is your site if you want it.
>
> We built this from what's public about {business_name}. No one else has seen this link.
>
> Plans start at $149/mo. Month to month. Cancel anytime. You own the domain, the site, and
> everything on it. Ask any time and we send you a full copy within seven business days.
>
> [DISCLOSURE_GBP]
>
> Button: **Claim This Site** (links `/claim/{slug}`)
> Small line under the button: "Something wrong above? Tell us before you claim it."

Roughly 78 words. Needs the QA word-budget exclusion decision (pipeline-engineer) before the
render lands. Foundation's $149 is the number shown here; the full ladder lives on the claim
page.

## 2. Claim page (`/claim/{slug}`)

Headline: **Make {business_name} yours.**

Pitch paragraph:

> Northlight runs your website, your Google Business Profile, and your reviews, all under one
> roof, month to month. No contract, no setup fee. Cancel any time from your account. You own
> the domain, the site, and the profile. Ask and we export everything to you within seven
> business days.

Tier ladder: full three columns, Foundation first in layout, Growth first in DOM order at
phone width, Growth labeled "Our recommendation" (attributed to us, never dressed as a customer
count). No strikethroughs, no fake anchoring. Every button reads "Choose {Tier}". Footer line:
"$0 setup, month to month, cancel anytime, all three tiers."

Email ask, after a tier is picked:

> Where should we send it?
> [ you@yourbusiness.com ]
> We send one link. No password to make up or remember.
> Button: **Send My Link**

## 3. Magic-link email

Subject: **Here's your link**

> Hi,
>
> Tap this to sign in to {business_name}'s Northlight account.
>
> [ Sign In ]
>
> This link works once and expires in 15 minutes. Didn't ask for this? Ignore it, nothing
> happens.
>
> Northlight, a product of The North.

## 4. Fake checkout page

Full-width TEST MODE banner, above the fold:

> TEST MODE. No real card is charged. This confirms your plan and starts your site.

Order summary: {Tier} plan, then `DISCLOSURE_FEE`, then `DISCLOSURE_GBP`.
Button: **Start My Site, Test Mode**
If card fields render for visual completeness they are disabled with: "Card fields are
disabled in test mode."

## 5. Receipt email

Subject: **Your Northlight receipt**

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
> [ View Your Site ]   [ Manage Account ]
>
> Northlight, a product of The North.

## 6. Account page states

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
> You keep: the domain, the Google Business Profile, and everything on the site as it stands
> today.
> Want a copy of everything? Ask and we'll send it within seven business days.

Published but not live yet:
> Billed in test mode. Your site is built and paid for. It goes live at {domain} once we
> finish connecting domains, no action needed from you.

## 7. Cancel confirmation

> Canceled, effective {date}. No fee, no notice period. You're welcome to come back any time.

# 8. Front-house landing page (control host root, `/`)

Written by growth, sprint 2026-09-21-f. Audience: a curious prospect with no preview link, a
claimer poking around before paying, or anyone who lands on the product's own domain. This page
never assumes the visitor has been sent a link. It sells the offer cold and asks for an email in
return for a preview, the only self-serve path that exists (DISCOVER is not shipped).

## 8.1 Header

Left: wordmark "Northlight". Right: single link, **Sign in** (routes to the existing magic-link
entry point, not a password form). No dropdown, no second nav item.

## 8.2 Hero

Headline (chosen from three options, 61 chars, reads in three even beats):
**"Your website, your Google profile, your reviews. One company."**

Subhead:
> Built and run by one team, month to month. No twelve-month contract, no sales call to get
> started.

CTA button: **Get My Free Preview** (anchors to `#get-started`).

## 8.3 Proof strip

| Stat | Caption |
|---|---|
| $149/mo | to start. No setup fee. |
| Cancel anytime | No notice period, no penalty. |
| You own it | Domain, site, and profile are yours. |
| 7 business days | how long a full export takes if you ever leave |

Directly under the strip: [DISCLOSURE_GBP], imported from html.ts, never retyped.

## 8.4 Tier ladder

Reuse the claim page's tier presentation exactly (section 2). Routing, settled by the queen:
anonymous visitors' "Choose {Tier}" buttons scroll to `#get-started`; a signed-in-claimer
override to /claim/{slug} is a later nicety, not v1. Footer line verbatim from section 2, then
[DISCLOSURE_GBP] again since three prices just rendered.

## 8.5 How it works

**1. We build it first.** We put together a real site for your business, before you talk to
anyone.
**2. You see it free.** You get a private link. Nothing about it is public. Nothing is charged.
**3. It goes live when you say so.** Like it, pick a plan, and it goes live under your name.
Don't like it, close the tab. Nothing happens either way.

## 8.6 Two questions

**What if I cancel?** You keep the domain, the Google Business Profile, and everything on the
site as it stands that day. No fee, no notice period. Ask and we send a full copy within seven
business days.

**Is this a twelve-month contract?** No. Month to month, from day one. Cancel from your account
any time, no notice period, no penalty.

No competitor is named, per north-voice.

## 8.7 The single call to action (`id="get-started"`)

Heading: **Want to see yours?**
Body: "We'll build your site and send you the link. Free to look."
Instruction: "Tell us your business name and where to send it."
Fields: Business name (placeholder "e.g. Vandenberg Roofing"), Email address, City (optional,
marked optional in the label).
Button: **Build My Site**
Small print: "No card, no contract. We only use this to send you the link."
Second line: "Already claimed your site? [Sign in]"

## 8.8 Footer

One line: "Northlight, a product of The North." Nothing else.
