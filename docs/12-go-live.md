# Going live: the steps only Brendan can take

Every item here needs an account, a payment, or a secret that belongs to Brendan. The code for each
is built and fails closed until its setting exists, so nothing half works in the meantime.
No secret in this document is ever pasted into a chat, a commit, a journal, or an agent session.
Secrets go into the Vercel dashboard (and `.env.local` on your own machine) only.

Order matters. Do them top to bottom.

---

## 1. Point customerready.app at the Vercel project

The domain is registered on Vercel, so its DNS already lives there and wildcard subdomains work.

Vercel dashboard, the LeadGenerator project, Settings, Domains. Three entries (Brendan's call,
2026-09-29: the bare domain is the product address, not `app.`):

| Domain | Setting | Why |
|---|---|---|
| `customerready.app` | Connect to Production | The control host: landing page, claim, checkout, account, `/ops` |
| `*.customerready.app` | Connect to Production | Tenant preview sites, `{slug}.customerready.app` |
| `www.customerready.app` | Redirect (308) to `customerready.app` | Keeps `www` from ever reading as a tenant slug |

The bare domain is safe as the control host: the middleware checks `CONTROL_DOMAIN` before it looks
for a tenant subdomain, and every session cookie is host-only, so none reaches a tenant host.

Then Settings, Environment Variables, Production:

```
TENANT_ROOT_DOMAIN=customerready.app
CONTROL_DOMAIN=customerready.app
```

Check: `https://customerready.app` shows the landing page, and `https://anything.customerready.app`
returns a 404 (no share token), which is correct.

---

## 2. Operator sign-in: your email and password

You sign in to `/ops` with your own email and password (ADR-0029). That session can write:
approving photos, regenerating, pausing or canceling a customer. The shared `OPS_TOKEN` key still
works for now, read-only, and a later deploy removes it.

**Before you start:** the queen tells you migration 0024 is applied and the email sign-in code is
deployed. Until both are true, the commands below say "unavailable" and change nothing.

**2a. The signing secret.** On your own machine:

```
openssl rand -base64 48
```

Copy the output into Vercel, Environment Variables, Production, as `OPS_SESSION_SIGNING_SECRET`.
Do not paste it anywhere else. (The cloud session that builds this project has its own separate
value in its `.env.local`, generated without being printed; the two never need to match.)

**2b. Your operator account.** This runs once, from a terminal on your own machine, because the
password prompt is typed by you with the echo off and never touches a file or a chat. There is no
web page that creates an account, on purpose.

```
git clone https://github.com/Brendan-S20/LeadGenerator.git
cd LeadGenerator
npm install
```

Create `.env.local` in that folder with the two database lines (the same values Vercel has):

```
DATA_BACKEND=postgres
SUPABASE_URL=https://elbcbgvlkhavoebnepes.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<from the Supabase dashboard, Project Settings, API keys, secret>
```

Then one of these two, using your real address:

- If you already made an operator called "Brendan" under the old steps, give it your email:

  ```
  npm run ops-account -- set-email --email you@example.com "Brendan"
  ```

- If you have no operator yet, make one:

  ```
  npm run ops-account -- create --email you@example.com "Brendan"
  ```

`npm run ops-account -- list` shows which. Either way you type a new password twice. The rules:

- 15 to 128 characters. A short sentence works. Spaces and any characters are fine.
- Not a common password (the command checks a list stored in the repository, nothing is sent
  anywhere).
- Not containing the part of your email before the @, or the word customerready.

Redeploy on Vercel so the signing secret is live, open `https://customerready.app/ops/enter`, and
sign in with your email and that password. The page at `/ops/settings` (the old `/ops/account` still redirects there) shows your name and email,
and is where you change the password later. Changing it there signs out every other session you
have.

To use the shared read-only key instead, leave the email blank and type the key as the password.
That goes away in the next deploy.

**If you forget the password,** on your own machine:

```
npm run ops-account -- rotate --email you@example.com
```

It sets a new one and signs out every session you had. Other verbs: `disable --email <address>`,
`revoke-session <id>`, `list`.

