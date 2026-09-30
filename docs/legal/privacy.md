# Privacy (draft)

**Draft, not legal advice, needs Brendan and counsel.** Written by growth, sprint 2026-09-29-kk, from
what the code collects and does on 2026-09-29. Nothing here is approved, and nothing here may be
published until Brendan fills every [BRACKET] and counsel reviews it. Notes for Brendan and counsel
are in blockquotes marked **Note** and are never published.

Plain language on purpose. The reader is a business owner reading on a phone. Where the law needs
words this draft lacks, counsel adds them.

---

**Last updated: [DATE]**

This page says what CustomerReady collects, why, who else handles it, how long we keep it, and how
to ask us to delete it.

CustomerReady is a service of The North Consulting LLC. "We" means The North Consulting LLC,
[STREET ADDRESS], [TOWN, STATE ZIP]. You can reach us at {{CONTACT_INBOX}}.

> **Note:** docs/03 "Ruling 2026-09-30 (sprint kk10)": PV1 takes KK10-E1's form, the footer's
> first line word for word, until Brendan records the assumed-name certificate for CustomerReady
> (state, date, document number). Only then may this say "doing business as" (KK10-E2), and if the
> filed name differs from "The North Consulting LLC" in anything but punctuation, the filing governs
> and the line goes back to the office. `{{CONTACT_INBOX}}` is filled by the renderer from one
> constant, only while `CONTACT_INBOX_LIVE` is on (KK10-C1: a user mailbox, MX read live, a message
> from outside received and read, all in the journal); while it is off the page cannot serve, and
> there is no fallback address. Still Brendan's: the postal address. The page cannot publish without
> it, and no traffic goes to the landing page before it publishes.

## The short version

- We collect what you type into our forms, what you send us, and what we need to bill you.
- We do not sell your information. We do not use it for ads.
- Our pages load no ads, no analytics and no tracking scripts.
- Your card number goes to Stripe, our payment company. We never see it.
- Ask us to delete your information and we will, except the few records the law or our own rules
  make us keep. Those are listed below.

> **Note:** "No analytics and no tracking scripts" is true of generated sites by INV-30 (zero
> third-party loads, test-pinned). For the control host (the landing page, claim, account), the
> platform-engineer confirms the same before this ships. A search of `src/` on 2026-09-29 found no
> analytics package in use.

## What we collect, and why

### When you ask for a site on our home page

We keep your business name, your email address, the city if you give one, and the time you asked.
We use them for your request and nothing else.

To stop the form being flooded, we count requests per hour from each network address and each
email. We store a scrambled code made from those, not the address itself. Our server log keeps only
the time and the part of your email after the @.

> **Note:** Code: `src/app/api/interest/route.ts` and `store.ts` (table `interest_submissions`,
> migration 0007); throttle in `src/app/_lib/accounts/throttle.ts` (a SHA-256 of a key that
> includes the address or email and the hour, stored in `magic_link_uses` with an expiry). The
> sweep that deletes expired codes is not built, so today they are kept. A hash of a network address
> can be reversed by guessing, so this page must never call the codes anonymous. Counsel: whether
> hashed addresses are personal information here.

### When we build a preview for a business that didn't ask

We sometimes build a sample site for a local business before anyone there has asked. We build it
from facts on the business's own website and from public records. We take facts, like services and
hours, not anyone's writing. We never build it from Google Maps.

That preview is private. It is not in search results. Only someone with its link can see it. If
nobody claims it, we delete it within 90 days of making it. We keep a short record that we deleted
it, and we may keep the business's name and address on our list of businesses we might contact.

If the business's own website names a person, like the owner, that name can be one of the facts.

> **Note:** INV-10 (noindex, share token, 90-day deletion), INV-22 (no Google-sourced seed), INV-23
> (facts, never phrasing; robots.txt honored). **The 90-day deletion is not yet running on live:**
> execution waits on E1 to E8 in docs/03, and E6 sets the deadline no earlier than 2026-12-20. This
> sentence may publish only once the purge executes on schedule. The deletion record is
> `tenant_purges` (a hash of the slug, kept indefinitely, pseudonymous, never to be called
> anonymous). The lead list origin (the scraper tables) and what it may be used for are under
> INV-21 and INV-22; counsel should read those rulings before this paragraph is final.

### When you claim a site and sign in

We keep your email address, and a record of which business you claimed and when. There are no
passwords. We email you a sign-in link that works once and expires in 15 minutes. When you use it,
we set a cookie that keeps you signed in for up to 30 days.

> **Note:** `src/app/_lib/accounts/store.ts` (`accounts`), `session.ts` (`account_sessions`, the
> cookie `nl_account_session`, 30 days), `magic-link.ts` (15 minutes), single use by migration 0015.

### When you check the facts on your site

