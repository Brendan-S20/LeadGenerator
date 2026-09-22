# Interest store

One JSON file per submission of the front-house landing page's interest form
(`docs/copy-funnel-spec.md` section 8.7, `src/app/api/interest/route.ts`).
This is the self-serve entry point for a visitor with no preview link: DISCOVER
is not shipped, so this is the only way a cold prospect can ask for one.

Not committed. Real names, real email addresses. Same pattern as
`data/prospects/`, `data/outbox/`, `data/accounts/` and `data/subscriptions/`:
gitignored, tracked README describes the shape.

## Shape

```
data/interest/<ISO-timestamp>-<rand>.json
  {
    "businessName": "Vandenberg Roofing",
    "email": "owner@vandenberg.example",
    "city": "Grand Rapids",       // optional, omitted when not given
    "submittedAt": "2026-09-21T18:04:12.000Z"
  }
```

## What reads this

The operator console lists submissions read-only at `/control/ops/interest`
(`src/app/_lib/ops/interest.ts`). Nothing else. The write path's grant stays
narrow: validate, record, redirect. No
email send, no automatic prospect record, no pipeline trigger. Turning a
submission here into a running preview (writing `data/prospects/<slug>/` and
mailing a link) is a future sprint's work, not this route's.