**If sign-in says no to everyone,** including the right password, the 100 attempts a day limit has
been reached. The way back in is deleting the rows of `ops_signin_failures` in the Supabase SQL
editor, and telling the queen so it goes in the journal.

---

## 3. Google Workspace for transactional email

**Issue #83, which sender is live.** The app has two transactional adapters and one switch,
`TRANSACTIONAL_EMAIL_PROVIDER`. Unset or `smtp` (the default) sends through the Workspace SMTP set up
in this section, exactly as before. `resend` sends through Resend's HTTP API
(`src/lib/providers/email/resend.ts`) with `RESEND_API_KEY`. The key on its own changes nothing, and
`resend` with a missing or malformed key means no sender at all, never a silent fallback. Every
transactional email moves together when the switch moves: sign-in and claim links, receipts, every
customer and operator notice, the photo emails, quote request delivery, the Command service emails,
the review reply digest and the ops alerts. Review requests do not: they stay on the outbound
provider and its own domain (INV-8, ADR-0042).

Before the switch is set to `resend` in Production, all of these are needed, each its own card: the
`customerready.app` sending domain added and verified in Resend (SPF, DKIM and DMARC, with the
return-path `send.customerready.app` through the `send` and `rsend` CNAMEs in step 3b-R), open and
click tracking left off on that domain, a key scoped to sending on that domain only, inbox placement
checked at an outside Gmail and an outside Outlook address, Brendan's approval of the Privacy rows,
and the quote form notice (P10, "Google Workspace sends the email") re-worded and approved for the
same deploy (drafted in `docs/runbooks/resend-flip-deploy.md`). Until then this section is the live path. Rolling back
is setting the switch to `smtp`; keep the `NORTHLIGHT_SMTP_*` values below in place for at least
one release after the cutover.

/privacy changes on the same deploy as the switch, never ahead of it: the subprocessor table keys
on `resend_live` (`src/app/control/_components/legal.tsx`), which is true only when the selector
would really send through Resend. With it off the page says Google sends our email; with it on, it
says Resend sends our account email and Google hosts the support mailbox. The page is static, and
a Vercel env change needs a redeploy, so the two move together. The page's effective date is a
literal in `docs/legal/privacy.md`: change it in the flip card's own commit, since the page says
the date changes when the page does.

Under `resend`, From is pinned in code to `CustomerReady <hello@customerready.app>` and every
support Reply-To to `support@customerready.app`; if `NORTHLIGHT_SMTP_FROM` or `NORTHLIGHT_REPLY_TO`
is set to any other address, there is no sender at all and the ops service health row says which
variable. The internal ops alert has no Reply-To; a quote request replies to the requester when
one gave an email. Under `smtp`, the From address is still `NORTHLIGHT_SMTP_FROM`, unchanged.

Workspace stays the mailbox host either way: mail to `support@` and `hello@` lands here.

This is the sender for sign-in links, receipts, cancel confirmations, owner-photo notices, and the
"your site was rebuilt" notice while the switch is `smtp`. It is transactional only (compliance INV-8): cold prospecting never
goes through this account or this domain, because Google suspends a Workspace account used for
unsolicited mail and that would take every customer's sign-in link down with it.

**3a. Sign up.** workspace.google.com, Business Starter, "I have a domain", `customerready.app`.
Create yourself as the admin user, for example `brendan@customerready.app`.

**3b. DNS records.** Google gives each value in the Admin console. Add them in Vercel, Domains,
`customerready.app`, DNS Records:

