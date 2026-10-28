# Transactional notices: exact wording

**Status: draft for compliance review.** Written by growth, sprint 2026-09-27-ff. Nothing here is
approved. ADR-0023 decision 5 refuses a claimed-tenant regenerate with `notice_unapproved` until the
compliance officer approves the `site_rebuilt` text below, so that notice cannot send before the
ruling lands.

Covers six templates. Three are new: `site_rebuilt` (the G1 notice, INV-28 clause 5),
`subscription_paused_by_operator`, `subscription_canceled_by_operator`. Three exist and today render
from structured data in `src/lib/providers/email/smtp.ts` `renderMail`: `magic_link`, `receipt`,
`subscription_canceled`. This document is the payload copy for all six, so the provider holds no
customer-facing sentence (the photo-email pattern, `src/app/_lib/photos/copy.ts` 9.7).

---

## Rules for every notice here

1. **Transactional only.** Each message goes to the account address of a person who already has an
   account, about their own account or site. No upsell, no feature line, no "come back" line, no
   review ask, no link other than the ones written below. INV-8 and the Workspace SMTP amendment:
   these ride the Google Workspace sender on customerready.app and nothing promotional may ever ride
   with them.
2. **Plain text.** Subject plus paragraphs joined by one blank line, the shape of `EmailCopy` in
   `photos/copy.ts`. A link sits alone on its own line. No HTML, no buttons, no images.
3. **From name: CustomerReady.** The display name is exactly `CustomerReady` on the branded
   customerready.app address. INV-25's from-name regex binds outbound, not this tree, but its
   ruling's reason (name the business the reader meets) applies equally here, and Northlight or the
   spaced "Customer Ready" is never used. Today `smtp.ts` sends a bare address with no display
   name; adding the name is integrations-engineer's call.
4. **Reply-To is the watched inbox** (`NORTHLIGHT_REPLY_TO`) on every notice that tells the reader to
   reply: `site_rebuilt`, both operator notices, and `subscription_canceled`. The last one does not
   carry `replyTo` today and must, because its export line says to reply.
5. **Footer, always:** `CustomerReady, a product of The North.` (the `EMAIL_FOOTER` constant). No
   personal sign-off. "Brendan" is true on the photo emails only while he is the one operator who
   reviews; any console operator can trigger these, and `ops_operators.display_name` is an internal
   handle (one reads "Claude queen session"), never a name to put in front of a customer.
6. **Dates** render as `Sunday, September 27` (add the year only when it is not the current year),
   in America/Detroit, from the system timestamp named in each template's source note. Never "soon"
   (the current `whenUtc` fallback) and never a UTC string.
7. **Every sentence is either fixed text or filled only from a named system fact.** A branch whose
   fact is missing does not render a guess; the composer throws, as `photosUpEmail` does.
8. **Banned in these notices:** improved, better, updated, fresh, new look, optimized, faster, and
   any word that claims a result. The system knows a gate passed; it does not know the site is
   better.
9. **Test mode.** Any notice whose payload carries `test: true` gets `[TEST] ` before the subject
   and the test line shown in that template. The two operator notices have no test variant: slice 6
   refuses without live Stripe.

Quoted constants, verbatim, never re-typed. They are single-sourced in `src/lib/render/html.ts` and
`src/app/_lib/billing/copy.ts`:

- `EXPORT_PROFILE`: "Exclusive control of your Google Business Profile comes back to you within 7
  business days of your notice. That is Google's rule for anyone who manages a profile for a
  business, not a favor from us."
- `EXPORT_SITE`: "The site, the writing and the domain are yours. Ask and we export them to you."
- `DISCLOSURE_FEE`: "CustomerReady fee: ${price}/mo, {tier} plan. Month to month. Cancel anytime."
- `DISCLOSURE_GBP`: "A Google Business Profile is free to create and manage yourself. This fee is
  for the site, the writing, and the ongoing work, not for the profile itself."

