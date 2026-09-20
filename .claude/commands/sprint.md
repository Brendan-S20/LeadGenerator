---
description: Plan and run a sprint across the hive with explicit file ownership
argument-hint: [sprint goal]
---

Run a sprint on Northlight toward this goal: **$ARGUMENTS**

Follow this sequence exactly. Do not skip the planning step even when the goal seems obvious;
parallel agents without assigned file ownership is how multi-agent work becomes slower than
working alone.

1. Read `.claude/hive/STATE.md` and the last ten entries of `.claude/hive/JOURNAL.md`.
2. Read `docs/04-roadmap.md` and confirm this goal belongs to the current phase. If it does not,
   say so and ask before proceeding.
3. Break the goal into tasks with TaskCreate. For each task name the owning agent from the roster
   in CLAUDE.md and the exact file paths it owns for this sprint.
4. Write the ownership map into `.claude/hive/STATE.md` under "Current sprint". Two agents must
   never own the same path.
5. If the goal touches Google Business Profile, reviews, outbound email, SMS, or third-party data
   caching, run `compliance-officer` on the plan **before any code is written**, not after.
6. Dispatch. Independent tasks go out in a single message so they run in parallel. Dependent tasks
   wait. Agents do not delegate; if one hands back saying it needs another specialist, you dispatch
   that specialist.
7. As each agent hands back, append its journal entry if it did not, and update STATE.md.
8. Close with `/verify`. A sprint is not done because the agents finished. It is done when there
   is proof.
