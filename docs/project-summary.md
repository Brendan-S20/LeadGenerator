# CustomerReady: project summary

Written 2026-10-10 from the repository (`Brendan-S20/LeadGenerator`, branch `claude/stoic-lamport-ns7vdn`),
its 30 ADRs, `docs/03-compliance.md`, and the hive's STATE, BACKLOG and JOURNAL. It covers
everything built and discussed from the first commit (2026-09-20) to today: 477 commits across
13 working days.

---

## 1. What the product is

**CustomerReady** (customerready.app) is a DBA of The North Consulting LLC. It is a month-to-month
subscription that builds and runs the online presence of a local trade business anywhere in the
United States with AI: a
website, its Google Business Profile, reviews and listings. It is sold without a sales call.

The wedge (from `docs/00-business-case.md`): one owner for the whole local presence, bought without
a sales call, priced below every managed bundle. The terms are month to month, no setup fee, and
the customer owns the site and the domain. A five-page site costs roughly $0.18 in model tokens
($0.45 with imagery), and infrastructure costs under $1 per tenant per month. Both figures are
estimates; no live model call has run yet.

The original brief was corrected in three places:
- **"Cancel out the communication" holds for sales, not for consent.** Google's policy requires
  the owner's specific, express consent and notice within 48 hours, so the promise is two consent
  moments of under a minute each, both inside the product.
- **Review gating is illegal and will never be built** (INV-4). This removes a feature competitors
  sell, on purpose.
- **Places data is for identity only.** Site content comes from confirmed facts, not scraped
  Google content (ADR-0011).

The working name was "Northlight" until it was renamed CustomerReady
(`docs/research/product-naming.md`).

**Pricing.** Three tiers are kept (Brendan, 2026-09-29). Foundation is $149 a month. Growth and
Command prices are still Brendan's decision. Cancel anytime; no money-back guarantee.

---

## 2. How the work is organized: the hive

The main session acts as the **queen**: it plans, delegates and verifies. Specialist agents in
`.claude/agents/` do bounded work: architect, platform, pipeline, integrations, designer, SEO,
industry analyst, compliance officer, QA verifier, growth and analyst.

The working rules:
- One writer per path per sprint.
- Every worker reads `STATE.md` first and writes a journal entry last.
- Decisions become ADRs.
- Nothing closes without proof: a build, test, screenshot or walkthrough.
- The **compliance officer has veto** over anything touching Google Business Profile, reviews,
  email, SMS or cached third-party data.

House style: no em dashes anywhere, enforced by `scripts/check-style.sh`, and no AI-tell phrasing
in customer-facing writing.

Since 2026-10-10, at Brendan's request, the queen works directly and starts agents only when a
review or a bounded build needs one, to keep usage down.

---

## 3. What has been built

### 3.1 The generation pipeline (Phase 1 core)

- **Six stages:**
  - DISCOVER, a crawler of the business's own website with politeness rules (ADR-0015, 0016);
  - CONFIRM, the owner confirms facts;
  - PLAN;
  - WRITE;
  - DRESS;
  - QA.
  
  It runs end to end on recorded fixtures.
- **Industry packs** decide section order, required proof, the conversion action, the word budget
  and the reading grade (`docs/07`). The landing names five groups: emergency trades,
  replacement trades, auto and marine, showroom retail, and professional (bookkeeping).
  Medical and dental is not built for.
- **The QA gate fails rather than warns.** It enforces:
  - reading grade, word budget and banned superlatives;
  - unsourced claims (INV-9: no fact that is not in `business_facts`);
  - Maps-content scans;
  - rendered-HTML checks.
- **The claim gate** (`offers.ts`, `qa.ts`). After five rounds of phrase patterns kept finding new
  wordings, compliance moved to structural rules:
  - every number must match a fact;
  - ratings come only from the proof feed;
  - rank and honor words need the same phrase on record.
  
  ADR-0026 then moved age, warranty, honor and rating claims to fixed templates filled from facts.
  Financing text obeys Reg Z triggering-term rules. Licensed titles (CPA and similar) need a
  matching license on record.
- **Two generation channels** (ADR-0009):
  - the handoff channel records fixtures through Brendan's own Claude session;
  - the API channel serves production.
  
  The measured live API run has not happened yet.

### 3.2 Design and rendering

- **Five hand-built, contrast-tested themes.** The model picks a theme id and nothing else
  (ADR-0007).