| Type | Name | Value | Purpose |
|---|---|---|---|
| TXT | `@` | `google-site-verification=...` (from Google) | Proves you own the domain |
| MX | `@` | `smtp.google.com`, priority `1` | Mail to the domain lands in Workspace |
| TXT | `@` | `v=spf1 include:_spf.google.com ~all` | SPF: Google may send for the domain |
| TXT | `google._domainkey` | `v=DKIM1; k=rsa; p=...` (from Google) | DKIM signature key |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:support@customerready.app` | DMARC, report-only to start |

DKIM: Admin console, Apps, Google Workspace, Gmail, Authenticate email, Generate new record (2048
bit). Add the TXT record, wait for DNS, then press Start authentication. After two weeks of clean
DMARC reports, change `p=none` to `p=quarantine`.

**3b-R. Resend sending domain and return-path (issue #83).** These rows serve the Resend adapter
from PR #204. They change nothing while `TRANSACTIONAL_EMAIL_PROVIDER` is unset or `smtp`, and they
do not move any mail. The return-path (the bounce, or MAIL FROM, address) is the subdomain
`send.customerready.app`, not the root domain: Resend's bounces and its SPF live there, so the
Google SPF record on `@` above stays exactly as it is. From stays `hello@customerready.app` on the
root domain, and DKIM signs for `customerready.app`, which is what DMARC aligns on.

The three Resend rows, `resend._domainkey`, `send` and `rsend`, were created in Vercel DNS on Nov 11,
2026 at 8:51 PM ET. `_dmarc` is older: it dates from Oct 27, 2026 at 6:39 PM ET (recorded by
CustomerReady Product on issue #83). Confirming them against the Resend dashboard is part of the
Resend dashboard card, not this doc. Where a value below reads "from Resend", copy it from the
Resend dashboard's domain page; it is not written here.

| Type | Name | Value | Purpose |
|---|---|---|---|
| CNAME | `send` | `send.forge.rmta.net` | Return-path `send.customerready.app`: its MX and SPF resolve through this target, so bounces come back to Resend |
| CNAME | `rsend` | `rsend.forge.rmta.net` | Resend's SPF for the sending path, resolving to `include:amazonses.com` |
| TXT | `resend._domainkey` | `p=...` (from Resend) | Resend's DKIM signature key for `customerready.app` |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:support@customerready.app` | DMARC, report-only. The same single record as the Google table: one `_dmarc` per domain covers both senders, so do not add a second |

Open and click tracking stay off on this domain in the Resend dashboard (the adapter sends no
tracking field either). The key is send-only and scoped to `customerready.app`. Both are the
dashboard card's steps. The `p=none` to `p=quarantine` change above waits until DMARC reports show
both Google and Resend mail passing.

**3c. Addresses.** Two addresses on your one paid seat, no extra cost:

- `hello@customerready.app`: the from-address customers see. Admin console, Users, you, Add
  alternate email (alias). Then in Gmail, Settings, Accounts, Send mail as, add
  `hello@customerready.app` with "Treat as an alias" ticked. Without this Gmail rewrites the From
  line to your own address.
- `support@customerready.app`: the Reply-To on every notice. An alias on your seat, or a Google
  Group that delivers to you. It must be an inbox you actually read, because for owner photos a
  reply to that address is the takedown channel.

**3d. App password.** Admin console, Security, Authentication, 2-Step Verification, allow users
to turn it on. Then as `brendan@customerready.app`: myaccount.google.com, Security, turn on
2-Step Verification, then myaccount.google.com/apppasswords, create one named "CustomerReady SMTP".
Google shows a 16-character password once.

**3e. Vercel settings (Production):**

```
NORTHLIGHT_SMTP_HOST=smtp.gmail.com
NORTHLIGHT_SMTP_PORT=465
NORTHLIGHT_SMTP_SECURE=true
NORTHLIGHT_SMTP_USER=brendan@customerready.app
NORTHLIGHT_SMTP_PASS=<the 16-character app password>
NORTHLIGHT_SMTP_FROM=hello@customerready.app
NORTHLIGHT_REPLY_TO=support@customerready.app
```

All six SMTP lines go in together; a partial set is treated as no sender at all, on purpose.

Two more for the operator alert. Every 6 hours a Vercel cron checks for owner-photo actions whose
customer email has not gone out within 36 hours and emails you a list (identifiers only, never a
customer address). The Stripe webhook uses the same address for a paid duplicate checkout (section
5a). It needs the address to send to and a secret so nobody else can trigger the cron:

```
OPS_ALERT_TO=support@customerready.app
CRON_SECRET=<output of: openssl rand -base64 48>
```