We keep the facts you confirm, and a record of who confirmed each one and when. Until you confirm
them, the facts on your site are ones we gathered from your business's own website, public
registries and our own research.

If you tell us a fact is wrong, we keep your report: which facts you picked, your note, the account
that sent it, and when. We use it only to check and correct the facts about your business. Your note
itself is never shown on your site.

If you look your business up by name in our confirm step, we send the name you type to Google to
find your listing. We keep only the ID Google gives the listing, not the rest of what Google shows
you. Google's privacy policy covers that lookup.

> **Note:** ADR-0003, INV-9 (`business_facts`, append-only `fact_attestations`), INV-21 (Places is
> identity only; only the place ID persists; the 30-minute `nl_confirm_place` cookie). Confirm the
> lookup is reachable on the live host before this paragraph ships; cut it if not.
>
> **Note (KK6-F3, growth kk22, both paragraphs as ruled in docs/03 "Ruling 2026-09-30 (sprint
> kk22)"):** the "Until you confirm them" sentence replaces "We only put confirmed facts on your
> site.", which was false for previews (item 1). The sentence "Once you confirm the facts, your
> site shows only the facts you confirmed." is refused for good under docs/03 "Ruling 2026-09-30
> (sprint kk23)", even with KK6-F5 built, because F5 reaches paid tenants only and an unpaid claimed
> owner's preview can still be rebuilt from changed facts after they confirm. Never add it. The
> approved replacement is "Before you pick a plan, we ask you to confirm these facts. Once you are
> on a plan, we don't rebuild your site from facts you haven't confirmed." It goes directly after
> "...and our own research." above, and it is not on this page yet. It ships only with
> `FACT_CONFIRM_STEP_ENABLED` on, and so does TM8's "we publish only confirmed facts" in the terms.
> If this page publishes before the flag flips, the replacement sentence stays off it, and TM8
> stays out of the terms until the flag is on.
>
> The report paragraph is `fact_corrections` (migration 0021): the facts named, the cleaned note
> (capped at `CORRECTION_NOTE_MAX`), the reporting account id, the time, and the operator's
> resolution columns. No generation, prompt or render path reads it, and /ops shows
> the note as escaped text with credential links cut (KK6-N1). "Only to check and correct" is a use
> promise that holds only while the KK22-T1 reader fence holds. "Your note itself" is the narrow
> truth: a value an operator corrects from a note does reach the site. The step is behind
> `FACT_CONFIRM_STEP_ENABLED` (false today); if this page publishes before the flag flips, cut the
> report paragraph and its retention row until it does.

### When you pay

Stripe handles your card. You enter it on Stripe's page, and we never see or store the card number.
We keep your plan, the dates it started, renews or ended, the amounts you paid, and the IDs Stripe
gives your account and your payments. If you update your card, you do that on a Stripe page too.

Billing runs in test mode today. No real card is charged.

> **Note:** `src/app/_lib/billing/store.ts` (`subscriptions`, receipts with amount, currency, date,
> invoice id and live flag). The live Stripe checkout is not built yet (L10). The test-mode line
> comes off in the commit that turns live billing on.

### When you send us photos

We keep the photos you send, resized and cropped to fit your site. We remove the location data from
every photo before we keep it. They are stored privately and shown only on your website and its
private preview. Ask, and we take any photo down.

We also keep a record of your permission: the exact words you agreed to, their version, and when.

> **Note:** ADR-0019, INV-14, the approved consent wording version 2 (spec 9.2), the location
> small print (9.3), private `owner-photos` bucket. Rejected photos are deleted (ADR-0019 decision
> 3). The consent record is `consent_grants`, kept even after a takedown (see below). Real owner
> photo links wait on U2 and U7.

### Email we send you

We send you email about your own account: sign-in links, receipts, a note when you cancel, and notes
about changes to your site. These come from [TRANSACTIONAL EMAIL PROVIDER]. If you reply, your
reply goes to [REPLY-TO ADDRESS].

> **Note:** The transactional sender is not chosen yet (parked). `NORTHLIGHT_REPLY_TO` must be the
> watched inbox (U2). The closed template list is in docs/03, INV-8.

### Email about our service, if you haven't signed up

We may email a business once to show it a preview we built. That email comes from a separate system
on a separate address. Every one has a link to stop them. When you use it, we add your email address
to a do-not-email list, with the reason and the date, and we never email that address again.

We keep that list for good, even if you ask us to delete everything else. Deleting it would put you
back on our list.

> **Note:** INV-8 and INV-25. No outbound email has ever been sent, and the outbound stack is not
> live. This section may publish before it is, because it describes the list, which is live
> (`outbound_suppressions`, migration 0006, append only, no expiry by design).

## Cookies

We use four cookies. None is used for ads or tracking.

