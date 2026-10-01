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
sign in with your email and that password. The page at `/ops/account` shows your name and email,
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

This is the sender for sign-in links, receipts, cancel confirmations, owner-photo notices, and the
"your site was rebuilt" notice. It is transactional only (compliance INV-8): cold prospecting never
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
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:brendan@customerready.app` | DMARC, report-only to start |

DKIM: Admin console, Apps, Google Workspace, Gmail, Authenticate email, Generate new record (2048
bit). Add the TXT record, wait for DNS, then press Start authentication. After two weeks of clean
DMARC reports, change `p=none` to `p=quarantine`.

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
customer address). It needs the address to send to and a secret so nobody else can trigger it:

```
OPS_ALERT_TO=brendan@customerready.app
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

## 5. Stripe, live

Note: the account page reads pause and cancel state from Stripe. Until a Stripe key (test or live)
is set in Vercel, an active customer's account page shows no plan status line at all rather than
guess, because both lines make a money claim.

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
6. Webhook endpoint: not yet. The old `/api/billing/webhook` route is a local test stand-in and now
   refuses every request outside local development. The signed Stripe webhook route and Stripe
   checkout are still to be built; the queen will give you the endpoint URL when they are.
7. `BILLING_LIVE_ENABLED=true`, last. The code refuses a live key without this flag, so a live key
   set by mistake can never charge or cancel anyone. Compliance's L10 list (docs/03, INV-28) must be
   closed first.

---

## 6. Anthropic API key (last, as decided)

console.anthropic.com, API keys, create one for CustomerReady production, set a monthly spend limit,
then `ANTHROPIC_API_KEY` in Vercel. The first live generation is the one that measures real cost
and latency; the queen runs it on one prospect and records the numbers.

---

## Still yours, outside this project's code

- Trademark knockout search on "CustomerReady" (USPTO search, class 42 and 35) before spending on
  the brand.
- The Google Business Profile API access application: multi-week approval, and it blocks Phase 3.
- A physical postal address for `OUTBOUND_POSTAL_ADDRESS` before any cold email (CAN-SPAM).
