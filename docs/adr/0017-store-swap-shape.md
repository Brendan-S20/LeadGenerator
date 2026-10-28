# ADR-0017: The store swap moves the backing, not the API, and suppression moves first

- Status: accepted. Records the queen's sprint 2026-09-23-l contracts in `.claude/hive/STATE.md` as
  decided; the conditions and consequences are the architect's.
- Date: 2026-09-23
- Related: ADR-0001, ADR-0005, ADR-0006, ADR-0012, ADR-0014, INV-20, INV-25, migrations 0003,
  0004, 0006

## Context
Every store (prospects, sites, accounts, sessions, subscriptions, interest, suppression) is a
directory under `data/`. That is correct for one process and wrong for Vercel, where the filesystem
is per instance and read only outside `/tmp`. Migrations 0001 to 0006 are live and 0003, 0004 and
0006 were written as mirrors of the file shapes so the swap would be a rename. The one dangerous
table is `outbound_suppressions`: reading it before it is backfilled mails every address that opted
out.

## Decision
1. **Store APIs keep their names, arguments and result shapes.** One forced amendment: every store
   function is synchronous today and supabase-js is async only, so return types become `Promise<T>`
   in both backends. A Promise in a condition is always truthy (an unawaited `readSession` reads as
   signed in), so the change ships with a type-aware no-misused-promises check, or an equivalent
   test, over every call site.
2. **Selection is `DATA_BACKEND`, `files` or `postgres`, read once per store module.** One variable
   for all modules, no per-store override. `files` is the default only outside a deployment: with
   `VERCEL` set, an unset or `files` value refuses at module load, because the files backend on
   Vercel reads an empty tree and an empty suppression tree answers "not suppressed" for everyone.
3. **The db client is a provider** (ADR-0005): `src/lib/providers/db/`, supabase-js with the service
   role key, `server-only`, a thin per-table interface in `providers/db/types`, and an in-memory fake
   of the same interface. The interface exposes only the verbs a table permits: suppression gets
   insert, exists-by-address and count, never a list (INV-25 forbids releasing the list). Every
   tenant-scoped method takes the tenant key as a required argument. No store caches a read.
4. **Suppression backfill runs strictly before any table read.** `scripts/backfill-suppression.ts`
   inserts by id with ignore-duplicates, never merge-duplicates, which is an UPDATE that 0006's
   trigger refuses. In postgres mode the suppression store refuses to answer when the table is
   empty and a local suppression directory holds any event file. The flip waits on the queen's
   count check.
5. **Interest stays file backed** until its table is applied (0007, written this sprint, applied by
   the queen). Single-flight generation stays in process until ADR-0006's lease, which this sprint
   does not attempt.
6. **Only suppression is backfilled.** The other file records are demo and TEST data; those tables
   start empty. `tenants` rows need The North's `org_id`, and sessions and subscriptions need the
   tenant row first (0003 foreign keys).

## Consequences
- **Multi-instance, fixed:** every swapped store reads the same rows from any instance. **Not
  fixed:** single-flight is per instance, so a concurrent first click on two instances pays two
  generations (about $0.45 extra, rare). `writeStoredSite` in postgres mode must be insert-if-absent
  so the loser never replaces a served site (ADR-0012 decision 2, INV-20). **Ops console:** it is
  consistent across instances only once it enumerates through the stores. Today it walks directories
  (`subdirectoryNames`, `jsonFileNames`, `plan.json`, and a site directory's existence standing in
  for "generating"), and in postgres mode that lists the local disk, not the database. Stores need
  additive list functions, and "generating" becomes a `sites` status.
- **Interest blocks the Vercel import until 0007 is applied.** On Vercel, `/api/interest` writes to
  a read-only filesystem. `0007_interest_submissions.sql` has no policies and is service role only,
  like `accounts`, because each row holds a name and an email.
- **Rollback.** `DATA_BACKEND=files` works as a rollback only on the machine that holds `data/`,
  never on Vercel (decision 2). It stops working when the first store with no files backend ships.
  0007 is not that store, because interest keeps its files store. Whoever builds the first
  postgres-only store closes this clause. It is lossless only
  until the first write after the flip. For suppression, losing a row un-suppresses an address, which
  breaches INV-25, so a rollback past a real post-flip suppression row first exports those rows to
  event files (same id, same `occurred_at`, same layout). That reverse script is owed before the
  first real outbound send. No real unsubscribe can arrive before then.
