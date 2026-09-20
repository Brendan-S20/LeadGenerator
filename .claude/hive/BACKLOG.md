# Backlog

Ordered. The top item is the next thing to do. Anything that is not in the current phase lives
below the line and does not get picked up early.

## Phase 1: prove the artifact

1. Fixture: one real Metro Detroit business, full fact set, as the pipeline test subject
2. Pipeline stage 3 PLAN: SitePlan zod schema and the planning prompt
3. Pipeline stage 4 WRITE: per-page generation with a cached prompt prefix
4. Pipeline stage 5 DRESS: palette tokens, generated imagery, schema.org JSON-LD
5. Pipeline stage 6 QA: the gate, failing rather than warning
6. Renderer: one template that takes SitePage[] and produces a fast, accessible site
7. Preview hosting at `{slug}.northlight.site` with noindex and share token
8. Cost and latency instrumentation. Target under $1.00 and under 180 seconds at p95
9. Generate previews for 25 real prospects from the existing lead pipeline
10. **Decision gate.** Reply rate under 3 percent on 50 sends means stop and rethink the artifact

## Phase 2: make it purchasable

- Supabase schema and RLS, all tables in `docs/02-architecture.md` section 3
- Tenant isolation test, adversarial
- Stripe Checkout, Billing, webhooks, and the mandated fee disclosure on invoices
- Custom domain connect and verify, as a queued job
- Consent ledger UI: the two consent moments
- 48-hour notification pipeline
- Operator console, minimum viable

## Below the line, do not start early

- Google Business Profile integration (blocked on API approval)
- Review loop, post scheduler, listings sync
- Monthly report generation
- AI search visibility tracking
- SMS, multi-location, white label, expansion beyond Metro Detroit
