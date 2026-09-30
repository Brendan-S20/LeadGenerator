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
