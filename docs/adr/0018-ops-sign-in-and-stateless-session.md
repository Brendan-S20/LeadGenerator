# ADR-0018: The operator signs in by form, and the session is a cookie signed by OPS_TOKEN

- Status: accepted. Records the sprint 2026-09-24-n ops login as built (Brendan in writing,
  2026-09-24: the back house sits behind a login). Supersedes the raw-token cookie arrangement of
  sprint 2026-09-22-h (`/ops/enter?t=` exchanging the token for an `nl_ops` cookie holding it).
- Date: 2026-09-24
- Related: ADR-0008, docs/02 section 8, the 2026-09-22 compliance ruling (the raw-token cookie is
  not acceptable once a control exists under `/ops`)

## Context
The v1 console took `OPS_TOKEN` in a query string and stored it verbatim in a path `/` cookie. A
URL lands in browser history, server and proxy logs, and Referer headers, so the credential leaked
by design, and every request anywhere on the control host carried it. `/ops` also shows credential
bearing records (the outbox held magic links), and sign-out is its first POST, so the compliance
ruling's trigger has fired. There is one operator, Brendan. Operator accounts are Phase 2.

## Decision
1. **The credential is never read from a URL, on any surface.** Entry is a POSTed urlencoded form
   body at `/ops/enter`, capped at 4 KB. `?t=` gets the plain form and grants nothing. No query
   parameter for it exists in `gate.ts`, and none may be added back. `OPS_TOKEN` is a passphrase
   Brendan remembers: any characters, trimmed and NFC normalized on both sides, 24 characters
   minimum. A shorter configured value counts as unset.
2. **The session is stateless.** The cookie value is `<expiryMs>.<HMAC-SHA256 keyed by OPS_TOKEN
   over "nl-ops-session/v1/<expiryMs>">`. No session table, no second secret. Sign-out only clears
   the cookie.
3. **The cookie never contains the credential.** `nl_ops_session`, httpOnly, SameSite lax, Secure
   on https, `Path=/ops`, 12 hours. A validly signed value claiming more than 12 hours of life is
   refused. The legacy `nl_ops` cookie is expired on sight by enter and sign-out.
4. **Failure is uniform, and everything else stays 404.** Comparison is `timingSafeEqual` over
   SHA-256 digests, so neither content nor length leaks. A failed sign-in waits a fixed 400 ms and
   returns the same form and line whether the value is wrong, too short, absent, or `OPS_TOKEN` is
   unset; a short configured value only logs a server warning. The form is the one 200 without a
   session. Every other `/ops` surface, sign-out included (GET too), is a 404 without a valid
   session, and fails closed when `OPS_TOKEN` is unset (ADR-0008 posture).

## Consequences
- **Rotating `OPS_TOKEN` is total revocation,** and is the only revocation. A cookie copied before
  sign-out verifies until it expires. There is deliberately no per-session revocation, because it
  would need the session table this design exists to avoid.
- **A stolen cookie is an offline guessing oracle** for the passphrase, since the HMAC key is the
  passphrase and the message is public. HMAC-SHA256 is fast, so the 24 character floor is the whole
  defense, and a 24 character sentence can be weaker than it looks. The theft requires the
  operator's device or script on `/ops`. Hardening applied 2026-09-24, same day, same design:
  the HMAC key is scrypt of `OPS_TOKEN` (fixed salt `northlight-ops-session-v2`, N=16384 r=8 p=1,
  32 bytes), computed once per process. One-secret and rotate-to-revoke both hold. The tag moved
  to `v2`; a cookie signed under the raw-key `v1` scheme is refused, pinned by tests including
  both half-migrated forgeries.
- **The stored-site view's `Content-Security-Policy: sandbox` is part of this gate.** Tenant HTML is
  served under `/ops`, the same origin and cookie path. Without sandbox its script could POST to
  `/ops` with the operator's cookie attached. `Path=/ops` is scoping, not isolation.
- **Revisit when** operator accounts land (Phase 2, docs/02 section 8: a role check on a real
  session, with per-session revocation and an audit of who looked), or the day a second person
  needs `/ops`, whichever comes first. A shared passphrase cannot say who did what, and the first
  write control that acts on a tenant needs a named actor (`fact_attestations.actor` is nullable
  today because no such session exists).
- **Cost and minutes:** zero infrastructure, zero per tenant at 100 or 1000 tenants. Operator time
  is one sign-in per 12 hours. **One-way doors:** none. Every piece is replaceable, and the four
  decisions above are properties any replacement must keep.
