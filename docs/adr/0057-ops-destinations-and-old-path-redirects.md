# ADR-0057: Six operator destinations, and how every old /ops URL still answers

- Status: **Proposed** 2026-11-12, pending Brendan's visual on the PR (label approval: visual).
- Date: 2026-11-12
- Related: issue #169 (Redesign 2 of 5), parent #167, issue #168 and PR #188 (the status model this
  builds on), issues #170 and #171 (the phases that rebuild the wrapped pages), INV-28 and its scan
  (`src/app/_lib/ops/inv28.test.ts`), ADR-0022 (the operator console).
- Numbering: 0057 is the next ADR number free on origin/main at 381eb1a.

## Context

The operator console had fifteen top-level links and no shared chrome: each page drew its own
heading, and the overview mixed business state with database and environment notes (the audit
behind #167). Issue #169 asks for six destinations (Home, Requests, Businesses, Work queue, Media,
Settings), a shared layout, and a Home that leads with today's actions, while every old URL keeps
working and the pages that phases 3 and 4 will rebuild are only wrapped for now.

Two constraints shaped the answer. INV-28 clause 3 means every `page.tsx` and `layout.tsx` under
`/ops` must start with `await requireOperator()`, and the scan fails on anything else. And a Next
layout cannot see the path it wraps, so the active destination cannot be marked from the root
layout alone.

## Decision

1. **One navigation model.** `src/app/control/ops/_components/ops-nav.ts` lists the six
   destinations, each destination's sub-pages (the first is what the destination itself shows), the
   code flag a sub-page is listed behind, the path prefixes a record or a confirm step sits under,
   and `MOVED`, the map from every old top-level path to its new one. The layout, every page head,
   the redirect stubs, the tests and the screenshot script read it; nothing else lists an ops path.
2. **Moved pages get a redirect stub.** A page whose directory held only the page and its own
   helpers moved under its destination (fourteen of them). Its old path keeps a `page.tsx` that
   gates, then redirects with `movedTo`, which carries the query string, so a write route that
   still sends `?audit=failed` or `?life=paused` back to the old path lands on the page that
   explains it. The act routes, confirm pages and component files stayed where they were, so no
   form target and no INV-28 allowlist entry changed.
3. **Pages with dynamic children or an off flag stay put.** `prospects/[slug]`, `indexing` and
   `indexing/[slug]`, `gbp`, `shop` and `shop/catalog/...` keep their paths and are listed as
   sub-pages of their destination; the flagged ones only while the flag is on. Phase 3 decides the
   business record's final address; phase 4 the work queue's. Moving them now would move route
   handlers (the stored-site viewer, site media) for no user-visible gain.
4. **The shell is drawn by nested layouts.** The root ops layout gates and injects CSS only. Each
   destination directory, and each retained old directory, has a five-line `layout.tsx` that gates
   and renders `OpsShell` with its destination id, so the active destination carries
   `aria-current`. Home renders the shell itself, being the one page at the destination's root. The
   sub-page tabs are drawn by `PageHead` from the page's own path.
5. **Home reads what the dashboard already reads.** The action list is the needs-attention queue
   mapped into the status model's work dimension (`home-actions.ts`: type, owner, due, priority),
   with due dates only from promises the product already makes. The pipeline counts come from the
   same prospect and site-status reads the Businesses list does, computed once in
   `collectDashboard`. No new store, no new table.

## Consequences

- Fourteen old URLs answer with a redirect, and `ops-nav.test.ts` reads the tree so a moved path
  without its stub, a listed page without a file, or a page nobody lists fails.
- Act routes still redirect to old paths after a write; the stub adds one hop. Repointing them is a
  small follow-up that touches their tests, left out of this phase on purpose.
- The business record is reached at `/ops/prospects/<slug>` under the Businesses destination until
  #170 moves it; `/ops/prospects` itself redirects to `/ops/businesses`.
- `OPS_NAV`, the flat list, is gone; `navPages(flags)` gives the same enumeration.
- A new destination or sub-page is one entry in `ops-nav.ts` plus a page, and, for a new
  directory, the five-line layout.
