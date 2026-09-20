---
name: pipeline-fixture
description: How to build, record, and use a generation pipeline fixture so pipeline work is testable without live API calls or spend. Use when adding a pipeline stage, changing a prompt, or writing a pipeline test.
---

# Pipeline fixtures

Every pipeline stage is a pure function from typed input to typed output. Fixtures are what make
that claim true in practice rather than in the architecture doc.

## Layout

```
src/lib/pipeline/__fixtures__/
  <business-slug>/
    facts.json          confirmed business_facts, the only legitimate input to PLAN
    candidates.json     raw fact_candidates from DISCOVER, with source and expiry
    plan.json           recorded SitePlan output
    pages/*.json        recorded SitePage outputs
    expected-qa.json    which QA checks should pass and which should fail, deliberately
```

## Rules

1. **A fixture is recorded from a real business, not invented.** Invented fixtures agree with your
   prompt and hide the failures that matter.
2. **At least one fixture is deliberately hostile.** A business with a bare Google listing, no
   website, inconsistent hours, and a two-word description. That is the actual median prospect and
   it is where hallucinated claims appear.
3. **`expected-qa.json` encodes failures on purpose.** A fixture where every check passes tests
   nothing. Include a case with an unsourced claim and assert the QA gate catches it.
4. **No network in tests.** The model provider has a fake implementation that replays fixtures.
   `npm test` must pass with no API keys present.
5. **Re-record deliberately.** When a prompt changes, re-record and commit the diff, and read it.
   The diff of generated output is the most useful review artifact in this codebase.

## When output quality is the problem

Do not tune the prompt against one example. Run all fixtures, look at the diffs together, and
change the schema before changing the wording. Most quality problems in a structured pipeline are
schema problems wearing a prompt costume: the model is filling a field you should not have asked
for, or you gave it room to invent where you should have given it an enum.
