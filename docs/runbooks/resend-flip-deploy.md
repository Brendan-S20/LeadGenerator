# Runbook: the Resend flip deploy, drafted items (issue #83)

**Status: drafts. Nothing here is live.** These are the words that change on the one deploy that
actually sends transactional email through Resend: the deploy that sets
`TRANSACTIONAL_EMAIL_PROVIDER=resend` in Production with a working `RESEND_API_KEY` (the Vercel key
and switch card, last in the #83 order). Until that deploy, Google Workspace SMTP is the sender, and
today's quote form notice and today's /privacy, which both say Google sends our email, are the true
ones. Do not apply any item below ahead of the switch.

Brendan approves every item below before the flip (label `needs-brendan`: it is Privacy text). The
compliance office's INV-8 Resend amendment (`docs/03-compliance.md`, INV-8, amendment 2026-11-13)
binds the flip deploy as a whole.

## What must already be true

- PR #204 is merged: the Resend adapter, the one switch in `select.ts`, and the `resend_live`
  condition in `src/app/control/_components/legal.tsx`.
- The Resend dashboard card is done: the DNS rows in `docs/12-go-live.md` step 3b-R confirmed,
  `customerready.app` verified with open and click tracking off, a send-only key scoped to
  `customerready.app`, and Brendan's journal statement that the shared team sends no cold,
  purchased-list or scraped mail.
- Inbox placement checked at an outside Gmail and an outside Outlook address, with SPF, DKIM and
  DMARC passing.
- The `RESEND_API_KEY` value already in Production (its scope is unknown) is replaced by the
  send-only key scoped to `customerready.app`, never reused (INV-8 RS2).
- The Production values of `NORTHLIGHT_SMTP_FROM` and `NORTHLIGHT_REPLY_TO` are confirmed, or
  re-entered, as `hello@customerready.app` and `support@customerready.app`. Vercel stores them as
  sensitive, so they cannot be read back, and if either names another address the Resend path
  starts no sender at all.

## F1. The quote form notice, P10

The quote form's privacy notice (`NOTICE_P10` in `src/app/_lib/leads/copy.ts`, served at
`/_lead/privacy`) names who handles a request. Under Resend, the email that carries a request to the
business leaves through Resend, not Google Workspace.

Today, approved and live:

> These companies handle it for CustomerReady: Google Workspace sends the email, Supabase stores it, and Vercel hosts the site.

Draft for the flip deploy, as ruled by the compliance office (INV-8 amendment 2026-11-13, F1):

> These companies handle it for CustomerReady: Resend sends the email, Google hosts our support mailbox, Supabase stores it, and Vercel hosts the site.

Google stays named. Under PR #204, a request sent with no requester email carries Reply-To
`support@customerready.app` (`lead-received.ts`), and common mail clients quote the original in a
reply, so the requester's name, phone and message can land in the support mailbox Google hosts.
The office's alternative was to give a no-email request no Reply-To; that changes #204's code and
is not taken here.

In the flip commit, change three things together, and nothing else for P10:
1. `NOTICE_P10` in `src/app/_lib/leads/copy.ts`.
2. Its pin in `src/app/_lib/leads/copy.test.ts`.
3. The compliance office's P10 line in `docs/03-compliance.md` becomes an `Approved:` line with the
   new words. `copy.test.ts` checks every pinned string against an `Approved:` line there, so the
   flip cannot pass its tests until the office has approved the words.

## F2. The Privacy processor list, PV4

`docs/legal/privacy.md`, "Who else handles your information". PR #204 already holds both versions of
the email rows, keyed on `resend_live`, so the page changes with the switch and never ahead of it.
After the flip deploy the table reads:

| Company | What it does for us |
|---|---|
| Supabase | Stores our database and your photos |
| Vercel | Hosts our website and your site |
| Vercel Web Analytics | Counts page views and referring sites on our own pages, in aggregate and with no cookies. Never on your site |
| Stripe | Takes card payments |
| Anthropic | Runs the AI that writes your site from confirmed facts |
| Google | Finds your business listing when you look it up |
| Google | Hosts our support mailbox, where replies to our email arrive |
| Resend | Sends our account email, including sign-in links |
| Email providers | Send our other email, from addresses kept separate from our account email |
| Twilio | Runs the phone numbers on our sites, connects calls, and sends and receives texts |

The three email rows are #204's `resend_live` rows word for word. Today's two rows ("Google: Sends
our email, including sign-in links" and "Email providers: Send email about your account and our
service") stay live until then. Nothing about this table is changed on main by this draft.

## F3. The Privacy effective date

`docs/legal/privacy.md` line 3 reads today:

> **Effective date: November 18, 2026**

The page says the date changes whenever the page does, and the processor table changes on the flip
deploy. Draft for the flip deploy:

> **Effective date: {the date the flip deploy goes live, written like November 12, 2026}**

In the flip commit, change the literal in `docs/legal/privacy.md` and its pin in
`src/app/control/_components/legal.test.ts` (it expects `Effective date: November 18, 2026` today).
Terms has its own date and does not change, because the flip does not touch Terms.

A caveat this runbook cannot fix: the date literal is not keyed on `resend_live`. If the switch is
rolled back to `smtp`, the table returns to the Google rows and the date stays at the flip date,
which is still a date the page changed on. Roll back the date only with its own commit.

## Order on the day

Vercel applies an env change only to the next deployment, so the env goes first and the flip
commit's own deploy carries both. Merging the flip commit first would put the Resend wording live
while SMTP still sends.

1. Brendan's approval of F1 to F3 recorded. The flip commit is ready: F1, F3 (F2 is already in
   place from #204 and moves on `resend_live`).
2. Set the scoped `RESEND_API_KEY` and `TRANSACTIONAL_EMAIL_PROVIDER=resend` in Vercel Production.
   Do not redeploy on their own.
3. Merge the flip commit, with no other deploy between steps 2 and 3. Its deploy is the one that
   moves the mail, /privacy (static) and `/_lead/privacy` together.
4. Check: the ops service health row reads `resend`; /privacy and `/_lead/privacy` name Resend; a
   sign-in link arrives from `hello@customerready.app` with SPF, DKIM and DMARC passing, DKIM for
   `customerready.app` and the return-path on `send.customerready.app`; the received link's href is
   exactly the minted URL, not a redirect, which is the only proof that open and click tracking is
   off on the domain (INV-8 RS3).

Rollback works the same way: set the switch to `smtp`, then one deploy that carries the commit
reverting F1 (and F3 if wanted). P10 must not name Resend while Google sends.
