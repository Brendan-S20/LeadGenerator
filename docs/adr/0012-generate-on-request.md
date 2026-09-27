# ADR-0012: A preview generates on its first request, once, and is served immutable

- Status: accepted. Implements Brendan's written request of 2026-09-21, recorded in the queen's
  sprint-open commit and in `.claude/hive/JOURNAL.md`.
- Date: 2026-09-21
- Related: ADR-0002, ADR-0006, ADR-0008, ADR-0009, INV-20, INV-22

## Context

`src/app/site/page.tsx` is a stub: it reads the slug the middleware resolved and prints it back.
Every `sites` row that exists anywhere today was produced ahead of a request, by a script running
against a fixture, either the handoff channel (ADR-0009) or a future live run. ADR-0002 fixed the
acquisition motion as free-preview-first and called the result "instantly generated," which was
true in the sense that generation is cheap and unmetered. It did not say when generation happens,
and the implicit answer so far has been an operator batch before the link goes out.

Brendan's brief moves the trigger from send time to click time: a slug generates the moment its
token-valid link is first requested, not before. The queen fixed the semantics for this sprint as
the sprint contract in `.claude/hive/STATE.md` (2026-09-21-d), and the platform-engineer is building
the prospect store, single-flight generation, site store, and pending and failure states against
them in parallel with this record. This ADR is the reasoning behind that contract, so a future agent
who could reverse a piece of it by accident has the reasoning in front of them, not just the rule.

## Decision

**1. Record-gated.** A slug generates only if an operator-created prospect record exists for it: a
facts JSON per INV-22 and INV-23 seeding, with an optional proof feed, in the server-side prospect
store. An unknown slug is a 404, whether or not its token would otherwise verify. This is the cost
and abuse wall: no open endpoint can spend model tokens against arbitrary business names typed into
a subdomain. It also keeps INV-22's seeding sources, the prospect's own site, a public registry, or
operator research, a human act performed once per prospect, not a side effect of a request. That
matters because ADR-0011's own recommendation is to cap operator research and never build a preview
from nothing; a request-triggered generation with no record gate would quietly reintroduce the thing
that recommendation exists to prevent.

**2. Single-flight, generate once, immutable.** Concurrent first requests for the same slug coalesce
into one generation; the site record, once written, is read-only from the serving path forever
after. Regeneration is an operator action, Phase 1: delete the stored site and let the next request
regenerate it. This carries INV-20's reasoning, a published presentation is pinned and never
recomputed, one stage earlier in the lifecycle: a generated site's content, like its presentation,
does not change under a visitor's feet because we redeployed, retried, or a nondeterministic model
call landed differently the second time. It is also the load-bearing cost decision, see Consequences
below: because generation is paid once per slug regardless of traffic, cost tracks prospect count,
not visits.
*Amended 2026-09-27 by ADR-0023: regeneration no longer deletes a served site; it builds a candidate
beside it and swaps through `promote_site` only on a clean gate, and only an unserved slug still
clears and regenerates on the next request.*

**3. The generation record.** Every on-demand build stores channel, cost and duration alongside the
site. Two readers: Brendan, who gets load-per-request visibility with no separate instrumentation
effort, and ADR-0009's still-open live-run milestone, which needs exactly these two numbers and has
had nowhere to land them because nothing has generated against a live key yet. The first real
request that lands after a key exists is also the first row in this table. The milestone closes
itself the moment both conditions are true, rather than requiring a standalone measurement exercise
later.

**4. Pending and failure semantics.** The visitor sees a neutral pending page while the first
generation runs, which refreshes into the finished site or into the same neutral page again. A
failed generation shows the visitor a neutral retry state, never a stack trace, never a hint at
which stage failed. The operator sees the true error against the generation record. A QA-gate
failure is a generation failure, not a degraded site served with a warning: the gate described in
`docs/02-architecture.md` section 4 is not optional at recording time and it is not optional here.
A build that fails QA is recorded as failed and the slug stays pending until an operator acts, the
same posture the handoff channel already holds under ADR-0009.

