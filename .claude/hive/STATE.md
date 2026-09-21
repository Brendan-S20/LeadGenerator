# Hive state

Read this first. Update it when ownership or status changes.

## Phase

**Phase 1, in progress, now running in Claude Code.** The repository lives at
`github.com/Brendan-S20/LeadGenerator` (branch `claude/stoic-lamport-ns7vdn`, currently the
default). First-session verification on 2026-09-20: agents load, commands register, the style hook
fires and blocks, toolchain green (typecheck, 65 tests, build with the Middleware bundle present,
fixture preview QA PASS). The generation pipeline runs end to end against fixtures and renders a
complete five page site that passes the QA gate. Sprint 2026-09-20-b ran two agents in parallel
under the one-writer rule with no collisions, measured Lighthouse for the first time (98 to 99
performance, 100 accessibility, all four themes, mobile), and shipped share-token preview hosting
(ADR-0008). Not yet done: a live model call (no key has been used, so cost and latency are
unmeasured), image generation, the database, and billing. See `docs/04-roadmap.md` and
`docs/11-running-locally.md`.

## Critical path

| Item | Owner | Status | Blocks |
|---|---|---|---|
| Google Business Profile API access application | Brendan | **not started** | all of Phase 3 |
| Product domain registered | Brendan | not started | Phase 1 preview hosting |
| Outbound sending domains, separate from transactional | Brendan | not started | Phase 1 outbound test |

## Current sprint

**2026-09-21-d: generate on request.** Brendan's brief: a preview that does not exist yet is
generated the moment its link is first requested, once, then served as a stored site. The
semantics, fixed by the queen as the sprint contract:
- A slug generates only if a prospect record exists for it (facts JSON per INV-22/23 seeding,
  optional proof feed) in the server-side prospect store; an unknown slug stays a 404, so no
  open endpoint can spend tokens on arbitrary names.
- Generation is single-flight per slug: concurrent first requests coalesce, one generation
  runs, later requests read the stored site. Generation runs in the Node route, never in the
  Edge middleware.
- The stored site is immutable once generated (regeneration is an operator action, Phase 1:
  delete the stored site). The generation record stores channel, cost and duration so every
  on-demand build reports what it cost.
- While generating, the visitor sees a pending page that refreshes into the site; a failed
  generation shows the visitor a neutral retry state and the operator the real error.
- Share-token gating (ADR-0008) is unchanged and sits in front of all of it.

| Task | Owner agent | Owns for this sprint |
|---|---|---|
| ADR-0012, generate-on-request semantics, and the docs/02 serving-path amendment | architect | `docs/adr/0012-*.md`, `docs/02-architecture.md` |
| Prospect store, single-flight generation, site store, pending and failure states, serving | platform-engineer | `src/app/site/`, `src/app/_lib/sites/` (new), `src/middleware.ts` only if serving requires it, colocated tests |

Standing direction from Brendan: perfect, every company must feel different, excel at UI, IA and
UX. The structural-differentiation test (every theme pair differs in at least 3 of 9 structural
choices) enforces the "feel different" half mechanically.

Generation channel decision, per Brendan: handoff for development and fixture recording, the API
for the one measured live run and for production. The quality floor is structural; relaxing
ingest validation is Brendan's written call only.

### File ownership map

| Path | Owner agent | Sprint |
|---|---|---|
| `src/lib/pipeline/`, `src/lib/prompts/`, `src/lib/schemas/` | pipeline-engineer | Phase 1 |
| `src/lib/render/`, `src/app/`, `middleware.ts` | platform-engineer | Phase 1 |
| `src/lib/design/`, renderer visual layer | designer | Phase 1 |
| `src/lib/seo/` | seo-engineer | Phase 1 |
| `src/lib/industry/` | industry-analyst | Phase 1 |
| `src/lib/providers/` | integrations-engineer | Phase 1 |

Two agents must never own the same path in the same sprint. The queen assigns; workers do not
claim paths for themselves.

## Standing decisions

- Acquisition is preview-first. Free preview, pay to publish. ADR-0002.
- One Vercel project, one Supabase project, RLS isolation. ADR-0001.
- Only customer-confirmed facts are persisted or rendered. ADR-0003.
- Consent is an append-only ledger and `action_log.consent_grant_id` is NOT NULL. ADR-0004.
- No provider SDK outside `src/lib/providers/`. ADR-0005.
- Postgres is the queue. ADR-0006.
- The model picks a theme id and makes no other design decision. ADR-0007.
- Every site is built from an industry pack, chosen by the planner. docs/07-industry-packs.md.
- Reading grade, word budget and banned superlatives are QA gates.
- City pages publish only through the four-input gate, capped to the real service area. INV-15.
- Photography: owner authorized first, then licensed stock. Never scraped. INV-14.
- No SMS before Phase 4, and not without a per-client 10DLC plan approved by Brendan. INV-7.

## Open questions for Brendan

1. ~~Product name.~~ Answered 2026-09-20: run with "Northlight" for now. The name is shallow in
   the code (env-driven domains, a package name, the watermark), so nothing blocks on it. The
   final call is gated on the two moments that lock it in: registering the product domains and
   the first outbound send. Do a trademark knockout search before either; the name is crowded
   (a Chicago theatre, publishing imprints, several agencies).
0. ~~Which of the four themes earn their place~~ Partially answered 2026-09-20: Foundry earns
   its spot, per Brendan, with plenty of improvement still wanted. Heritage is broken at phone
   width and being fixed. Ironwood and harbor await a verdict. A fifth theme is being designed
   (sprint 2026-09-20-d). Standing direction: each signup must feel different; excel at UI, IA
   and UX.
2. Registrant of record for domains we buy: the customer (recommended) or The North.
3. Does this live under The North's Supabase organization alongside the AM portal, or its own?
