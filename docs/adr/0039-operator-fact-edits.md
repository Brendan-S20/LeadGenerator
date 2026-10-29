# ADR-0039: Operators edit facts through a recorded ledger, and never confirm for the owner

- Status: **Proposed** 2026-10-28, pending Brendan on the PR and the compliance officer's review of the INV-9
  and INV-28 clause 5 text in docs/03. Migration 0040 is NOT APPLIED.
- Date: 2026-10-28
- Related: issue #99 (manage-path 6), #63, ADR-0003, ADR-0017, ADR-0022, ADR-0034, INV-9, INV-21,
  INV-28 clause 5, migrations 0021 and 0026.

## Context
Facts reached a tenant only by CLI (`scripts/import-prospect.ts`), an owner's report could be closed
only by `npm run facts:corrections`, and the change request queue could mark a request done with no
way to make the change. Outreach previews go out before the owner is involved, so a wrong phone
number on one has to be fixable fast, and after purchase the owner's own review (the confirm step,
ADR-0034's page review) has to keep meaning what it says.

## Decision
1. **One write route, `POST /ops/facts/act`,** on the INV-28 clause 5 allowlist. `requireWriteOperator`
   first, then origin and CSRF. Two verbs: `edit` (typed-slug confirm) and `resolve_correction`
   (plain confirm). A read-only session gets the 404 and writes nothing.
2. **The stage decides the rules.** Before a claim (subscription state `none`): public facts only
   (`PUBLIC_EDIT_FIELDS`), with a source of `business_website`, `public_registry` or
   `business_request`, and no report or request linked. After a claim: every editable fact,
   including proof claims (`OWNER_ONLY_EDIT_FIELDS`), with a source of `owner_correction`,
   `owner_change_request` or `owner_contact`. Identity (`displayName`, `legalName`), the practice
   area, people, gallery, methodology, prices, offers and texting are not editable here.
3. **Ledger first.** Each edit writes one `fact_edits` row (field names, stage, source, operator,
   linked report or request, facts digest before and after; never a value), then the tenant record
   (`saveProspect`, the same `preview_facts` the confirm step reads), then resolves a linked report
   as `facts_updated` under the operator's name. A ledger failure writes nothing. A record failure
   leaves a row whose after digest the record never reached; the history shows it as "not in the
   record" and the audit row says `applied: false`.
4. **Nothing confirms for the owner.** The edit changes the facts digest, so `currentConfirmation`
   no longer covers the facts: the confirm step asks the owner again, and checkout and publish wait.
   The page review goes stale when the site is rebuilt (its `site_ref` changes). Nothing reads a
   `fact_edits` row as a confirmation.
5. **The form compares text, not values.** A field is changed only when its submitted text differs
   from what the form drew, so an untouched form is "no change" and a list field's formatting cannot
   produce a phantom edit. A form drawn from an older facts version is refused (`stale_form`).
6. **Change requests link to edits.** An edit may name an open request of the same tenant. Mark done
   on `/ops/change-requests` then records the newest such edit in `change_requests.closed_by_edit_id`,
   set once, only with `done`, only an edit naming that request (0040's trigger, mirrored in the
   files and fake stores). The page lists recently done requests with the edit that closed each.
7. **Regenerate stays its own act.** A saved edit offers the generation console's Regenerate, with
   its own typed confirm. An edit never spends a model call by itself.
8. **The ledger is append-only except for its tenant's delete.** An unclaimed prospect purged under
   INV-10 takes its edits with it (cascade). Any other update or delete is refused by the trigger.

## Consequences
- `npm run facts:corrections` is no longer required for a correction; it stays as a fallback.
- Until 0040 is applied, postgres mode refuses every edit (the ledger insert fails before the facts
  are touched) and `/ops/change-requests` fails its read of `closed_by_edit_id`. Prod has 0 change
  requests today.
- **Paid tenants are held (INV-9 ruled 2026-10-28, Option A).** KK6-F5 refuses a paid tenant's
  rebuild until the owner confirms the new facts, and the confirm step refuses to show facts the
  served site was not built from, so after an edit neither could move first. `/ops/facts/act`
  refuses an edit on an `active`, `past_due` or `canceled` tenant before any ledger row or fact
  write, and the page draws no form. Unclaimed and claimed-unpaid ship. Change requests exist only
  on paid plans, so decision 6's link is built and tested but not reachable until the hold lifts.
  The order is designed in issue #112.
- Free-form page or section editing, hand edits of generated copy and theme changes remain out.