| Cookie | What it does | How long |
|---|---|---|
| `nl_account_session` | Keeps you signed in to your account | Up to 30 days |
| `nl_preview` | Lets you see a private preview after you open its link | Up to 14 days |
| `nl_confirm_place` | Remembers which business you picked while you check your facts | 30 minutes |
| `nl_ops_session` | Signs in our own staff. You won't get this one | Up to 12 hours |

> **Note:** Constants: `ACCOUNT_SESSION_MAX_AGE_SECONDS`, `PREVIEW_COOKIE_MAX_AGE_SECONDS` (never
> longer than the link's own life, `cookieMaxAgeFor`), `CONFIRM_SESSION_MAX_AGE_SECONDS`,
> `OPS_SESSION_MAX_AGE_SECONDS`. All httpOnly and host-only (`cookies-host-only.test.ts`). Each row
> is read from the constant at render time if this page is ever built from code.

## Who else handles your information

We use these companies to run CustomerReady. Each gets only what it needs to do its job.

| Company | What it does for us |
|---|---|
| Supabase | Stores our database and your photos |
| Vercel | Hosts our website and your site |
| Stripe | Takes card payments |
| Anthropic | Runs the AI that writes your site from your confirmed facts |
| Google | Finds your business listing when you look it up |
| [TRANSACTIONAL EMAIL PROVIDER] | Sends email about your account |
| [OUTBOUND EMAIL PROVIDER] | Sends our one-time email to businesses that haven't signed up |

We also use a free photo library for some photos on sites. We download those photos to our own
storage, so the library never learns who visits your site.

We don't sell your information to anyone, and we don't share it for ads. We will share it if the law
makes us.

> **Note:** Counsel: whether each vendor needs a data processing agreement, and where each stores
> data. The photo library is Pexels (INV-29, self-hosted, INV-30). The funnel never names it (photo
> rule, item 2), but a legal page arguably should; counsel decides.

## How long we keep it

| What | How long |
|---|---|
| A request from the home page form | Until you ask us to delete it |
| A preview nobody claimed | Deleted within 90 days of when we made it |
| Your account and your site | Until you ask us to delete them |
| Sign-in sessions | Until they expire or you sign out |
| Photos you send | Until you ask us to take them down, or we turn them down in review |
| Payment records | [NUMBER] years, for tax records |
| Your permission records, and our log of what we did for you | For good |
| The facts you confirmed, and who confirmed them | For good |
| Reports you sent us that a fact was wrong, and your note | For good |
| The do-not-email list | For good |

> **Note:** The first, third and fifth rows are true today because nothing deletes them on a
> schedule. Brendan may want set periods instead. The "for good" rows are INV-1 and INV-2
> (`consent_grants`, `action_log`, both `on delete restrict`), INV-9 (`fact_attestations`, append
> only) and INV-25. The payment row is counsel's number. The 90-day row carries the same condition as
> above: it publishes once the purge executes. The reports row is `fact_corrections` (0021): its guard
> trigger allows no delete and the hand reverse refuses while any row exists, so "for good" is what
> the code does. Brendan and counsel: a deletion request cannot remove a report today. If that is
> not the policy wanted, the table needs a sanctioned delete path before this page publishes.

## What you can ask us to do

Write to {{CONTACT_INBOX}} and ask us to:

- send you a copy of what we hold about you
- fix something that's wrong
- delete your information

We answer within [NUMBER] days. We delete everything except the records in the "for good" rows
above. We keep those because they prove what you agreed to or told us, or because they stop us
emailing you again.

> **Note:** No self-serve deletion exists; an operator does it by hand. The answer time is Brendan's
> number and must be one he keeps. Counsel: which state privacy laws apply to a Michigan business
> selling to businesses, and whether they add rights this list lacks.

## How we protect it

Your information sits in private storage that only our servers can read. Sign-in and preview links
are stored scrambled, not as the link itself. No security is perfect. If something goes wrong that
affects you, we will tell you.

> **Note:** Service-role-only tables with RLS and no policies (ADR-0001, migrations 0003, 0006,
> 0007). Photo links are stored as hashes (0012); preview links are derived and checked, not stored
> (ADR-0008); sign-in links are signed, and single use stores only a hash (0015). The platform-engineer
> confirms "stored scrambled" is true of all three before it ships, or it becomes "we don't store
> these links as the links themselves." "We will tell you" is a promise; counsel
> sets the breach notice duty and its timing.

## Children

CustomerReady is for businesses. It is not meant for anyone under 18.

## Changes to this page

When we change this page, we change the date at the top. If a change affects how we use what we
already hold, we email you first.

> **Note:** "We email you first" needs the transactional sender. Until it exists, cut the last
> sentence.

## Contact

The North Consulting LLC
[STREET ADDRESS]
[TOWN, STATE ZIP]
{{CONTACT_INBOX}}
