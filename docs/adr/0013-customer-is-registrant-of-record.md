# ADR-0013: The customer is the registrant of record for their domain

- Status: **accepted.** Decided by Brendan, in writing, 2026-09-23, closing open question 2 in
  `.claude/hive/STATE.md`. Proposed 2026-09-22.
- Decision source, verbatim: "for the registrant; I would like to streamline them buying or
  bringing over their domain (I would like to seek one that offers a kickback)."
- Date: proposed 2026-09-22, accepted 2026-09-23
- Related: ADR-0001, ADR-0005, INV-1, INV-26, `docs/research/registrar-options.md` (in progress),
  `docs/research/buyer-side-competition.md` section 4.1,
  `docs/research/competitive-landscape.md` section 0.2

## Context

Hibu's own General Terms say "The Domain Name we provide you for your website will be registered to
us," and on cancellation the customer receives a licence to their own written copy rather than an
assignment. [published, https://hibu.com/legal/general-terms] Sprint-g research ranked this as the
single strongest competitive fact we hold, because it is documented in a competitor's contract
rather than inferred from complaints, and because the counter-claim is checkable by the buyer in two
minutes rather than taken on trust.

That makes the registrant question positioning, not administration. If we hold registrations for
convenience we are Hibu with better copy and the wedge is gone. The question was open because nobody
had written down what customer-as-registrant costs us operationally, which is what decisions 1
through 8 below do.

Brendan's answer confirms the recommendation and adds two constraints that were not in it: the buy
and the bring-over paths are both product surfaces, not instructions, and the registrar we pick
should pay us a share. Those are decisions 9 and 10. The vendor is not chosen here; the
integrations-engineer is researching concrete options in `docs/research/registrar-options.md` in
parallel and this ADR sets the criteria it must satisfy.

## Decision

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
compulsion, for example a court order or a UDRP proceeding. It is the clause that makes the
ownership claim true rather than advertised, and the compliance officer registered it as INV-26 on
2026-09-22, so it is now enforced there and not only here.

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

**9. Both paths are product surfaces, and neither ends with "go do this somewhere else."** Buying
is search, price, and purchase inside checkout, registrant fields prefilled from the account, done
before the customer leaves the page. Bringing over is a DNS delegation the product walks them
through: we name their registrar, show the exact records, then poll and tell them ourselves when it
resolves, with retries and reminders on our clock. No operator is in either loop and no email from
a human is part of either happy path. A flow that hands the customer a task and waits fails this
clause even if it works.

**10. Registrar selection includes a revenue share to The North, and the share never shapes the
flow.** Seeking a wholesale margin or commission is Brendan's explicit direction and is accepted.
The criteria a candidate must meet, all of them, not most:

- **Customer as registrant in the reseller model.** The registrant contact is the customer while
  the management account is ours. A reseller program that names the reseller as registrant, or that
  treats the registrant field as cosmetic, is disqualified on the spot. This is the criterion the
  revenue share is most likely to tempt us past.
- **API for search, purchase, transfer-in, DNS zone management, registrar lock and auth code
  retrieval.** Export stays self-serve under INV-26 only if the unlock is an API call. A partner
  whose transfer-out requires a support ticket cannot be used at any margin.
- **Wholesale or commission pricing at or below ordinary retail.** The customer's price is what
  they would pay going direct or better. A kickback funded by charging our own customer more is a
  markup wearing a partnership's clothes, and it is refused here.
- **No dark patterns imposed on our customer.** No upsell interstitials in a flow we embed, no
  privacy proxy sold as an add-on (decision 8 makes it default), no first-year teaser with a
  punitive renewal, no transfer-out fee, no retention interstitial.
- **Terms we can exit.** No volume commitment, no exclusivity, no clause conditioning the share on
  where the registration sits. Portfolio portability is what keeps decision 10 reversible.

Disclosure duties for the share are the compliance officer's ruling, running in parallel this
sprint. This ADR does not write that rule and must not be read as having settled it.

**What this forbids, named so it cannot be slid back in:** registrant set to The North for any
reason; holding an auth code as leverage; a transfer fee; release after the final invoice clears; an
export path that requires a human to answer; and, new with decision 10, any difference in price,
feature, support or prominence between the buy path and the bring-over path.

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
- **The kickback is a rebate on cost of goods, not a revenue line, and that is the point.** At a
  realistic one to three dollars per domain-year, with perhaps a third of tenants buying through us,
  it is about $30 to $100 a year at 100 tenants and $300 to $1,000 at 1000. It does not move the
  business and it must never be allowed to argue for anything. Any proposal that trades a point of
  decision 1, 5 or 10 for a better rate is refused by the size of that number alone. The analyst
  nets it against the roughly $370 and $3,700 domain cost lines above and carries it nowhere else.
- **The bring-over path earns us nothing, and we still prefer it.** Decision 4 keeps a customer's
  existing domain off our registrar account, which means no registration, no renewal cost, and no
  commission. Said plainly: the path that is best for the customer is the path that pays us least,
  and the ranking does not change. The structural defense is decision 10's last bullet, since a flow
  that is equally easy either way cannot be quietly tilted, and INV-26 is what makes the tilt
  visible if it is ever attempted.
- **Where operator minutes actually leak is the bring-over path, not the buy path.** Buying is an
  API call inside checkout and stays at zero minutes. Delegation involves a registrar we do not
  control and a customer who may not have their login, and the naive version of it is a support
  thread per tenant. Decision 9 is what holds the number at zero: the product verifies resolution
  itself and reminds on its own schedule. Budget: zero minutes on the happy path, and an operator
  touch only after the product has failed to get a resolving record for a stated number of days.
  If the first ten bring-overs cost more than that, the flow is the defect, not the customer.
- **Reversibility: per-domain yes, as positioning no.** Nothing stops a future operator registering
  new domains differently, and any individual domain can be moved. But once "the domain is in your
  name, check the registrar today" is published, reversing it for new customers while old customers
  hold the old promise is a trust break and plausibly a deceptive-practice exposure. Treat the public
  claim as a one-way door and the mechanism as reversible.
- **Reversibility of the partner: cheap, and deliberately kept that way.** The registrar is a
  provider adapter under ADR-0005 and nothing else; switching it moves new registrations only, since
  existing domains are the customers' and go nowhere. The one-way doors in this ADR are the public
  ownership claim and decision 2's set-it-at-registration rule. The vendor is not one of them, which
  is why decision 10 refuses exclusivity and volume commitments.
- **The coupling that was the point of this ADR now runs the other way.** While the question was
  open, INV-26 kept the word "domain" out of every ownership sentence. With the answer recorded, the
  claim is permitted because the mechanism exists, and it stays permitted exactly as long as
  decisions 1, 2 and 5 hold. Growth cannot keep the claim and lose the mechanism, and nobody may
  weaken the mechanism without withdrawing the claim in the same commit.
