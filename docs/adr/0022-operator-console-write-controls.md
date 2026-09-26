# ADR-0022: The Phase 2 operator console lands read-only first, then named operator accounts, then write controls under a clause 5 amendment

- Status: proposed. Brendan approved building it in full, in order, 2026-09-26. The INV-28 clause 5
  amendment this depends on is the compliance officer's to ratify and is not made here.
- Date: 2026-09-26
- Related: ADR-0005, ADR-0008, ADR-0017, ADR-0018, ADR-0019; INV-1, INV-2, INV-4, INV-9, INV-28;
  docs/02 section 8; docs/03.

## Context
The back house at `/ops` is passphrase-only and read-only. INV-28 clause 5 permits exactly two
writes there, sign-in and sign-out, and forbids every other POST, action or control, because a
shared `OPS_TOKEN` cannot name who did a thing and a write that acts on a tenant needs a named
actor. Every operational write today is therefore a CLI run on Brendan's machine: `npm run stock`
(fetch, approve, reject, withdraw), `npm run photo-link` (mint an upload link), `npm run photos`
(approve, reject, withdraw owner photos, which fires the re-dress and promote), and undocumented
SQL to clear a generation stuck in `qa_failed`. Two prior decisions already name the exit: ADR-0018
says revisit when operator accounts land, because a shared passphrase cannot say who did what and
the first write that acts on a tenant needs a named actor; ADR-0019 decisions 6 and 7 say a button
in `/ops` is the Phase 2 replacement, with operator accounts and a clause 5 amendment. This ADR is
that design. It changes no application code; it records the shape the platform engineer builds to.

## Decision
1. **Sequencing, and it is the load-bearing part.** Build in three stages, in this order, each
   proven before the next starts (rule 5): first the read-only dashboard, which carries no new write
   posture and needs no amendment; then named operator accounts and the clause 5 amendment, which
   are the gate for every write; then the write-control surface in the order of decision 6. A stage that has
   not landed leaves its CLI verb in place as the working path. No CLI is removed until its console
   equivalent is proven, so each removal is the last step of its verb and is reversible by keeping
   the CLI.

2. **The read-only dashboard lands first.** It is all GETs and stays inside INV-28 as written, so it
   needs no account model and no amendment. It carries: an Overview of KPIs; an activity feed; a
   needs-attention queue surfacing pending photo reviews, generations in `qa_failed`, and the
   `action_log` rows unnotified past 36 hours that INV-2 requires an operator be reached about (this
   is the surface B3 asks for, shown as well as emailed); and a per-tenant detail page. It adds no
   POST, action or form. The redaction rule (INV-14 B2: every `/u/` and query-carrying URL becomes
   its origin) governs anything it displays.

3. **Named operator accounts, layered over the shared passphrase, are the prerequisite for every
   write.** Mechanism amended 2026-09-26: this decision originally minted named sessions by
   magic-link email; Brendan chose a non-email mechanism so the write controls do not wait on the
   parked transactional email provider. There are two sign-in modes. The shared passphrase
   (`OPS_TOKEN`) keeps today's behavior and mints a read-only session that never authorizes a write.
   A named operator signs in against an `ops_operators` row (id, display name, a per-operator secret
   stored as a scrypt hash, never plaintext, following the `gate.ts` scrypt discipline, status
   active or disabled) with their display name plus their own passphrase, verified constant-time,
   and receives a write-capable session. The named passphrase is the operator's own, not the shared
   `OPS_TOKEN`, and there is no email in the path: an operator-CLI creates the row and sets the
   secret, so the actor is a named person holding a passphrase only they know.

   The session gains a table, `ops_sessions`, which ADR-0018 deliberately avoided while there was one
   operator and no writes. The reasons it avoided one, statelessness and rotate-to-revoke, are
   outweighed now by the two things INV-28 clause 2 asks a replacement to add: per-session revocation
   and an audit of who acted. A session row carries operator id, created, expires, revoked, last
   seen. The cookie carries the session id and a signature and nothing else, keeping ADR-0018 clause
   2 and 3 properties: httpOnly, Secure on https, SameSite lax, scoped to `/ops`, at most 12 hours,
   refused when it claims a longer life. What changes from `src/app/_lib/ops/gate.ts`: the scrypt
   discipline for verifying a secret in constant time stays and is what checks the operator's
   passphrase against the stored hash; the session stops being an HMAC over an expiry keyed by
   `OPS_TOKEN` and becomes a signed pointer at an `ops_sessions` row, so `checkOperatorSession` reads
   the row and honors `revoked_at`. A shared-passphrase sign-in writes a session row too, marked
   read-only, so it can never gain write capability. The signing key becomes a dedicated server
   secret rather than a derivation of `OPS_TOKEN`, because the key can no longer be one operator's
   passphrase.

   Accountability has two ledgers, kept distinct. `ops_audit` (append-only: operator id, action,
   target id, summary, timestamp) records every console write, and is the operator-accountability
   record that answers "who did what". `action_log` is unchanged and remains the consent-bound,
   customer-notified ledger under INV-1 and INV-2. A single console action can write both: an
   owner-photo approve writes an `ops_audit` row naming the operator and an `action_log` row on the
   `site_photos` grant in force. This is how the named actor clause 5 requires is supplied:
   `reviewed_by` and the like stop reading `operator_cli` and carry the operator's identity.

