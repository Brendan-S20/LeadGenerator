# ADR-0032: The trade start form collects build facts, unconfirmed, behind a code flag

- Status: **Accepted** 2026-10-17 (Brendan approved PR #29). Migration 0028 applied to north-leads as version 20261017161613. START_FORM_LIVE turned on 2026-11-10 (ADR-0036 follow-up note).
- Date: 2026-10-17
- Related: ADR-0003 (render from confirmed facts), ADR-0005 (providers), ADR-0017 (store swap and
  the ops fence), docs/03 ruling 2026-09-29 sprint kk F1 (the one email a visitor asks for), issue #25.
- Number: renumbered from 0031, which ADR-0031 (Stripe checkout and signed webhook, PR #28) holds.

## Context
The landing's "Choose Foundation" scrolls to a three-field interest form that cannot start a build.
The pipeline builds from `business_facts` and an industry pack. The packs require proof a generic
form never asks for: `responsePromise` for emergency trades and a license number for replacement
trades (Mich. Admin. Code R 338.1532(1)).

## Decision
1. **`/start` asks for what the packs need, and only trades we build for.** Ten trades across
   `trades_emergency`, `trades_replacement` and `auto_marine`. No medical, legal or insurance.
   Hours and an emergency answer are required exactly where the pack requires `responsePromise`;
   a license number exactly where it requires `licenses`. A test derives both from `PACKS`, so a
   pack change that drops or adds the requirement fails the schema test until the form follows.
2. **Nothing submitted is a fact.** A request is a build request. Ops confirms each field before it
   reaches `business_facts` (ADR-0003, INV-9). The renderer never reads the intake table.
3. **One zod schema, server side.** Field errors render back on the page with the typed values,
   through `useActionState`, so the form works with JavaScript off. A honeypot gets the same "sent"
   answer a person gets and stores nothing. The throttle is the shared insert-if-absent one
   `/api/interest` uses, on `intake:` keys (10 per client, 3 per email, per hour).
4. **Write and read are split at the ops fence.** `src/app/_lib/intake/store.ts` only inserts.
   The list across all requests lives in `src/app/_lib/ops/intake.ts`, because ADR-0017 reserves
   `listForOps` for the operator console. `/ops/intake` is operator gated and sends nothing; the
   email is plain text.
5. **Postgres goes through `Db.tradeIntake`, the way `/api/interest` uses `Db.interest`.**
   Migration 0028 adds `trade_intake_requests` (RLS on, no policies, service role only, the 0007
   posture). The member has two methods: `insert`, idempotent on id, and `listForOps`, newest first
   with id as the tiebreak. The postgres adapter owns the column mapping (`TRADE_INTAKE_COLUMNS`),
   and `trade-intake-migration.test.ts` checks it against the SQL. The fake db raises 0028's CHECKs
   by their Postgres names. `trade` is any non-empty text in the table and the `Db` type, so a new
   trade needs no migration; the ops reader parses each row against the form's trade list and
   shows a row it cannot read as unreadable.
6. **`START_FORM_LIVE` is a code constant, false.** While false, `/start` 404s outside files mode
   and the landing keeps `#get-started`. Files mode serves for local work and screenshots. In any
   mode, `/start` also needs the privacy page live (the same rule `/api/interest` follows).
   Turning the flag on needs, in one reviewed commit: 0028 applied, and the compliance officer's
   review of the consent line and the words beside the button (ruling kk F1, R1 to R8) recorded
   in the journal.
7. **The form promises a reply by hand, and no timing.** Nothing sends an automatic email yet. The
   confirmation says ops reads the request and replies by email. When an automatic email ships, its
   copy and its review come with it.
8. **`/start` never opens checkout.** It is a build request ops reads. An owner reaches Choose
   Foundation on `/account` only after ops creates the tenant and the owner claims it. (Added
   2026-11-10 from the #29 review; nothing under `src/app/control/start` or `src/app/_lib/intake`
   imports billing.)

## Consequences
- A plumber who reaches `/start` gives ops enough to build a preview without a call.
- Every reply is an operator's own email for now. That keeps the form honest today and costs ops
  time per request.
- The landing change is one conditional on the flag. Its button text belongs to the copy owner.
