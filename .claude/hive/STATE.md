# Hive state

Read this first. Update it when ownership or status changes.

## Phase

**Phase 1, in progress, and handing off to Claude Code.** See `docs/11-running-locally.md`. The generation pipeline runs end to end against fixtures and renders a
complete five page site that passes the QA gate. Not yet done: a live model call (no key has been
used, so cost and latency are unmeasured), image generation, the database, and billing.
See `docs/04-roadmap.md`.

## Critical path

| Item | Owner | Status | Blocks |
|---|---|---|---|
| Google Business Profile API access application | Brendan | **not started** | all of Phase 3 |
| Product domain registered | Brendan | not started | Phase 1 preview hosting |
| Outbound sending domains, separate from transactional | Brendan | not started | Phase 1 outbound test |

## Current sprint

None. Start one with `/sprint <goal>`.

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

1. Product name. "Northlight" is a working name and has not been trademark cleared.
0. Which of the four themes earn their place, and what a fifth should be. Screenshots are in
   `out/screenshots/themes/`.
2. Registrant of record for domains we buy: the customer (recommended) or The North.
3. Does this live under The North's Supabase organization alongside the AM portal, or its own?
