# ADR-0025: Operator billing lifecycle: pause voids, cancel voids, live money behind one flag

- Status: accepted. Records the choices built in `src/lib/providers/billing/lifecycle.ts`,
  `stripe.ts`, `fake.ts` and `select.ts` (sprint 2026-09-27-ff wave 1, uncommitted at writing).
- Date: 2026-09-27
- Related: ADR-0005, ADR-0022 decision 6d; INV-28 ruling 2026-09-27 conditions L3, L4, L6, L10
  (docs/03); approved notices `subscription_paused_by_operator` and
  `subscription_canceled_by_operator`.

## Context
Console slice 6 lets an operator pause or cancel a customer's subscription. The approved notices
promise "You won't be charged for the time it's paused" and "You won't be charged again". Stripe
offers several ways to pause and cancel, and only some make those sentences true. Each choice below
is one parameter or one check that a later agent could "simplify" and silently make a sent notice
false.

## Decision
1. **Pause is `pause_collection[behavior]=void`, fixed.** Never `keep_as_draft` (builds a debt billed
   later) or `mark_uncollectible` (applies the customer balance first). Not a caller option.
2. **A pause refuses `open_invoice` if any invoice is open.** Stripe keeps retrying invoices created
   before a pause; forgiving one is a money decision this interface does not make. L4 also refuses a
   cancel-scheduled subscription (owed, below).
3. **Immediate cancel** sends `invoice_now=false` and `prorate=false` explicitly (Stripe's defaults,
   sent so none is hidden), then voids every open invoice. A void failing after the cancel landed
   throws code `invoices_not_voided`; the platform holds the customer notice until a repeat cancel
   returns clean (the repeat skips the DELETE and finishes the voids). Nothing collects, retries or
   re-finalizes an invoice on a canceled subscription.
4. **At-period-end cancel** posts only `cancel_at_period_end=true` and voids nothing: the paid period
   is still owed. It must refuse `pending_charges` when pending invoice items exist (owed, below).
5. **Live money is off unless `BILLING_LIVE_ENABLED` is `true`** (whitespace trimmed, case
   sensitive), read at call time. It refuses a live key, a `cs_live_` id, and a live-mode session
   or subscription object even under a test key. Brendan alone sets it, with a journal line, only
   after L10's preconditions. No agent sets it. Under `DATA_BACKEND=postgres` the fake is never
   handed out.
6. **The methods live under `billing.subscriptions`.** The fake's top-level
   `cancelSubscription(sessionId)` simulates Stripe's webhook for the customer's own cancel; a real
   method of the same name would be one letter from the wrong call.
7. **Every request pins `Stripe-Version: STRIPE_API_VERSION`**; bumping it means re-reading the
   parsed fields (`items.data.current_period_end` moved in Basil). Every POST carries one
   `Idempotency-Key` per logical call, reused on its retries; a lost DELETE reconciles by reading.

## What must not change, and the test that pins each
- 1: `stripe.test.ts` "pause pins behavior void ..." and "an open-ended pause sends behavior void
  alone ..." (exact body equality); `fake.test.ts` "pause and resume: void collection ...".
- 2: `stripe.test.ts` "a pause is refused open_invoice ..."; `fake.test.ts` "refusals: an open
  invoice blocks a pause ...".
- 3: `stripe.test.ts` "immediately: reads the session ... DELETEs with invoice_now=false and
  prorate=false ...", "immediately, already canceled: no DELETE ... still voided", "immediately: a
  cancel that landed but could not void says so by code (invoices_not_voided) ...";
  `fake.test.ts` "an immediate cancel voids the open invoices ...". The notice hold: owed in
  platform A1's customer-write test.
- 4: `stripe.test.ts` "at_period_end: one POST of exactly cancel_at_period_end=true ... no void".
- 5: `lifecycle.test.ts` all three; `stripe.test.ts` "a live key is refused live_disabled unless
  ..." and "a live-mode session id, session or subscription under a test key ..."; `select.test.ts`
  "postgres mode with no key never gets the fake ...".
- 6: `tsc`; `fake.test.ts` "delivers subscription.canceled for a completed session".
- 7: `stripe.test.ts` the immediate-cancel test (version on every request, key only on POST),
  "429 then 200 on a POST ... SAME idempotency key", "a DELETE whose answer was lost is reconciled".