- **135 derived presentations** (accent, motif and rhythm), chosen by a hash of the tenant's
  identity (ADR-0010). A published site's look is pinned, not recomputed (INV-20).
- **Measured results:**
  - Lighthouse 97 to 100 for performance and 100 for accessibility on mobile;
  - no horizontal overflow at 390px;
  - a standing fold-guarantee test.
- **No third-party requests on load** (INV-30): fonts are self-hosted and pinned by hash, and
  tenant sites run under a strict CSP.
- **Imagery:**
  - Owner photos arrive by a single-use phone upload link, land private, go through operator
    review and reach a site only through a QA-gated promote (ADR-0019).
  - Licensed Pexels stock is self-hosted and credited, never representational (INV-29), with
    takedown and re-dress.
- Typed LocalBusiness and BreadcrumbList schema, a favicon route, and a city-page gate capped to
  the real service area (INV-15).

### 3.3 Hosting and serving

- **Next.js App Router on Vercel, with host-based routing.** `customerready.app` is the product
  ("control") host. `*.customerready.app` serves tenant previews.
- **Previews:**
  - gated by derived share tokens;
  - marked noindex;
  - refused with a 404 (ADR-0008);
  - generated once on first request and then served unchanged (ADR-0012).
- **Regenerate** builds a candidate beside the live site and swaps it in only when the gate passes,
  so a regenerate can never take a site down (ADR-0023). It notifies a claimed owner (G1 notice).

### 3.4 Database

- **Supabase project north-leads.** Migrations 0001 to 0025 are applied live, with RLS tenant
  isolation proven against the real database.
- **The store swap to Postgres** completed 2026-09-24 (ADR-0017, DATA_BACKEND=postgres). The three
  pre-existing scraper tables are untouched.
- **Key tables:**
  - tenants (carrying the prospect record, ADR-0014);
  - sites and site_pages;
  - business_facts, fact_candidates, fact_corrections and fact_attestations;
  - consent_grants and action_log (`consent_grant_id` NOT NULL, ADR-0004);
  - subscriptions and accounts;
  - media and stock_photos;
  - outbound_suppressions;
  - ops_operators and ops_audit;
  - site_leads.
- **Guards:**
  - a purge of unclaimed previews after 90 days (0019), refusing any tenant with a claim;
  - promote_site as the only way a ready site is superseded;
  - append-only audits.
- Migrations are applied by Claude under Brendan's standing written allowance (2026-09-28), always
  after the scratch-Postgres suite passes.

### 3.5 The front house (customer-facing)

- **Landing page v6** (sprint mm2, 2026-10-01), modeled on the structure of designbox.co.uk's
  lead-generating-websites page and adapted honestly:
  - hero: "See your finished website before you pay for it.";
  - five "Who we build for" trade cards;
  - "What you get the day you pay";
  - ownership, pricing and questions;
  - wordless line drawings.
  
  Lighthouse 100/99/99, accessibility 100. Compliance PASS.
  - **Deliberately left out:** reviews, case studies, outcome numbers, client logos, chat or
    booking widgets.
  - **Built but switched off:** the real sample-site gallery and the lead-request count bands.
- **The landing design system** (`docs/design/landing-system.md`) and the product palette.
- **Claim, checkout and account funnel.** The Google Business Profile disclosure appears in three
  placements: "free to create and manage yourself; this fee is for the site". Magic-link sign-in
  for owners (single use).
- **Fact confirmation step** (on): an owner confirms facts before claiming. "Type of business"
  routes professional businesses: accounting, bookkeeping and consulting are released; law,
  insurance and financial advice stay held.
- **Billing:**
  - a subscription state machine;
  - Stripe Checkout, the customer portal and the webhook shapes are built against fakes;
  - live money sits behind `BILLING_LIVE_ENABLED`, which is off (ADR-0025).

### 3.6 Lead capture on generated sites (built, switched off)

ADR-0028. One pack-defined quote form sits on every site, inert today. Behind it:
- **The `/_lead` endpoint:** honeypot, signed time trap, throttles, and CSP `form-action 'self'`
  only on live responses.
- **Storage and delivery:** `site_leads` storage; delivery of `lead_received` to the owner's
  account address with a 15-minute retry cron.
- **Owner tools:** a list, single-request delete and CSV export; a requester-delete CLI.
- **Housekeeping:** purge and throttle sweeps, and a privacy notice route.

