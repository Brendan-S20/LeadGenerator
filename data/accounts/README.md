# Account store

Email-keyed accounts and sign-in sessions. Phase 1 has no database, so this
is a plain gitignored directory, mirroring `data/prospects/` and
`data/sites/`. No passwords live here or anywhere: sign-in is a magic link
(`src/app/_lib/accounts/magic-link.ts`), mailed through `providers().email!`
and, in test mode, read from `data/outbox/`.

## Shape

```
data/accounts/<id>.json
  { "id": "acct_<sha256 of the normalized email, truncated>",
    "email": "owner@example.com",
    "createdAt": "2026-09-21T18:00:00.000Z" }

data/accounts/sessions/<sessionId>.json
  { "id": "<uuid>", "accountId": "acct_...", "email": "owner@example.com",
    "slug": "<the tenant this session was attached to at sign-in>",
    "createdAt": "...", "expiresAt": "..." }
```

The `id` is deterministic from the normalized email
(`src/app/_lib/accounts/store.ts`'s `accountIdForEmail`), so requesting a
magic link twice for the same address finds the same account rather than
creating a second one. A session's cookie carries only its random id; the
account and tenant it resolves to live in this file, not in the cookie.

MULTI-INSTANCE WARNING: same posture as `data/prospects/` and `data/sites/`.
A session created on one server instance is invisible to another until this
moves into Postgres (Phase 2). Never committed. See `.gitignore`.
