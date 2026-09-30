# vandenberg-roofing (private fixture, not a sample)

The default demo fixture: with no live model keys, `/site` replays these recorded pages for every
generation (`DEFAULT_DEMO_FIXTURE` in `src/app/_lib/sites/provider-bootstrap.ts`). It is not in the
public sample gallery.

## Edits by hand

- **2026-09-30, sprint kk16 (compliance ruling kk16, "vandenberg states a false monthly payment").**
  `pages/home.json`, the financing section body. The recorded sentence "A $14,000 roof runs about
  $189 a month at 9.99% APR over 84 months with no money down." stated a payment and a price the
  record does not hold, and the payment was wrong ($14,000 at 9.99% over 84 months is $232.34). It
  now states the record's own terms and no computed figure: "We use a third party lender: 9.99% APR
  for up to 84 months, no money down. Terms depend on credit." Deleting the sentence alone would
  leave the financing section with no figure, which the QA gate blocks
  (`pricing empty-financing-section`). No other page, the plan and the facts are unchanged. This is
  a hand edit, not a re-record: no handoff record exists for this fixture.
- **2026-09-30, sprint kk17 (compliance ruling kk17), four hand edits, no re-record.**
  - `pages/home.json`, the financing body again. "Up to 84 months" is a period of repayment, a
    triggering term under 12 CFR 1026.24(d)(1) that needs a payment schedule the record does not
    hold, and "Terms depend on credit" beside one flat APR invites the 1026.24(a) question. It now
    reads "We use a third party lender: 9.99% APR, no money down, subject to credit approval."
  - `pages/home.json`, the services section. The heading "Four things, one crew" and the body "The
    same people do all of it." stated a crew count and an unrecorded claim that no subcontractors
    are used. The heading is now "Four services. The owner is on every job." (the record
    differentiator) and the body "Pete looks at every roof and is on site while the work happens."
    (from the owner's bio).
  - `pages/roof-replacement.json`, one FAQ item. "How long does it take?" / "Most houses here are one
    or two days." stated a job duration the record does not hold. It is now "When can you come
    look?" / "Usually the same week. We go up on the roof, not just the driveway." (methodology step
    1, verbatim).
  - Stored copies: versions of this fixture already stored in a database keep the old lines until
    they are superseded or regenerated (ruling kk17). Editing the files changes only future replays.
- **2026-09-30, sprint kk17 follow-up (the queen, approved in writing), one hand edit, no re-record.**
  `pages/roof-replacement.json`, the FAQ answer on repair against replacement. "That is $600 to
  $2,400 instead of $14,000." named an example amount the record does not hold (strictly inside the
  replacement range, a P1 false blocker by ruling kk16). It now reads "That is $600 to $2,400 instead
  of $11,000 to $19,000.", the record's own roof repair and full replacement ranges in `priceRanges`.
  This was the last P1 finding on the fixtures; with it, `CLAIM_NUMBERS_ON_BY_DEFAULT` is true.
