---
description: Write an architecture decision record for a choice that was just made
argument-hint: [the decision]
---

Write an ADR for: **$ARGUMENTS**

Dispatch the `architect` agent. It should read the existing ADRs in `docs/adr/` first so the
numbering and voice stay consistent, then write `docs/adr/NNNN-short-slug.md` with:

- Status, Date
- Context: what forced a decision. Cite the constraint, with a source if it is external.
- Decision: one paragraph, in the active voice.
- Consequences: what this makes easy, what it makes hard, and whether it is one-way.

Under one page. An ADR nobody reads is worse than no ADR. Link it from the journal entry.
