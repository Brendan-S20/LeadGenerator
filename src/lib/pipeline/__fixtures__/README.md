# Pipeline fixtures

See `.claude/skills/pipeline-fixture` for the rules.

**Status: both fixtures here are composites, not recordings.** They were authored to exercise the
pipeline and the QA gate before a model provider existed. They are realistic, and the hostile one
is deliberately thin, but they are not what a live model produced and they are not a real business.

Two things must happen before Phase 1 closes:

1. Record a real fixture from an actual prospect in the lead pipeline, using the live provider, and
   commit the recorded output alongside the composite.
2. Delete or clearly retire the composite once the recorded one exists, so nobody tunes a prompt
   against output that a model never produced.

## Before you record a real prospect

This directory is committed and pushed. Anything recorded here is stored, transmitted and, through
the handoff channel, reshared into a model session. That makes it the one place a Places derived
value must never land.

1. Seed the fixture from the prospect's own website, their own submission, or public registry data.
   Never from a Places or Business Profile response. INV-22.
2. No place id, no Maps URI in any spelling, no photo reference, no coordinate pair. INV-21.
   The only Places carve-out is a street address the prospect typed and selected in Autocomplete,
   and it covers the address field and nothing else.
3. `fixture-provenance.test.ts` scans this whole tree and `out/handoff/` on every run and fails the
   build on any of those shapes. It is mechanical and has no exemption list. If it fires, delete
   the value rather than redacting it, because git keeps the history.

Note that the scan reads this file too, so nothing here spells a marker out literally. One value
was removed under this rule: `vandenberg-roofing/proof.json` carried a Google Maps profile URL in
`proofFeed.profileUrl`. That field is set at render time from the live fetch and is never stored.

## Review text carries a label, always

The scan catches shapes. A review body is prose, and no pattern separates a copied one from an
invented one, so review provenance is declared rather than detected. INV-22.

1. Every review object carries `provenance`: `invented_composite` for text we wrote,
   `owner_supplied` for text the owner handed over in writing from their own records. Those are the
   only two a fixture may hold.
2. `gbp_live` exists for the future consent ledger path and the fixture parser refuses it. Live
   Business Profile content is purged at 30 days and a committed fixture never expires.
3. `averageRating` and `reviewCount` follow the bodies and carry `aggregateProvenance`.
4. There is no `platform` field any more. It named a surface rather than an origin, and three
   composites we wrote ourselves sat in `vandenberg-roofing` labelled as Google's for a month, with
   a `fetchedAt` date asserting a fetch nobody made. Both labels are gone; the bodies were fine.
   `fetchedAt` survives on live content alone, where it is the clock the 30 day purge keys on.
5. Copying a review by hand is still copying. The rule is about the content, not the mechanism.

`vandenberg-roofing` is the ordinary case: a business with real material to work with.
`bare-listing` is the hostile case: a name, a phone number, a city, and one service. It is the
actual median outbound prospect and it is where invented claims appear. Its `expected-qa.json`
asserts that the gate catches a fabricated certification.
