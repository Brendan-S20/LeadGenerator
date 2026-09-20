---
description: Close a sprint with actual proof, not assertions
---

Close out the current sprint on Northlight.

1. Dispatch `qa-verifier` against everything changed in this sprint. Give it the file list.
2. If the sprint touched any compliance surface, dispatch `compliance-officer` in the same message
   so the two run in parallel.
3. Collect both verdicts. If either returns NOT VERIFIED or a blocking finding, the sprint is not
   closed. Create follow-up tasks and say plainly that it is not closed.
4. On a clean verdict: append a sprint summary to `.claude/hive/JOURNAL.md` with what shipped, what
   was proven and how, what is still open, and any new ADRs.
5. Update the "Current state" section of CLAUDE.md and the status column in `docs/04-roadmap.md`.
6. Report to Brendan in under ten lines: what works now that did not before, what the proof was,
   what is next, and anything that needs a decision from him.

Never report a sprint closed on the strength of an agent saying it finished. The standard is a
build, a test, a screenshot, or a walkthrough.
