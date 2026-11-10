# CustomerReady: Roadmap

Status column is maintained by `/verify` at sprint close. Dates are working targets, not commitments.

---

## Phase 0: unblock the long pole (week 1)

Everything here is Brendan, not code. The Google Business Profile API application has a stated
14-day review and is reported to take weeks. It blocks all of Phase 3. Nothing else on this page
matters if it is not submitted.

| Item | Owner | Status |
|---|---|---|
| Submit GBP API access application against a verified profile The North manages | Brendan | not started |
| Start Google OAuth consent screen verification for `business.manage` | Brendan | not started |
| Register product domain and `customerready.app` for tenant subdomains | Brendan | not started |
| Register separate outbound sending domains, never the transactional one | Brendan | not started |
| Decide product name and clear the trademark | Brendan | working name confirmed 2026-09-20; clearance open |
| Publish Terms of Use and Privacy Policy incorporating Google's, blocks the first production Places call | Brendan | not started, see the 2026-09-21 compliance review |

## Phase 1: prove the artifact (weeks 1 to 4)

The only question this phase answers: **does a generated preview make a Metro Detroit business
owner reply?** No billing, no auth, no dashboard, no multi-tenancy.

| Item | Owner | Status |
|---|---|---|
| Pipeline stages PLAN, WRITE, DRESS, QA against fixtures | pipeline-engineer | **done, fixture replay only** |
| One renderer template, mobile first, Lighthouse 90+ / 95+ | platform-engineer | **done, measured: 98 to 99 / 100 on all four themes, mobile** |
| Preview hosting with noindex and share token | platform-engineer | **done in code, verified by curl; deploy waits on domain** |
| Cost and latency instrumentation, target under $1.00 and 180s p95 | pipeline-engineer | **instrumented, never run live** |
| 25 previews generated for real prospects from the existing lead pipeline | growth | not started |
| Outbound sent on dedicated infrastructure, reply rate measured | growth | not started |

**Decision gate.** Under 3 percent reply rate on 50 sends means the artifact is not good enough.
Stop and fix the artifact. Do not proceed to Phase 2 on hope.

## Phase 2: make it purchasable (weeks 5 to 10)

Goal: five paying tenants, onboarded without a phone call.

| Item | Owner | Status |
|---|---|---|
| Supabase schema, RLS on every tenant-scoped table | platform-engineer | not started |
| Adversarial tenant isolation test | qa-verifier | not started |
| Host-based routing with explicit cache invalidation on domain change | platform-engineer | not started |
| Stripe Checkout, Billing, webhooks, mandated fee disclosure on invoices | platform-engineer | not started |
| Domain connect and verify as a queued job, 100/hour ceiling respected | integrations-engineer | not started |
| Consent ledger and the two consent moments in the publish flow | platform-engineer | not started |
| 48-hour client notification pipeline with a 36-hour alert | platform-engineer | not started |
| Offboarding export, control returned within 7 business days | platform-engineer | not started |
| Compliance audit of the whole publish and run path | compliance-officer | not started |

## Phase 3: make it run itself (weeks 11 to 20)

Blocked on GBP API approval from Phase 0. Goal: 25 tenants, and minutes of human attention per
tenant falling every week.

| Item | Owner | Status |
|---|---|---|
| GBP adapter behind the provider interface, v4.9 isolated | integrations-engineer | blocked on approval |
| Guided profile verification flow, the hardest UX in the product | platform-engineer | not started |
| Review polling, drafted replies, consent-gated publishing | pipeline-engineer | blocked |
| Weekly post scheduler, per-tenant throttled to 10 edits per minute | integrations-engineer | blocked |
| Listings sync | integrations-engineer | not started |
| Monthly owner report, calls and clicks, under 90 seconds to read | growth | not started |
| Operator console and the minutes-per-tenant metric | platform-engineer | not started |
| 30-day purge job for all Google-derived data, with failure alerting | platform-engineer | not started |

## Phase 4: scale the intake (month 6 onward)

Only after minutes per tenant is under ten.

- Automated outbound at volume on dedicated sending infrastructure with warmup
- Self-serve inbound funnel and paid acquisition test
- Referral mechanics, which for this buyer is the highest-quality channel
- Vertical templates for the four target verticals
- SMS: pulled forward to Command at launch by issue #12. The per-client 10DLC plan was decided on Oct 24, 2026 (INV-7 amendment 2026-11-10, ADR-0050). Missed-call text-back and two-way texting are built dark behind `SMS_TEXT_BACK_LIVE`; turning them on waits on the HoundStackISV primary brand, each client's carrier approval, #74 and the compliance ruling. Growth's text-back is #68. No marketing texts.
- Then: multi-location, white label, geographic expansion
