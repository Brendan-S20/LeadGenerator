# ADR-0029: Operators sign in with email and password, and the shared OPS key is retired

- Status: **Accepted** by Brendan on 2026-10-01, in this session's chat. Bootstrap by one ops-account command in his own terminal; no web setup page.
  ADR-0018's remaining text and ADR-0022 decision 3's two sign-in modes. It needs an INV-28 amendment
  before that deploy merges.
- Date: 2026-10-01
- Related: ADR-0018, ADR-0022; INV-28 clauses 1 to 5 and amendments 2026-09-24b, 24c, 26 and 28;
  migration 0014.

## Context
`/ops/enter` accepts two things today. One is the shared `OPS_TOKEN` (24 characters minimum), which
mints a stateless read-only session. The other is a named operator: display name plus their own
passphrase (12 characters minimum, scrypt with a per-operator salt), created only by
`npm run ops-account`. That mints a write session, a signed pointer at an `ops_sessions` row under
`OPS_SESSION_SIGNING_SECRET`. Both paths reserve a gate-state row first, capped at 100 comparisons
in 24 hours. Most of what Brendan chose already exists. What changes is the sign-in key, the length
floor, the bootstrap and the retirement of the shared key.

## Decision
1. **Email is the sign-in key, and display name stays the audit label.** `ops_operators` gains
   `email`, normalized by the one `normalizeEmail` and unique where not null, plus
   `password_changed_at`. A trigger refuses setting an email back to null. `secret_scrypt` keeps its
   name and format. An unknown or disabled email burns the same scrypt on `named-signin.ts`'s absent
   hash and gets the same 400 ms failure as every other refusal.
2. **Password rules, from NIST SP 800-63B-4 (final), which INV-28 already adopts as its bar.**
   - Length: at least 15 characters (the single-factor floor) and at most 128.
   - Any characters, with today's NFC and trim. No composition rules and no expiry.
   - Refused: anything on a bundled common-password list (a repo file, no network call), and anything
     containing the email's local part or "customerready".
   - Email sign-in requires `password_changed_at`, so every email account has a password set under
     these rules.
3. **Bootstrap through the CLI, with no web setup page.** On Brendan's machine:
   `npm run ops-account -- create --email <address> "<name>"`, or `set-email` for his existing
   operator. Both take a new password twice at the existing no-echo prompt, so nothing reaches a
   chat, commit, journal or agent session, and no unauthenticated surface ships. **Departure from the
   brief:** an `/ops/setup` page that trades the OPS key for the first write account is a public POST
   that turns the shared credential into write power. INV-28's load-bearing rule forbids exactly
   that: it "does not permit any second shared credential to gain write capability". The page would
   need its own amendment, a race guard and a proof that it is closed for good, all to save one
   command Brendan already runs. If he has no terminal, build it then, with all three.
4. **Retire the shared key in two deploys.**
   - Deploy A ships email sign-in beside today's paths. Brendan bootstraps and signs in once.
   - Deploy B deletes the shared-passphrase branch, the stateless read-only session, display-name
     sign-in and every read of `OPS_TOKEN`. The INV-28 scan gains "no module reads `OPS_TOKEN`".
     Brendan then removes `OPS_TOKEN` from every environment.
   - After that, every session is row-backed and write-capable (one role, ADR-0022). Deleting the
     code beats a runtime "retired" flag, because nothing is left to misread.
5. **Files mode keeps a console.** Agent walks run with `DATA_BACKEND=files` and today reach /ops only
   through `OPS_TOKEN`. Deploy B therefore ships a files-backed `OpsAccounts` under `data/ops/`,
   seeded by the same CLI. Files mode already refuses to run under `VERCEL`.
6. **The only lockout is the existing cap.** Every POST that compares a password reserves a
   gate-state row first, 100 per rolling 24 hours across the deployment. There is no per-account
   lockout. It would let anyone who knows an operator's email lock that operator out, and a second
   counter would reopen INV-28's closed carve-out. Recovery from the cap stays as it is: Brendan
   deletes the counter rows and journals it.
7. **Sessions.** 12 hours absolute, as now, with no idle timeout. Sign-out revokes its row, as now.
   Disabling an operator or changing a password revokes all of that operator's sessions.
8. **Password change at `/ops/account`.** The operator enters the current password and the new one
   twice. The request carries the origin check and session token and reserves a gate-state row. It
   writes `ops_audit` `operator.password_changed`, which records no value, and revokes the operator's
   other sessions. This is one new allowlisted write handler.
9. **Recovery without email.** `npm run ops-account -- rotate --email <address>` on Brendan's machine,
   which also revokes the operator's sessions. Once SMTP lands, a reset emails a single-use code to be
   typed into a form. The code never rides in a link (clause 1).
10. **More operators: by CLI now, and a console invite once a second person is named.** The invite
    design for then: a signed-in operator enters the person's email and display name and sees a
    single-use code once (24 hours, stored hashed). They hand it over by voice, or by email once SMTP
    lands. The new operator types it with their password at `/ops/join`, which counts against the
    cap. It is not built now, because there is one operator.

**Migration:** additive, at the next free number: two columns, one partial unique index and one
trigger. To reverse, drop them after Deploy A's code is reverted.

## Consequences
- **Compliance.** Deploy A is reviewed against INV-28 as it stands. Deploy B needs an amendment
  first:
  - OE1: clauses 2 to 4 restated without `OPS_TOKEN`. Its 24-character floor and rotate-to-revoke
    give way to the signing secret and per-session revocation.
  - OE2: the load-bearing rule becomes "no shared credential exists".
  - OE3: the clause 5 allowlist gains password change (and join, later), and the scan bites.
  - OE4: reset and invite codes never appear in a URL.
  - OE5: PV5's staff cookies are updated.
  - OE6: the C1 rotation item closes by removal.
- **Build:** platform-engineer owns `src/app/control/ops/**`, `src/app/_lib/ops/**`,
  `scripts/ops-account.ts` and the migration. qa-verifier proves an email sign-in on the deployment,
  `OPS_TOKEN` refused with the uniform failure, and a files-mode walk.
- **Cost:** $0.00 per tenant at 100 and at 1000 tenants. Operators number in single digits.
- **Operator minutes:** zero per tenant. Brendan spends about 5 minutes once, then signs in once per
  12 hours.
- **Reversibility:** reversible until Deploy B. After it, a shared credential returns only through a
  new INV-28 amendment, so treat Deploy B as one-way. Not proposed, and additive when wanted: TOTP is
  the cheapest real hardening for a single-factor console that can reach every customer's sign-in
  links.
