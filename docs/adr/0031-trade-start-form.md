# ADR-0031: The trade start form collects build facts, unconfirmed, behind a code flag

- Status: **Proposed**, for Brendan's review in the PR that adds it. Migration 0028 is not applied.
- Date: 2026-10-17
- Related: ADR-0003 (render from confirmed facts), ADR-0005 (providers), ADR-0017 (store swap and
  the ops fence), docs/03 ruling 2026-09-29 sprint kk F1 (the one email a visitor asks for), issue #25.
- Number: 0031 was free when written. If another ADR lands first, renumber this file and the
  `ADR-0031` references under `src/app/_lib/intake/`, `src/app/_lib/ops/intake.ts` and
  `src/app/control/start/`.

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
5. **Postgres is designed, not wired.** Migration 0028 adds `trade_intake_requests` (RLS on, no
   policies, service role only, the 0007 posture). `src/app/_lib/intake/row.ts` holds the column
   mapping, checked against the SQL by test. Adding `Db.tradeIntake` is a change in
   `src/lib/providers/db/`, which this slice does not own. Until it lands, `intakeStoreFor("postgres")`
   is null and `INTAKE_POSTGRES_WIRED` is false.
6. **`START_FORM_LIVE` is a code constant, false.** While false, `/start` 404s outside files mode
   and the landing keeps `#get-started`. Files mode serves for local work and screenshots. In any
   mode, `/start` also needs the privacy page live (the same rule `/api/interest` follows).
   Turning the flag on needs, in one reviewed commit: the `Db.tradeIntake` member and
   `INTAKE_POSTGRES_WIRED = true` (a test refuses the flag without it), 0028 applied, and the
   compliance officer's review of the consent line and the one email (ruling kk F1, R1 to R8)
   recorded in the journal.

## Consequences
- A plumber who reaches `/start` gives ops enough to build a preview without a call.
- The "we email you once" promise has no sender yet. Nothing in this slice sends mail. The send is
  R2's single template and waits on its own review.
- The landing change is one conditional on the flag. Its button text belongs to the copy owner.