**The export pair, as the STATE standing ruling and INV-26 bind it:** two sentences, two paragraphs,
profile first, never merged, never joined by "and," never summarized as "everything in 7 days."
`EXPORT_PROFILE` never runs alone. `EXPORT_SITE` may run alone. No time window is ever attached to
`EXPORT_SITE`.

---

## 1. `site_rebuilt` (G1)

Sent once, only on the `promoted` outcome of an operator regenerate of a claimed tenant's served
site (ADR-0023 decisions 3 and 5). Never sent on a discard, a stale swap, a byte-equal candidate or a
first generation.

**Subject:** `We rebuilt your website`

Alternate subject, not recommended: `{business_name}'s website was rebuilt`. It is longer and gets
cut off on a phone, and the recommended subject already says who did it.

**Body:**

```
Hi,

We rebuilt {business_name}'s website on {rebuilt_on}. It passed our checks, and it has replaced the old version:

{site_url}

Your site's look did not change. Same colors, same fonts. Some of the wording may read a little differently.

Your plan and your bill did not change. You don't need to do anything.

If something looks wrong, reply to this email and tell us what you see.

CustomerReady, a product of The North.
```

About 75 words. Grade 5 to 6.

**Why each sentence is true, and nothing more is said:**

- "passed our checks": the notice sends only on `promoted`, which requires the full promote gate
  (ADR-0023 decisions 2 and 3). It does not name the checks, because a list of checks is a quality
  claim.
- "has replaced the old version": the compare and set swap happened. It deliberately does not say
  "live," because a claimed site that is published but not yet on its domain is served behind a
  share link, not to the public.
- "Same colors, same fonts": the candidate pins the served theme id and reuses
  `inputs.presentation` verbatim (ADR-0023 decision 6, INV-20). It does not say "same layout" or
  "same photos": PLAN and the stock placement run again, so neither is guaranteed. Owner photos
  cannot change, because decision 7 refuses the regenerate when any are served, but the sentence
  stays silent on photos rather than depend on that refusal.
- "Some of the wording may read a little differently": WRITE runs again. This is the one thing the
  owner should look for, so it is said plainly.
- "Your plan and your bill did not change": the regenerate path writes `sites` rows and
  `ops_audit` only and never calls the billing provider.
- No reason is given for the rebuild. ADR-0023 records none for the customer, and inventing one
  ("to keep your site current") would be an unsourced claim.

**System facts:** `{business_name}` from the tenant's confirmed `business_facts` display name;
`{rebuilt_on}` from the promoted row's `created_at`; `{site_url}` from the served site's home URL,
which must pass `isSiteLinkOnly` (home page, no query except the share token `k`), never a sign-in
or `/u/` link; recipient from the account address; Reply-To from `NORTHLIGHT_REPLY_TO`.

---

## 2. `subscription_paused_by_operator`

Sent when an operator pauses a subscription from `/ops/subscriptions` (slice 6), after the billing
provider confirms the pause.

**Subject:** `Your CustomerReady plan is paused`

**Body:**

```
Hi,

{reason_line}

You won't be charged while it's paused.

{site_line}

{resume_line}

If you have a question, or this looks wrong, reply to this email.

CustomerReady, a product of The North.
```

**`{reason_line}`, one of two, keyed on the reason code the operator picks:**

- `customer_request`: `We paused {business_name}'s {tier_name} plan on {paused_on}, as you asked.`
- `stated`: `We paused {business_name}'s {tier_name} plan on {paused_on}. The reason: {operator_reason}`

**`{site_line}`, one of two, keyed on what the platform actually does to a paused tenant's site:**

- site keeps serving: `Your site stays up while your plan is paused.`
- site stops serving: `Your site is offline while your plan is paused. It comes back when your plan does.`

**`{resume_line}`, one of two, keyed on whether the pause has an end date:**

