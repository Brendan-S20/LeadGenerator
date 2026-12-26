# CustomerReady

The code behind [customerready.app](https://customerready.app): websites for local businesses.
Next.js (App Router), TypeScript, Supabase Postgres, Stripe, deployed on Vercel.

## Run it

Node 24.

```
npm ci
cp .env.example .env.local
npm run dev
npm run typecheck
npm test
npm run build
```

With `DATA_BACKEND=files` (the default) nothing external is needed. `.env.example` documents every
variable.

## Layout

| Path | What is in it |
|---|---|
| `src/app` | Routes, pages and server code |
| `src/lib` | Shared libraries: rendering, pipeline, providers |
| `supabase` | Migrations, checks and rollbacks |
| `scripts` | Operator and development commands |
| `docs/legal` | The published Terms and Privacy pages, read by the app |

Working documents live outside this repository, so comments that cite an ADR or another `docs/` file
point there. Tests that compare wording with those documents run when `REFERENCE_DOCS_DIR` names a
checkout of them, and are skipped otherwise.
