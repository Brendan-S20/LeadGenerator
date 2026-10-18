# Publish store

One file per slug, `data/publish/<slug>.json`, files mode only (ADR-0034).
In postgres mode the same record is `tenants.status`, `tenants.published_at`
and the 0032 tables `publish_reviews` and `publish_events`. Read and written
by `src/app/_lib/publish/store.ts`; `NORTHLIGHT_PUBLISH_DIR` moves it.

## Shape

```
data/publish/<slug>.json
  { "slug": "...",
    "status": "preview" | "publishing" | "live" | "paused" | "offboarding" | "closed",
    "publishedAt": "..." | null,
    "reviews": [{ "slug": "...", "accountId": "...", "ownerEmail": "...",
                  "siteRef": "...", "pagesSha256": "<64 hex>",
                  "paths": ["/", ...], "confirmedAt": "..." }],
    "events":  [{ "slug": "...", "action": "publish" | "refused" | "unpublish",
                  "result": "live" | "launch_hold" | "qa_blocked" | ...,
                  "actor": "owner:<account id>" | "billing" | "ops:<operator>",
                  "siteRef": "..." | null, "rules": ["..."], "at": "..." }] }
```

A slug with no file is `preview`. An unknown status reads as `preview`,
never as `live`. A status never returns to `preview` (0019's guard).

The middleware never reads this file (it runs on the Edge), so in files mode
no tenant host serves without its share token. /account reads it, which is
how the published state is reached for a screenshot run. Never committed.
