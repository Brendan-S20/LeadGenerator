# ADR-0048: The pro directory lists opted-in customers with an active plan and a public site, from confirmed facts only

- Status: **Proposed** 2026-11-09, pending Brendan on the PR (labels approval: migration, approval: visual).
  Migration 0048 is NOT APPLIED. `DIRECTORY_LIVE` and `DIRECTORY_INDEXABLE` are false.
- Date: 2026-11-09
- Related: issue #125 (Phase 1), ADR-0003, ADR-0011, ADR-0017, ADR-0034, INV-4, INV-6, INV-9, INV-15.
- Numbering: renumbered twice to clear open drafts. As of 2026-11-09 #146 holds migration 0044 and
  ADR 0046, #147 holds migration 0046 and ADR 0046, and #143 holds ADR 0047. This record and its
  migration take 0048, the next number free on main and across every open PR. #146 and #147 both
  holding ADR 0046 is theirs to settle.

## Context
Product wants a consumer directory where people find local trade businesses. Only CustomerReady
customers are listed, and only by their own choice. The directory must never carry data from any
other directory, review site or map provider, and must never imply a tie to one. Phase 1 is the
data model, the owner's opt-in, search and profiles. Reviews, the quote form, reports and consumer
accounts are later phases.

## Decision
1. **Data (0048).** One table, `directory_listings`, keyed by tenant: the trade the owner chose,
   the exact statement the owner agreed to, who agreed, when, and when they withdrew. A guard holds
   the rules: a new row is opted in, a withdrawal changes nothing else, opting in again is a new
   agreement dated after the withdrawal, and `published_at` is set once. RLS with `owns_tenant`,
   service role only, no delete grant.
2. **Who is listed.** Opted in, not withdrawn, `subscriptions.state = 'active'`, the site public
   (`isPublicTenant`), confirmed facts present, and a known trade. There is no tier allowlist.
   `active` is checked on its own because 0035 keeps a past_due site serving. Billing never touches
   the listing row, so a plan that returns to active lists again with no new opt-in. The rule is
   read on every request with nothing cached, so an opt-out or a lapsed plan takes the profile
   down on the next request.
3. **Profiles read `business_facts` only** (display name, phone, city, region, postal code, service
   area, hours, services, licenses, year founded) plus the listing's trade. Service descriptions
   pass the claims gate (`unsupportedOffers`); one the record does not back is dropped. No photos
   in Phase 1, no ratings, no AggregateRating, no legal name in JSON-LD.
4. **Trade comes from the owner, not `tenants.vertical`.** The vertical is free text; the owner
   picks from the /start form's trade list at opt-in, and the vertical only preselects the choice.
5. **Store outside `Db`.** `src/lib/providers/db/types.ts` is held by open drafts, so the directory
   store is its own interface (`directory.ts`, `directory-postgres.ts`) built by
   `src/app/_lib/directory/wiring.ts`. Moving it onto `Db` is a later, mechanical change.
6. **Routes** on the control host: `/pros`, `/pros/<trade>`, `/pros/<trade>/<city>`,
   `/pros/b/<slug>`. 404 while `DIRECTORY_LIVE` is false. `noindex, nofollow` until both flags are
   on; then `/pros` joins the sitemap. Every page is self-canonical (Brendan, 2026-11-09) and a
   profile links out to the tenant's own site. A city page 404s unless a listed business names
   the city, so the route never serves an empty page for a made-up place.
7. **One brand constant, one domain constant.** The directory's name (`DIRECTORY_BRAND`, set by
   Brendan on 2026-11-09) and its domain (`DIRECTORY_DOMAIN`) live in
   `src/app/_lib/directory/brand.ts`; a test fails if either string appears in any other file.
   Phase 1 serves on the control host at `/pros`. Attaching the domain to the deployment, then
   serving and canonicalizing the directory there, is a post-merge step.
8. **Order is alphabetical.** No ranking signal and no paid placement; the results say so.

## Consequences
- Search reads every opted-in row per request (capped at 2000) and filters in code. Fine for
  launch volume; a SQL search function is the next step if the directory grows.
- Multi-location search waits on #146 (`business_locations`).
- Turning on `DIRECTORY_LIVE` needs Brendan's visual Ready on the screenshots, migration 0048
  applied after a dry run, and the directory terms and review policy (Phase 3).
- Trade and city pages are not in the sitemap yet: listing them needs a data read the sitemap
  does not make today.

## Amendment 2026-12-24: v1 rules, and serving on the directory's own domain
Brendan's decision, 2026-12-24: v1 lists only paying customers who opt in, the listing is free, and
the directory serves on its own domain. Decision 2 already holds the first rule and nothing charges
for a listing. The third replaces the "self-canonical on the control host" part of decisions 6 and 7:

- `DIRECTORY_DOMAIN` serves `/`, `/<trade>`, `/<trade>/<city>` and `/b/<slug>`, rewritten to the
  same `/pros` routes. Nothing else of ours is reachable on it. www and `/pros/...` there redirect.
- Every directory page is canonical on that domain. While live, `/pros` on the control domain
  redirects to it, so `/pros` no longer joins the control host's sitemap. Deployment hosts and
  localhost keep `/pros` for previews.
- The domain is one of our own (`ownDomains`), so no customer can claim it.
- `DIRECTORY_LIVE` and `DIRECTORY_INDEXABLE` moved to `src/app/_lib/directory/flag.ts` so the Edge
  middleware can read them. Both are still false, and while they are, the domain is refused.

Order for going live: attach the domain (apex, and www) to the deployment, check it, then turn on
`DIRECTORY_LIVE`. Before `DIRECTORY_INDEXABLE`, the domain needs its own robots.txt and sitemap.xml;
both answer 404 there today.