- no end date: `To turn your plan back on, reply to this email. Billing starts again when it's back on.`
- end date set: `Your plan turns back on by itself on {resumes_on}, and billing starts again then. To turn it back on sooner, reply to this email.`

About 60 to 80 words depending on branches. Grade 6 to 7.

No dollar amount appears, on purpose. A price in this notice makes it a money surface, and then
`DISCLOSURE_FEE` and `DISCLOSURE_GBP` must ride with it. The owner already has both on his receipt.
If compliance wants the price stated, both constants go in together, after `{resume_line}`.

**System facts:** `{business_name}` from confirmed `business_facts`; `{tier_name}` from the
subscription's tier via `tierById`; `{paused_on}` from the provider's pause confirmation
timestamp; the reason code and `{operator_reason}` from the operator's form, written to the
`ops_audit` row before the send; `{site_line}` branch from tenant status after the pause (never an
operator choice); `{resumes_on}` from the provider's pause end date, when one is set. "You won't be
charged while it's paused" is true only under the condition in Open item 2.

---

## 3. `subscription_canceled_by_operator`

Sent when an operator cancels a subscription from `/ops/subscriptions` (slice 6, typed-slug
confirm), after the billing provider confirms the cancel.

**Subject:** `Your CustomerReady plan is canceled`

**Body:**

```
Hi,

{reason_line}

{ends_line}

{site_line}

[EXPORT_PROFILE]

[EXPORT_SITE]

To get your export, or if this looks wrong, reply to this email.

CustomerReady, a product of The North.
```

**`{reason_line}`:**

- `customer_request`: `We canceled {business_name}'s {tier_name} plan on {canceled_on}, as you asked.`
- `stated`: `We canceled {business_name}'s {tier_name} plan on {canceled_on}. The reason: {operator_reason}`

**`{ends_line}`, keyed on the provider's end timestamp:**

- ends at cancel: `Your plan has ended. You won't be charged again.`
- ends later: `Your plan ends on {plan_ends_on}. You won't be charged after that.`

**`{site_line}`:** the same open decision as the pause notice, written for both outcomes:

- site keeps serving until a date: `Your site stays up until {site_off_on}.`
- site stops serving now: `Your site is offline now.`

**`[EXPORT_PROFILE]` renders only when the tenant has a Google Business Profile we hold manager
access to.** Today that is no tenant, because Phase 3 has not started, so today every cancel notice
runs `EXPORT_SITE` alone, which the rule allows. Telling an owner that control of his profile
"comes back to you" when we never held it would be a false statement about our access. When it
does render, it is its own paragraph, first, exactly as quoted above.

About 60 to 110 words depending on branches. Grade 6 to 8 (the quoted `EXPORT_PROFILE` is the
hardest sentence and is not ours to edit).

**System facts:** `{business_name}` from confirmed `business_facts`; `{tier_name}` from the
subscription tier; `{canceled_on}` and `{plan_ends_on}` from the provider's cancel confirmation;
reason code and `{operator_reason}` from the operator's form via `ops_audit`; `{site_line}` branch
from tenant status and `{site_off_on}` from the platform's scheduled takedown, when there is one;
the `EXPORT_PROFILE` condition from a Google Business Profile manager link on the tenant;
`EXPORT_SITE` fixed text.

---

## 4. Payload copy for the three existing templates

These replace the minimum bodies in `smtp.ts` `renderMail` once the three templates carry `subject`
and `text` in their payload, like `photo_link` and `photos_up`. Each is based on
`docs/copy-funnel-spec.md` sections 3, 5 and 7, and every change from the spec is marked with its
reason.

### 4.1 `magic_link`

