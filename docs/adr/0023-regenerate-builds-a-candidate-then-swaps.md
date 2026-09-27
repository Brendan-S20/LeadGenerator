# ADR-0023: Regenerate builds a candidate beside the served site and swaps only on a clean gate

- Status: accepted 2026-09-27. Built in c071803 and b173f73 (sprint 2026-09-27-ff waves 2 and 3);
  compliance rule 6 review PASS WITH CONDITIONS on both, nothing blocking, and condition G2 (a failed
  `site_rebuilt` lists in needs-attention and re-sends without regenerating) met in wave 3 (docs/03,
  INV-28 status of waves 2 and 3). Pointer lines added to ADR-0012 decision 2 and the ADR-0017
  amendment item 1. Decision 7 is accepted as a rule, not as a mechanism: a regenerate never swaps
  in a site that drops an owner photo the owner did not ask to remove (ruling B1). The
  `owner_photos_served` refusal is its interim form; the carry-forward the decision owes (the
  promote's re-dress plus its B1 check) is its final form and retires the refusal with no further
  change to this ADR. Either one in the tree satisfies decision 7. Amended 2026-09-27 (sprint gg):
  decision 7 built as carry-forward, decision 5's `action_log` sentence narrowed; see the end.
- Origin: the slice 6c compliance review (docs/03, INV-28 clause 5, condition G1) and the backlog
  item "Regenerate should generate-then-swap".
- Date: 2026-09-27
- Related: ADR-0012 (amends decision 2), ADR-0017 (amends the 2026-09-25 amendment, item 1),
  ADR-0019 decision 6, ADR-0022 decision 6c, INV-2, INV-8, INV-20, migration 0013

## Context
The console regenerate (`src/app/_lib/ops/generation-write.ts`) supersedes the served row
(postgres `sites.supersedeReady`; files mode archives then deletes the live files) and then calls
`requestSite`. From the supersede until a fresh version passes QA the tenant has no ready row:
visitors get the pending page, and a fresh version that fails QA leaves them on the failure page
until an operator acts. The photo promote already does this right: build, full gate, then
`promote_site`'s compare and set, so any failure leaves the served site as it was. Regenerate is
the only other act that replaces a served site and should work the same way. This is a new ADR, not
an amendment, because it changes three records at once: ADR-0012 decision 2 ("delete the stored
site and let the next request regenerate it"), the ADR-0017 amendment's "nothing else supersedes a
ready row", and when G1 fires.

## Decision
1. **Nothing served: regenerate is a first generation.** Clear any `qa_failed` row
   (`supersedeFailed`, or `failure.json`), then `requestSite` unchanged. Nothing can go down; G1
   does not reach it.
2. **Something served: a candidate, built without touching the served row.** Read the served
   version and its ref (`readServedSite`). Run the pipeline through a store-free extraction of
   `runGeneration` (no `beginGeneration`, `writeStoredSite` or `writeFailure`). Render the candidate
   from its inputs and run the promote's full gate (text gate, plan fit, placed stock, rendered
   gate) over the exact bytes that would be served. One regenerate per slug per process; a second
   click answers `in_progress` and spends nothing.
3. **Swap only on a clean gate, through `promote_site` unchanged.** `replaces` is the ref from step
   2; the new row carries the generation's own channel (`api`, `handoff`) and real cost and ms. 0013
   accepts any channel and cost, so there is no migration. Files mode uses `promoteServedSite` (lock
   plus ref digest). `stale` (a photo promote or another regenerate swapped first) discards the
   candidate, and it is never retried against the new served version, which may carry a change the
   candidate lacks.
4. **A discarded candidate is a marked row, never `qa_failed`.** Failed gate, stale, or byte-equal
   to what is served (nothing to swap, no notice): `recordPromoteFailure` with a second mark,
   channel `regenerate_discarded`, status `superseded`, no pages, `last_error` naming the reason,
   and the spend in `gen_cost_usd` and `gen_ms` (ADR-0012 decision 3: every build records its
   cost). Files mode writes `regenerate-discard.json`, never `failure.json`. `requestSite` reads
   neither, so the served site keeps serving.
5. **G1: preflight before spending, notify after swapping.** Claimed means the subscription state
   is not `none`. For a claimed tenant with a served site the preflight checks, before any model
   call, a transactional sender (`transactionalEmailFromEnv`), a watched reply-to, the account
   address, a site link, and compliance's approval of the notice wording; any miss refuses by name
   (`no_email_sender`, `no_reply_to`, `no_recipient`, `no_site_link`, `notice_unapproved`) and
   writes nothing. So until SMTP is configured, postgres mode refuses claimed tenants exactly as the
   promote refuses `no_email_sender`. Unclaimed prospects and unserved tenants regenerate freely
   with or without a sender. The notice sends only on `promoted`; a failed send leaves the swap in
   place, is recorded in the `ops_audit` detail and shows in needs-attention. No `action_log` row:
   a regenerate acts under no consent grant (slice 6c condition 3).
6. **A claimed tenant keeps its look (INV-20).** The candidate pins the served theme id (a
   `generateSite` option applied after PLAN, so WRITE and plan fit see it) and reuses the served
   `inputs.presentation` verbatim. Changing a claimed customer's presentation is a restyle, a
   customer-notified event outside this ADR. A claimed served site without stored inputs refuses
   `no_inputs`.
7. **Served owner photos refuse, for now.** A fresh generation places none (`ownerPhotos: {}`),
   so swapping it in would take down photos the owner never asked to remove (ruling B1). While the
   served inputs carry any, regenerate refuses `owner_photos_served` before spending. Unreachable
   in production today; carrying the approved map forward (the promote's steps 2 and 3 with its B1
   check) is owed before the first real owner photo is promoted.
8. **`sites.supersedeReady` is retired.** It has no caller after this and is exactly the primitive
   that takes a live site down. Only `promote_site` supersedes a ready row, now for two callers.

## Consequences
- **Availability.** Regenerate cannot take a live site down. Generate-on-request never sees a gap:
  the served row stays ready while the candidate builds, so `requestSite` serves it and never
  starts a generation. Two concurrent regenerates both spend; the compare and set swaps one.
- **Cost.** Every api-channel regenerate pays one generation, estimated $0.45 (ADR-0002), capped by
  ADR-0009's $1.00 budget, still unmeasured, even when discarded. Acceptable for an exception path:
  one regenerate per tenant per year plus half again in retries is about $0.06 per tenant per month,
  about $6 a month at 100 tenants and $56 at 1000; one a month is $0.68, still under the dollar.
  The confirm page says the attempt costs a model call whether or not it passes and that the live
  site stays up; the result banner shows the spend. No automatic cap: the typed slug is the
  friction, and a cap follows only if marked rows show loops. Each swap keeps the old version's
  pages, about 300 KB, so roughly 300 MB a year at 1000 tenants, inside Pro's disk.
- **Minutes.** Zero per tenant per month, and fewer than today: a failed rebuild was an urgent
  outage (clear, regenerate, hope) and is now a banner that can wait.
- **Latency.** The console request waits for the candidate (act route `maxDuration` 300). A killed
  function writes nothing: served untouched, spend unrecorded. Accepted.
- **Reversible.** No migration, one channel string, one retired method. The one-way door is the
  first G1 notice to a real customer, which waits on SMTP, U2 and approved wording. The change
  sends customer email, so the compliance officer reviews it before merge (rule 6).

## Amendment, 2026-09-27 (sprint gg): carry-forward built, decision 5 narrowed
Built in 5856f0e (`src/app/_lib/sites/regenerate.ts`); compliance review under rule 6 is owed
before merge because it now sends the removal email.

- **Decision 7 is the carry-forward.** Each served owner photo is read from its live row and grant,
  never from `served.inputs.ownerPhotos`: that map still lists a photo withdrawn after the last
  promote, and the owner image rule trusts whatever map it is given. Approved under an unrevoked
  grant is carried through the promote's own pieces (`buildOwnerMap`, `placedOwnerMap`); withdrawn
  or revoked is a takedown the owner asked for. Only served photos are carried; an approved photo
  never served waits for the photo promote. Refusals before spend: `variants_unreadable`,
  `owner_ledger_pending`, `owner_photo_below_floor`, `unrequested_removal`, plus the promote's
  email-sendable checks when a takedown is pending. After the build, ruling B1 over the exact bytes
  discards with spend as `owner_photo_unplaceable` or `owner_photo_below_floor` (a decision 4 marked
  row, stored under discard reason `qa_failed` with the detail naming it until the db list carries
  both). The `owner_photos_served` refusal is retired.
- **Decision 5 narrowed.** A regenerate writes no `action_log` row for itself; it still acts under no
  consent grant. When its swap completes a takedown the owner asked for, it runs `finishOwnerChange`:
  the promote's `site_photos` row on that photo's own grant, and the removal email. INV-1 and ruling
  B4 require both for any removal of an owner photo, with the wording B5 approved. `ownerChange` on
  the new version lets a promote re-run finish a row write that failed.
- **Do not reverse:** reading the stored map instead of live rows (it would re-serve a withdrawn
  photo), and dropping the ledger row or the email on a requested takedown because "regenerate
  writes no action_log row". That sentence now means the regenerate's own act only.