- **Cutover order:** run the backfill against live, verify table count and id set against the event
  files (print neither addresses nor hashes), flip the env, then re-run the backfill once to catch
  any file written between the check and the flip, and recount. Watch: an unsubscribe round trip on
  a test address, a preview serve, a sign-in, the ops console. A refusal from decision 4 means stop,
  not retry.
- **Test posture:** the fake covers units. It enforces no CHECK, trigger or foreign key, so a green
  unit test proves nothing about constraints. Integration tests use a scratch Postgres with 0001 to
  0006 applied (the `auth` schema and the `anon`, `authenticated` and `service_role` roles stubbed),
  default to `files`, and refuse to run when the URL names the live project ref. A plain Postgres
  does not serve PostgREST, so the supabase-js wire path is proven by a local Supabase stack or first
  by the queen's live verification. The journal says which. Only the queen runs anything live.
- **Security, and an amendment.** `SUPABASE_SERVICE_ROLE_KEY` is never `NEXT_PUBLIC_`, is never
  imported from middleware or a `"use client"` module, and no route or action returns
  `accounts`, `account_sessions` or `outbound_suppressions` rows beyond what the caller's own session
  authorizes. The swap adds no anon client. docs/02 section 3 invariant 2 ("no service-role key in
  any code path that handles a request from a browser") and the `.env.example` comment are superseded
  as written. Accounts are not Supabase Auth (0003), so there is no JWT for RLS to evaluate. The key
  runs server side on browser-originated requests, and isolation on that path rests on decision 3's
  required tenant key, not on RLS. The tenant isolation test gains an application-level case: a store
  call for slug A never returns slug B. Moving to Supabase Auth later reverses this. The document
  owners update docs/02 and `.env.example`.
- **Minutes and cost.** Zero operator minutes per tenant. The cutover takes about 30 minutes, once.
  Marginal cost is under $0.01 per tenant per month at 100 and at 1000 tenants, inside the existing
  project. `rendered_html` is the only thing that grows: about 300 MB at 1000 tenants, inside Pro's
  included disk. On the Free plan it would force the upgrade.
- **One-way doors:** none at the flip. The first is a postgres-only store, or the first real
  suppression row written to Postgres before the reverse script exists.

## Adapter decisions, 2026-09-24
These come from the integrations-engineer's hand-back and define `src/lib/providers/db/types.ts`.
1. **The first ready site wins, and a served site is never replaced.** When two sites are ready,
   the lowest version breaks the tie, and every reader applies the same rule so they all agree. A
   later completion is marked `superseded` and keeps its cost columns, and the call gets the
   existing site back with `inserted: false`.
2. **One ready row per tenant becomes a future migration,** `0008_one_ready_site_per_tenant.sql`
   (or the next free number): a partial unique index, `sites (tenant_id) where status = 'ready'`,
   closes the two-instance race in the database. The
   adapter already treats the 23505 it raises as a lost race. Before applying it, confirm no tenant
   holds two `ready` rows, or index creation fails.
3. **Sign-out expires a session.** It pulls `expires_at` forward, never later. `deleteExpired` stays
   the only kind of delete in the interface: an expiry sweep. (Amended 2026-09-24: INV-28's gate
   state adds `opsSigninFailures.deleteExpired`, a second sweep of the same kind; the pin in the
   provider tests names both.) Tenant purges belong to the INV-10 cron, not to application
   code.
4. **Subscription ledgers only grow.** `processed_event_keys` and `receipts` change only through
   idempotent appends by key, under a compare-and-set on `updated_at`. `upsert` writes scalar
   columns only, so one instance's whole-record write cannot erase a key that another instance just
   recorded.
5. **Suppression has no list.** `count()` plus `missingIds(ids)` verify the backfill: an empty result
   plus equal counts proves the id sets match. No code path can enumerate suppressed addresses
   (INV-25). A future "list" method on this table is a compliance violation, not a convenience.

## Amendment, 2026-09-25: the owner photo promote (ADR-0019 slice B, commit 4a549f8)
Records what shipped. Adapter decision 1 stands for every other writer.
1. **The promote is the one sanctioned replacement of a served site.** ADR-0019 decision 6 is the
   authority; this amends adapter decision 1 for that caller only. `sites.promote`
   (`SitePromoteTable`, `src/lib/providers/db/types.ts`) is a compare and set on the served row,
   done in postgres as one RPC to 0013's `promote_site`, so no session sees a tenant with zero ready
   rows (generate-on-request reads that as "not generated" and answers with a model call). Nothing
   else supersedes a ready row. The promote rebuilds from the inputs stored beside the pages
   (`src/app/_lib/sites/inputs.ts`) with no model call, so a site stored before slice B refuses
   `no_inputs` until regenerated.
   *Amended 2026-09-27 by ADR-0023: regenerate is `promote_site`'s second caller and
   `sites.supersedeReady` is removed, so "nothing else" now reads "nothing but `promote_site`".*
2. **Postgres mode has no transactional sender yet.** `transactionalEmailFromEnv`
   (`src/lib/providers/email/select.ts`) returns null under `DATA_BACKEND=postgres`: the only
   adapter is the outbox fake, and an outbox file resolves like a delivery, which would stamp INV-2's
   `notified_at` on an owner never told. So against the database the photo-link mint refuses before
   writing a link row and never prints one, and approve records the approval and makes variants,
   then the promote refuses `no_email_sender` (exit 3). No owner photo reaches a served site in
   postgres mode until a live adapter on the transactional domain (INV-8) is selected there and U2
   and U7 flip. Falling back to the fake in postgres mode reverses this and is forbidden.
3. **A promote that fails its gate is a marked row, never `qa_failed`.**
   `sites.recordPromoteFailure` inserts at the next version, status `superseded`, channel
   `promote_failed` (`PROMOTE_FAILURE_CHANNEL`), with `last_error` and `qa_report`, no pages. Files
   mode writes `promote-failure.json`, never `failure.json`. A `qa_failed` row or `failure.json` is
   what `requestSite` reads as the tenant's failure, and it would take a working site down. The
   CLI prints the outcome as "qa failed"; that is an outcome name, not a row status.
4. **Retry and reconcile** (`src/lib/providers/db/postgres.ts`, `promote`). The RPC is one POST the
   fetch layer never retries. On 40P01 Postgres rolled the whole call back, so the adapter calls
   again, three attempts in all (`PROMOTE_ATTEMPTS`). NL409 and 23505 read as `stale`. After a
   timeout, transport error or 5xx the swap may have committed, so it re-reads: when `replaces` is
   now superseded and the served row carries exactly this output (plan, QA report, times, every
   page's bytes), the answer is `promoted`; otherwise the error is rethrown. A lost answer is never
   guessed to be `stale`.

Zero operator minutes and no marginal cost per tenant: the promote makes no model call, and a
failed one writes one pageless row. Reversible: 0013 is one function, dropped to undo. The one-way
door is the first real owner's photo on a served site, which waits on U2, U7 and B3 to B5.

## Addendum, 2026-09-27: the SMTP sender (updates the amendment's item 2)
Item 2's premise, "the only adapter is the outbox fake", stopped being true in sprint 2026-09-26-bb;
its rule stands. `transactionalEmailFromEnv` (`src/lib/providers/email/select.ts`) now answers:
a complete `NORTHLIGHT_SMTP_*` env selects the SMTP adapter (`smtp.ts`) in either backend; a partial
or malformed one returns null; with none set, postgres returns null and files returns the outbox
fake, byte for byte as before. So postgres mode has a transactional sender exactly when SMTP on the
transactional domain is fully configured (docs/03 INV-8, amendment 2026-09-27), and the
`no_email_sender` refusals (link mint, promote, ADR-0023's G1 preflight) lift on configuration, not
on a code change. Unchanged and still forbidden to reverse: the fake is never selected in postgres
mode, and a half-set config never falls back to it. A sender alone flips neither U2 nor U7: both
are code constants (`REAL_OWNER_LINK_CONDITIONS`) that change only after a delivery is seen and
Brendan's written journal line that `NORTHLIGHT_REPLY_TO` is read.

## Amendment, 2026-10-28: one cross-tenant read by owner address (issue #85)
`subscriptions.slugsOwnedBy(ownerEmail)` returns the slugs whose `owner_email` is exactly that
normalized address, sorted, at most `OWNED_SLUGS_LIMIT` (10). It crosses tenants without the
`listForOps` name, so it is stated here as the third deliberate exception beside `sessions.getLive`
and `sessions.deleteExpired`. It returns slugs only, never a row, state or other address, and its one
caller (`src/app/_lib/accounts/account-link.ts`, the signed-out `/account` form) mails a sign-in link
to that same address and shows the visitor nothing. It does not start with `list`, so the fence scan
in `fake.test.ts` does not count it; a second caller that shows its result to anyone is a new review.
