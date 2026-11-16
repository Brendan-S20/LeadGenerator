# ADR-0063: The operator console shows a sign-in screen, not a 404, to a signed-out page GET

- Status: **Proposed** 2026-11-16, pending Brendan on the PR (labels `needs-brendan`, `approval: visual`)
  and this office's review of the INV-28 amendment of 2026-11-16 (docs/03-compliance.md).
- Date: 2026-11-16
- Related: issue #195, ADR-0008 (the 404 refusal posture), ADR-0018 and ADR-0029 (the ops sign-in),
  ADR-0057 (the console shell), INV-28.

## Context
Brendan, Nov 11 2026: "I don't like how /ops login works." The cause: every ops page answered a
signed-out visitor with a 404, so `/ops` looked broken until you already knew to type `/ops/enter`.
Brendan decided on Nov 16 2026 at 1:13 AM ET: "CR #195: yes, show a sign-in link instead of a 404".
CustomerReady Product's acceptance (on the issue): a minimal screen with a sign-in link, no ops data,
noindex; land back on the page asked for, same-origin `/ops` paths only; APIs and POSTs unchanged; a
signed-in non-operator keeps the 404.

## Decision
1. **`requireOperator` throws `unauthorized()` for a signed-out page GET, `notFound()` for the rest.**
   Next's `unauthorized()` (`experimental.authInterrupts`) renders `src/app/control/unauthorized.tsx`
   in place with a 401, so the browser keeps the URL it asked for. It sits at `/control`, not under
   `ops/`, because the ops layout itself throws, and a segment's own boundary does not catch its own
   layout. Not a redirect: a redirect would add a hop and a URL change for no gain.
2. **The middleware marks a page GET.** On every control-host `/ops` request it drops any client copy
   of `x-cr-ops-return` and, for GET and HEAD only, sets it to the browser path and query when that is
   a safe return path (else `/ops`). No mark means the 404, which is how a POST to a page path keeps
   today's answer. Route handlers never call `requireOperator`, so their refusals are untouched.
3. **A signed-in non-operator** is a visitor carrying a well-formed customer account session cookie.
   It is judged by shape, not by reading the session store, because the files-mode read sweeps
   expired sessions from disk and INV-28 clause 5 allows no write from an ops page.
4. **The return path** is `?next=` on `/ops/enter`, a hidden field in the form, and the 303 target on
   success. One function, `safeOpsReturnPath`, decides at every hop. A refused POST drops it, so every
   failure is the same response it was before (a cap refusal never reads the body).

## Consequences
- The sign-in screen confirms that a console exists at `/ops`. `/ops/enter` already did; accepted by
  Brendan's decision.
- One experimental Next flag is on. If a Next upgrade drops or renames `authInterrupts`, the ops
  layout would fail to render; `require-operator.test.ts` and the screenshot run catch it.
- INV-28 clauses 1 and 3 are amended (2026-11-16) and the scan's clause (e) permits exactly one URL
  read, pinned with planted cases.

## Revisit when
- Deploy B removes `OPS_TOKEN`: the screen and the return path carry over unchanged.
- A second caller of `unauthorized()` is proposed: the scan blocks it until this ADR is revisited.
