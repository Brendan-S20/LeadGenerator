# CustomerReady: Architecture

**Version 0.1. 2026-09-20.**

---

## 1. Shape of the system

One Next.js application, one Supabase project, one Vercel project. Multi-tenancy is a runtime concern, not a deployment concern. Every decision below follows from that.

```
                    ┌──────────────────────────────────────────┐
                    │  customerready.app       (control plane) │
                    │  marketing, preview, publish, portal     │
                    └───────────────┬──────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────────┐
                    │  *.customerready.app + custom domains    │
                    │  (tenant sites, host-based routing)      │
                    └───────────────┬──────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────────┐
                    │  Supabase: Postgres + RLS + Storage      │
                    │  one row set per tenant, no schema       │
                    │  per tenant, no project per tenant       │
                    └───────────────┬──────────────────────────┘
                                    │
        ┌───────────────────────────┼───────────────────────────┐
        │                           │                           │
┌───────▼────────┐        ┌─────────▼────────┐        ┌─────────▼────────┐
│ job runner      │        │ provider adapters │        │ consent + audit  │
│ (pg_cron +      │        │ gbp / places /    │        │ ledger           │
│  queue table)   │        │ domains / email   │        │ (append only)    │
└────────────────┘        └──────────────────┘        └──────────────────┘
```

### Why one project

Supabase charges $10 per month per additional project and Vercel bills per project build. A project per tenant takes infrastructure from $0.35 per tenant per month to over $10 and destroys the margin the whole business depends on. Cloudflare Pages caps at 100 projects per account and is disqualified outright. One multi-tenant Vercel project supports unlimited custom domains on Pro with a soft abuse limit of 100,000 per project, at no per-domain fee.

### The one rate limit that shapes onboarding

Vercel allows **100 domain additions per hour per team**. Bulk onboarding is a queued job with backoff, never a loop. This is why domain attachment is a job row and not an inline API call in the publish flow.

## 2. Routing

`middleware.ts` inspects the `Host` header on every request.

| Host | Behavior |
|---|---|
| `customerready.app` (`CONTROL_DOMAIN`, the bare domain; Brendan, 2026-09-29) | Rewrite to `/(control)` route group. Auth via Supabase. Decided before any tenant parse; the apex never parses as a tenant. Session cookies are host-only, so none reaches a tenant subdomain. |
| `www.customerready.app` | 308 to the same path on `customerready.app`. Vercel does this first; the middleware repeats it so `www` is never a tenant slug. |
| `{slug}.customerready.app` | Look up tenant by slug, rewrite to `/(site)/[tenant]`. If tenant status is `preview`, attach `X-Robots-Tag: noindex, nofollow` and require a valid share token. |
| any other host | Look up tenant by `custom_domain`. 404 if unmapped. Never wildcard-trust. |

Tenant resolution is cached in a short-lived edge cache keyed by host. Cache invalidation on domain change is explicit, never TTL-only, because a stale mapping serves one customer's site on another customer's domain. That is the single worst possible bug in this system and it gets its own test.

### When a preview site is generated

A preview slug's site does not have to exist before the first request for it. The route behind the
middleware's token check generates it on the first request that reaches it: looks up the prospect
record for the slug (404 if none), single-flights the build so concurrent first requests share one
generation, and stores the result as an immutable site record that every later request reads without
regenerating. The visitor sees a pending page while that first build runs. Regeneration is an
operator action, never a side effect of a later request. Generation runs in the Node route, never in
the Edge middleware, which only ever verifies the share token (ADR-0008) before handing off. See
ADR-0012 for the record-gating, single-flight, immutable-storage and generation-record reasoning,
and for the Phase 1 to Phase 2 storage boundary: the Phase 1 in-process lease and filesystem store
are single-instance only and are not to be deployed to a multi-instance target.

## 3. Data model

Full DDL lives in `supabase/migrations/`. The shape:

```
organizations        The North, and later any reseller. Top of the RLS tree.
tenants              One per customer business. Owns slug, custom_domain, status,
                     plan, stripe_customer_id, place_id, lifecycle timestamps.
                     `place_id` is the only Google-sourced value that persists anywhere.
business_facts       The confirmed record. Name, address, hours, services,
                     description, differentiators. CUSTOMER-POPULATED ONLY: every
                     durable value originates from a keystroke or an explicit
                     adoption click, never written from a Places response. ADR-0011.
fact_attestations    APPEND ONLY. Provenance per confirmed field: field, origin
                     (typed | adopted), whether the confirmed value matched what was
                     suggested, hash of the confirmed value, actor, timestamp.
                     Never stores a suggested value.
fact_candidates      Unconfirmed facts from NON-GOOGLE sources only: the prospect's own
                     website, public registries, operator research. `source` is an
                     allowlist enum with a CHECK forbidding `google_places`. Carries
                     `expires_at`, may seed a speculative preview, never renders on a
                     published site. INV-21, INV-22.
sites                Generated site: version, theme tokens, status, published_at.
                     May exist before `business_facts`, because a speculative preview
                     precedes any customer, so no NOT NULL FK between them. ADR-0011.
site_pages           Page-level content as structured JSON, the canonical form.
                     Also carries `rendered_html`, a regenerable serving cache added
                     by migration 0004 so a generation serves byte-identical (ADR-0012);
                     `sections` stays the source of truth, the cache is never edited.
media                Generated and uploaded imagery. Storage paths, alt text,
                     license/provenance field which is NOT NULL.
gbp_connections      Encrypted OAuth tokens, account id, location id, scope,
                     granted_at, revoked_at.
consent_grants       APPEND ONLY. tenant, action_class, granted_by, granted_at,
                     method, revoked_at, evidence (what screen, what wording).
action_log           APPEND ONLY. Every action taken on a customer's behalf, with
                     a NOT NULL FK to the consent_grant it relied on, plus
                     notified_at for the 48-hour rule.
reviews              Mirrored from Google, TTL 30 days, purged by cron.
review_replies       Drafted, approved, published states.
posts                Scheduled and published GBP posts.
jobs                 The queue. type, tenant, payload, run_after, attempts,
                     locked_by, locked_at, status, last_error.
(prospects)          No separate table. `tenants` is the slug-identity table spanning
                     prospect and customer: it starts at status `preview` carrying the
                     operator-authored preview fields and lead bridge, and the claim
                     transitions the same row. ADR-0014.
reports              Monthly artifacts, rendered and archived.
```

**Three invariants enforced in the database, not in application code:**

1. `action_log.consent_grant_id` is `NOT NULL` with a foreign key. It is structurally impossible to record an action without naming the consent it relied on. If a code path cannot supply one, the insert fails and the job errors. That is the correct behavior.
2. Row level security on every tenant-scoped table, keyed to organization membership. Superseded in part by ADR-0017 (2026-09-23): accounts do not use Supabase Auth (migration 0003), so server-side request handling runs the service-role key and tenant isolation on the request path rests on a required tenant key in the db provider's per-table interface, proven by an app-level case in the tenant isolation test (a store call for slug A never returns slug B's rows). The key stays server-only, never NEXT_PUBLIC, never in a client bundle; moving to Supabase Auth later reverses this.
3. A `CHECK` constraint plus a nightly job enforcing that no row in `reviews` or any Google-derived cache is older than 30 days, because Google's terms cap caching at 30 calendar days.

## 4. The generation pipeline

Six stages, each a pure function from typed input to typed output, each independently testable and replayable.

```
  slug / prospect record. No Google-sourced value is ever in the seed.
        │
   1. DISCOVER      Crawl of their current site, public registries, operator research.
        │           Output: fact_candidates[] with source + expiry. NON-GOOGLE SOURCES
        │           ONLY. Places is not part of this stage: it is a request-scoped
        │           identity lookup inside CONFIRM that yields place_id and nothing
        │           else, rendered live with Google Maps attribution and never stored.
        │           ADR-0011, INV-21, INV-22.
        │
   2. CONFIRM       The customer types, or clicks to adopt on a form that is never
        │           pre-filled from the Places response. Output: business_facts plus
        │           fact_attestations. THIS IS THE LICENSING BOUNDARY. A published site
        │           renders from confirmed facts alone.
        │
   3. PLAN          Model call: site structure, page list, section outline, tone, palette.
        │           Output: SitePlan (zod-validated JSON).
        │
   4. WRITE         Model calls, one per page, sharing a cached prompt prefix.
        │           Output: SitePage[] (zod-validated). Never free-form HTML.
        │
   5. DRESS         Imagery (generated), palette tokens, schema.org JSON-LD, meta.
        │
   6. QA            Automated gate. Runs before anything is visible. See below.
```