Vercel sends the `CRON_SECRET` bearer header to the cron by itself once the variable exists. Until
`OPS_ALERT_TO` is set, the `/ops` dashboard says in red that the alert cannot reach you.

Redeploy.

**3f. The written confirmation.** Compliance requires your written statement, recorded in the
journal, that the Reply-To inbox is one you read before any real owner's photo goes up (INV-14,
U2 and U7). Send it in the chat in your own words, for example: "I confirm support@customerready.app
is an inbox I read." The queen records it verbatim with the date.

**3g. Check it works.** Request a sign-in link to your own address from the claim flow. In Gmail,
open the message, More, Show original: SPF, DKIM, and DMARC should all say PASS.

Tell the queen when 3e is saved. Nothing else is needed from you for email.

---

## 4. Rotate the Pexels key

The current key was handled in an earlier session. pexels.com/api, your account, generate a new
key, then set in Vercel (Production) and in the cloud environment's secrets:

```
STOCK_PROVIDER=pexels
PEXELS_API_KEY=<new key>
```

Revoke the old key after the redeploy.

---

## 5a. Stripe, test mode: one 4242 purchase

Do this before section 5. It moves no money. Checkout and the signed webhook are built (ADR-0031)
but have never run against Stripe; this run is their first proof. Keep the Stripe Dashboard in
**Test mode** (the toggle at the top right) the whole time.

1. **Test key.** Developers, API keys: copy the test secret key (`sk_test_`).
2. **Products and prices.** On your machine, from the repo:
   `STRIPE_SECRET_KEY=sk_test_... npx tsx scripts/stripe-test-setup.ts`
   It refuses a live key, stops with nothing created unless the key belongs to the sandbox account
   `acct_1UKhfyHgpa5ZYxD4`, creates "CustomerReady Foundation" at $149, "CustomerReady Growth" at
   $299 and "CustomerReady Command" at $549 a month (or reuses them on a second run), and prints the
   three `STRIPE_PRICE_...=price_...` lines.
3. **Account settings (test mode).** Settings, Business: the public business name and the statement
   descriptor read CustomerReady. Settings, Billing, Customer portal: as in section 5, item 4.
