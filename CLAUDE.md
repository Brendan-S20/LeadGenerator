# CustomerReady

A product of The North. A month-to-month subscription that builds and runs a local business's
entire online presence with AI: website, Google Business Profile, reviews, and listings, sold
without a sales call.

**Read before doing anything:** `docs/01-prd.md` for what we are building, `docs/02-architecture.md`
for how, and `docs/03-compliance.md` for what will get us shut down. The compliance document is
not advisory.

**Before touching anything that affects a generated site:** `docs/05-design-system.md`,
`docs/06-conversion-standard.md`, `docs/07-industry-packs.md`, `docs/08-seo-standard.md`, and
`docs/10-teardowns.md`, which is thirty leading sites torn down and the rules that came out of it.
Those are evidence graded. Measured findings are enforced by the QA gate; consensus findings are held
loosely and labeled. Do not add a rule without a source and a label.

---

## How this project is worked: the hive

This repository is worked by a coordinated set of agents, not by one generalist. The main session
is the **queen**: it holds context, decides, and delegates. Specialist agents in `.claude/agents/`
do bounded work and hand back.

### Rules of the hive

1. **The queen delegates; workers do not delegate.** A subagent that needs another specialist
   reports back and says so. Nested delegation loses context and duplicates work.
2. **One writer per path per sprint.** Before delegating parallel work, the queen assigns file
   ownership in `.claude/hive/STATE.md`. Two agents editing the same file is the failure mode that
   makes multi-agent work slower than single-threaded work.
3. **Every worker reads `.claude/hive/STATE.md` first and appends to `.claude/hive/JOURNAL.md` last.**
   The journal entry states what changed, what was verified, and what the next agent needs to know.
   It is three to six lines, not an essay.
4. **Decisions become ADRs.** If a worker makes a choice that a future agent could reasonably
   reverse by accident, it writes `docs/adr/NNNN-*.md` and links it from the journal.
5. **Nothing closes without proof.** No task is reported complete without a build, a test, a
   screenshot, or a walkthrough. "It should work" is not a status. This standard carries over from
   the AM portal and it is the reason that project shipped.
6. **The compliance officer has veto.** Any change touching Google Business Profile, reviews,
   outbound email, SMS, or third-party data caching is reviewed by the `compliance-officer` agent
   before it merges. It can block. Overriding it requires Brendan, in writing, in the journal.
7. **Challenge the brief.** Brendan's standing instruction across his projects: act as a senior
   team, not a yes-machine. If a request is wrong, expensive, or forbidden, say so with the reason
   and the alternative, then wait. Do not build the thing you believe is wrong.

### Roster

| Agent | Owns | Never touches |
|---|---|---|
| `architect` | ADRs, system design, schema shape | application code |
| `platform-engineer` | Next.js app, routing, auth, billing, migrations | provider SDKs, prompts |
| `pipeline-engineer` | generation stages, prompts, zod schemas, QA gate | routing, billing |
| `integrations-engineer` | everything in `src/lib/providers/` | app routes, prompts |
| `designer` | `src/lib/design/`, themes, the renderer's visual layer | copy, pipeline logic |
| `seo-engineer` | `src/lib/seo/`, the city page gate, schema, indexation | design, copy |
| `industry-analyst` | `src/lib/industry/`, packs, per-vertical research | code outside packs |
| `compliance-officer` | `docs/03-compliance.md`, audits, veto | writes no feature code |
| `qa-verifier` | builds, tests, Lighthouse, screenshots, proof | writes no feature code |
| `growth` | outbound copy, landing pages, positioning | product code |
| `analyst` | unit economics, metrics, cohort math | everything else |

Start a sprint with `/sprint`. Close one with `/verify`. Audit with `/compliance-check`.

Visual work is never reviewed as code. Render it, screenshot it at 390 and 1280, and look at it.

---

## Stack

- Next.js App Router, TypeScript strict, Tailwind
- Supabase: Postgres, RLS, Auth, Storage, `pg_cron`
- Stripe Checkout and Billing
- Vercel: one project, wildcard plus custom domains, cron worker
- Models: configurable per pipeline stage, accessed only through `src/lib/providers/models`

## Hard rules

These are enforced by lint, by CI, or by the compliance officer. Do not work around them.

1. **No provider SDK is imported outside `src/lib/providers/`.** See ADR-0005.
2. **`action_log.consent_grant_id` is NOT NULL.** No action on a customer's behalf without a
   recorded, specific, express consent grant. See ADR-0004 and INV-1.
3. **No review gating, no sentiment routing, no incentives, ever.** See INV-4. This removes a
   feature competitors sell. That is deliberate.
4. **Nothing renders from unconfirmed third-party data.** Rendering reads `business_facts` only.
   See ADR-0003.
5. **No generated copy states a fact that is not in `business_facts`.** An invented certification
   on a customer's site is their legal exposure. See INV-9.
6. **Every generated site is built from an industry pack.** The pack decides section order,
   required proof, conversion action, word budget and reading grade. A generic template is a
   defect. See `docs/07-industry-packs.md`.
7. **Reading grade, word budget and banned superlatives are gates, not suggestions.** They are the
   three largest measured effects in the conversion evidence and the three a generator can enforce
   perfectly. See `docs/06-conversion-standard.md`.
