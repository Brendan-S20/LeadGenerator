# ADR-0013: The customer is the registrant of record for their domain

- Status: **PENDING BRENDAN.** This is his call, open question 2 in `.claude/hive/STATE.md`. The
  recommendation below is recorded so the decision is one word. Nothing in it is implemented, and
  no domain is registered by anyone until he answers.
- Date: 2026-09-22
- Related: ADR-0001, ADR-0005, INV-1, `docs/research/buyer-side-competition.md` section 4.1,
  `docs/research/competitive-landscape.md` section 0.2

## Context

Hibu's own General Terms say "The Domain Name we provide you for your website will be registered to
us," and on cancellation the customer receives a licence to their own written copy rather than an
assignment. [published, https://hibu.com/legal/general-terms] Sprint-g research ranked this as the
single strongest competitive fact we hold, because it is documented in a competitor's contract
rather than inferred from complaints, and because the counter-claim is checkable by the buyer in two
minutes rather than taken on trust.

That makes the registrant question positioning, not administration. If we hold registrations for
convenience we are Hibu with better copy and the wedge is gone. The question is open because nobody
has written down what customer-as-registrant costs us operationally, which is what this ADR does.

## Decision (recommended)

**1. The customer is the registrant of record. Always. No exceptions, no convenience option.** The
registrant contact on every domain we buy for a customer is the customer's legal or trading name and
the customer's email. The North is registrant only for The North's own product domains.

**2. Registrant is set at registration, never changed later.** "We hold it and transfer on request"
is worse than it sounds: a later change of registrant is a change-of-registrant event under ICANN's
Transfer Policy and can attach a sixty day transfer lock, so the convenience option builds in the
exact delay the customer would want removed. Registering correctly on day one means no
change-of-registrant event ever occurs in the domain's life with us.

**3. We manage DNS; we do not own the name.** While the subscription is active, nameservers are
delegated to our DNS provider and the zone is managed by API through `src/lib/providers/` (Porkbun
per `docs/02-architecture.md` section 5). Zone control is not ownership, and the distinction is
stated here because it is the one a future agent is most likely to blur.

**4. A domain the customer already owns is never transferred in.** We ask for a DNS record, not for
the name. Most customers with an existing site already hold a domain, so this keeps the majority of
tenants off our registrar account and off our cost line entirely.

**5. Transfer-out is never gated on payment status.** Not on an unpaid invoice, not on a chargeback,
not on the reason for leaving, not on a call with anyone. The account area exposes unlock plus auth
code, self-serve, with no retention interstitial in front of it. The only permitted gate is legal
compulsion, for example a court order or a UDRP proceeding. This clause should be registered as an
invariant by the compliance officer at the next free INV number; it is the clause that makes the
ownership claim true rather than advertised.

**6. Export is the customer acting, so it does not touch `action_log`.** A self-serve unlock is
recorded in the ordinary audit log. Do not add a "domain export" consent class or weaken INV-1 to
make the export flow fit: `action_log` records what we do on a customer's behalf, and this is not
that.

**7. Unresponsive customer, defined in three states.** Before a domain is chosen: we register
nothing and the tenant runs on the subdomain indefinitely, so silence costs nothing. After
registration, subscription active: the domain is theirs, we keep renewing, and no purge job ever
touches a tenant with a registered domain. After cancellation with no reply: send registrar control
to the email on file, notify at 30, 14 and 7 days before expiry, and renew one year at our cost only
if expiry falls within 30 days of the cancellation date. That narrow window costs roughly one
renewal per twelve churned domain-holding tenants and removes the only genuinely bad outcome, which
is a former customer's trucks pointing at an expired domain we could have saved for eleven dollars.

**8. WHOIS privacy on by default.** A trades owner's home address in RDAP is a real harm. Privacy
proxy does not change who the registrant is, and the registrar's own verification email arriving in
the customer's inbox is the proof artifact we point at.

**What this forbids, named so it cannot be slid back in:** registrant set to The North for any
reason; holding an auth code as leverage; a transfer fee; release after the final invoice clears; an
export path that requires a human to answer.

## Consequences

- **Operator minutes per tenant per month: zero.** Registration is an API call inside checkout,
  export is self-serve. The rejected alternative, having the customer register in their own registrar
  account, costs ten to thirty minutes of hand-holding once per tenant plus a permanent password-reset
  support tail, and buys nothing the registrant contact does not already buy.
- **Cost, and it is the largest per-tenant line we have.** A .com is about $11 per year, roughly
  $0.92 per tenant per month, for tenants who need one. At 100 tenants with perhaps a third needing a
  domain, about $370 per year; at 1000, about $3,700 per year. This is cost of goods, not
  infrastructure, and it does not belong under the sub-dollar infrastructure ceiling in `CLAUDE.md`.
  The analyst should carry it into unit economics as its own line, and the renewal should be inside
  the tier price rather than a pass-through, because a separate domain charge reintroduces the
  invoice surprise we are selling against.
- **Risk accepted: ICANN registrant email verification.** The registrant email must be verified or
  the domain suspends within fifteen days. Because accounts are magic-link (sprint-e contract), the
  email is already proven to receive and be clicked before any domain is bought, so this is mitigated
  by ordering, not by monitoring. Registration must therefore never happen before the account exists.
- **Reversibility: per-domain yes, as positioning no.** Nothing stops a future operator registering
  new domains differently, and any individual domain can be moved. But once "the domain is in your
  name, check the registrar today" is published, reversing it for new customers while old customers
  hold the old promise is a trust break and plausibly a deceptive-practice exposure. Treat the public
  claim as a one-way door and the mechanism as reversible.
- **If Brendan answers "The North" instead:** the ownership wedge is withdrawn from all copy in the
  same commit. Growth cannot keep the claim and lose the mechanism. That coupling is the real content
  of this ADR.
