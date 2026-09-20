# Northlight: moving to Claude Code

**This repository was built for Claude Code and has never run there.** Everything in `.claude/`,
the eleven agents, the five commands, the style hook, the hive state files, is designed for a local
session and is untested in its target environment. That is an unverified assumption sitting at the
centre of the project, and it should be the next thing that stops being unverified.

---

## The short answer on timing

**Move now.** Not because the cloud session has run out of useful work, but because everything
remaining on the critical path needs things a cloud session does badly or cannot do at all:

| Next piece of work | Why it needs the laptop |
|---|---|
| The first live model call | Your API key, your spend, and an iteration loop measured in seconds |
| Supabase project and migrations | Real database, real RLS, the tenant isolation test against an actual Postgres |
| Stripe test mode end to end | Webhooks need a tunnel to your machine |
| Vercel deploy and domain attach | Your account, your DNS, and the domain API rate limit is a real thing to watch |
| Photo storage and EXIF stripping | Real files, real buckets |
| Design iteration | `npm run preview && npm run shots` in a loop, without a round trip |

The defect found in the same sprint as this document is the argument: `middleware.ts` was at the
repository root, but with a `src/` directory Next expects `src/middleware.ts`. **The entire
multi-tenant routing layer had never executed.** It compiled, it typechecked, it passed tests, and
it was dead code. A local dev server would have shown that on day one.

## Cutover, in order

```bash
unzip northlight.zip && cd northlight
npm install
npx playwright install chromium     # the screenshot scripts fall back to this

npm run typecheck && npm test && npm run build   # expect 65 tests passing
npm run preview vandenberg-roofing               # QA gate PASS, 566 words, grade 4.6
npm run shots vandenberg-roofing                 # writes out/screenshots/
open out/preview/vandenberg-roofing/index.html
```

If all of that passes, the toolchain is intact on your machine and nothing was lost in transit.

Then:

```bash
cp .env.example .env.local
# fill in ANTHROPIC_API_KEY, MODEL_PLAN, MODEL_WRITE
claude                                # open Claude Code in the repo
```

In the session:

```
/standup          reads the hive state, the journal and the roadmap
/sprint run the pipeline live against a real model and record the fixture
```

That sprint is the Phase 1 milestone that is still unmet. **Every cost and latency figure in this
repository is a fixture replay reading $0.00.** Until a live run happens, the $1.00 and 180 second
budgets are budgets, not measurements.

## What to check on the first Claude Code session

The hive has never run. Treat the first session as a test of it, not only of the product:

1. **Do the agents load?** `.claude/agents/*.md` frontmatter, eleven of them.
2. **Do the commands work?** `/standup`, `/sprint`, `/verify`, `/compliance-check`, `/adr`.
3. **Does the style hook fire?** Write an em dash into any file and confirm the edit is blocked.
   That hook was tested here by piping JSON into the script, not by Claude Code invoking it.
4. **Does file ownership hold?** Run one sprint with two agents in parallel and check the journal
   for collisions. The one-writer-per-path rule is the thing that makes this faster than working
   alone, and it has never been under real load.
5. **Permissions.** `.claude/settings.json` denies `git push`, `supabase db reset` and
   `vercel --prod` on purpose. Confirm those denials actually fire before you rely on them.

Expect to fix things. The hive is a design, not a proven system.

## What stays here

Cowork is better at some of this, and it is worth keeping both:

- **Research sweeps.** The four-way constraint research and the five-way teardown of thirty sites
  were run as parallel subagents with web access. That is materially faster here.
- **Long-form documents.** The evidence-graded standards in `docs/` were written here.
- **Competitive monitoring.** A scheduled task that re-runs a teardown quarterly and reports what
  moved is a natural fit, and it keeps `docs/10-teardowns.md` from going stale.
- **Anything needing a lot of parallel reading.** Rank checks, policy changes, pricing updates.

The split that works: **build and verify on the laptop, research and write in the cloud, and keep
the repository as the single source of truth for both.**

## Push it somewhere

The git history is intact in the archive, and the commits carry the reasoning. Put it on GitHub
under your account before the first real sprint, so the hive's journal and the code history live
together and you can branch per sprint as `CLAUDE.md` describes.

## Known rough edges at handoff

- No live model call has happened. Cost and latency are unmeasured.
- Photo storage, EXIF stripping and the send are not wired. The slots, the page and the readiness
  scoring are. `src/app/api/photos/route.ts` returns 501 on purpose.
- Supabase is schema-only. Two migrations, never applied to a real project.
- Lighthouse has never been run against a generated site. The performance claims are architectural
  arguments, not measurements.
- The fixtures are composites, not recordings. Replace them with a real prospect from the lead
  pipeline before the reply-rate test.