Flags: `LEAD_CAPTURE_LIVE` and `LEAD_COUNT_LIVE` are false. Leads reach an owner only when lead
capture is live and the owner's own domain is part of the purchase flow.

### 3.7 The back house (operator console, /ops)

- **What it shows:**
  - prospects and tenant detail, including subscription, photos, stock, actions and practice area;
  - crawl detail and needs-attention alerts.
- **Operator actions:**
  - regenerate (type the slug to confirm), clear failed, resend notice;
  - photo review and stock withdraw;
  - customer pause, cancel and resend link (refused until billing is live).
- **Sign-in by email and password** (ADR-0029, migration 0024). Accounts are created from one
  terminal command, `npm run ops-account -- create`, so no credential passes through chat.
  Deploy A is done. Deploy B, retiring the shared OPS_TOKEN, waits until Brendan has signed in once.
- **Read-only, counts-only audit scripts:**
  - `scripts/served-gate-audit.ts`, which runs the QA gate over every stored live version;
  - `scripts/facts-confirm-audit.ts`.

### 3.8 Outbound and email

- Outbound email always checks the suppression list inside the send call (INV-25, CAN-SPAM
  duties). There is an unsubscribe endpoint, and the suppression list was backfilled before
  cutover.
- Transactional and cold email never share infrastructure (INV-8).
- SMTP transactional sender. Notice templates are pinned and approved by compliance: magic link,
  receipt, canceled, site rebuilt, photo notices and lead received.
- No SMS before Phase 4, and not without a 10DLC plan (INV-7).

### 3.9 Research (evidence graded)

- `docs/research/competitive-landscape.md`, `buyer-side-competition.md`, `competitive-pricing.md`,
  `registrar-options.md`, `product-naming.md`, `landing-audit-2026-09-29.md`.
- `docs/10-teardowns.md`: thirty leading sites torn down. Measured findings are enforced by the QA
  gate; consensus findings are labeled and held loosely.
- Standing rulings that bind all copy include the banned Hibu twelve-month claim and the
  two-sentence export rule.

---

## 4. Decision records (ADRs)

| # | Decision |
|---|---|
| 0001 | One multi-tenant project, not one per tenant |
| 0002 | Free preview, pay to publish |
| 0003 | Confirmed facts are the licensing boundary |
| 0004 | Consent is an append-only ledger |
| 0005 | Every external service sits behind an adapter in `src/lib/providers/` |
| 0006 | Postgres is the queue |
| 0007 | Fixed design system with themes; the model picks only a theme id |
| 0008 | Previews gated by derived share tokens; refusal is a 404 |
| 0009 | Handoff generation is a development channel, never production |
| 0010 | Bespoke feel through derived variation |
| 0011 | Places resolves identity; the customer supplies the facts |
| 0012 | A preview generates once on first request and is served unchanged |
| 0013 | The customer is the registrant of record for their domain (registrar with a revenue share sought) |
| 0014 | `tenants` carries the prospect record |
| 0015, 0016 | DISCOVER crawler boundaries and discovery breadth |
| 0017 | The store swap moves the backing, not the API; suppression moves first |
| 0018 | Operator form sign-in and a stateless session |
| 0019 | Owner photo capture by single-use link and operator review |
| 0020, 0021 | Stock photo slots, records, byte layout and credit |
| 0022 | Operator console write controls |
| 0023 | Regenerate builds a candidate, then swaps |
| 0024 | An audit write never throws |
| 0025 | Operator billing lifecycle; live money behind one flag |
| 0026 | Age, warranty, honor and rating claims render from facts through templates |
| 0027 | Routing-only facts stay outside the facts digest |
| 0028 | Lead capture on generated sites |
| 0029 | Operators sign in with email and password; the OPS key is retired |

The compliance invariants INV-1 to INV-30 and every sprint ruling live in `docs/03-compliance.md`.

---

## 5. Timeline

