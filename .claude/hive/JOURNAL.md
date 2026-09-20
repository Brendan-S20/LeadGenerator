# Hive journal

Newest entries at the bottom. Three to six lines each. What changed, what was verified, what the
next agent needs to know.

---

**2026-09-20, queen, project inception**
Scaffolded the repository, the docs set, and the hive. Research completed on competitive pricing,
Google Business Profile API and policy constraints, FTC review rules, and infrastructure cost;
sources in `docs/research/sources.md`.
Three findings changed the product before any code: full automation of profile actions requires
recorded express consent plus 48-hour client notification, review gating is illegal under both
Google policy and 16 CFR 465, and third-party business data cannot be persisted before the customer
confirms it. All three are now invariants.
Next: Brendan submits the Google Business Profile API access application. Then Phase 1, which is the
preview generator and nothing else.

**2026-09-20, queen, scaffold**
Wrote the repository skeleton: Next.js App Router with host-based routing in `middleware.ts`,
the full Supabase schema in `supabase/migrations/0001_init.sql` with RLS and the two structural
invariants (`action_log.consent_grant_id` NOT NULL, 30-day cache constraint on Google-derived
rows), the zod contracts in `src/lib/schemas/site.ts`, the QA gate, the consent wrapper, and the
provider interfaces.
Verified: `npm run typecheck` clean, `npm run build` clean (6 routes), `npm test` 9 passing,
`scripts/style-scan.sh` clean. The QA gate tests include the two cases that matter: a claim citing
an empty field and a claim citing a field that does not exist.
Next agent: the pipeline has PLAN and WRITE wired but no model provider implementation. Build the
fake provider that replays fixtures before building the real one, so the suite keeps passing with
no API keys. See `.claude/skills/pipeline-fixture`.