**Owed, not built (both adapters, integrations-engineer):** L4 pause refusing a cancel-scheduled
subscription; L6 `pending_charges` on at-period-end (a new `BillingRefusalCode`, request shape read
from Stripe's docs at build); a scan that no billing code posts `/pay`, `/finalize` or
`auto_advance=true`. **Unverified:** whether a draft renewal invoice created just before a pause
finalizes and charges; until a test-mode run settles it, a pause should also refuse on a `draft`.

## Consequences
- **Cost:** no infrastructure; $0 per tenant at 100 and at 1000. Stripe calls are 3 to 5 per act.
- **Minutes:** acts happen only on a customer's request. `open_invoice` and `invoices_not_voided`
  surface in needs-attention; expected well under 0.1 operator minute per tenant per month.
- **One-way:** an immediate cancel (Stripe cannot reactivate it) and a void (final). Pause, resume,
  the flag and the version pin are reversible.

## Addendum 2026-09-27 (sprint hh): the card update portal and the next charge date
Built by integrations in `portal.ts`, `stripe.ts`, `fake.ts` and `select.ts` (uncommitted at
writing) for L10-gg5 and the INV-28 sprint hh ruling's portal conditions. Each point is a check a
later agent could drop as redundant; each drop lets a customer act around an approved notice.

8. **The portal configuration is read and checked before every session, as an allowlist.** Payment
   method update must be on; read-only invoice history is the only other feature tolerated. Any
   other feature on, named or not (cancel, plan or quantity switch, customer information update, a
   pause feature, a feature Stripe adds later), refuses `not_configured` code `portal_misconfigured`
   and creates no session. So do an inactive or missing configuration and a failed read; an answer
   missing a checked feature is `malformed_response`, never read as off. Never cache the result or
   turn the allowlist into a denylist: the Dashboard toggle is the setting, this check is the
   control. A portal cancel would skip our confirmation, L6 and `subscription_canceled`.
9. **The checked configuration id is always sent** on the session create:
   `STRIPE_PORTAL_CONFIGURATION_ID` (must match `bpc_`) when set, else the default just read.
   Omitted, Stripe opens under whatever default is current, not the one checked. An answer naming a
   different configuration is not handed out.
10. **The return URL is ours:** https on `CONTROL_DOMAIN`, default port, no credentials, at most 2048
    characters. Localhost only under a test key or the fake; refused under a live key even with live
    billing on.
11. **The portal sits behind decision 5's gate, unchanged.** A live key, a `cs_live_` id, or a
    live-mode session, configuration or portal answer refuses `live_disabled` unless
    `BILLING_LIVE_ENABLED` is exactly `true`. It moves no money itself but is where a live card is
    replaced and a past-due invoice retried.
12. **The portal URL never reaches a log line or an error** (nor the customer id or return URL). It
    is a bearer credential to the customer's billing page: one redirect, never stored.
13. **Inspect's next charge date is Stripe's, never computed from the period end.** It is
    `next_payment_attempt` on `POST /v1/invoices/create_preview`, which creates no invoice and is
    inspect's only POST; null when ended, paused, `amount_due` is 0, or `invoice_upcoming_none`, and
    any other failure throws. A period end is not a charge date once retries, pauses or pending items
    apply, and the account line is byte-equal to the receipt's. The past-due retry date is the
    earliest open invoice's `next_payment_attempt`.

**Pinned by:** `portal.test.ts` (the allowlist cases including "a feature Stripe adds later, on",
the failed and malformed reads, "POSTs exactly customer, return_url and the checked configuration",
the pinned id test, "opened under another configuration", "localhost is accepted under a test key
and refused under a live key ...", the live-mode refusals, and "no key, no portal URL ... reaches a
log line or an error"); `stripe.test.ts` inspect tests "the preview is the only POST", "charge dates
come from the provider ...", "no upcoming invoice, nothing due ..." and the live preview refusal.

**Owed: the gg5 test-mode proof (ruling condition 4),** so the portal path and the preview field are
unexercised against Stripe until it runs: fail a renewal, update the card in the portal, advance a
test clock to the retry, see the new card charged and the record go active; screenshot the portal at
390 with no cancel or plan control. It also settles whether a card update itself charges (the ruling
then pre-approves "by {next_try_on}") and whether a preview carries `next_payment_attempt` (until
then a null drops the line). gg5 stays open until then.

**Consequences.** $0 infrastructure at 100 and 1000 tenants; a session is 3 Stripe calls, inspect
gains 1. The portal configuration is one per Stripe account, so a misconfiguration is a single
Dashboard fix, not a per-tenant step, and self-serve card updates take past-due off the operator.
Nothing here is one-way.