**5. Phase 1 storage is provisional, and this ADR says so on purpose.** In-process single-flight, a
module-level map keyed by slug, and a filesystem-backed site store are correct exactly as long as
one process serves every request. On a multi-instance Vercel deployment, two concurrent first
requests can land on two different processes; coalescing inside one process does nothing, two
generations run, and decision 2's once-only cost guarantee is defeated by the deployment topology
rather than by a bug. Phase 2 replaces both halves: the lease moves into Postgres, the same locking
discipline ADR-0006 already runs for the job queue, `FOR UPDATE SKIP LOCKED` against a row that
represents the in-flight generation, and the store moves into Supabase, a table for the record and
storage for any artifact too large for a row. This boundary is stated here so that nobody ships the
filesystem store to a multi-instance deployment believing Phase 1 already solved that problem.

**Relation to ADR-0002.** This mechanizes Option C without changing it. The preview is still free,
still gates only publish, and the artifact a prospect receives is still the same object the
self-serve motion produces. What moves is the moment of generation, from an operator batch before
send to the first click after send. ADR-0002 called the preview "instantly generated"; read
literally, that stops being true the instant this ships, because the first visitor now pays whatever
p95 latency the roadmap has not yet measured. Read as intended, cheap and unmetered rather than
zero-latency, it still holds. Treat this paragraph as the amendment; ADR-0002's Decision line stays
as written.

**Relation to ADR-0008.** Token verification is unchanged and still runs first, in the middleware,
before any request reaches the route that can trigger generation. The token gate and the record gate
answer different questions and both must pass. The token proves the requester holds a link we
issued for this slug. The record gate proves we still intend this slug to exist at all. Neither
substitutes for the other: because tokens are derived rather than stored, a token can still verify
for a slug whose prospect record an operator has since deleted, and the record gate is what turns
that case into a 404 instead of a generation.

## Consequences

- **Minutes of human attention per tenant per month: zero added.** Creating the prospect record is
  the one human act this design requires, and it is the act growth already performs to seed a
  preview under ADR-0011's DISCOVER stage, not a new step layered on top of it. Regeneration is an
  operator action but not a recurring per-tenant one; it is the exception path for a wrong or stale
  generation, not a monthly task.
- **Cost per tenant tracks prospect count, not visits.** At 100 tenants, 100 generations at roughly
  $0.45 each (ADR-0002) is about $45 total, once, not monthly, plus a generation-record row and a
  stored site of a few hundred kilobytes, both storage noise. At 1000 tenants, about $450 total,
  once. The number that matters for the per-tenant-per-month ceiling is the recurring cost, and this
  design holds that at effectively $0 per tenant per month, because nothing regenerates on read: a
  tenant with ten thousand monthly visits and a tenant with none cost the same after the first
  request settles.
- **Reversibility.** Decisions 1 through 4 are cheap to unwind or tighten. Record-gating can loosen
  or tighten its definition of a valid record without touching the mechanism around it. Single-flight
  can grow a TTL or an operator-facing regenerate button without touching the gate. The generation
  record's columns can gain fields additively. Decision 5 is one-way in one direction only: the
  filesystem store must not reach a multi-instance deployment. Moving off it later, into Postgres and
  Supabase storage, is an ordinary migration, not a one-way door, because nothing downstream depends
  on the file layout.
- **Compliance surface.** This design generates from prospect-record data only and never from a live
  Places call, so INV-21 and INV-22 are unaffected in mechanism. It is nonetheless the first code
  path where a model call is reachable from an unauthenticated visitor request rather than an
  operator-run script, and that is a real change in who can cause spend to happen even though it
  cannot change what the model is allowed to see. The implementation should still get a
  compliance-officer pass before merge on that basis, per the standing rule for anything touching
  third-party data handling.
