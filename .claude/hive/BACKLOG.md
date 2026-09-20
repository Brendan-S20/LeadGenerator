# Backlog

Ordered. The top item is the next thing to do. Anything that is not in the current phase lives
below the line and does not get picked up early.

## Phase 1: prove the artifact

1. ~~Composite fixtures, ordinary and hostile~~ done
2. ~~Stage 3 PLAN: SitePlan schema and planning prompt~~ done
3. ~~Stage 4 WRITE: per-page generation with a cached prefix~~ done
4. ~~Stage 5 DRESS: palette tokens, schema.org JSON-LD, image slots~~ done (imagery still pending)
5. ~~Stage 6 QA: the gate, failing rather than warning~~ done
6. ~~Renderer: fast, accessible, mobile first~~ done
7. **Run the pipeline live against a real model.** Every number so far is a fixture replay at $0.00.
   Record the real fixture, measure real cost and latency against the $1.00 and 180 second budget.
8. Image generation for the three pending slots, with license provenance recorded. This is the
   largest remaining gap in how these sites look.
8b. Logo slot for businesses that have one
9. Stage 1 DISCOVER and stage 2 CONFIRM: Places lookup, the confirmation screen, fact_candidates
10. Preview hosting at `{slug}.northlight.site` with noindex and share token
11. Generate previews for 25 real prospects from the existing lead pipeline
12. **Decision gate.** Reply rate under 3 percent on 50 sends means stop and rethink the artifact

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
