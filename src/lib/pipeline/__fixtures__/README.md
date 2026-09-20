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

`vandenberg-roofing` is the ordinary case: a business with real material to work with.
`bare-listing` is the hostile case: a name, a phone number, a city, and one service. It is the
actual median outbound prospect and it is where invented claims appear. Its `expected-qa.json`
asserts that the gate catches a fabricated certification.
