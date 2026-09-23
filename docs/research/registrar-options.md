# Registrar and reseller options: customer as registrant, with a revenue share if one exists

Research date 2026-09-23. Owner: integrations-engineer. Sprint 2026-09-23-i, task #29.
Governing decision: `docs/adr/0013-customer-is-registrant-of-record.md`, **accepted** 2026-09-23 with
decisions 9 (both paths are product surfaces) and 10 (registrar selection includes a revenue share,
under five criteria, all of them). Also binding: INV-26, the ownership claim is true at the registrar
or it is not made, and INV-27, transfer-out is unconditional. Provider pattern: ADR-0005.

Brendan's direction, in writing 2026-09-23: streamline the customer buying or bringing over a domain,
the customer is registrant of record always, and pick a registrar that pays us a kickback.

**This document scores candidates against ADR-0013 decision 10's five criteria and adds none of its
own.** Section 6.0 is that scorecard and it is the operative part. Section 1 sizes the share, and
arrives independently at the same order of magnitude the ADR records, which is the point: the number
is small enough that it must never argue for anything.

---

## 0. Method and labels

Every claim carries one label.

- **[published]** The party states it in its own material: a terms page, a pricing page, an API
  specification, a support article it maintains. Verifiable by following the link.
- **[reported]** A second party states it: a review site, a forum, a trade publication. Not
  independently confirmable.
- **[inferred]** My arithmetic or reasoning over the above. Not a fact. Marked so it can be reversed.

Two disciplines applied.

**Wholesale prices are mostly behind a login.** Tucows (OpenSRS and eNom) publishes the tier
*thresholds* but not the per-TLD reseller price. I did not invent a number to fill the cell. Where
the price is unpublished the cell says so and the figure moves to section 8, the list of questions
to ask before signing anything.

**Registrant-of-record models are frequently undocumented.** Only two candidates state in their own
contract who the registrant is. For the rest, section 8 carries the question. Guessing here is the
one failure that would quietly invalidate ADR-0013 after we had already published the claim.

**Verified against primary API specifications, not marketing pages.** The Porkbun findings in
section 2.2 come from its OpenAPI document; the OpenSRS findings in 2.1 come from its command
reference. Both are cited.

---

## 1. What the revenue share is actually worth

State this first so the rest is read in proportion.

