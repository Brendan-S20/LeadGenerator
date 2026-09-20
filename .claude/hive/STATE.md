# Hive state

Read this first. Update it when ownership or status changes.

## Phase

**Phase 0.** Scaffold exists and verifies (typecheck, build, 9 tests, style scan). No product
behavior is implemented: there is no model provider, no database connection, and no billing.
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
| (none assigned) | | |

Two agents must never own the same path in the same sprint. The queen assigns; workers do not
claim paths for themselves.

## Standing decisions

- Acquisition is preview-first. Free preview, pay to publish. ADR-0002.
- One Vercel project, one Supabase project, RLS isolation. ADR-0001.
- Only customer-confirmed facts are persisted or rendered. ADR-0003.
- Consent is an append-only ledger and `action_log.consent_grant_id` is NOT NULL. ADR-0004.
- No provider SDK outside `src/lib/providers/`. ADR-0005.
- Postgres is the queue. ADR-0006.
- No SMS before Phase 4, and not without a per-client 10DLC plan approved by Brendan. INV-7.

## Open questions for Brendan

1. Product name. "Northlight" is a working name and has not been trademark cleared.
2. Registrant of record for domains we buy: the customer (recommended) or The North.
3. Does this live under The North's Supabase organization alongside the AM portal, or its own?