Also used by the slice 6 operator "resend sign-in link" control.
Also sent by the signed-out `/account` link request (issue #85), only to the address a claimed site
already names as its owner, one link per owned site.

**Subject:** `Your CustomerReady sign-in link`

Changed from the spec's "Here's your link." Reason: an operator resend arrives without the owner
having just typed his address, and a subject with no brand in it reads like a phishing email. The
brand in the subject also lets him find it later.

**Body:**

```
Hi,

Tap this link to sign in to {business_name}'s CustomerReady account:

{link_url}

It expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens.

CustomerReady, a product of The North.
```

About 35 words. Grade 4 to 5.

**Changed from the spec: "This link works once" is cut, because it is false.**
`src/app/control/account/verify/route.ts` checks a stateless HMAC token (`magic-link.ts`) and
records nothing when it is used, so the same link signs in again and again until it expires. The
comment at `magic-link.ts:9` makes the same false claim. If single use is built later, the sentence
can come back: `It works once and expires in {ttl_minutes} minutes.`

**System facts:** `{business_name}` from confirmed `business_facts` (`MagicLinkData` does not carry
it today; `claim.ts` has the slug and can pass it); `{link_url}` the signed link, never logged;
`{ttl_minutes}` from `MAGIC_LINK_TTL_SECONDS / 60`, never typed as "15".

### 4.2 `receipt`

**Subject:** `Your CustomerReady receipt` (spec, unchanged). Test: `[TEST] Your CustomerReady receipt`.

**Body:**

```
Hi,

Thanks. Here's your receipt.

[DISCLOSURE_FEE]

{paid_line} Next charge: {next_charge_on}.

[DISCLOSURE_GBP]

Cancel any time from your account page. No fee, no notice period.

{account_url}

{domain_line}

Your site:

{site_url}

CustomerReady, a product of The North.
```

**`{paid_line}`:**

- live: `Paid {amount_paid} on {paid_on}.`
- test: `Billed {paid_on} in test mode. No real card was charged.`

**`{domain_line}`, keyed on the domain record:**

- the tenant has a domain whose registrant of record is the customer: `The domain is in your name. It stays that way whether you stay or not.`
- no domain yet: `When this goes live, the domain is registered in your name.` (the spec section 4 checkout line, verbatim)

About 80 words. Grade 6 to 7.

**Changed from the spec:**

- "Renews on the {day} of each month" becomes `Next charge: {next_charge_on}`. A billing day of 29,
  30 or 31 does not fall in every month, so "the 31st of each month" is false in February. The
  provider's next period date is always true.
- `{paid_line}` adds the amount and date actually paid. The spec only had the test line, and the
  receipt must say what was paid, not only the list price. The amount comes from the charge, not
  the tier, so a prorated first charge reads correctly.
- `{domain_line}` gains a branch. The spec says "The domain is in your name" unconditionally, but
  the first receipt goes out before any domain is registered, and INV-26 bars saying a customer
  holds a domain until the registrant of record is the customer.
- The spec's `[ View Your Site ]   [ Manage Account ]` buttons become the two plain links, since
  these are plain text.

**System facts:** `{price}` and `{tier}` in `DISCLOSURE_FEE` from `Tier` via `disclosureFee`, never
typed; `{amount_paid}` and `{paid_on}` from the provider's paid invoice (`amountUsd` today);
`{next_charge_on}` from the provider's current period end (not in `ReceiptData` today, must be
added); `{account_url}` the control host's `/account`; `{domain_line}` branch from the domain
record's registrant; `{site_url}` as in section 1, passing `isSiteLinkOnly`; `DISCLOSURE_GBP` fixed
text, today passed as `gbpDisclosure`.

### 4.3 `subscription_canceled` (the customer canceled it himself)

Sent only from the customer's own cancel on the account page (`cancelAction`). Never from a Stripe
webhook: a cancel that arrives from billing (a failed payment the provider gave up on, a cancel in
the Stripe dashboard) did not come from the owner, and "You canceled" would be false. That case
needs its own reviewed notice.

**Subject:** `Your CustomerReady plan is canceled`. Test: `[TEST] Your CustomerReady plan is canceled`.

**Body:**

