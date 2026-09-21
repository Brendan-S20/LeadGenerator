# Dev outbox

Stand-in inbox for `fakeTransactionalEmailProvider`
(`src/lib/providers/email/fake.ts`). Every message the fake sends becomes one
JSON file here instead of a real send: no SMTP client, no API key, nothing
that leaves this machine.

In test mode this is where a magic-link sign-in is actually read from: there
is no real inbox to check, so the sign-in flow (and any dev tool the
back-house builds to list this directory) reads the newest `magic_link` file
here instead.

## Shape

```
data/outbox/<timestamp>-<template>-<id>.json
  {
    "to": "owner@example.com",
    "template": "magic_link" | "receipt" | "subscription_canceled",
    "data": { ... the template's own data, every Date as an ISO string ... },
    "sentAt": "2026-09-21T18:04:00.000Z",
    "marker": "TEST"
  }
```

`marker` is always the literal string `"TEST"`, so a raw listing of this
directory can never be mistaken for a real send. Nothing in it is a real
customer's data: local development and the test suite both use synthetic
fixtures.

Never committed. See `.gitignore`.