**The QA gate is not optional and not advisory.** It fails the build rather than warning:

- Every factual claim in the copy traces to a row in the allowed source set: `business_facts` alone for a published site, `fact_candidates` as well for a speculative preview, which by ADR-0011 has no confirmed facts yet. No invented awards, years in business, certifications, or service areas. This is the highest-risk failure mode of the entire product, because an invented claim on a customer's website is their liability.
- **No em dashes.** House style, enforced by lint.
- No placeholder text, no lorem, no "[INSERT]", no unreplaced template variables.
- Lighthouse thresholds: performance 90+, accessibility 95+ on mobile.
- Every image has non-empty alt text and a non-null license provenance.
- Phone, address, and hours match `business_facts` byte for byte.
- Contrast ratios pass WCAG AA.

## 5. Provider adapters

Every external service sits behind an interface in `src/lib/providers/`. This is not premature abstraction, it is a response to specific researched instability:

| Provider | Why it is wrapped |
|---|---|
| Google Business Profile | Posts, media, and all review operations are on legacy v4.9, which Google is retiring piecemeal. The Q&A API was fully discontinued 2025-11-03. Assume a forced migration. |
| Places | Terms forbid caching anything but the place ID, and separately forbid creating content from the response at all. The adapter returns request-scoped values and a persistable `place_id`, so no caller can accidentally persist or feed a generation stage. ADR-0011. |
| Domains | Superseded 2026-09-23 by ADR-0013 and docs/research/registrar-options.md: Porkbun fails ADR-0013 as accepted (no contact parameter at registration, no outbound auth-code or lock endpoint) and its role narrows to The North's own product domains. Customer domains: OpenSRS (Tucows) primary, customer as registrant in the contract text, auth code and lock by API. Keep the seam. |
| Email | Resend for transactional only. Its AUP forbids cold outreach, so outbound is a different adapter with a different provider and different sending domains, and the type system keeps them apart. |
| Models | Provider and model choice must be swappable per pipeline stage. Gemini Flash promo pricing doubles 2027-01-01; that is a dated cost event, not a surprise. |

**Rule: no provider SDK is imported outside `src/lib/providers/`.** Enforced by lint rule, checked in CI.

## 6. Job runner

`pg_cron` in Supabase enqueues into a `jobs` table. A Vercel cron endpoint, running at most once per minute on Pro, leases and executes a batch with `FOR UPDATE SKIP LOCKED`. Jobs are idempotent by construction and keyed on `(tenant_id, type, period)` so a double-fire cannot double-post to a customer's Google profile.

Google's per-profile edit limit is **10 edits per minute and cannot be raised**, so the runner throttles per tenant, not globally. A holiday-hours update across 400 tenants is 400 separately throttled jobs.

## 7. Security posture

- Google OAuth refresh tokens encrypted at rest with a key in Vercel environment, never in the database in plaintext, never logged.
- Service-role Supabase key is server-only, never in a client bundle or a NEXT_PUBLIC variable; per ADR-0017 it backs server-side stores on the request path too, with tenant isolation carried by the typed store interface and its tests.
- Stripe webhooks verified by signature, processed idempotently against an `events` table.
- Tenant isolation tested adversarially: the test suite includes a case that attempts to read another tenant's rows with a valid session and asserts zero rows.
- Custom domain verification before attach, so a customer cannot claim a domain they do not control.

## 8. What is deliberately not built

- No Kubernetes, no microservices, no message broker. A Postgres queue handles thousands of jobs an hour and is one less thing to operate.
- No separate admin app. The operator console is a route group behind a role check.
- No multi-region hosting. One US deployment serves businesses in every state. The business's state (`business_facts.region`, two letter code) picks its time zone for owner facing times and any state license display rule (`src/lib/geo/us-states.ts`, `src/lib/industry/state-rules.ts`, ADR-0033).
- No custom auth. Supabase Auth.
- No design system of our own beyond tokens. Tailwind plus a small component set.