4. **The clause 5 amendment path. This ADR proposes it; the compliance officer must ratify it before
   any write control merges. The amendment is not made here.** What is proposed: console writes are
   allowed only under a named operator session (decision 3), never under the shared passphrase, which
   stays read-only. Every console write records the acting operator in `ops_audit`. The outbox stays
   redacted (INV-14 B2). Every mutating request is CSRF protected (an origin check plus a
   per-session token on the form), and every destructive action carries a confirm step. Each write
   that acts on a customer still writes an `action_log` row with a `consent_grant_id` wherever INV-1
   requires one; a console button does not become a path around the ledger. The INV-28 clause 4 scan
   (the C4 test that fails on any POST, PUT, PATCH, DELETE or server action under `/control/ops`
   other than sign-in and sign-out) is widened by the same amendment to permit the named handlers
   this ADR adds and no others, and to require each of them to check a named operator session
   first.

5. **What the amendment does not touch.** Clauses 1 to 4 of INV-28 stand: the credential never rides
   in a URL, the session stays signed and short-lived, every surface but sign-in fails closed to
   404, and guessing stays bounded. The gate-state carve-out is unchanged.

6. **The write-control surface, in build order, each replacing a named CLI verb.**
   a. **Stock library** approve, reject, withdraw, replacing `npm run stock`'s review verbs. Approval
      captures the INV-29 bound-3 attestation in the form, as the CLI does on the command line.
   b. **Owner photos** approve, reject, withdraw, replacing `npm run photos`, plus link mint,
      replacing `npm run photo-link`. Approve and withdraw fire the ADR-0019 decision 6 re-dress and
      promote unchanged: no model call, full QA gate, compare-and-set on the served version, the
      `action_log` row on the `site_photos` grant, and the transactional email that stamps
      `notified_at`. The console changes who is recorded, not the mechanism.
   c. **Generation controls**: regenerate a site, and clear a generation stuck in `qa_failed`. The
      latter is the documented, audited replacement for the hand-run SQL, and its landing is the
      point at which that SQL stops being a sanctioned path.
   d. **Customer lifecycle**: pause or cancel a subscription, resend a sign-in link. Highest risk,
      built last, with the tightest controls: a confirm step that requires typing the tenant slug,
      an `ops_audit` row, and, for a cancel, the customer notification the change warrants.

## Consequences
- **Compliance first.** Nothing in decision 6 merges until the compliance officer ratifies the
  clause 5 amendment of decision 4 and the widened scan exists and bites. The dashboard (decision 2)
  and the account model (decision 3) may land before the amendment, because the dashboard writes
  nothing and the account model's only writes are its own sessions, which is the clause 5 shape
  already permitted.
- **Minutes.** This lowers operator minutes per tenant, which is the point. Review moves from a
  terminal to a needs-attention queue that surfaces the work, so the operator stops polling and the
  36-hour INV-2 obligation stops depending on someone remembering to look. No step is added per
  tenant.
- **Cost.** A handful of small tables (`ops_operators`, the session table, `ops_audit`) and a few
  session rows per operator. Operators are counted in single digits, not per tenant. Infrastructure
  cost per tenant per month is effectively zero at 100 tenants and at 1000 tenants, unchanged from
  ADR-0018.
- **One-way doors.** Creating named operators that act on real customer data starts an append-only
  audit trail that then has to be kept; that is a one-way door in practice. Removing a CLI verb is
  reversible only for as long as the CLI code remains, so keep each CLI until its console equivalent
  is proven and remove it as a separate, later step. Everything else, the queue contents, the KPI
  set, the confirm mechanics, the session lifetime, is cheap to change.
- **Out of scope.** Operator roles or permission tiers beyond active and disabled (there is one
  role, operator); any change to a Google Business Profile (Phase 3, blocked on API access); bulk or
  scripted mutation from the console; the focal-point editor ADR-0019 decision 7 defers; and any
  customer-facing surface. The shared passphrase is retained as the read-only path and is not retired
  by this ADR.
