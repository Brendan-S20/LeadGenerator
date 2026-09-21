# Subscription store

One file per slug, `data/subscriptions/<slug>.json`. This is the tenant
record: claim, subscription and publish state together, the same "one file
is the whole record" shape `data/sites/<slug>/` uses for generation output.
Phase 1 has no database, so this is a plain gitignored directory.

## Shape

```
data/subscriptions/<slug>.json
  { "slug": "...", "state": "none" | "claimed" | "active" | "past_due" | "canceled",
    "ownerEmail": "owner@example.com" | null,
    "accountId": "acct_..." | null,
    "claimedAt": "..." | null,
    "tier": "foundation" | "growth" | "command" | null,
    "startedAt": "..." | null,
    "billingAnchorDay": 1-28 | null,
    "currentPeriodEnd": "..." | null,
    "canceledAt": "..." | null,
    "publishedAt": "..." | null,
    "activeSessionId": "cs_test_..." | null,
    "processedEventKeys": ["checkout.completed:cs_test_...:2026-...", ...],
    "receipts": [{ "key": "...", "type": "checkout.completed", "at": "...",
                    "tier": "growth", "priceUsd": 299, "test": true }] }

data/subscriptions/checkout/<sessionId>.json
  Display-only cache for the fake-checkout page: which tenant and tier a
  pending session is for. Not the source of truth for settlement, which
  lives entirely inside `providers().billing`'s own session map
  (`src/lib/providers/billing/fake.ts`); this file going missing only means
  the checkout page falls back to generic wording, never a wrong charge.
```

`publishedAt` is set once, the first time a slug ever reaches "active", and
is never cleared by a later cancellation: it is a historical fact ("this
tenant was published starting on X"), not a live flag. Whether a tenant is
*currently* published is `state === "active"`.

`processedEventKeys` is the webhook idempotency ledger
(`src/app/_lib/billing/webhook.ts`): a replayed billing event with the same
key is a no-op, not a re-applied transition.

State transitions are guarded in one place,
`src/app/_lib/billing/state.ts`; nothing outside that module decides what a
legal edge is. MULTI-INSTANCE WARNING: same posture as `data/sites/` and
`data/prospects/`. Never committed. See `.gitignore`.
