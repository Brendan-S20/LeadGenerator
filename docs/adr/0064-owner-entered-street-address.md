# ADR-0064: The owner-entered street address, stored as a typed fact with no migration

- Status: **Proposed** 2026-11-16, on the PR for issue #227 (labels needs-brendan, approval: visual).
  No migration. Copy status `pending_compliance_review` in `src/app/_lib/accounts/owner-address-copy.ts`.
- Date: 2026-11-16
- Related: issue #227 (spec comment 6920721437), ADR-0033 (state license rules), ADR-0003, ADR-0011,
  ADR-0017, INV-9, INV-11, INV-21. Numbering: renumbered from 0063 to 0064 on 2026-11-16 (CustomerReady Product ruling: PR #236 keeps 0063).

## Context
The Michigan builder rule (R 338.1532(1), `mi-builder` in `src/lib/industry/state-rules.ts`) needs the
business street address on the site. Many service-area roofers hide it on their public listings, so
after #231 a Michigan `trades_replacement` tenant with no street could never get a site. Brendan
approved, Nov 16 2026 10:25 AM ET: "CR #227: yes, add the owner address step".

## Decision
1. **Who sees it** is computed from `STATE_LICENSE_RULES`: a rule for the tenant's state and pack whose
   `requires` names `streetAddress`, and an empty `business_facts.street` (`streetRuleFor`,
   `ownerAddressView` in `src/app/_lib/accounts/owner-address.ts`). No hardcoded state.
2. **The value** goes to `business_facts.street` (and the city or ZIP only when the record has none),
   from the owner's typed form value only. Never a discovery guess, a suggestion or a sample. A street
   already on record is never overwritten by this step; a wrong one goes through the facts step's report.
3. **The audit row** is a `fact_attestations` row of 0001's own shape: provenance `typed`, no
   suggestion, `facts_version` and `confirmation_id` both null (0021's version group CHECK admits
   that), the value's sha256, the wording shown, and the account id. Written before the facts, so no
   owner value lands without its row. `Db.ownerEnteredFacts` reads and writes these rows only;
   `Db.factAttestations.listBySlug` already skips every unversioned row, so an owner entry is never
   read as a confirmation of the site's facts. Files mode keeps them in
   `<facts root>/<slug>/owner-entered.jsonl`.
4. **No render change.** The street shows where an address already shows: the footer, with the
   licensed name and license number, and the contact block's `<address>`.
5. **The gate stays.** `INV-11 mi-builder-address` blocks preview and publish until the street is on
   the facts; its detail now names the /account step in the owner's words.

## Consequences
- No new table and no new column. The 0001 CHECK on provenance already admits `typed`.
- Saving changes the facts digest, so the next build (the operator's regenerate, as with a fact edit)
  is what puts the street on the site. The owner's confirmation line says so.
- Do not move these rows into the confirmation path (giving them a `facts_version`): that would let a
  one-field entry look like part of a confirmation. Do not let any pipeline stage fill `street` from
  discovery to clear the gate.
