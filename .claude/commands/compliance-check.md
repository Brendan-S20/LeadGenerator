---
description: Audit the codebase or a proposed change against the compliance invariants
argument-hint: [optional: file, directory, or feature description]
---

Run a compliance audit on: **$ARGUMENTS** (if empty, audit the whole repository).

Dispatch the `compliance-officer` agent. Give it the scope and tell it to check all ten invariants
in `docs/03-compliance.md`, not only the ones that seem relevant.

Pay particular attention to these four, which are the ones that end the business rather than
embarrass it:

- INV-1, an action taken without a recorded consent grant for that action class
- INV-4, any sentiment branching, incentive, or consumer review text we draft
- INV-6, third-party data persisted past what its terms allow
- INV-8, cold outreach on transactional email infrastructure

Report findings ranked by severity with the file, the line, the real-world consequence, and the
smallest fix. If clean, say so in one line and stop.