4. **Webhook endpoint.** Developers, Webhooks, Add endpoint:
   - URL: `https://<CONTROL_DOMAIN>/api/billing/stripe` (today `https://customerready.app/api/billing/stripe`).
   - Events, exactly these five: `checkout.session.completed`, `customer.subscription.deleted`,
     `customer.subscription.updated` (issue #62: a plan change moves the tier on it),
     `invoice.payment_failed`, `invoice.paid`.
   - After saving, reveal the signing secret (`whsec_`).
5. **Vercel environment** (Preview and Production): `STRIPE_SECRET_KEY` (the test key),
   `STRIPE_PRICE_FOUNDATION`, `STRIPE_PRICE_GROWTH`, `STRIPE_PRICE_COMMAND`, `STRIPE_WEBHOOK_SECRET`.
   `DATA_BACKEND=postgres` is already set. Leave `BILLING_LIVE_ENABLED` unset. To prove Growth and
   Command (issue #62), also set `BILLING_TEST_TIERS_OPEN=true`, on Preview only: with it a test key
   sells and switches to every tier; a live key never does. Redeploy so the new values load.
6. **Buy it.** Use a real tenant you claimed yourself, never a sample. Sign in at `/account`,
   confirm the facts if that step shows, press Choose Foundation. Our summary page shows the TEST
   MODE banner naming Stripe's test page, the cancel and no-refund line, and "Continue to Payment,
   Test Mode". Press it: you land on Stripe's test checkout. Before
   paying, screenshot that page at 390 and 1280 for compliance (INV-28, ROSCA (2)): the name, $149 a
   month in USD, no trial, no promotion code field, a subscribe button. Pay with card
   `4242 4242 4242 4242`, any future date, any CVC, any ZIP.
7. **Check `/account`.** You come back to the account page (its address ends in
   `?checkout_session=cs_test_...`). Until the webhook lands it reads "Payment received. Confirming
   your plan." with no Choose button. Within a few seconds (refresh once) the plan reads active on
   Foundation, in test mode, with one TEST receipt.
8. **Check Stripe.** Developers, Webhooks, the endpoint: `checkout.session.completed` and
   `invoice.paid` delivered with 200. A 400 means the signing secret in Vercel does not match the
   endpoint's; a 500 means a read or a write failed and Stripe will retry.
9. **Check `/ops`.** The tenant's row shows the subscription active, test.
10. **Replay.** On the endpoint page, open the `checkout.session.completed` delivery and Resend it.
    It answers 200 and nothing on `/account` or `/ops` changes.
10a. **Growth, Command and plan changes (issue #62, Preview with `BILLING_TEST_TIERS_OPEN=true`).**
    On a second claimed tenant, Choose Growth and pay with the 4242 card: `/account` reads active
    on Growth. Under "Change your plan", Switch to Command: the confirm page states $549 a month,
    today's prorated charge and the rule, with the TEST marker. Change to Command: within one webhook
    (`customer.subscription.updated`, 200) `/account` reads Command, and the change request box
    reads "0 of 4 used this month". Switch down to Foundation: the confirm page states the credit, and after the
    change the box reads "0 of 1 used this quarter". Screenshot each confirm page at 390 and 1280.
11. **Cancel.** On `/account`, cancel. The page shows the canceled plan. In Stripe the subscription
    reads canceled, and its `customer.subscription.deleted` delivery answers 200 with nothing
    further changing (the record already moved when you pressed cancel).
12. Write the run in the journal: the date, the session id (`cs_test_...`, not the URL), each check
    above passed or not, and where the screenshots are.
13. **Delete `/api/billing/webhook`.** Once checks 7 to 11 pass, the old unsigned dev route goes:
    delete `src/app/api/billing/webhook/` and its tests in its own PR. The signed
    `/api/billing/stripe` is the only billing webhook from then on.

**A duplicate purchase.** Checkout is guarded three ways (issue #38). Choose Foundation refuses a
tenant whose plan exists, and any tenant of the same business while another of its tenants has an
active, past-due or paused plan. Same business means the same owner email (case and spaces aside),
or the same Google place id when both tenants have one. An open checkout for the tenant is reused.
Two clicks at the same moment send one Stripe idempotency key, so Stripe opens one session. A
duplicate can still be paid in a rare case (two clicks that straddle a 10 minute key window, or an
old checkout link paid later). The webhook never lets it replace or move the real plan: it logs
`duplicate_checkout` (the second checkout) or `foreign_subscription_event` (that subscription's
cancel, failed charge or paid invoice), with the tenant slug, the duplicate's session id and the
event id.

A paid duplicate also emails one ops alert to `OPS_ALERT_TO` (support@customerready.app) from the
webhook itself, within seconds. Its subject reads "CustomerReady ops alert: a second paid checkout
for `<tenant>`", and it names the tenant, the plan's checkout session (keep it) and the second
checkout session (refund and cancel it). A replay of the event sends no second alert. If the alert
cannot be sent (no `OPS_ALERT_TO`, no SMTP), the webhook answers 500 so Stripe retries it and the
failed delivery shows on the endpoint page.

**Brendan refunds and cancels a duplicate, by hand, in the Stripe dashboard, the same day:**

1. Payments, search the second session id from the alert (`cs_...`). Open the payment.
2. Refund it in full. Reason: duplicate.
3. From the same payment, open its subscription. Cancel it now (not at period end), with no
   prorated credit and no final invoice.
4. Check that the plan's own subscription (the "keep" session) still reads active. Canceling the
   second one cannot touch it; the webhook ignores that subscription's events.
5. Note it in the journal: the date, the tenant, both session ids, the refund id.

The past-due path (a failed renewal, then a paid retry) is proven by the route tests ("failed
payment: ..."), not yet against Stripe. It needs a test clock and joins the card-update proof owed under ADR-0025's
addendum.

To try it on your own machine instead of Vercel: run the app with `DATA_BACKEND=postgres` and the
three Stripe values in `.env.local`, and forward the webhook with the Stripe CLI
(`stripe listen --forward-to localhost:3000/api/billing/stripe`, which prints its own `whsec_`
secret to use for that session).

---

## 5. Stripe, live

Note: the account page reads pause and cancel state from Stripe. Until a Stripe key (test or live)
is set in Vercel, an active customer's account page shows no plan status line at all rather than
guess, because both lines make a money claim.

**Pause only from the ops console, never from the Stripe Dashboard (issue #251).** A pause takes
the public site offline either way, but only the console's pause sends the owner the approved pause
notice. A pause made in the Dashboard emails nobody; it shows under ops Home's needs attention as
"pause notice owed", and pausing it again from the console, with the same resume choice, sends the
notice.

Billing runs on test keys today. When you are ready to charge:

1. Stripe dashboard, activate the account (business details, bank).
2. Create the three live prices (Foundation, Growth, Command) and set `STRIPE_PRICE_FOUNDATION`,
   `STRIPE_PRICE_GROWTH`, `STRIPE_PRICE_COMMAND`.
3. Developers, API keys, the live secret key into `STRIPE_SECRET_KEY`.
4. Settings, Billing, Customer portal (test mode and live mode separately): turn on payment method
   update only. Turn off cancel, plan switch, customer information and any pause feature. Invoice
   history may stay on. Copy the configuration id into `STRIPE_PORTAL_CONFIGURATION_ID`. The code
   checks this on every card-update request and refuses if anything else is on.
5. Settings, Billing, Subscriptions and emails, "after the last retry": tell the queen which you
   pick (cancel, mark unpaid, or leave past due). Each needs its own reviewed wording before live.
5b. **Receipts (issue #38).** Our app sends one receipt after a live checkout: the amount Stripe
   reports paid, the plan, the next charge date in the business's time zone, and the cancel line.
   It sends none for renewals. Stripe's own receipts cover every renewal: in live mode, Settings,
   Business, Customer emails, turn on "Successful payments" (and leave "Refunds" on). Stripe then
   emails a receipt for each paid invoice to the email the buyer typed at checkout, the first
   charge included, so a new customer gets two receipts for the first month: ours and Stripe's.
   This setting is the record of how renewals are receipted; if it is ever turned off, renewals
   get no receipt at all. Check it again after any Stripe account change.
6. Webhook endpoint: in live mode, add the same endpoint as section 5a, item 4, with the same four
   events, and put its live signing secret in `STRIPE_WEBHOOK_SECRET`. Live mode has its own
   endpoint and its own secret. The old `/api/billing/webhook` route is a local test stand-in that
   refuses every request outside local development; it is never the endpoint.
7. `BILLING_LIVE_ENABLED=true`, last. The code refuses a live key without this flag, so a live key
   set by mistake can never charge or cancel anyone. Compliance's L10 list (docs/03, INV-28) must be
   closed first.

---

## 6. Anthropic API key (last, as decided)

console.anthropic.com, API keys, create one for CustomerReady production, set a monthly spend limit,
then `ANTHROPIC_API_KEY` in Vercel. The first live generation is the one that measures real cost
and latency; the queen runs it on one prospect and records the numbers.

---

## 7. Owner text alerts: migrations before the flag (issues #68 and #12)

`GROWTH_SMS_ALERTS_LIVE` is a code constant, `false`. Its full list of conditions is in
`src/app/_lib/growth-sms/flag.ts`. Two of them are database migrations:

- [ ] `0050_sms_text_back.sql` is confirmed applied (after 0049). Owner alerts depend on its
  `sms_consent_events` table, which keeps an owner's STOP when it cannot be saved otherwise.
- [ ] `0052_growth_sms_alerts.sql` is confirmed applied.

**Do not turn `GROWTH_SMS_ALERTS_LIVE` on until 0050 is confirmed applied.** Applying it is
Brendan's call at go-live.

---

## Still yours, outside this project's code

- Trademark knockout search on "CustomerReady" (USPTO search, class 42 and 35) before spending on
  the brand.
- The Google Business Profile API access application: multi-week approval, and it blocks Phase 3.
- A physical postal address for `OUTBOUND_POSTAL_ADDRESS` before any cold email (CAN-SPAM).
