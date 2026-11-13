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

## Watching a crawl locally

DISCOVER crawls a business's own website for atomic facts (INV-23, ADR-0015). To watch one run on
your own machine:

```bash
git clone https://github.com/Brendan-S20/LeadGenerator.git && cd LeadGenerator
npm install
npm run discover -- https://example-business.com
```

Every line is one event, printed as it happens:

| Line | What it says |
|---|---|
| `crawl` | The URL you typed, once. It is not written anywhere else. |
| `robots` | Which host's `robots.txt` was read and what it decided, with any crawl delay. |
| `page` | Path, how it was found (`home`, `nav`, `anchor`, `sitemap`, `probe`), outcome, status, bytes, ms. The ms include the politeness wait before the request, so about 2000 is normal. |
| `sitemap` | A sitemap document request, same columns. |
| `discover` | A discovery step: links queued from a page, pages taken from the sitemap, or the probe fallback. |
| `accept` | An admitted candidate: field, value, extraction method, the page path it came from. |
| `refuse` | A refused attempt: field, reason code, method, path. Never the refused text. |
| `summary`, `fields`, `missing` | Totals, which fields were found, which were not. |
| `wrote` | Where `candidates.json` landed. |

The slug defaults to an opaque one (`op-` plus eight hex characters), never the domain: the slug
becomes a directory name and an /ops URL, and a domain-derived slug would write a domain index to
disk, which the compliance rules forbid (C1, 2026-09-23). Pass a second argument to choose your
own: `npm run discover -- https://example-business.com op-acme-01`. Keep chosen slugs opaque for
lead-sourced crawls.

Exit codes: `0` written, `1` dropped (robots stop, home page unavailable, or no candidate admitted;
nothing is written), `2` usage or an origin DISCOVER refuses (Google surfaces, social and directory
platforms, registries, private hosts), `3` Maps content found in the output (marker classes only are
printed; nothing is written; tell the compliance officer), `4` anything unexpected.

