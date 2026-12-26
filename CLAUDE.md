# CustomerReady

Websites for local businesses. See `README.md` for setup and layout.

This repository holds code, tests and the published legal pages. Working documents live outside it:
do not add them here, or paste from them into issues, pull requests or commit messages.

## Hard rules

1. No provider SDK is imported outside `src/lib/providers/`.
2. `action_log.consent_grant_id` is NOT NULL: no action on a customer's behalf without a recorded grant.
3. No review gating, sentiment routing or incentives.
4. Rendering reads `business_facts` only, and no generated copy states a fact that is not there.
5. Every generated site is built from an industry pack and a hand-built theme. The QA gate is not optional.
6. City pages publish only through `canPublishCityPage`.
7. No em dashes, in code, docs or copy. `npm run style` checks.
8. Transactional and outbound email never share infrastructure.
9. Secrets never land in the repo. `.env.example` documents the shape.
10. Tests never touch a hosted database. `DATA_BACKEND=postgres` runs use scratch Postgres only
    (`src/app/_lib/testing/scratch-postgres.ts`). The vitest global setup enforces it; do not bypass it.
11. Shipped customer wording is approved before it changes.

## Conventions

- Types before implementation. Zod schemas at every model boundary and external input.
- Server Components by default. `"use client"` needs a reason.
- Migrations are additive. Never edit an applied migration.
- Tests are colocated as `*.test.ts`. A Chromium test is named `*.browser.test.ts`.
- Commits: `area: what changed`.
- Render visual work and look at it at 390 and 1280.