**The cost floor is fixed and public.** The .com registry wholesale fee is $10.26 per year, rising
to $10.97 on 2026-11-01, a 7 percent step that Verisign may repeat in each of the next three years.
[published, https://domainnamewire.com/2026/04/23/breaking-verisign-raising-wholesale-com-prices/]
Add the $0.18 ICANN transaction fee and every registrar's cost of goods is $10.44 today and $11.15
from November. [reported, https://startupowl.com/reviews/cloudflare-registrar]

**Therefore the whole available margin on a .com is single dollars.** At a $15 retail price the gross
spread over registry cost is $4.56 today and $3.85 from November, and the reseller's own wholesale
markup and WHOIS privacy fee come out of that before we see any of it. [inferred]

**Against the subscription, that is noise.** Foundation is $149 per month, $1,788 per year per tenant
(`src/lib/providers/billing/tiers.ts`). A $3 domain margin is 0.17 percent of one tenant's annual
revenue. ADR-0013's own consequences section models 100 tenants with roughly a third holding a
domain: 33 domains at $3 is **$99 per year**, which is two-thirds of one tenant-month of Foundation.
At 1000 tenants it is about $1,000 per year. [inferred]

**And the brief contains a tension worth naming.** ADR-0013 says the renewal belongs inside the tier
price rather than as a pass-through, "because a separate domain charge reintroduces the invoice
surprise we are selling against." If the domain is bundled, we are the payer, not a reseller
charging the customer a marked-up price, and there is no margin to earn: the registrar's wholesale
price is a **cost line**, and the only lever is paying less. A revenue share and a bundled domain are
close to mutually exclusive.

So the honest reading of "pick a registrar that pays us a kickback" is:

1. If the domain stays bundled, the thing to optimise is **lowest total cost per domain-year**, and
   the "kickback" is the difference between a $10.44 at-cost registration and a $12-ish reseller
   wholesale, which runs the wrong way. The best outcome is a registrar with wholesale at or near
   registry cost and no privacy fee.
2. If Brendan wants a visible margin line, it exists only by charging the customer for the domain
   separately at a retail price above wholesale, which is the invoice-surprise pattern ADR-0013
   rejects, for roughly $3 per tenant per year.

**This agrees with the ADR rather than reopening it.** ADR-0013's consequences already record the
share as "$30 to $100 a year at 100 tenants and $300 to $1,000 at 1000," a rebate on cost of goods
that "must never be allowed to argue for anything." My arithmetic lands in the same place from a
different direction, which is reassuring. Decision 10's own framing, "the share never shapes the
flow," is the rule this document follows: the share is a tie-breaker, never a driver, and nothing in
section 6 is bought at the expense of a decision 10 criterion.

The one thing I am adding, for Brendan rather than for the ADR, is the bundling tension above. It is
not a criterion and it does not change the recommendation. It changes what "kickback" is the right
word for, and it is section 8's last question.

---

## 2. Reseller platforms

The model: we hold a wholesale account, the customer buys inside our checkout, we never send them
off-site, and the registrar is the ICANN-accredited party behind us.

### 2.1 Tucows / OpenSRS

**Registrant of record: the customer, stated in Tucows' own contract. [published]** This is the only
candidate that answers the hard gate in writing rather than in a support article.

> "The person named as Registrant on record with Tucows shall be the 'Registered Name Holder.'"

and the registration agreement itself is between Tucows and the end user, offered through the
reseller:

> "THIS REGISTRATION AGREEMENT ... is between Tucows Domains Inc. ('Tucows') and you ... as offered
> through [reseller]"

[published, https://opensrs.com/contract/, Appendix B]

The same contract confirms that on a transfer away the registration leaves with "the Registrant's
Contact Data and not the Privacy Registrant data elements," and that the reseller has no retained
ownership. [published, same source] That is ADR-0013 decision 5 supported by the upstream contract,
not just by our own policy.

**Registrant is settable at registration, not patched afterwards. [published]** `sw_register (domain)`
takes a `contact_set` containing the `owner` array, plus `f_whois_privacy` and `reg_username`, in the
same call that creates the domain. There is never a moment when The North is the registrant.
[published, https://domains.opensrs.guide/docs/sw_register-domain-or-trust_service-.md] This is a
clean fit with ADR-0013 decision 2 and no other candidate matches it.

**API coverage, verified command by command. [published]**

| Need | Command | Source |
|---|---|---|
| Availability | `lookup (domain)`, `name_suggest` | https://domains.opensrs.guide/llms.txt |
| Price quote | `get_price` | same |
| Register and transfer-in | `sw_register (domain)` (`reg_type = new` or `transfer`) | same |
| Registrant contacts | `modify (domain)`, `data = contact_info` | https://domains.opensrs.guide/docs/modify-domain.md |
| Registrar lock, unlock | `modify (domain)`, `data = status`, `lock_state` 0 or 1 | same |
| **Auth code out** | `get (domain)`, `type = domain_auth_info` | https://domains.opensrs.guide/docs/get-domain.md |
| WHOIS privacy toggle | `modify (domain)`, `data = whois_privacy_state` | https://domains.opensrs.guide/docs/modify-domain.md |
| ICANN registrant verification | `get_registrant_verification_status` plus a `registrant_verification_status_change` webhook | https://domains.opensrs.guide/llms.txt |
| DNS zones | `create_dns_zone`, `set_dns_zone` | same |

The `domain_auth_info` row is the decisive one. **OpenSRS is the only candidate examined where the
entire ADR-0013 decision 5 export flow, unlock plus auth code, is available over the API**, which means
the self-serve export button in the account area can actually be self-serve with no human and no
email round trip.

The registrant-verification webhook matters too: ADR-0013 accepts the ICANN fifteen-day suspension
risk and mitigates it by ordering. A webhook turns that from an accepted risk into a monitored one at
no extra cost.

**Sandbox. [published]** Horizon, at `https://horizon.opensrs.net:55443`, no IP allowlisting required,
$5,000 of test credit per account, connected to registry test environments.
[published, https://support.opensrs.com/support/solutions/articles/201000063061-horizon-test-system-accounts]
One real limit: **transfers cannot be tested in Horizon**, and email is not sent there, so the
transfer-in path and the verification-email path both need a live rehearsal on a throwaway domain
before they carry a customer. [published, same source]

**Commitments and deposits. [published]** No monthly fee and no minimum purchase.
[published, https://opensrs.com/domains/pricing] Pricing is four tiers assessed annually on the prior
year: Essential (no minimum), Advanced ($2,000 annual spend and 100 new registrations or transfers),
Premium ($50,000 and 500), Enterprise ($100,000 and 1,000). Both the spend and the volume threshold
must be met.
[published, https://support.opensrs.com/support/solutions/articles/201000063182-opensrs-reseller-pricing-structure]
We start and stay at Essential for a long time: 100 new registrations a year is roughly 300 tenants
at ADR-0013's one-third-need-a-domain assumption. [inferred]

**Wholesale .com price: not published.** The tier table is public; the per-TLD price is behind the
reseller control panel. The only anchor I found is eNom's 2018 baseline of $13.50 for .com
[reported, https://domainnamewire.com/2018/05/01/tucows-changes-domain-name-price-structure/], which
is eight years stale and was set when registry cost was far lower. Do not plan against it. Question
for onboarding, section 8.

**WHOIS privacy is not free. [published]** Contact Privacy is listed at "$3.00 per year/domain."
[published, https://opensrs.com/domains/pricing] ADR-0013 decision 8 makes privacy mandatory by
default, so $3 is a cost line, not an option. **If the Essential-tier .com wholesale is near $12, the
privacy fee consumes the entire spread against a $15 retail.** [inferred] This is the single most
important number to get before signing.

**Onboarding friction. [reported]** Self-serve signup at opensrs.com/join, activated automatically
for all gTLDs and ccTLDs on approval; ACH payment setup takes up to five business days.
[reported, https://support.opensrs.com/support/solutions/articles/201000063205] Production API
requires IP allowlisting, which on Vercel means either a static egress arrangement or routing
registrar calls through a fixed-IP worker. That is a real architecture note, not a footnote.
[inferred from https://domains.opensrs.guide/docs/quickstart]

**Protocol note.** The API is XML over a custom envelope (XCP) with MD5 request signing, not JSON
over REST. [published, https://domains.opensrs.guide/docs/quickstart] That is perhaps a day of
adapter work more than a REST candidate, and it is exactly the kind of vendor detail ADR-0005 says
must not leak past `src/lib/providers/`.

### 2.2 Porkbun

Named in `docs/02-architecture.md` section 5 as the starting point. That choice predates ADR-0013 and
needs revisiting on the registrant question specifically.

**API coverage is excellent and verified from the specification. [published]** From the OpenAPI
document at https://porkbun.com/api/json/v3/spec, the domain surface includes
`/domain/checkDomain`, `/domain/create/{domain}`, `/domain/renew/{domain}`, `/domain/updateNs`,
`/domain/getContacts`, `/domain/updateContacts`, `/domain/prepareTransfer`, `/domain/startTransfer`,
`/domain/getTransfer`, `/domain/listTransfers`, full `/dns/*` CRUD with history, diff and restore,
`/pricing/get`, real webhooks (`/webhook/*`), a sandbox with `/sandbox/reset` and `/sandbox/topup`,
and a `dryRun` flag on the mutating calls. It is the most pleasant API in this document by a
distance.

**But it fails ADR-0013 decision 2 as written. [published]** `CreateDomainRequest` accepts exactly four
required fields, `apikey`, `secretapikey`, `cost`, `agreeToTerms`, plus optional `whoisPrivacy` and
`dryRun`. **There is no contact parameter on registration.** [published, https://porkbun.com/api/json/v3/spec]
A domain registered through the API is therefore created against the account's default contact, which
is The North, and the customer becomes registrant only on a following `/domain/updateContacts` call.
ADR-0013 decision 2 says registrant is "set at registration, never changed later," and this is a change
later, by construction.

The severity is lower than it first looks, and Porkbun documents why:

> "a **registrant** change (name/organization/email) triggers the same material-change record and
> new-owner notice/verification email (no 60-day transfer lock is imposed)"

[published, https://porkbun.com/api/json/v3/spec, `/domain/updateContacts/{domain}`]

So the specific harm ADR-0013 decision 2 was written to avoid, the sixty day transfer lock, does not
occur. What remains is a seconds-long window in which The North is the registrant of record, a
permanent material-change record on the domain's history, and a claim ("the domain was in your name
from the first minute") that would be very slightly untrue. Given that the ownership wedge is our
strongest competitive fact and its whole value is that a buyer can check it, I am not willing to
recommend a mechanism that puts an asterisk on it when an unasterisked one exists.

**No reseller program, no affiliate program, so no kickback of any kind. [published]** The affiliate
page reads, in full: "The affiliate program has been discontinued."
[published, https://porkbun.com/affiliate] No volume or bulk discount is published.
[published, https://porkbun.com/products/domains]

**Pricing and privacy. [published]** .com is $11.08 per year, registration and renewal the same, and
WHOIS privacy is free: "Most registrars charge for this service; we believe your privacy shouldn't
come at a price." [published, https://porkbun.com/products/domains] Privacy is on by default on API
registrations. [published, spec] **$11.08 with free privacy beats a plausible OpenSRS Essential
position of $12 plus $3.** [inferred]

**Operational notes. [published, spec]** API purchases draw on prepaid account credit, not a card on
file, so the adapter needs a balance check and an auto-top-up threshold or registrations fail with
`INSUFFICIENT_FUNDS`. Single orders are capped at $100 and premium domains cannot be registered by
API. Rate limits default to 1 attempt per second and 1,000 successful registrations per day per
account.

**No transfer-out auth code endpoint and no registrar lock endpoint, and this is disqualifying.
[published, spec]** The only auth-code endpoint is `/domain/updateTransferAuthCode/{domain}`, which
sets the code for an *inbound* transfer. Nothing retrieves the outbound code and nothing toggles the
registrar lock.

ADR-0013 decision 10 requires "API for search, purchase, transfer-in, DNS zone management, registrar
lock and auth code retrieval" and says, in terms, "A partner whose transfer-out requires a support
ticket cannot be used at any margin." Porkbun misses two of the six named operations. Combined with
INV-27, which makes transfer-out unconditional, and INV-26, which forbids making the ownership claim
unless the mechanism is real, **Porkbun as the registrar of record for domains we sell fails the ADR
as accepted, not merely as a preference.** That is a correction to `docs/02-architecture.md`
section 5, which names Porkbun as the starting point and predates both the ADR and the invariants.

### 2.3 Namecheap (API, not a formal reseller program)

**There is no reseller program. [published]** "Namecheap does not have a formal domain reseller
program," though the API can be used to the same effect.
[published, https://www.namecheap.com/support/knowledgebase/article.aspx/754/63/do-you-have-a-domain-reseller-program/]

**Access is nearly free. [published]** API access needs one of: 20 domains under the account, $50 on
the balance, or $50 spent in the last two years. There is no additional reseller fee.
[published, https://www.namecheap.com/support/knowledgebase/article.aspx/9739/63/api-faq/]

**There is effectively no wholesale margin. [published]** "The prices are the same using API,"
with monthly coupons; special pricing is discretionary above 50 domains in the account.
[published, same source] So the API user pays Namecheap retail, which is above Porkbun retail. This
is a margin of zero with a worse cost base. [inferred]

**WHOIS privacy is free for life. [published]** Provided on every registration, renewal, transfer and
reactivation for eligible TLDs, through Withheld for Privacy.
[published, https://www.namecheap.com/support/knowledgebase/article.aspx/775/37/do-you-provide-free-domain-privacy-subscriptions-with-every-newly-registered-domain/]

**API coverage is adequate for buy, weak for export. [published]** `domains.check`, `domains.create`,
`domains.renew`, `domains.setContacts`, `domains.getContacts`, `domains.getInfo`, `domains.getList`,
`domains.getRegistrarLock`, `domains.setRegistrarLock`, `domains.dns.*`, `domains.transfer.create`.
[published, https://www.namecheap.com/support/api/methods/domains/] **There is no
`domains.getEPPCode`.** Namecheap's own instructions send the user to the dashboard, where the code
is "sent to the Registrant email address."
[published, https://www.namecheap.com/support/knowledgebase/article.aspx/258/84/what-should-i-do-to-transfer-a-domain-from-namecheap/]
Under ADR-0013 the registrant email is the customer's, so that email reaches the right person, but it
is not an in-product button and we cannot promise one.

**Registrant of record: not documented for this model.** `domains.create` takes registrant fields, so
the RDAP registrant would be the customer, but Namecheap publishes no statement on who holds the
registration for API-registered domains sitting in a third party's account. **Question for onboarding,
section 8. Do not assume.**

### 2.4 Name.com

**Zero friction to start, wrong pricing model. [published]** "No fees, no application, no sales call."
[published, https://www.name.com/nameapi] The API is free and "you can add your own margins on top of
Name.com's current retail prices."
[published, https://www.name.com/support/articles/205934767-name-com-reseller-program] Margin **on
top of retail**, not off wholesale, is a worse cost base than Cloudflare, Porkbun, or an at-cost
membership, and it means our customer pays a retail price plus our markup. Tiered and bulk pricing
exist but are quoted privately via accountservices@name.com. [published, same source]

**Registrant of record: not publicly documented.** The reseller agreement links to a registration
agreement that was not retrievable and states nothing on the point.
[https://www.name.com/policies/api-reseller-agreement] **Question for onboarding, section 8.**

**Transfer support is real** (API-initiated transfers, batched) and DNS records are settable by API
immediately after registration. [published, https://www.name.com/nameapi] Not enough to overcome the
pricing base.

### 2.5 ResellerClub / Newfold

**Deposit-gated slabs. [published]** Entry is a $25 fully usable deposit on the Base Slab; the best
slab is reached by depositing $2,999. Pricing improves automatically as cumulative "Total Receipts"
cross slab thresholds.
[published, https://resources.resellerclub.com/faqs/account_setup.html and
https://www.resellerclub.com/domain-reseller-program]

The $25 entry is not a barrier. The problem is elsewhere: the slab model is designed so the entry
price is unattractive and improves only with prepayment, which is a working-capital ask for a margin
worth $99 a year at our scale. [inferred]

**Registrant of record: not publicly documented, and Newfold's ownership raises the question rather
than settling it.** Newfold Digital also owns Network Solutions, Web.com and Bluehost, which are
exactly the operators whose domain-ownership practices the ownership wedge attacks
(`docs/research/competitive-landscape.md` section 0.2). Positioning against Hibu's
"registered to us" clause while running our registrations through Newfold infrastructure is a
coherence risk even if the contract is clean. **Question for onboarding, section 8, and a flag for
the compliance officer.** [inferred]

### 2.6 GoDaddy

Two separate things, both disqualified.

**The Reseller Program is a storefront, not an API. [published]** Basic and Pro "Turnkey Reseller"
plans provide "a turnkey Reseller site from which you may offer certain Services for sale."
[published, https://www.godaddy.com/legal/agreements/reseller-agreement] Priced at $53.88 and $89.88
for the first term. [reported, https://www.godaddy.com/reseller-program] A hosted storefront sends
the customer out of our checkout, which fails criterion two outright.

**The Domains API is gated by volume we do not have. [published]** Production availability checks
require 50 or more domains in the account; management and DNS APIs require at least one domain or a
Discount Domain Club Domain Pro plan.
[published, https://www.godaddy.com/help/how-do-i-access-domain-related-apis-42424] We would be
buying a subscription to reach a threshold in order to earn $3 a domain. [inferred]

**Also a positioning problem.** GoDaddy is the incumbent the buyer most often already resents in the
teardown research. Routing our ownership claim through it invites the wrong association. [inferred]

### 2.7 Dynadot

**API is open to all accounts; volume tiers are spend-based. [published]** $500 spent in a year
upgrades to a bulk account, $5,000 to super-bulk, which unlocks "exclusive API access" among other
things. Registrations draw on account balance.
[published, https://www.dynadot.com/domain/reseller-program and https://www.dynadot.com/domain/api]
The $500 threshold is about 45 domains, reachable. [inferred]

**Registrant of record: not publicly documented.** The reseller page describes Dynadot as the
accredited registrar and the reseller as operating under white-label tools, and says nothing about
who is the Registered Name Holder. **Question for onboarding, section 8.**

Kept on the list as a fallback candidate but not recommended, because nothing it offers beats OpenSRS
on the hard gate or Porkbun on cost.

### 2.8 Openprovider (the interesting outlier)

**Inverted economics: a membership fee instead of a per-domain markup. [published]** "One annual fee
gives your team wholesale domain reseller pricing," with plans bundling a set number of transactions
"at cost price," from 100 transactions per year upward.
[published, https://www.openprovider.com/membership-pricing] A starting plan around $49 per year is
reported but the plan table did not render for me.
[reported, https://www.openprovider.com/blog/why-domain-resellers-choose-openprovider-as-domain-registrar]

If "at cost" genuinely means registry cost, this is the cheapest reseller structure here: roughly
$10.44 per .com plus an amortised membership fee, which at 33 domains is about $1.50 each, so about
$11.94 all in, or about $10.64 at 300 domains. [inferred] That is the shape that actually serves a
bundled-domain model.

**Registrant of record: not publicly documented.** Not found on the membership or reseller pages.
**Question for onboarding, section 8.** Two further unknowns: whether the auth code is retrievable
over the API, and whether WHOIS privacy is included. Until all three are answered it cannot be
ranked. Listed here because if the answers are good it is a better *economic* fit than either
recommended candidate, and someone should spend twenty minutes asking.

### 2.9 Vercel Domains Registrar API (adjacent, mentioned so it is not rediscovered later)

We are already on Vercel, and Vercel now sells domains by API: search, price, buy, renew, transfer,
nameservers. [published, https://vercel.com/docs/domains/registrar-api] "The price of available
domains is the same as the registrar's pricing," so there is no margin and no kickback.
[published, https://vercel.com/changelog/new-domains-registrar-api-for-domain-search-pricing-purchase-and-management]
Registrant of record is not documented and the domain plainly sits in a Vercel team account;
a per-customer registrant contact is not offered in the buy call. Fails the hard gate on the
available evidence. Convenient, wrong. [inferred]

### 2.10 Reseller summary

| Candidate | Registrant = customer? | Set at registration? | Auth code by API? | Privacy free? | Commitment | Verdict |
|---|---|---|---|---|---|---|
| **OpenSRS / Tucows** | **Yes [published]** | **Yes [published]** | **Yes [published]** | No, $3/yr [published] | None [published] | **Primary** |
| **Porkbun** | Contact settable, but after registration [published] | **No [published]** | **No [published]** | Yes [published] | None [published] | **Fails decision 10; DNS-only role** |
| Namecheap API | Undocumented, ask | Yes (create takes contacts) | No [published] | Yes [published] | $50 [published] | Reserve |
| Name.com | Undocumented, ask | Likely | Unknown | Unknown | None [published] | Rejected on pricing base |
| ResellerClub | Undocumented, ask | Unknown | Unknown | Unknown | $25 to $2,999 [published] | Rejected, slabs plus Newfold optics |
| GoDaddy | n/a | n/a | n/a | No | 50 domains or DDC [published] | Rejected, storefront and gate |
| Dynadot | Undocumented, ask | Unknown | Unknown | Unknown | $500 for bulk [published] | Reserve |
| Openprovider | Undocumented, ask | Unknown | Unknown | Unknown | Membership fee [published] | **Ask before deciding** |
| Vercel | Appears to be Vercel | No | No | Unknown | None | Rejected on the hard gate |

---

## 3. Affiliate programs

The model: the customer leaves our checkout, buys on the registrar's own site through our link, we
collect a bounty.

**Namecheap.** 20 percent commission on domain registrations and transfers is the most commonly
cited figure, with some sources claiming 25 to 38 percent and a 120-day cookie; $100 minimum payout,
paid on the 20th monthly. [reported, https://uppromote.com/affiliate-program-directory/namecheap/ and
https://affylist.com/products/namecheap] The official affiliates page returned HTTP 403 to automated
fetch, so **no figure here is [published]** and the spread between sources is wide enough to matter.
On a roughly $16 .com that is about $3.20. [inferred]

**Porkbun.** No program. "The affiliate program has been discontinued."
[published, https://porkbun.com/affiliate] The registrar with the best price and the best API pays
nothing, which is the cleanest illustration in this document that price and kickback trade against
each other.

**GoDaddy.** Run through CJ Affiliate, 10 percent of cart value on most products, up to 15 percent on
selected items, 45-day cookie; domain registrations reported at $5 to $10 per conversion.
[reported, https://hostadvice.com/blog/monetization/affiliate-marketing/godaddy-affiliate-program-review/
and https://commissiondex.com/program/godaddy/] The $5 to $10 figure is inconsistent with 10 percent
of a $12 to $22 .com and probably reflects bundled carts. Treat $1.20 to $3.30 as the realistic
per-domain number. [inferred]

**The UX cost, which is the real objection.**

The affiliate model requires the customer to leave a paid checkout, create an account at a registrar
they have never heard of, complete a purchase, and come back with a domain name we then have to
verify they actually bought. Against Brendan's own word, "streamline," this is the opposite.
Concretely, it costs us:

- **A conversion step.** The claim-to-publish funnel is the product's whole acquisition thesis
  (ADR-0002, preview first, pay to publish). Inserting a third-party signup mid-funnel is the highest
  drop-off edit available. [inferred]
- **The ICANN verification ordering guarantee.** ADR-0013 mitigates the fifteen-day suspension risk
  by ordering: the account exists, the magic link has been clicked, then the domain is bought. If the
  customer buys elsewhere, we neither control nor observe that sequence. [inferred]
- **Control of the registrant contact.** We would be asserting "the domain is in your name" about a
  transaction we did not perform and cannot inspect. [inferred]
- **A disclosure obligation.** A paid affiliate link inside a product flow is a material connection
  under the FTC endorsement guides and needs clear and conspicuous disclosure. That ruling belongs to
  the compliance officer, who owns exactly this item in this sprint per `.claude/hive/STATE.md`.
  Flagged, not decided here.

**Conclusion: affiliate is rejected for the buy path.** It earns at most a dollar or two more than a
reseller margin and it breaks criterion two, which outranks margin. If Brendan wants an affiliate
link anywhere, the defensible place is a help-centre article for customers who explicitly want to
hold the domain in their own registrar account, not the checkout. [inferred]

---

## 4. The at-cost baseline: Cloudflare Registrar

The honest comparison point, and the one ADR-0013 and `docs/02-architecture.md` already name.

**At cost, no margin, by design. [published/reported]** Cloudflare passes the registry price through:
$10.44 for a .com today, $11.15 from 2026-11-01.
[reported, https://startupowl.com/reviews/cloudflare-registrar, arithmetic consistent with the
published Verisign figures] There is no reseller program and no margin to share.

**It fails the hard gate, for two separate reasons.**

First, the contract. Cloudflare's Domain Registration Agreement contemplates exactly our situation
and resolves it against us:

> "you remain the holder of record for any such Domain Name and that as between you and Cloudflare,
> you are liable for all actions and inactions of the third-party licensee"

and

> "Cloudflare will hold you, as the holder of record, liable for any harm resulting from the use of a
> Domain Name licensed to a third-party licensee."

[published, https://www.cloudflare.com/domain-registration-agreement/]

If we register in our Cloudflare account and the customer uses the domain, Cloudflare's own framing
is licensor and licensee, with The North as holder of record. **That is structurally the Hibu clause
we are attacking.** It is not merely inconvenient, it is the exact fact pattern
`docs/research/competitive-landscape.md` section 0.2 cites against a competitor.

Second, the mechanics. Cloudflare has no reseller API and domains belong to the account holder;
WHOIS contact details are set once per account and apply to every domain in it.
[reported, community and vendor-comparison sources surfaced at
https://developers.cloudflare.com/registrar/faq/ and surrounding discussion; Cloudflare publishes no
per-domain registrant contact management documentation] A per-tenant registrant is therefore not
expressible. Combined with the already-recorded limitation that the registrar API cannot renew or
transfer (`docs/research/sources.md`,
https://developers.cloudflare.com/registrar/registrar-api/), Cloudflare Registrar is out for the buy
path.

**What the kickback is worth against this baseline, stated plainly.** Cloudflare costs $10.44 and
pays nothing. A reseller costs perhaps $11 to $13 wholesale plus up to $3 for privacy, and pays
"margin" only if we charge the customer more than we paid. **The kickback is worth single dollars per
domain per year: realistically $2 to $4, and about $99 per year at 100 tenants.** It is not a reason
to choose or reject anything on its own. [inferred, arithmetic from section 1]

**Cloudflare keeps a job in this stack**, just not this one. See section 5.

---

## 5. The bring-over path: DNS delegation, never transfer-in

ADR-0013 decision 4: a domain the customer already owns is never transferred in. We ask for a DNS
record, not for the name. Decision 3: zone control is not ownership. Decision 9, added on acceptance:
bringing over is a product surface, so "we name their registrar, show the exact records, then poll
and tell them ourselves when it resolves, with retries and reminders on our clock," and a flow that
hands the customer a task and waits fails the clause even if it works.

Decision 9 is the reason this section names a DNS provider at all. Polling for resolution needs no
provider (it is a DNS query from our own worker), but rung 2 below does, and the ADR's operator
budget of zero minutes on the happy path depends on which rung is the default.

**Say the commercial fact first: this path earns no kickback anywhere, from anyone.** No registrar
pays for a domain it did not sell, and no affiliate bounty attaches to a name already registered.
ADR-0013 expects this to be the **majority** of tenants ("most customers with an existing site already
hold a domain"). So the revenue-share question applies to a minority of a minority: the customers who
need a new domain, within the customers who convert. [inferred]

That is an argument for keeping the bring-over path excellent and spending very little effort
optimising the kickback.

### 5.1 Two rungs, and the default matters

**Rung 1, default: one record, no delegation, no provider.** The customer adds a CNAME or A record at
whatever DNS host they already use, and Vercel verifies and attaches the custom domain. Vercel
supports unlimited custom domains on Pro with no per-domain fee and allows 100 domain adds per hour
per team (`docs/research/sources.md`). Nothing in `src/lib/providers/domains/` is involved. The
customer's registrar, nameservers, email and existing DNS are untouched.

**Rung 2, opt-in: full nameserver delegation to a zone we manage.** The customer repoints nameservers
at our DNS provider and we run the zone by API.

**Default to rung 1, and say why in the ADR trail.** Taking over nameservers means inheriting the
customer's MX records, SPF, DKIM and DMARC. The first time a trades owner's email stops arriving
because a zone import missed a record, that is our outage, our support call, and our reputation, for
a convenience we did not need. Rung 1 cannot break the customer's email because it does not touch it.
[inferred] Rung 2 should exist only where the customer asks for it or where a root-apex constraint at
their DNS host forces it.

### 5.2 What each candidate can do for rung 2

This is where most of the registrar candidates fall away, and it is not obvious from their marketing.

| Candidate | Can host a zone for a domain registered elsewhere? | Evidence |
|---|---|---|
| **Cloudflare DNS** (not Registrar) | **Yes.** Full-zone delegation for any domain at any registrar, free plan, complete API, no published cap on zones per account; 200 DNS records per zone for zones created on or after 2024-09-01. | [reported, https://community.cloudflare.com/t/limit-to-number-of-dns-zones-in-cloudflare-account/137011 and https://developers.cloudflare.com/dns/] |
| OpenSRS Managed DNS | Unclear. `create_dns_zone` and `set_dns_zone` are documented in the domain command set and appear scoped to domains sponsored by the reseller. **Ask.** | [inferred from https://domains.opensrs.guide/llms.txt] |
| Porkbun DNS | **No.** Every `/dns/*` endpoint is keyed on a domain in the account. The `/cloudflare/*` bridge endpoints connect a Porkbun-held domain to Cloudflare, which is the opposite direction. | [published, https://porkbun.com/api/json/v3/spec] |
| Namecheap, Name.com, Dynadot, ResellerClub | DNS APIs are scoped to domains in the account, same limitation. | [inferred] |

**Therefore the bring-over path needs a DNS provider that is not the registrar.** Cloudflare DNS is
the obvious answer: free, unlimited zones, mature API, and it is already in the stack's vocabulary.
Crucially, the Cloudflare objection in section 4 does not apply here: the holder-of-record clause is
in the *Domain Registration* agreement. Hosting a DNS zone for a domain the customer registered
elsewhere creates no registrant relationship at all, which is precisely ADR-0013 decision 3's
distinction.

**This is the seam ADR-0005 exists for, and it is a second interface, not a second implementation of
the first.** Buying a domain and delegating a zone are different operations with different providers,
different failure modes and different risk. Section 7 keeps them as two interfaces so that no future
agent assumes the registrar and the DNS host are the same vendor.

### 5.3 What the bring-over flow must never do

- Never request an auth code from a customer for a domain they already own. That is a transfer, and
  decision 4 forbids it.
- Never offer "transfer it to us and we will handle it" as a convenience option in the UI. It is the
  exact convenience ADR-0013 names as forbidden, and it would put a sixty-day lock on a domain the
  customer may want to move.
- Never make the bring-over path cheaper, dearer, better or worse than the buy path. Decision 10's
  last forbidden item is "any difference in price, feature, support or prominence between the buy
  path and the bring-over path," and the commission asymmetry in this section is exactly the pressure
  that clause exists to resist.
- Never silently replace a nameserver set. Rung 2 is an explicit, confirmed customer action with the
  existing records shown before and after.

---

## 6. Recommendation

### 6.0 Scorecard against ADR-0013 decision 10

All five criteria, not most. A single "no" disqualifies.

| Criterion (decision 10) | OpenSRS | Porkbun | Namecheap | Name.com | ResellerClub | GoDaddy | Dynadot | Openprovider |
|---|---|---|---|---|---|---|---|---|
| Customer as registrant in the reseller model | **Yes [published]** | Yes, but set after registration | Ask | Ask | Ask | n/a | Ask | Ask |
| API: search, purchase, transfer-in, DNS zone, registrar lock, auth code | **All six [published]** | **No: lock and auth code missing [published]** | No: auth code missing [published] | Unknown | Unknown | **No: storefront** | Unknown | Ask |
| Wholesale or commission at or below ordinary retail | Unknown, ask | Yes, $11.08 [published] | No, retail [published] | **No, margin on top of retail [published]** | Unknown | Unknown | Unknown | Likely yes, ask |
| No dark patterns imposed on our customer | Yes, white label, no interstitial | Yes | Yes | Yes | Unknown | **No, hosted storefront** | Yes | Unknown |
| Terms we can exit: no volume commitment, no exclusivity | **Yes [published]** | Yes, no program at all | Yes | Yes | Prepaid slabs, weak | Plan fee | $500 bulk threshold | Annual membership |
| **Result** | **Passes, one cell to confirm** | **Fails** | Fails | Fails | Unresolved | Fails | Unresolved | Unresolved, worth asking |

One cell decides everything, and only one candidate has it: **auth code retrieval by API.** Decision
10 makes it mandatory, INV-27 makes transfer-out unconditional, and INV-26 says the ownership claim
may not be made unless the mechanism is real. OpenSRS is the only candidate examined that has it.

### Primary: OpenSRS (Tucows)

**Criterion one, customer as registrant: passes, and is the only candidate that passes on published
contract text rather than on an unanswered question.** Tucows names the registrant as the Registered
Name Holder, contracts directly with the end user through the reseller, and lets the owner contact be
set in the registration call itself, so ADR-0013 decision 2 holds literally: no change-of-registrant
event ever occurs in the domain's life with us.
[published, https://opensrs.com/contract/ and https://domains.opensrs.guide/docs/sw_register-domain-or-trust_service-.md]

**Criterion two, streamlined in-product flow: passes, and uniquely completes the export half.**
Search, quote, register with the customer's contacts, set nameservers, monitor ICANN verification by
webhook, and then, on the way out, unlock and hand over the auth code, all by API. **No other
candidate can make ADR-0013 decision 5's self-serve export button genuinely self-serve.** A promise of
frictionless exit that in practice requires a support ticket is the promise failing at the only
moment it is tested.

**Criterion three, margin: present but small, and honestly unquantified until we ask.** Four
volume tiers, no minimum and no monthly fee, so the downside is bounded. The wholesale .com price and
whether $3 privacy is negotiable are the two open numbers and they are section 8's first questions.

**Known costs of this choice, stated so nobody discovers them later.** XML over XCP with MD5 signing
rather than REST, roughly a day of extra adapter work. Production IP allowlisting, which needs a
fixed-egress plan on Vercel. WHOIS privacy at $3 per domain-year, mandatory under decision 8. Transfers
cannot be rehearsed in the Horizon sandbox, so the transfer-in path (which decision 4 says we largely
do not use anyway) and the verification-email path need one live rehearsal.

### Fallback: Namecheap API, and it is a poor one

Stated honestly rather than dressed up: **there is no good fallback.** Every other candidate either
fails decision 10 on an answered question or has not answered the registrant question at all.

Ranked least-bad, Namecheap is the fallback: API access for $50, registrant fields on
`domains.create` so decision 2 holds, free WHOIS privacy for life, registrar lock by API, and an
auth-code flow that at least emails the code to the registrant, who under ADR-0013 is the customer.
It fails decision 10 twice, on the missing auth-code endpoint and on paying retail with no margin, so
adopting it requires Brendan to waive the revenue share for this decision. Given that the share is
worth about $99 a year, that is a cheap waiver and he should be offered it plainly rather than have
the criterion quietly bent to fit.

**Porkbun is not the fallback, and `docs/02-architecture.md` section 5 needs correcting.** It has the
best price and the best API in this document and it still fails decision 10's API criterion on two of
six operations. I am not recommending the vendor I would most enjoy writing an adapter for, because
the criterion that rules it out is the one protecting the claim the whole product is sold on.

**Porkbun keeps a job.** Free WHOIS privacy, a real sandbox with `dryRun`, and webhooks make it the
natural vendor for The North's own product domains (where The North is legitimately the registrant),
and its DNS API remains a candidate for zones on domains we do register. Neither role touches a
customer's registration.

If Brendan wants Porkbun as the customer registrar anyway, two things move with it, and they are his
call and the compliance officer's, not mine:

1. The export flow is documented as partly manual (no auth-code endpoint, no lock endpoint), which
   INV-27 and INV-26 require be reflected honestly in whatever the account area promises.
2. Growth's ownership copy is reviewed against the fact that the registrant becomes the customer on
   the call after registration rather than in it. It is a small difference, and catching small
   differences of exactly this kind in other people's contracts is the entire wedge.

### Ask before finalising: Openprovider

Twenty minutes of questions, because a membership fee with at-cost domains is the only structure in
this document whose economics actually fit a bundled domain. If it answers section 8's three
questions well it displaces the primary on cost. If it does not answer the registrant question in
writing, it is out, same as everyone else.

### Rejected, with reasons

Cloudflare Registrar (holder-of-record clause plus per-account contacts plus no renew or transfer
API), GoDaddy (storefront model, volume-gated API, positioning), Name.com (margin on top of retail),
ResellerClub (deposit slabs plus Newfold coherence risk), Vercel (registrant is Vercel's account
holder), all affiliate programs for the buy path (customer leaves the funnel, which outranks the
bounty).

### Not a recommendation, a caution

Nothing should be signed until section 8's OpenSRS questions are answered, because the one cell that
decides between "passes" and "the margin is zero" is the Essential-tier .com price against the $3
privacy fee, and it is not published.

Separately, and this is for Brendan rather than for the ADR: if the domain stays inside the tier
price per ADR-0013's consequences, the reseller "margin" is a reduction in a cost line, not revenue,
and the thing to optimise is lowest total cost per domain-year. A visible margin line exists only by
charging the customer separately above wholesale, which is a pricing decision worth about $99 a year
at 100 tenants against an invoice-surprise cost the ADR already argued against. I am naming it rather
than quietly building past it, per the house rule on challenging the brief. It does not change the
vendor recommendation either way.

---

## 7. Provider interface sketch

`src/lib/providers/domains/`, following ADR-0005: our interface, not the vendor's shape; typed errors;
explicit timeouts; retry with jitter on 429 and 5xx; structured logging that never carries a token or
a customer's personal data; fake first.

**Not implemented this sprint. No code was written.** This is the shape the next sprint builds.

Note for the next implementer: `DomainProvider` in `src/lib/providers/types.ts` is a three-method stub
predating ADR-0013 (`available`, `register`, `setNameservers`). It has no export path, no privacy
flag, no verification status and no idempotency key. It is superseded by the below and should be
replaced, not extended.

```ts
// src/lib/providers/domains/types.ts  (sketch)
export type DomainErrorCode =
  | "unavailable" | "premium_refused" | "insufficient_funds" | "registrant_invalid"
  | "address_validation_required" | "rate_limited" | "upstream_unavailable" | "timeout";

/** Branded. Never logged, never persisted, never returned to anything but the customer's own session. */
export type AuthCode = string & { readonly __authCode: unique symbol };

export interface DomainRegistrar {
  /** ADR-0013 decision 2. Asserted true at construction; an adapter that cannot do this cannot be primary. */
  readonly setsRegistrantAtRegistration: boolean;
  search(query: string, tlds: readonly string[]): Promise<DomainCandidate[]>;
  register(a: { domain: string; registrant: Registrant; whoisPrivacy: true; idempotencyKey: string }): Promise<DomainRegistration>;
  renew(a: { domain: string; years: 1; idempotencyKey: string }): Promise<{ expiresAt: Date }>;
  setNameservers(domain: string, nameservers: readonly string[]): Promise<void>;
  /** ICANN 15-day suspension risk, monitored rather than assumed. */
  registrantVerification(domain: string): Promise<"pending" | "verified" | "suspended">;
  /** ADR-0013 decision 5. No payment-status argument exists here, and none may be added. */
  unlockForTransfer(domain: string): Promise<void>;
  authCode(domain: string): Promise<AuthCode>;
}

/** ADR-0013 decision 4. A different provider from the registrar, deliberately. Never touches ownership. */
export interface DelegatedDns {
  createZone(domain: string): Promise<{ nameservers: readonly string[] }>;
  putRecords(domain: string, records: readonly DnsRecord[]): Promise<void>;
}
```

Design notes that belong in the ADR trail when this is built.

- **`whoisPrivacy: true` is a literal type, not a boolean.** ADR-0013 decision 8 makes privacy
  mandatory, so `false` should not be expressible. Same technique as the Places branding in
  `src/lib/providers/places/suggestion.ts`: make the forbidden state a type error rather than a
  review comment.
- **`unlockForTransfer` takes no payment or account status.** ADR-0013 decision 5 forbids gating on
  payment; the cheapest way to keep that true forever is to give the function no way to know.
- **`AuthCode` is branded and must never reach a log line or a database column.** It is a bearer
  credential for the customer's domain. The structured logger needs a redaction rule for it in the
  same commit.
- **`idempotencyKey` on register and renew is not optional.** Registrations are charged and
  irreversible, and the queue is Postgres with at-least-once delivery (ADR-0006). A retried job must
  not buy a second domain.
- **Two interfaces, not one.** A future agent will be tempted to merge `DelegatedDns` into
  `DomainRegistrar` because one vendor might do both. They are separate because the bring-over path
  must work with a registrar we have no relationship with, and because merging them would invite the
  transfer-in convenience that decision 4 forbids.
- **The fake comes first**, per ADR-0005: deterministic availability from a fixture list, a fake
  registrant-verification state machine that can be driven to `suspended` so the ordering mitigation
  is actually tested, and an auth code that is obviously test data.

---

## 8. Questions to ask in onboarding, because the answers are not published

Nothing below is guessed anywhere in this document. These are the gaps.

**OpenSRS, before signing.**
1. What is the Essential-tier reseller price for .com registration and renewal today, and after the
   2026-11-01 registry increase?
2. Is Contact Privacy's $3 per domain-year negotiable or bundleable at volume? This may be the whole
   margin.
3. Does the reseller-created end-user profile (`reg_username`) let the customer log in to Tucows
   directly and retrieve their own auth code without us? If yes, decision 5 is satisfied twice over.
4. Are `create_dns_zone` and `set_dns_zone` usable for a domain **not** sponsored by us? This decides
   whether Cloudflare DNS is needed for rung 2.
5. What is the production IP allowlisting requirement in practice, and is there a supported pattern
   for serverless egress?

**Porkbun.**
6. Is there any volume or partner pricing at all, given the affiliate program is closed?
7. Is an outbound auth-code or registrar-lock endpoint on the roadmap? Its absence is the second
   reason Porkbun is not primary.

**Openprovider.**
8. Who is the Registered Name Holder for a domain a member registers for a client? Ask for the
   contract clause, not a support answer.
9. Does "at cost" mean registry cost, and what exactly are the membership tiers and per-transaction
   allowances?
10. Is the auth code retrievable by API, and is WHOIS privacy included?

**Namecheap, Name.com, Dynadot, ResellerClub (only if any is revisited).**
11. Who is the registrant of record for a domain registered through the API into a third party's
    account, in contract text?

**For the compliance officer, not for me.**
12. If any affiliate link ever appears in a customer-facing surface, what disclosure is required and
    where must it sit? This sprint's compliance task already covers affiliate-kickback disclosure
    duties; this document assumes that ruling governs and does not pre-empt it.

**For Brendan.**
13. Section 1: is the domain bundled in the tier price (in which case optimise cost, and "kickback"
    is the wrong frame) or charged separately at a markup (in which case the upside is roughly $3 per
    domain-year)? The registrar choice is stable either way; the framing of the decision is not.

---

## 9. Sources

Primary, quoted in this document.

- https://opensrs.com/contract/ (Tucows Master Services Agreement and Appendix B: registrant is the Registered Name Holder; registration agreement is Tucows to end user through the reseller)
- https://domains.opensrs.guide/docs/sw_register-domain-or-trust_service-.md (owner contact set at registration, `f_whois_privacy`, `reg_username`)
- https://domains.opensrs.guide/docs/get-domain.md (`type = domain_auth_info`)
- https://domains.opensrs.guide/docs/modify-domain.md (`data = status` lock_state, `data = whois_privacy_state`, `data = contact_info`)
- https://domains.opensrs.guide/llms.txt (full command index)
- https://domains.opensrs.guide/docs/quickstart (XCP protocol, MD5 signing, production and Horizon endpoints)
- https://support.opensrs.com/support/solutions/articles/201000063182-opensrs-reseller-pricing-structure (four tiers and thresholds)
- https://support.opensrs.com/support/solutions/articles/201000063061-horizon-test-system-accounts (sandbox, $5,000 credit, no transfers, no email)
- https://support.opensrs.com/support/solutions/articles/201000063205 (signup, activation, ACH five business days)
- https://opensrs.com/domains/pricing (no monthly fees, no minimum purchase, Contact Privacy $3.00/yr)
- https://support.enom.com/support/solutions/articles/201000065332-enom-reseller-pricing-structure (same four tiers, Tucows-owned)
- https://porkbun.com/api/json/v3/spec (OpenAPI: `/domain/create` has no contact parameter; `/domain/updateContacts` states no 60-day lock; no outbound auth-code or lock endpoint; prepaid credit, $100 order cap, rate limits; sandbox and webhooks)
- https://porkbun.com/api/json/v3/documentation
- https://porkbun.com/products/domains (.com $11.08, free WHOIS privacy)
- https://porkbun.com/affiliate ("The affiliate program has been discontinued.")
- https://www.cloudflare.com/domain-registration-agreement/ (third-party licensee, holder of record remains you)
- https://developers.cloudflare.com/registrar/registrar-api/ (beta, cannot renew or transfer)
- https://www.namecheap.com/support/knowledgebase/article.aspx/9739/63/api-faq/ (API access thresholds, same prices, no reseller fee)
- https://www.namecheap.com/support/knowledgebase/article.aspx/754/63/do-you-have-a-domain-reseller-program/ (no formal reseller program)
- https://www.namecheap.com/support/knowledgebase/article.aspx/775/37/do-you-provide-free-domain-privacy-subscriptions-with-every-newly-registered-domain/ (free privacy for life)
- https://www.namecheap.com/support/api/methods/domains/ (method list, no getEPPCode)
- https://www.namecheap.com/support/knowledgebase/article.aspx/258/84/what-should-i-do-to-transfer-a-domain-from-namecheap/ (auth code emailed to registrant)
- https://www.name.com/nameapi and https://www.name.com/support/articles/205934767-name-com-reseller-program (free API, margin on top of retail)
- https://www.godaddy.com/legal/agreements/reseller-agreement (turnkey storefront model)
- https://www.godaddy.com/help/how-do-i-access-domain-related-apis-42424 (50-domain and Discount Domain Club gates)
- https://www.dynadot.com/domain/reseller-program and https://www.dynadot.com/domain/api ($500 bulk, $5,000 super-bulk)
- https://resources.resellerclub.com/faqs/account_setup.html and https://www.resellerclub.com/domain-reseller-program ($25 base slab, $2,999 top slab)
- https://www.openprovider.com/membership-pricing (membership fee, domains at cost)
- https://vercel.com/docs/domains/registrar-api and https://vercel.com/changelog/new-domains-registrar-api-for-domain-search-pricing-purchase-and-management (registrar API at registrar pricing)
- https://domainnamewire.com/2026/04/23/breaking-verisign-raising-wholesale-com-prices/ (.com $10.26 to $10.97 on 2026-11-01)

Secondary, labelled [reported] where used.

- https://startupowl.com/reviews/cloudflare-registrar ($10.44 today, $11.15 from November)
- https://domainnamewire.com/2018/05/01/tucows-changes-domain-name-price-structure/ (2018 eNom baseline $13.50 .com, stale, used only as a shape)
- https://uppromote.com/affiliate-program-directory/namecheap/ and https://affylist.com/products/namecheap (Namecheap affiliate 20 percent, disputed range)
- https://hostadvice.com/blog/monetization/affiliate-marketing/godaddy-affiliate-program-review/ and https://commissiondex.com/program/godaddy/ (GoDaddy 10 to 15 percent, CJ, 45-day cookie)
- https://community.cloudflare.com/t/limit-to-number-of-dns-zones-in-cloudflare-account/137011 (no published zone cap on free)
- https://www.openprovider.com/blog/why-domain-resellers-choose-openprovider-as-domain-registrar (membership from about $49/yr)

Could not verify, do not assume.

- Namecheap's official affiliate terms page returned HTTP 403 to automated fetch. Every Namecheap
  affiliate figure in section 3 is [reported] from third parties and the sources disagree.
- OpenSRS, eNom, Name.com, Dynadot and ResellerClub per-TLD wholesale prices are behind a login. No
  figure was assumed.
- Registrant-of-record models for Namecheap API, Name.com, Dynadot, ResellerClub, Openprovider and
  Vercel are not publicly documented. Section 8 carries the question for each. None was guessed.
