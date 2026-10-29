# ADR-0041: A paid tenant's fact edit builds an unpublished draft, promoted only on the owner's confirmation

- Status: **Accepted** 2026-10-29 (Brendan, on PR #119). The compliance office approved the owner-facing
  strings as written (`FACT_DRAFT_COPY_STATUS = "approved"`) and cleared hive rule 6. The order itself is
  ruled (docs/03 INV-9, 2026-10-29, Option 1).
- Date: 2026-10-29
- Related: issues #112 and #118, ADR-0023, ADR-0039, INV-9, KK6-F5, migration 0013 (`promote_site`),
  migration 0040 (`fact_edits`). No new migration.

## Context
ADR-0039 held every fact edit on a paid tenant (Option A, 2026-10-28). The deadlock: KK6-F5 refused a
rebuild of facts the owner had not confirmed, and the confirm step refused to show facts the served site
was not built from (`site_out_of_date`). After an edit neither step could go first. Brendan ruled Option 1
on 2026-10-29: rebuild first, unpublished, then confirm against that build.

## Decision
1. **The edit is unchanged.** `/ops/facts/act` takes a paid tenant's edit as the post-claim correction
   ADR-0039 defines: one `fact_edits` row, new facts, no confirmation. `paidTenantHeld` is false while
   `FACT_EDIT_DRAFTS_ENABLED` is true. Resolving a report stays ungated. `npm run facts:corrections`
   has no fact mutation (list and resolve only), so it needs nothing.
2. **The draft is the regenerate's third outcome.** Where KK6-F5 answers `facts_unconfirmed`, the
   regenerate builds the candidate exactly as a swap would (pinned look, notice preflight, owner photo
   carry-forward, ruling B1, the full served-bytes gate) and writes it with `writeFactDraft` instead of
   swapping. KK6-F5 is softened only here, for creating the unpublished draft. `facts_confirm_unavailable`
   still refuses. A served owner photo asked down refuses the draft (`owner_photo_change_pending`), so a
   draft never carries a takedown. A draft that fails its gate is an ordinary discard.
3. **Where a draft lives, without a migration.** Postgres: a marked `sites` row, the third mark after
   `promote_failed` and `regenerate_discarded`: status `superseded`, channel `fact_edit_draft`, with its
   `site_pages`. The candidate's own channel and the served ref it was built beside ride in
   `qa_report.draft`. Files: `data/sites/<slug>/draft/`, `draft.json` written last. No host reads either,
   so a draft is never aliased to the customer's host.
4. **Current or stale.** A draft is current only when it was built beside the version served now
   (`basedOn` equals the served ref) and from the facts on record now (its `inputs.factsSha256`).
   Anything else is never confirmed against and never promoted.
5. **The owner confirms against the draft.** `loadFactsGate` accepts a current draft in place of a
   served site built from the facts, and marks the gate `draft`. With no current draft (none built, or
   the build failed) the step stays `site_out_of_date`, so the owner is never asked to confirm facts no
   build carries. On an active or past-due plan `/account` shows the step only while a draft waits.
6. **Confirm promotes.** `confirmFacts` writes the confirmation, then `promoteFactDraft` checks KK6-F5
   again (so a promote without a confirmation of exactly these facts is refused), re-reads the carried
   owner photos, and swaps through `promote_site` (compare and set on the served ref). A claimed owner
   gets the G1 notice. A promote that does not land leaves the confirmation in place and the live site
   as it was; the page offers the publish again, which retries the promote.
7. **Publish status is not touched.** Promote changes the served version only. A past-due tenant stays
   published. A canceled tenant taken offline stays offline.

## Consequences
- The ops page draws the edit form for a paying customer and shows where the edit stands: awaiting the
  owner's confirmation with the draft needed, ready or failed. Build draft is the generation console's
  regenerate, with its typed confirm.
- `publishSite` and checkout are unchanged: a pending draft means the served site is out of date, which
  `readPublishable` already refuses as `facts_changed`.
- A postgres draft whose pages did not all land has no stored inputs that parse, so it is never current.
- Option 2 (a private preview of the draft for the owner) is out of scope and not built.
