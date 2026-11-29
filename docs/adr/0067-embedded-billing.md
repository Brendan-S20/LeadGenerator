# ADR-0067: Embedded billing, test mode first

Status: proposed (2026-11-24).

## Decision

Owners pay, change plan, update the card, cancel and undo inside CustomerReady,
with Stripe Checkout Sessions in `ui_mode=elements` and Stripe's Payment
Element. The nine Server Actions in `src/app/control/account/billing/actions.ts`
match `src/app/_lib/billing/embedded/contract.ts`; the logic is in
`embedded/service.ts` and the Stripe calls in
`src/lib/providers/billing/stripe-embedded.ts`.

## The gate (default off)

`embeddedGate(slug)` in `embedded/gate.ts`, re-checked by every action with the
session's slug: flag exactly `true`; the deployment shown not
to be production (a Vercel preview with `VERCEL=1`, or `NODE_ENV` development or
test; any letter case of production, a production build off Vercel, or an unknown
value refuses); slug in a code
constant (`brendan-test-roofing`); `sk_test_` secret key; `pk_test_` publishable
key; database not production (`testEnvProductionHazards` and
`supabaseUrlIsProduction`, fail closed). The adapter also reads
`GET /v1/account` and refuses unless it is the sandbox account. Consequence: a
hosted Supabase counts as production, so this runs only against a scratch or
local database until the rule is revisited.

With the gate off nothing changes: the hosted checkout body, the portal and
`chooseTierAction` are the same (the pre-checks moved into `checkoutPreflight`,
shared by both paths, and the existing tests pin the request bodies).

## No stored checkout context

An embedded session stores no checkout context, and neither does a hosted one:
ADR-0031 keeps a Stripe session's context in Stripe and reads it back. A copy on
disk could drift and cannot be written on Vercel. The webhook takes slug and tier
from the signed event.

## Ownership

The session's slug gives the record; the record gives the checkout session id.
Nothing from the browser names a price, customer, subscription or session. Each
call re-reads the session and refuses unless it is a test session whose
`client_reference_id` is the slug. `finishCardUpdate` takes only a SetupIntent
id and refuses unless it succeeded, is this customer's, and carries our
purpose, slug and subscription in its metadata.

## Webhooks stay the source of truth

No action writes plan state. One addition: a session opened here carries
`metadata[terms_embedded]=accepted`, which the webhook maps to the same
`termsOfService: "accepted"` as Stripe's own box.

## Cancel and undo

A stamp `metadata[cr_cancel]=owner` is written first, only when no cancel is
scheduled, then the existing period-end cancel runs. Stamp and undo carry no
derived idempotency key: Stripe would repeat an old answer on a second one.
Undo clears only a period-end cancel that carries the stamp, never an ended
subscription. A cancel made in the Dashboard or on the hosted path cannot be
undone here, by design.

## Payments and ADR-0025

3D Secure, a declined card, past due and a plan change waiting on the bank are
all confirmed in the owner's browser with the client secret of Stripe's own
SetupIntent, invoice confirmation secret or PaymentIntent. The server never
calls `/pay` or `/finalize` and never sets `auto_advance=true`.

## Terms and consent

Hosted Checkout records `consent.terms_of_service` itself. Elements does not,
so CustomerReady shows its own Terms box and `startPayment` refuses without it.

## Retries

Derived idempotency keys (`embedded:` scope, so never equal to a hosted key); an
open elements session of the same tier is reused; a hosted open session is
reported as `checkout_open`, never reused. An open elements session for another
plan is expired before the new one opens. After a create the list is read again;
if another checkout opened meanwhile, ours is expired and no form is given.
With the gate open `chooseTierAction` and `updateCardAction` go to our pages, so
the hosted checkout and portal are not reached.

## No mail

Nothing here sends mail or text. The webhook route sends only a live receipt
(`!event.test`), and an ops alert for a paid duplicate checkout, which goes to
the ops inbox. `embedded/no-side-effects.test.ts` pins this.

## Unverified

Nothing has been run against Stripe. See the hand-off for the credentials needed.