It is slow on purpose. The fetcher waits at least 2 s between requests to one site (longer if the
site's `crawl-delay` asks), stops at 12 page and sitemap requests, and gives up at 120 s. None of
that is configurable looser.

To see the record in the back house, set a token and start the app:

```bash
cp .env.example .env.local           # if you have not already
# in .env.local: OPS_TOKEN=<openssl rand -base64 36>
npm run dev
```

Open `http://localhost:3000/ops/enter` and type the operator passphrase (the OPS_TOKEN value;
the token never rides in a URL), then `http://localhost:3000/ops/prospects/<slug>`. The session
lasts 12 hours; Sign out is on every ops page. Locally the middleware maps `/ops` onto the
`/control/ops` route tree, so the page is `src/app/control/ops/prospects/[slug]/` in the source.
It is read-only: candidates per field with their provenance, and the crawl log's aggregates.

Three things to keep straight:

- **Type the URL yourself.** This CLI is the operator path precisely because the URL goes from
  your keyboard into the process without passing through a model context (ruling 2026-09-23d under
  INV-23). Do not paste lead-row URLs into a Claude session to have it run crawls for you.
- **The output stays on your terminal.** Do not redirect it into a file under the repository. The
  record itself lands in `data/prospects/`, which is gitignored.
- **A candidate is not a fact.** Nothing here seeds a preview on its own; candidates become
  `business_facts` only through CONFIRM.

## The store swap: files or Postgres

Sprint 2026-09-23-l, ADR-0017. Every store keeps its API and moves its backing behind one
variable:

| `DATA_BACKEND` | Backing | Use |
|---|---|---|
| unset or `files` | the directories under `data/` | keyless local dev and `npm test`; refuses to load when `VERCEL` is set |
| `postgres` | the Supabase tables, through `src/lib/providers/db` | Vercel, and any multi-instance deployment |

There is no per-store override. `postgres` needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`
(server only, never `NEXT_PUBLIC_`), read on the first store call, not at build.

What moves, and where:

| Store (`src/app/...`) | Table |
|---|---|
| prospects and sites (`_lib/sites/store.ts`) | `tenants` in status `preview` (ADR-0014), `sites`, `site_pages` (`rendered_html` serves) |
| accounts, sessions (`_lib/accounts/`) | `accounts`, `account_sessions` |
| subscriptions (`_lib/billing/store.ts`) | `subscriptions` (ledgers are append-only arrays) |
| suppression (`_lib/suppression/store.ts`) | `outbound_suppressions`, append only in the schema |
| interest (`api/interest/store.ts`) | `interest_submissions`, migration 0007 (not applied until the queen applies it) |

What stays on disk in both modes: DISCOVER candidates (`data/prospects/<slug>/candidates.json`),
the fake checkout's display cache (`data/subscriptions/checkout/`), the dev outboxes, and the
in-process single-flight map (ADR-0012 decision 5 still stands). Interest was going to stay on
files this sprint; the amended brief moved it because the route cannot write on Vercel.

Operator acts that change in postgres mode:

- **New prospect.** Prepare `data/prospects/<slug>/` as before, then
  `npx tsx --env-file=.env.local scripts/import-prospect.ts <slug>`. It validates exactly as the
  store does and writes a `preview` tenant owned by The North (looked up by name). A directory
  with no `proof.json` is refused with a warning: any reviews section on that site fails the QA
  gate under INV-22 and the preview serves 503. Add the proof feed, or pass `--no-proof` if the
  prospect really has none and you accept that consequence.
- **Regenerate a site.** Use the console's "Regenerate site" control (below, ADR-0023). Do not
  delete `sites` rows by hand: that takes the live site down until a new version passes QA, which is
  exactly what the console control no longer does.
- **The ops console** reads the database through the stores' list functions. "Generating" is a
  `sites` row in status `generating`. A process that died mid-run leaves that row behind until
  the slug is regenerated. Its labels follow `DATA_BACKEND`: in postgres mode they name the live
  database, and crawl-only prospects (candidates, no record) read "crawl only".

### Practice area: set only from a named source (operator runbook, docs/03 ruling kk27)

A `professional_b2b` record carries `practiceArea` in its `facts.json`, one of law, accounting,
bookkeeping, insurance, financial_advice or consulting. It routes the sale and nothing else: law,
insurance and financial advice stay held (PB1), and an absent area is held too.

Practice area (PB1, docs/03 ruling kk27): set accounting, bookkeeping or consulting only after checking the business's own website or a public registry (State bar directory, State insurance regulator lookup, FINRA BrokerCheck or SEC adviser search, State licensing agency lookup), never the owner's note alone, and name the source with --verified-source.

If any source shows law, insurance or financial advice, record that held area, even when it is not the main line of work.

Sources by name: "own website", "State bar directory", "State insurance regulator lookup", "FINRA BrokerCheck", "SEC adviser search", "State licensing agency lookup".

- **Import.** `scripts/import-prospect.ts --verified-source "State licensing agency lookup" <slug>` imports a record whose
  area is released; without the flag it is refused. A held area or none needs no source. The line
  printed names the area and the source.
- **Owner reports.** `npm run facts:corrections -- resolve ... --verified-source "<name>"` is required
  for a report that names the practice area, and the source is recorded with the resolution
  (0023's `verified_source`). In postgres mode nothing resolves until 0023 is applied, and a
  state-neutral name is refused until 0031 is applied. Reports that do not name the area resolve as
  before and take no source.
- **Fact edits and owner reports in the browser (issue #99, ADR-0039).** A write-capable operator
  edits facts in the Facts section of `/ops/prospects/<slug>`: type the slug, pick where the facts
  came from, save, then Regenerate. Before a claim only public facts are editable; after a claim
  the edit names the owner's report, change request or contact, and the owner confirms the new facts
  on their account page. Open owner reports resolve there too, with the source picker on a report
  naming the practice area. `npm run facts:corrections` remains the fallback. In postgres mode edits
  refuse until 0040 is applied.
- **Old names.** Before 0031 the sources were "State Bar of Michigan directory", "DIFS licence
  lookup" and "LARA". Rows that carry them stay as stored and read as the new names. An old name
  given to `--verified-source` is taken as its new name, and only the new name is written.

### Clearing a qa_failed generation (operator runbook)

A failed generation is bounded, not retried: the request path serves the failure (the preview's
503 page) until an operator clears it.

**Console control (files mode), the audited replacement for the by-hand step below.** A
write-capable named operator now has a "Clear failed generation" button on the prospect detail
page (`/ops/prospects/<slug>`), shown when the generation state is `failed` (ADR-0022 decision 6c,
slice 5). It carries a plain confirm, not a typed slug, because a failure never replaced the served
version, so clearing it touches no live site. It does exactly what deleting `failure.json` did, and
records one `ops_audit` row (`generation.clear_failed`) naming the operator. Read-only sessions see
no buttons and the write handler 404s them.

### Purging tenants on production (operator runbook, #96, ADR-0038)

Two purge commands exist. Against production (postgres mode on any hosted Supabase URL) only one
of them deletes:

- `scripts/purge-previews.ts`, 0019's INV-10 purge. A dry run works anywhere. `--execute` against
  production is refused with exit 4 and nothing runs. Turning INV-10 execution on in production is
  a separate, reviewed change.
- `scripts/purge-fixtures.ts`, 0038's allowlisted purge of the nine #96 fixture tenants. The slugs
  are fixed in the database function; `vandenberg-roofing` and `brendan-test-roofing` are refused by
  the command and by the database, and an execute naming either deletes nothing at all.

```bash
# needs migration 0038 applied, DATA_BACKEND=postgres, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
npx tsx --env-file=.env.local scripts/purge-fixtures.ts                                   # dry run, all nine
npx tsx --env-file=.env.local scripts/purge-fixtures.ts --slug settle-roofing             # dry run, one
npx tsx --env-file=.env.local scripts/purge-fixtures.ts --execute --slug settle-roofing   # deletes
```

Or in the SQL editor, as the same function: `select * from purge_allowlisted_fixtures();` (dry run)
and `select * from purge_allowlisted_fixtures(true, array['settle-roofing']);` (execute). A tenant
already gone reads `absent already_purged` and nothing is written for it. settle-roofing purges
only while its sole blocker is `fact_attestations` and it holds exactly 26 of them; its audit row
in `tenant_purges` carries `attestations_deleted = 26` and the note `fixture cleanup for #96
settle-roofing exception`. Check after: `select purge_path, attestations_deleted, note from
tenant_purges where slug_sha256 = encode(sha256('settle-roofing'), 'hex');`.

0038 also refuses any single statement that deletes more than one tenant
(`tenants_bulk_delete_guard`), so a hand-written `delete from tenants where ...` that matches many
rows fails whole.

### Regenerating a site (ADR-0023)

The same page carries a "Regenerate site" button (typed-slug confirm, `ops_audit` action
`site.regenerate`). It never takes a live site down:

- **Nothing served:** it clears any recorded failure and runs a first generation, exactly as a
  preview request would (waiting up to 240 seconds; the act route's `maxDuration` is 300).
- **Something served:** it builds a candidate beside the live site, renders it from its stored
  inputs, and runs the full gate (text gate, plan fit, placed stock, rendered gate) over those exact
  bytes. Only a clean candidate that differs from what is served is swapped in, through the same
  compare and set the owner photo promote uses (`promote_site` in postgres, the lock plus ref digest
  in files mode). The new version records the generation's own channel, cost and duration.
- **Discards:** a candidate that fails the gate, goes stale (a photo promote or another regenerate
  swapped first; never retried) or comes out byte-equal is recorded with its spend and the live site
  keeps serving. Files mode writes `data/sites/<slug>/regenerate-discard.json` (latest only, never
  `failure.json`); postgres writes a `superseded` row with channel `regenerate_discarded`,
  `last_error` naming the reason and the spend in `gen_cost_usd` and `gen_ms`. The prospect page
  shows the last discard.
- **Spend:** every attempt on the API channel costs a model call whether or not it is swapped in
  (estimated $0.45, unmeasured). The result line on the prospect page shows the spend.
- **One per slug per process:** a second click while one runs answers "already running" and spends
  nothing.
- **Claimed tenants (subscription state not `none`):** before any model call it refuses by name,
  writing nothing, when the rebuild notice cannot be sent: `no_email_sender` (no transactional
  sender; postgres mode until the Workspace SMTP env is set, or until `TRANSACTIONAL_EMAIL_PROVIDER=resend` with `RESEND_API_KEY`), `no_reply_to` (`NORTHLIGHT_REPLY_TO`
  unset), `no_recipient`, `no_site_link` (no `PREVIEW_SHARE_SECRET`), `notice_unapproved`. It also
  refuses `no_inputs` (a pre-inputs served site cannot keep its look) and `pin_refused`. The
  candidate keeps the served theme and presentation (INV-20). On a swap, and only then, the
  customer gets the approved `site_rebuilt` notice (docs/03 INV-28, pin 91a7c4a7...); a failed send
  leaves the swap in place and is recorded in the `ops_audit` row's `notice` field.
- **Any tenant whose served site shows owner photos** carries them forward: each served photo's
  live row is read before any spend, approved photos are re-dressed into the candidate, and a photo
  withdrawn since the last promote comes down as a requested removal with its ledger row and email.
  It refuses before spend with `variants_unreadable`, `owner_ledger_pending`,
  `owner_photo_below_floor` or `unrequested_removal`, and discards a built candidate that cannot
  place a served photo (`owner_photo_unplaceable`).
- Unclaimed prospects regenerate freely, with or without a sender. Their look is derived again.

The console control works the same in postgres; `db.sites.supersedeReady` is retired and nothing
calls it. The manual SQL below stays valid as a fallback and for reading a failure before you clear
it:

- **Files mode:** delete `data/sites/<slug>/failure.json`. The next request generates again. The
  console "Clear failed generation" button does this for you, audited.
- **Postgres mode:** the console control supersedes the tenant's `qa_failed` rows for you, audited,
  and is the normal path now. Fix the cause first regardless (for the INV-22 `reviews-no-proof-feed`
  failure, add `proof.json` to the prospect directory and re-run `scripts/import-prospect.ts <slug>`),
  or the next request fails the same way. The equivalent SQL, for reading the failure or as a
  fallback:

  ```sql
  -- 1. Look first: the slug's generations, newest first.
  select s.version, s.status, s.last_error, s.finished_at
  from sites s join tenants t on t.id = s.tenant_id
  where t.slug = '<slug>'
  order by s.version desc;

  -- 2. Supersede that tenant's qa_failed rows, and nothing else.
  update sites set status = 'superseded'
  where status = 'qa_failed'
    and tenant_id = (select id from tenants where slug = '<slug>');
  ```

  Then request the preview again; with no `qa_failed` row and no `ready` row, it generates. A
  `ready` row, if one exists, is untouched by this step and is what serves once the failure is
  cleared; nothing regenerates over it.

`sites` rows are mutable by design: a generation's status moves (`generating`, then `ready`,
`qa_failed` or `superseded`), and superseding keeps the failed row and its QA report for the
record where a delete would lose them. Ledgers are not: `outbound_suppressions` is append only in
the schema, and the subscription receipts are append only in the store. Nothing in this runbook
touches either. When this step is run against the live database, it is recorded in
`.claude/hive/JOURNAL.md`: the slug, the number of rows superseded, and why.

### Cutover, in this order (INV-25, ADR-0017)

A read from an un-backfilled suppression table answers "not suppressed" for every address that
opted out, so suppression goes first and the flip waits on the queen's count check.

1. Apply `0007_interest_submissions.sql` (queen).
2. Copy the suppression list, with `DATA_BACKEND` still `files`:

   ```bash
   npx tsx --env-file=.env.local scripts/backfill-suppression.ts
   ```

   This inserts every event file by id, ignoring duplicates and never merging. It prints counts
   only, never an address. Exit `0` means every file is a row. `1` means a file failed or is
   missing: do not flip. `2` is usage, `3` means it could not run. Safe to re-run.
3. Verify: `scripts/backfill-suppression.ts --verify` writes nothing and compares event file ids
   to table ids. The queen checks the counts.
4. Set `DATA_BACKEND=postgres` (locally in `.env.local`, on Vercel in the project env).
5. Run the backfill once more to catch any file written between the check and the flip, then
   run `--verify` again.
6. Watch four things: an unsubscribe round trip on a test address, a preview serve, a sign-in,
   and the ops console.

In postgres mode, `isSuppressed` refuses to answer until every event file on this host is a row.
That covers the backfill never having run, a partial run, and a torn file. The refusal is a
thrown `SuppressionBackfillRequiredError` that names the script, and the outbound provider turns
it into a refused send. It also refuses, with `SuppressionCountBelowFloorError`, while the table
holds fewer rows than `SUPPRESSION_COUNT_FLOOR` (2, the count verified at the cutover; ruling
2026-09-24 under INV-25), because a host with no event files cannot otherwise tell the wrong
database from the right one. The table is append only, so the floor never goes stale. A
refusal means stop, not retry. `readSuppressionEvents` is files only,
because the database interface lists no events (INV-25).

Rollback is `DATA_BACKEND=files`, and only on the machine that holds `data/`. It is lossless only
until the first write after the flip. It stops being a full rollback once 0007 holds a row. Any
real suppression row written after the flip must be exported to event files first; that export
script is owed before the first real outbound send.

### Tests, both backends and a real database

```bash
npm test                                   # files mode, plus the postgres backends against the fake
DATA_BACKEND=postgres npx vitest run       # every backend-aware suite against a fresh fake per test
```

Both runs must be green. A suite about one backend only pins itself, whatever the run says: the
`store.test.ts` files test the files layout, and the `postgres.test.ts` files test the fake. The
fake enforces the foreign keys, slug and proof CHECKs it mirrors, but it is not Postgres.
`src/app/_lib/store-await.test.ts` is the no-misused-promises guard. It type-checks every call
site in `src/` and `scripts/` for an unawaited store call or a Promise used as a boolean.

The `*.pg.test.ts` suites prove the schema and the wire path. Each one builds a fresh database on a
local Postgres 16 with Supabase's roles and `auth` stubbed. It applies every migration in
`supabase/migrations/` with ON_ERROR_STOP, starts PostgREST in front of it under `/rest/v1`, and
drives the real `postgresDb` adapter (supabase-js) with a locally minted service-role JWT. Without
the two variables below these suites skip, with a banner on stderr. Set
`NORTHLIGHT_REQUIRE_SCRATCH_PG=1` to make a missing database a failure. A URL naming any Supabase
host, or the live project ref, is refused outright.

```bash
# once: a throwaway cluster outside the repo (as the postgres user) and a PostgREST 12 binary
initdb -D ~/nl-scratch/data -A trust -U postgres
pg_ctl -D ~/nl-scratch/data -o "-p 54329 -k $HOME/nl-scratch -c listen_addresses=" -l ~/nl-scratch/log start
# PostgREST: https://github.com/PostgREST/postgrest/releases (linux-static-x64), unpack anywhere

export NORTHLIGHT_SCRATCH_PG_URL="postgresql://postgres@localhost/postgres?host=$HOME/nl-scratch&port=54329"
export NORTHLIGHT_POSTGREST_BIN=/path/to/postgrest
npx vitest run pg.test                     # the scratch suites alone
DATA_BACKEND=postgres npx vitest run       # everything, fake and scratch
```

This does not prove the live project's own PostgREST, grants or network. That is the queen's live
verification, once the key is in place.

### Billing lines by mode, and the card update control (sprint hh)

The account page and the checkout choose every mode-worded line by the object's own live flag, never
by `BILLING_LIVE_ENABLED`, the key or the host (docs/03 INV-28, sprint hh ruling):

- **The subscription record's `live`** keys the active state line and the renewal line. A billing
  event writes it from its own `test` (Stripe's `livemode`). A record no event has touched reads
  null, and the page then shows neither version of those two lines. Cancel, `DISCLOSURE_FEE`,
  `DISCLOSURE_GBP`, the past-due line and the "Update your card" button never wait on it.
- **Each receipt's `live`** keys its own row. A test checkout writes a `checkout.completed` row as
  before; every paid invoice (`invoice.paid`) writes its own row with the amount paid and its own
  price's tier. No billing adapter emits `invoice.paid` yet (integrations).
- **The checkout context's `live`** keys the checkout banner and button. The fake's sessions are
  test by its contract. A context without the flag shows neither and cannot be submitted.
- **Past due.** "Update your card" opens `subscriptions.portalSession` for the signed-in account's
  own record, returning to the control host's `/account`. In files mode the fake answers
  `/billing/fake-portal/<session id>`, a development stand-in that changes nothing; under
  `DATA_BACKEND=postgres` that path is a 404. The read-failed and no-retry past-due lines wait on
  Brendan's after-last-retry setting (`AFTER_LAST_RETRY` in `src/app/_lib/accounts/copy.ts`,
  unset today, so both drop).
- **Postgres.** Migration 0018 adds the nullable `subscriptions.live` (authored, applied by the
  queen). Until the db provider carries `live` and the invoice receipt row, the postgres store
  reads every flag as null and refuses to save an invoice or live receipt row by name
  (`ReceiptNotStorableError`) before writing anything.

## Known rough edges at handoff

- No live model call has happened. Cost and latency are unmeasured.
- Photo storage, EXIF stripping and the send are not wired. The slots, the page and the readiness
  scoring are. `src/app/api/photos/route.ts` returns 501 on purpose.
- Supabase is schema-only. Two migrations, never applied to a real project.
- Lighthouse has never been run against a generated site. The performance claims are architectural
  arguments, not measurements.
- The fixtures are composites, not recordings. Replace them with a real prospect from the lead
  pipeline before the reply-rate test.
