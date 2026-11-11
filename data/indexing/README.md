# Index approval store

One file per slug, `data/indexing/<slug>.json`, files mode only (issue #41,
ADR-0055). In postgres mode the same record is `tenants.index_approved_at`,
`tenants.index_approved_by` and the 0057 table `index_approval_events`. Read
and written by `src/app/_lib/indexing/store.ts`; `NORTHLIGHT_INDEXING_DIR`
moves it.

## Shape

```
data/indexing/<slug>.json
  { "slug": "...",
    "approvedAt": "..." | null,
    "approvedBy": "operator:<id>" | null,
    "events": [{ "slug": "...", "action": "approve" | "revoke",
                 "actor": "operator:<id>" | "takedown:<request id>",
                 "paths": ["/", ...], "reason": null | "operator" | "takedown_request" | ...,
                 "at": "..." }] }
```

A slug with no file is not approved. A record with only one of the two
columns reads as not approved. Never committed.