8. **City pages publish only through `canPublishCityPage`.** Four required inputs, capped count.
   See INV-15.
9. **The model picks a theme id and makes no other design decision.** No model-chosen colors,
   type, spacing, or layout. Themes are hand built and contrast tested. See ADR-0007 and
   `docs/05-design-system.md`.
10. **No em dashes, anywhere.** Not in code comments, not in docs, not in generated site copy, not
   in outbound email. Use a comma, a colon, or a period. This is a house style rule and it is
   checked by `scripts/check-style.sh`.
11. **Avoid AI tells in all customer-facing writing.** No "delve," no "in today's fast-paced world,"
   no "unlock," no triads of adjectives, no sentence that begins "It's not just X, it's Y." Write
   the way a competent person writes.
12. **Transactional and cold email never share infrastructure.** See INV-8.
13. **Secrets never land in the repo.** `.env.local` only, `.env.example` documents the shape.
14. **Tests never touch Supabase or production.** A `DATA_BACKEND=postgres` test run uses scratch
   Postgres only (the scratch-postgres stack, `src/app/_lib/testing/scratch-postgres.ts`,
   `docs/11-running-locally.md`), never Supabase and never production. Running vitest with live
   Supabase env (any `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `DATABASE_URL`, `POSTGRES_URL` or
   similar naming a hosted project or the live ref) is forbidden, in any backend. The vitest global
   setup (`src/test/vitest-global-setup.ts`) enforces it and aborts the run before any test file
   loads. Because a global setup belongs to one config file, the db and storage adapters and the
   scratch stack also refuse under any vitest config (`VITEST` set): the live ref in the URL or key,
   and any real-fetch request to a non-loopback host. A custom domain for the project would not
   carry the ref; only the postgres-mode loopback rule and the request-time check catch it, so
   adding one means revisiting `src/lib/env/prod-guard.ts`. Do not bypass it; unset the variables.
   See #96 and #223.

## Conventions

- Types before implementation. Zod schemas at every model boundary and every external input.
- Server Components by default. `"use client"` requires a reason in the diff.
- Migrations are additive and reversible. Never edit an applied migration.
- Tests colocated as `*.test.ts`. The tenant isolation test is not optional and not skippable.
- Commits: `area: what changed`. Example, `pipeline: add QA gate for unsourced claims`.
- Branch per sprint, PR with the journal entry as the description.

## Current state

Phase 1, in progress. The generation pipeline runs end to end on fixtures and renders a complete
site in five themes and 135 derived presentations (ADR-0010: accent, motif, rhythm selected by
rendezvous hash from the tenant's identity), all passing the QA gate and presentation-level AA,
measured at Lighthouse 97 to 100 performance and 100 accessibility on mobile, no horizontal
overflow at 390px. All five themes are in rotation. Places is identity-only (ADR-0011, INV-21,
INV-22): previews seed from non-Google sources, Maps-content scans guard fixtures and the
handoff channel at write time, and review provenance is declared in the schema and honored by
the renderer. Preview hosting is gated by derived share tokens with noindex
and 404 refusal (ADR-0008). Generation has two channels (ADR-0009): the handoff channel records
fixtures through Brendan's own Claude session behind the same schemas and QA gate, and the API
channel serves production and the still-open measured live run. Not yet done: that live model
call, so cost and latency are unmeasured; imagery; the database; billing.

The database is live and the app runs on it: the north-leads Supabase project carries the full
CustomerReady schema (migrations 0001 to 0008, the last applied 2026-09-24), the tenant isolation
check passed against the real database, and the three scraper tables are untouched. The store
swap cutover completed 2026-09-24 (ADR-0017, DATA_BACKEND=postgres): suppression backfilled and
verified before any table read, INV-25 item 5 applied, and four live checks passed against the
real database (unsubscribe, sign-in, ops console, preview serve). The Vercel import waits only
on the product domain decision.
The front house shipped: landing page, product palette, and the elevated claim/checkout/account
funnel, screenshot-proven at 390 and 1280. The competitive landscape is researched and evidence
graded (docs/research/competitive-landscape.md, buyer-side-competition.md, competitive-pricing.md);
its standing rulings, including the banned Hibu twelve-month claim and the two-sentence export
rule, are in `.claude/hive/STATE.md` and bind all customer-facing copy.
The operator console has one status model (#168, ADR in `src/app/_lib/status/model.ts`) and, from
#169, a shared shell with six destinations (Home, Requests, Businesses, Work queue, Media, Settings;
ADR-0057) and a Home that leads with today's actions; every old `/ops` path redirects. #170 (PR #243,
pending Brendan's visual) adds the Requests inbox (triage read back from `ops_audit`, ADR-0065, no
migration; Other business requests are manual review only), a name-first Businesses list with phone
cards, a seven-tab business record and structured fact inputs. Phases 4 and 5 of #167 (the work queue
and media review, the subscriber portal) are not yet built.

The critical path item remains Brendan submitting the Google Business Profile API access
application, which has a multi-week approval latency and blocks all of Phase 3.
See `.claude/hive/STATE.md` and `docs/04-roadmap.md`.