```
Hi,

You canceled {business_name}'s {tier_name} plan on {canceled_on}. No fee, no notice period.

{ends_line}

{site_line}

[EXPORT_PROFILE]

[EXPORT_SITE]

To get your export, reply to this email.

CustomerReady, a product of The North.
```

`{ends_line}`, `{site_line}` and the `EXPORT_PROFILE` condition are the same branches and the same
rules as section 3. Test variant adds, before the footer: `This is a test. No real card was ever
charged.`

About 50 to 90 words. Grade 6 to 8.

**Changed from the spec (section 7, the on-screen confirmation):** "You're welcome to come back any
time" is left out of the email. On a screen it is courtesy; in a mail whose whole job is
confirming a cancel, it is the one line that could be read as a pitch, and it adds no fact.

**System facts:** `{business_name}` from confirmed `business_facts`; `{tier_name}` from the
subscription tier; `{canceled_on}` from the subscription's `canceledAt` (today `effectiveAt`);
branches as in section 3. Needs `replyTo` added to this template.

---

## Open items (not decided here, each blocks a branch above)

1. **What happens to a site on pause and on cancel is not built or decided anywhere.** The docs
   have no rule for it: roadmap "Offboarding export" is not started and `tenant_status` has
   `paused` and `offboarding` with no behavior behind them. Both notices carry wording for both
   outcomes; the platform build picks one, and the composer keys on tenant status. Growth's view,
   for the queen and Brendan: keep a paused site up. Taking a paying owner's site down during a
   pause he asked for costs him phone calls and works against the ownership pitch.
2. **"You won't be charged while it's paused" is true only if nothing billed during the pause is
   ever collected later.** On Stripe that means `pause_collection.behavior` is `void` (or
   `mark_uncollectible`). With `keep_as_draft` the drafts can be collected after the pause, and the
   sentence is false. Integrations-engineer, who is building pause this wave, must confirm.
3. **"You won't be charged again" on cancel** assumes the provider cancel leaves no open invoice
   that can still be collected, including from a `past_due` state. Integrations-engineer to
   confirm, or the line drops to the canceling state only.
4. **Operator free-text reason.** The brief allows "a stated reason." Free text typed by an
   operator goes straight to a customer, so it needs limits: one sentence, 140 characters or fewer,
   no link, no price, no promise, written to `ops_audit` exactly as sent. Compliance may prefer a
   closed list of reviewed reasons and no free text at all. Growth leans toward the closed list.
5. **`EXPORT_SITE` for a customer on a customerready.app subdomain.** It says "the domain are
   yours." A tenant with no registered domain of his own does not own the subdomain. The account
   page renders this sentence the same way today. Compliance to rule whether it stays verbatim or
   runs only once a customer domain exists (the INV-26 question, not a wording one).
6. **The canceled account-page copy has two lines that are no longer true, found while reading
   (not in growth's paths, not changed).** `CANCELED_KEEPS` says "everything on the site as it
   stands today," the same sweep over stock photos that S7 retired from the owner block. The
   canceled state line says "We've stopped writing, posting, and watching your profile," and no
   posting or profile work exists before Phase 3. Both are in `src/app/_lib/accounts/copy.ts`.
7. **The spec is now behind this document in three places:** section 3 (subject, "works once"),
   section 5 (next charge, paid line, domain branch) and section 7 (no come-back line in the
   email). Growth updates `docs/copy-funnel-spec.md` after compliance rules, so the two never
   disagree in approved text.
8. **Payload fields the templates need that they do not carry today:** `businessName` on all
   three existing templates; `nextChargeAt`, `paidAt`, `accountUrl`, `siteUrl` and the domain
   branch on `receipt`; `replyTo` on `subscription_canceled`; the reason code, optional reason
   text, site branch and end dates on the two operator notices. Integrations-engineer owns the
   shapes.
9. **The first real G1 notice waits on the same things ADR-0023 names:** SMTP configured, U2
   (Brendan's written journal line that `NORTHLIGHT_REPLY_TO` is an inbox he reads), and this
   wording approved.
