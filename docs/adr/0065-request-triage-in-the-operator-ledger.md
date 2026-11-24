# ADR-0065: Request triage is read back from the operator ledger, and the business record is tabs on one address

- Status: **Proposed** 2026-11-16, pending Brendan's visual on the PR (label approval: visual).
- Date: 2026-11-16
- Related: issue #170 (Redesign 3 of 5), parent #167, ADR-0057 (six destinations), ADR-0025 (the
  plan lifecycle reads its owed notices from `ops_audit`), ADR-0032 (the /start form), issue #240
  and PR #241 (the Other business choice), INV-28 and its scan (`src/app/_lib/ops/inv28.test.ts`).
- Numbering: 0065 is the next ADR number free on origin/main at 2ba0e52.

## Context

Issue #170 asks for one Requests inbox where each request has a status, an assignee, a due time
and explicit actions (Research, Create business record, Link to existing business, Close with a
reason), with the history kept after a link or a create. Neither request table can hold that:
`trade_intake_requests` (0028) and `interest_submissions` (0007) have no status column, and 0034
grants `service_role` select, insert and delete only, never update. Adding columns or a table is a
migration, and every migration is a Brendan gate.

The console already keeps an append-only, operator-named ledger with a select grant: `ops_audit`
(0014). ADR-0025 reads the plan lifecycle's owed notices back from it with
`postgresLifecycleLedger`.

## Decision

1. **No migration.** Each triage act writes one `ops_audit` row and nothing else:
   `request.research`, `request.link`, `request.close`, `request.reopen`, targeted at the request's
   inbox key (`start:<id>` or `interest:<id>`). Create business record keeps its existing row,
   `intake.create_prospect` (issue #56), whose `detail.request` names the /start id.
2. **The state is the fold.** `src/app/_lib/ops/request-inbox.ts` reads those rows oldest first:
   research sets the assignee, link and create set the business, close records a fixed reason,
   reopen returns to the state before the close. Nothing is overwritten, so the history is the
   rows themselves and survives a link or a create.
3. **What a row may carry.** The request key, a slug, a reason code from a fixed list, and the
   acting operator's display name. Never a business name, an address, a phone number or an Other
   request's description. A close reason is never free text.
4. **One route.** The acts post to `/ops/intake/act`, already a clause 5 target, so the INV-28
   allowlist does not grow. A row that does not land is reported as "not recorded", never as done.
   Amended 2026-11-24 (issue #242): `request.accept` and `request.decline`, on an Other business
   request only, are two more of these rows. Accept reads as "Accepted, ready to build" and stays
   open; decline carries a code from its own fixed list. Neither mails the owner. Both read the
   ledger first and refuse a request already declined, closed, linked or created; reopen undoes a
   decline. Close and Link on an Other request read it too and refuse a declined one; the fold
   holds a decline against a late accept, close, link or create row until it is reopened.
5. **Files mode** has no ledger and no named operator: every request reads as New and the page says
   triage is not recorded there.
6. **The business record stays at `/ops/prospects/<slug>`**, as seven tabs on that address
   (`?tab=overview|facts|site|requests|photos|billing|activity`). Every link and every act route's
   redirect into it keeps working; a redirect that carries a result (`?facts=`, `?pub=`,
   `?domain=`, `?gen=`) opens the tab the result belongs to. Offers stays a Businesses sub-tab
   (Brendan, 2026-11-16) and the record links to it.

## Consequences

- A request's status is as current as the ledger read. Under postgres that is every page load.
- If the ledger cannot be read the inbox says so and shows every request as New rather than guess.
- A future status column would be a migration and a backfill from these rows; this ADR's rows are
  the record that backfill would read.