| Dates | What happened |
|---|---|
| 09-20 | Scaffold, docs and hive set up. Pipeline running end to end on fixtures. First Lighthouse run. Share-token previews. Fifth theme. |
| 09-21 to 09-22 | Derived variation (ADR-0010). Ruling: no invented reviews. Places identity adapter, CONFIRM screen, reviews from the proof feed only. |
| 09-23 | Generate-on-request. Billing and email fakes. Claim flow. Funnel copy. Competitive research. Registrant-of-record decision. |
| 09-24 | Migrations live on north-leads. Postgres store swap cutover with four live checks. DISCOVER crawler, outbound provider, suppression. |
| 09-25 to 09-26 | Owner photo capture, stock under INV-29, read-only operator dashboard. |
| 09-27 to 09-28 | Regenerate as candidate-then-swap. Billing lifecycle, Stripe portal. Security review with every finding fixed. Self-hosted fonts. SEO and purge guard. |
| 09-29 to 09-30 | Sprint kk: landing audit, sample businesses, tenant sites without photos. The claim gate rebuilt structurally, then templated (ADR-0026). Fact confirmation step switched on. |
| 10-01 | Practice-area release. Operator email sign-in. Landing design system, v5 and then v6. Lead capture fully built and switched off. |
| 10-10 | Background agents cancelled to save usage. STATE refreshed. Vandenberg regenerate attempted (see section 7). |

---

## 6. Brendan's standing instructions and decisions (from the conversation)

- **Act as a senior team.** Challenge the brief rather than build something wrong.
- **Order of work:** Stripe, Anthropic and Google Workspace come last; everything else is to be
  completed and working first.
- **Secrets:**
  - never in chat, commits or URLs;
  - `.env.local` is never read or committed;
  - secrets go to Vercel only;
  - the OPS passphrase is typed only by Brendan.
- **Live database:**
  - QA never writes it; local runs use DATA_BACKEND=files;
  - live reads are counts only, with no slugs in the journal;
  - migrations are applied by Claude after the scratch-Postgres suite passes.
- **No real owner photo** in any committed file or in model context (U6).
- **Landing page:**
  - stop revealing the templates;
  - the page needed its own design system;
  - orient it to lead generation: "prove we can convert without them lifting a muscle";
  - model it on the designbox page.
- **Lead capture** goes on every site, built switched off.
- **No CustomerReady phone number** for now.
- **Sign-in:** email and password, set up with one terminal command.
- **Earlier yeses:**
  - fact confirmation on;
  - practice-area release;
  - ADR-0026 accepted;
  - a sample gallery of labeled fictional businesses;
  - his name and a short founder note;
  - three prices.
- **Usage:** keep it low; avoid long-running background agents.

---

## 7. Where things stand (2026-10-10)

No sprint is open. Everything built is committed and pushed. Every remaining item waits on Brendan:

| Item | What it unlocks |
|---|---|
| Set `OPS_SESSION_SIGNING_SECRET` in Vercel and run `npm run ops-account -- create --email <you> "Brendan"` (the live database has 0 operators) | Email sign-in to /ops, then retiring OPS_TOKEN |
| LARA six-name search and a Google check of "Quarrenby" | The real sample-site gallery on the landing page |
| Vandenberg: decide whether the rebuild may send its notice to the fake `.invalid` test owner | Removing the stored "$189 a month" line |
| A mailing address | The privacy page, which lead capture needs before going live |
| Prices for Growth and Command; founder photo yes or no | Tier copy; the founder band |
| Terms T0 to T6 through counsel | Lead capture and billing going live |
| Google Workspace, Stripe, Anthropic | Contact inbox, live billing, the first measured live generation |
| **Google Business Profile API access application** | **All of Phase 3.** This is the critical path, with multi-week approval latency. |

**About Vandenberg.** The stored preview (version 6) still has one page with an old financing
line, and the corrected text is already in the repo. The rebuild refused without writing anything.
The tenant carries a test claim from the database cutover with a fake owner address, and a
database guard (migration 0019) refuses to un-claim any tenant, by design. The preview is private
behind a share link, so this only has to be fixed before it is shown outside The North.

**Not yet done at all:**
- The first live model call, so cost and latency are unmeasured.
- Public serving on an owner's own domain.
- Live billing.
- A way for paying owners to request changes after purchase. This returns with Phase 3.

---

## 8. Where to read more

- `CLAUDE.md`: project rules and the hard rules list
- `docs/01-prd.md`, `docs/02-architecture.md`, `docs/04-roadmap.md`: what, how and when
- `docs/03-compliance.md`: invariants and every ruling (the longest document, by design)
- `docs/12-go-live.md`: Brendan's go-live steps
- `.claude/hive/STATE.md`, `BACKLOG.md`, `JOURNAL.md`: live status, the ordered backlog and the
  sprint record
