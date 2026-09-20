# Northlight

A month-to-month subscription that builds and runs a local business's online presence with AI:
website, Google Business Profile, reviews, and listings, sold without a sales call. A product of
The North.

## Read first

| Document | What it answers |
|---|---|
| `docs/00-business-case.md` | Is this a business? Pricing, unit economics, the trial decision |
| `docs/01-prd.md` | What are we building, for whom, in what order |
| `docs/02-architecture.md` | How it is built, and why one project rather than one per tenant |
| `docs/03-compliance.md` | **What will get us shut down.** Ten invariants, each with a source |
| `docs/04-roadmap.md` | Phases, owners, status |
| `docs/05-design-system.md` | The design standard, the scale, and the four themes |
| `docs/06-conversion-standard.md` | **Evidence graded.** What actually makes these sites convert |
| `docs/07-industry-packs.md` | The six packs, and how to build a seventh |
| `docs/08-seo-standard.md` | **Evidence graded.** How these rank, and what we refuse to do |
| `docs/09-imagery.md` | Photo sourcing hierarchy and what we will never do |
| `docs/10-teardowns.md` | Thirty leading sites torn down, and the rules that came out of it |
| `docs/11-running-locally.md` | **Read this first if you just unzipped it.** Cutover to Claude Code |
| `docs/adr/` | Decisions that a future session should not reverse by accident |
| `CLAUDE.md` | How the hive works: roster, rules, hard constraints |

## The hive

This repository is worked by a coordinated set of agents, not one generalist. The main session
delegates to specialists in `.claude/agents/`. Shared state lives in `.claude/hive/`.

```
/sprint <goal>        plan and dispatch a sprint with explicit file ownership
/verify               close a sprint with proof, not assertions
/compliance-check     audit against the invariants; the officer can block a merge
/standup              where the project actually stands
/adr <decision>       record a decision worth not reversing
```

Read `CLAUDE.md` before your first sprint. The rules about file ownership and about nothing
closing without proof are what keep multi-agent work from being slower than working alone.

## Getting started

Render a generated site and look at it:

```bash
npm run preview vandenberg-roofing ironwood   # also: harbor, foundry, heritage
node scripts/screenshot.mjs vandenberg-roofing
```

```bash
npm install
cp .env.example .env.local     # fill it in; see docs/04-roadmap.md Phase 0
npm run typecheck
npm test                       # passes with no API keys present, by design
npm run dev
```

Local hosts map like this: `localhost` is the control plane, `*.northlight.site` is a tenant
preview, anything else is treated as a custom domain and must resolve against the tenants table.

## Before anything else

Submit the Google Business Profile API access application. It is an allowlist with a stated
fourteen-day review that is reported to take weeks, and it blocks all of Phase 3. Everything else
on the roadmap can start without it. Nothing in Phase 3 can.
