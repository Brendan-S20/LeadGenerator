# ADR-0027: Routing-only facts stay outside the facts digest

- Status: **Accepted**, compliance ruling kk27 item 4 (docs/03), sprint kk27.
- Date: 2026-10-01
- Related: ADR-0023 (regenerate builds a candidate, then swaps), ADR-0026 (claims render from facts
  through templates), INV-9, PB1 option B (rulings kk22 PB1, kk23 PB1b), KK6-F5, KK25-C1.

## Context
`practiceArea` is on `BusinessFacts` to route the PB1 sale hold for professional_b2b: law,
insurance and financial advice are held; accounting, bookkeeping and consulting are released. It is
a routing-only fact (`ROUTING_ONLY_FACT_KEYS` in `src/lib/schemas/site.ts`): `withoutRoutingFacts`
keeps it out of the PLAN and WRITE prompts, the gate never accepts it as a claim source or support,
and no page renders it.

`factsDigest` (`src/app/_lib/sites/inputs.ts`) is the facts version. It is stored as
`inputs.factsSha256` on every site version, written as `fact_attestations.facts_version`, and
compared by promote, the stock takedown, regenerate, the confirm step (out of date when the served
digest differs from the record), checkout (KK25-C1) and KK6-F5. If the digest covered
`practiceArea`, setting or correcting the area would mark a served site out of date and push a
model-spending regenerate (ADR-0023) whose output is byte-identical, because no prompt or page sees
the value.

## Decision
**The facts digest covers exactly the facts that can reach a page.** `factsDigest` hashes
`withoutRoutingFacts(BusinessFacts.parse(facts))`. Therefore:

1. Setting, changing or clearing a routing-only key moves no facts version. A served site stays
   current, and promote, the stock takedown and the confirm step do not refuse on it.
2. A record without a routing-only key digests byte for byte as before. All eight fixture digests
   are pinned in `facts-digest-routing.test.ts`; no stored version, attestation row or served site
   changes.
3. Confirmation does not rely on the version for these keys. Once `practiceArea` is confirmable
   (`PRACTICE_AREA_RELEASE_ENABLED`, pinned equal to its place in the confirmable key list),
   `currentConfirmation` checks its own per-fact value digest. A changed area voids that row's
   confirmation, so checkout and KK6-F5 refuse until the owner confirms the new area. Until then
   the hold fails closed and no professional record sells on an unconfirmed area.

## Consequences
- **Adding a routing-only key:** put it in `ROUTING_ONLY_FACT_KEYS` and it leaves the prompts, the
  gate's sources and the digest together. It must be optional with no default, as `practiceArea`
  is, or every parsed record changes shape. A key that routes but is left off the list is in the
  digest, and every change to it costs a regenerate.
- **A routing-only key that becomes renderable** must leave the list. That changes the digest of
  every record carrying it: those sites read out of date, promote and the takedown refuse them, and
  the owner reconfirms. That change needs a migration note naming the count of records carrying
  the key, read before it merges. This is the one-way part of the decision.
- **The invariant has one unguarded side.** Prompts and the gate are tested against the list; the
  renderer is not. A render test owed by the designer: a record rendered with and without each
  routing-only key gives byte-identical HTML in all five themes.
- **Cost:** $0.00 per tenant per month at 100 and at 1000 tenants. It removes a regenerate per area
  change, which is model spend not yet measured (no live run).
- **Operator minutes:** zero added. No out-of-date site or rebuild to chase after an area
  correction.
- **Reversible** while the release is off: no fixture carries the key and 0022 is not applied
  live, so a revert moves no stored digest. Once owners set areas, a revert marks their sites out
  of date, and that cost grows with the count.

## Alternatives rejected
- **Include it and regenerate.** Simple and wrong: a full model generation, ADR-0023 swap and
  owner photo carry-forward for a value no page shows, and a confirm step that blocks the owner
  with "out of date" until the rebuild lands.
- **A separate routing record outside `BusinessFacts`.** Cleanest on paper, but it needs a new
  table, its own RLS and isolation test, a second confirm path and a second attestation shape for
  one enum. The per-fact confirmation already binds the value. Revisit if routing keys pass three.
