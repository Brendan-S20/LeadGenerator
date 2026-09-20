# ADR-0009: Handoff generation is a development channel, never the production path

- Status: accepted
- Date: 2026-09-20

## Context
The pipeline's model stages have never made a live call. Cost and latency are therefore unmeasured,
and both fixtures under `src/lib/pipeline/__fixtures__/` are composites that were authored to
exercise the QA gate rather than recordings of what a model produces. Prompt work is being reviewed
against output no model wrote.

Brendan holds a flat-rate Claude subscription and works in a Claude Code session every day. Running
the pipeline's prompts there costs nothing at the margin, which makes it the cheapest way to get
real model output into the fixtures and to iterate on prompts before any key is spent. The question
this ADR settles is what that channel is allowed to become.

## Decision
The handoff channel is a development and fixture-recording channel. It is built, it is supported,
and it never becomes the production path.

Production generation goes through the API using the `anthropic` provider. Two reasons, either one
sufficient:

1. **Licensing.** A consumer Claude subscription is for a person's own use. Using it as the backend
   that serves a paying customer's workload is outside what it is sold for, and the failure mode is
   not a bill, it is an account action against Brendan's own account, taking every tenant's
   generation down with it. The API is the licensed way to serve customer workloads and it is
   metered per call for exactly that reason.
2. **The product is zero-touch.** Northlight is sold without a sales call and generates a preview
   while a prospect waits. A channel whose latency is however long it takes a person to paste a
   prompt cannot serve that. Machine latency is a product requirement, not an optimization.

The channel is implemented entirely inside `src/lib/providers/` (ADR-0005) as a collecting
`ModelProvider`, plus two scripts. Nothing in the pipeline knows it exists. That is the point: it
swaps in at the composition root like any other provider, and swapping it out is deleting two lines
from a script.

## What the channel preserves
This is the whole argument for it. Handoff output is representative of pipeline output because:

- **The prompts are the pipeline's prompts.** They are captured from the real `structured` call, so
  the system text and the user text are the strings the live provider would have sent. The emit
  writes them out unmodified, and the CLI form passes the system text through `--system-prompt`
  rather than gluing it onto the user turn.
- **The responses go through the same validation.** Ingest calls the caller's own `parse`, which is
  the same zod schema the API path calls, in the same call order. There is no second, looser path
  into the fixtures.
- **The QA gate runs unchanged, and it is a gate.** Ingest completes the real `generateSite` run, so
  reading grade, word budget, banned superlatives, unsourced claims and plan fit are all enforced
  before anything is recorded. A round with a blocker records nothing and exits non-zero, naming the
  response file, the rule and the page. There is no `--force`, no skip, and no environment variable.
- **The artifacts are ordinary fixtures.** They land in the standard layout, so `fakeModelProvider`
  replays them and `npm run preview <slug>` renders them with no special case.

Three differences remain and are stated in every emitted prompt: the API path prefills an opening
brace so a reply cannot begin with prose, it sends no schema because `parse` is the contract, and a
Claude Code session carries its own agent context. Representative, not byte-identical.

## What it cannot provide
- **No cost measurement.** There is no metered call behind a handoff response. Cost is recorded as
  `$0.00` with `channel: "handoff"` in the fixture's `handoff.json`, so a reader who finds a zero
  knows it is an absence of measurement rather than a cheap run.
- **No latency measurement.** Same reason. Recorded as zero and marked.
- **It does not close the Phase 1 live-run milestone.** That milestone exists to answer two
  questions, what a site costs to generate and how long it takes at p95, and this channel answers
  neither. One real API run against one fixture is still required before Phase 1 closes, and the
  roadmap keeps that item open.
- **It does not validate the API integration.** Auth, rate limits, retries, streaming, cache hit
  rates and error shapes are all untested by this channel.

## Mechanics worth not reversing by accident
- **Rounds, not one shot.** The stages are sequential: every write prompt is built from the plan.
  Emit stops at the first stage it cannot build a prompt for, ingest unlocks the next one, and each
  command prints the next command. A six page site takes three rounds.
- **A stand-in makes the third round complete.** Once one page has been answered, that answer stands
  in for the remaining write calls so the run continues and every remaining prompt is emitted at
  once. This is sound only because a write prompt is built from the facts and the plan, not from the
  previous page.
- **That soundness is checked, not assumed.** Every prompt carries a hash of its own text, the
  manifest keeps it, and both commands re-derive the prompts with the real predecessor values.
  A prompt that changed once the stand-in was replaced means the assumption broke, and the answer
  written against the old prompt is refused rather than recorded.
- **The printed schema is checked against the validator.** The prompt has to show a schema because a
  person cannot run `parse` in their head. That schema is a second statement of something the
  pipeline already knows, so each call probes both with the same nonsense object and compares the
  rejections. A disagreement is printed on the prompt and on the CLI. The validator is always the
  authority.
- **Ingest refuses to overwrite a recorded fixture.** A fixture is the only durable output of this
  channel and it costs a human session to produce. Replacing one is deleting the directory by hand,
  which nobody does by accident. There is no flag for it either.
- **The prompt states the model floor and the fresh context rule.** Every emitted prompt opens with
  a block saying the answer must come from a model at least as capable as the configured
  `MODEL_WRITE` tier, in a session with no unrelated history, and why: a stale thread bleeds another
  business into the copy. Neither can be verified from a JSON file, so the prompt also says what is
  verified, which is the output.

## Consequences
- Prompt changes can be evaluated against real model output before any spend, which is the review
  artifact the fixture skill asks for and does not currently have.
- The composite fixtures can be replaced with recordings, which removes the standing risk of tuning
  prompts against output no model wrote.
- Someone will eventually notice that this channel generates sites for free and propose it as the
  production path, or as a manual fallback when the API budget runs out. The answer is no, for the
  two reasons above. Overriding that requires Brendan in writing in the journal, and it is a
  licensing decision, not an engineering one.
- A fixture recorded through this channel is marked. Anything that reports cost from a fixture must
  read `handoff.json` and say "not measured" rather than printing a zero.
- **The channel never lowers the bar.** This is the condition the channel was approved under and it
  is the one consequence that is not negotiable at the engineering level. A preview recorded through
  the handoff has passed exactly the schemas and exactly the QA gate an API-generated preview
  passes, because it is the same code running on the same values. The ingest has no bypass by
  design: no force flag, no skip option, no environment variable, and a failed ingest names the file
  and the failing gate and records nothing. Any future relaxation of that validation is Brendan's
  decision, recorded in the journal, and never a convenience fix taken while unblocking a stuck
  round. The practical cost of holding this line: a deliberately hostile fixture, the kind whose
  `expected-qa.json` asserts the gate catches an invented certification, cannot be produced through
  this channel. Those stay hand authored, which is what they already are.
