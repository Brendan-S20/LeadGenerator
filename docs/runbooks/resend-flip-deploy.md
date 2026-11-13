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
- Inbox placement checked at an outside Gmail and an outside Outlook address.

## F1. The quote form notice, P10

The quote form's privacy notice (`NOTICE_P10` in `src/app/_lib/leads/copy.ts`, served at
`/_lead/privacy`) names who handles a request. Under Resend, the email that carries a request to the
business leaves through Resend, not Google Workspace.

Today, approved and live:

> These companies handle it for CustomerReady: Google Workspace sends the email, Supabase stores it, and Vercel hosts the site.

Draft for the flip deploy:

> These companies handle it for CustomerReady: Resend sends the email, Supabase stores it, and Vercel hosts the site.

Google is not named here on purpose. The request travels Resend to the business's own inbox. It
reaches the support mailbox Google hosts only if the requester gave no email and the business
replies, and then it is the business's reply, not the requester's request.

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

> **Effective date: November 12, 2026**

The page says the date changes whenever the page does, and the processor table changes on the flip
deploy. Draft for the flip deploy:

> **Effective date: {the date the flip deploy goes live, written like November 12, 2026}**

In the flip commit, change the literal in `docs/legal/privacy.md` and its pin in
`src/app/control/_components/legal.test.ts` (it expects `Effective date: November 12, 2026` today).
Terms has its own date and does not change, because the flip does not touch Terms.

A caveat this runbook cannot fix: the date literal is not keyed on `resend_live`. If the switch is
rolled back to `smtp`, the table returns to the Google rows and the date stays at the flip date,
which is still a date the page changed on. Roll back the date only with its own commit.

## Order on the day

1. The flip commit: F1, F2 is already in place from #204, F3. Brendan's approval recorded.
2. Set `TRANSACTIONAL_EMAIL_PROVIDER=resend` and `RESEND_API_KEY` in Vercel Production.
3. Redeploy, so /privacy (static) and the switch go live together.
4. Check: /privacy names Resend, `/_lead/privacy` names Resend, a sign-in link arrives from
   `hello@customerready.app` with DKIM passing for `customerready.app` and the return-path on
   `send.customerready.app`.

Rollback: set the switch to `smtp` and redeploy. P10 then names Resend while Google sends, so the
rollback also reverts F1 in its own commit, the same day.
