# ADR-0055: Per-site index approval, and the prospect-site public branch

- Status: **Proposed** 2026-11-11, pending Brendan on the PR (label needs-brendan). Migrations 0057
  and 0059 are NOT APPLIED (0059 after 0057). `PROSPECT_SITES_PUBLIC` is false.
  `PUBLIC_SITES_INDEXABLE` is unchanged (false).
- Date: 2026-11-11
- Related: issue #41 (comments 6777939319 and 6778079097), ADR-0034 (publishing) and its #98
  amendment (outreach publish, take-down requests), ADR-0030 (custom domains), INV-9, INV-10,
  docs/08-seo-standard.md.
- Numbering: 0055 is the next unused ADR number on origin/main at 74a8bbf. 0054 is open PR #184's
  and 0056 is held by another session; neither is reused.

## Context
Every published site serves `noindex, nofollow` today. ADR-0034 decision 8 made indexing one
switch for every site, `PUBLIC_SITES_INDEXABLE`. On 2026-11-10 Brendan decided differently, in
his words: "I want it to be approved by me first and then yes". One approval per site, from the
ops console, covering paid owner-reviewed sites and the prospect sites we build ahead, whose
purpose is to outrank the business's current site so the owner takes it over.

Product flagged the prospect half as the riskiest item on the board (trademark and passing-off
claims, misdirected customers, spam or impersonation signals against customerready.app) and asked
for a legal gate. Brendan cleared the notice wording and the take-down time on 2026-11-10 at 3:10
PM ET, and the prospect flag still ships off.

## Decision
1. **One approval per site, Brendan only.** `tenants.index_approved_at` and `index_approved_by`
   (migration 0057), set by `approveIndexing` from the ops console and nowhere else, and only by
   the operator whose id is `OPS_INDEX_APPROVER_ID` (Brendan's `ops_operators.id`; unset, nobody
   can approve). Any other write operator gets the ops 404 and sees no Approve form. No owner
   surface writes them. There is no bulk action and no auto-approve. Approve refuses a site that
   is not live, whose publishable pages do not exist for the current facts, or whose QA gate has
   any blocker; the console disables the button in those states.
2. **Revoke is one click for every write operator, and the system revokes on its own.** The
   operator's Revoke (reason `operator`); a logged take-down request (`submitTakedown`, reason
   `takedown_request`, actor `takedown:<request id>`), so the site is noindex the moment the
   request is on record whoever sent it; and every unpublish, inside `unpublishTenant`: the
   operator's Take offline (reason is its cause) and a billing pause, cancel or offboarding
   (reason `billing_unpublish`, actor `billing`). Brendan, Nov 11 2026 12:30 AM ET: "yes, revoke
   indexing approval on billing pause or cancel". A site that comes back from any of these stays
   noindex until he approves it again; nothing restores an approval on its own. With migration
   0059 applied, the status write, the publish ledger row and the revoke are one SQL transaction
   (`unpublish_tenant_revoke_index`, through `IndexingTable.unpublishAndRevoke`), so the status
   and the approval can never disagree. Before 0059 is applied, and in files mode, the revoke is a
   separate write after the status write; a failure sends the production error alert and reaches
   the Take offline audit row as `indexRevoked: "failed"`. Either way the backstop holds: a site
   going from not live to live first clears any approval still on it (`clearIndexApprovalOnPublish`,
   reason `republish`) and refuses to go live if it cannot, so a missed revoke never rides a resume.
3. **An audit row per approve and revoke.** `index_approval_events` (append-only, like 0032's
   ledger) holds who, when, the action, the page paths an approval covered and a revoke's
   reason. The console write also records an `ops_audit` row with the same detail.
4. **Approval decides four things at serve time and nothing else.** On a published host
   (`servePublished`): `x-robots-tag` and the robots meta; the canonical link; `/robots.txt`
   (`Allow: /` plus the sitemap when approved, `Disallow: /` otherwise); and `/sitemap.xml`
   (the approved pages on the canonical origin, else the page 404). The root
   customerready.app sitemap lists no tenant host at all. Approval never decides whether a host
   serves: `resolve_published_tenant` and `resolve_custom_domain` are untouched.
5. **`PUBLIC_SITES_INDEXABLE` no longer indexes anything.** It stays in `launch-flags.ts` (an
   open PR owns that file) at false, unread by the site route. A test pins that flipping it alone
   still serves noindex. Its comment should be retired once #183 and #184 merge.
6. **The canonical host.** The request's own host, except on the tenant's subdomain once a
   verified custom domain exists: then the domain is canonical and an approved page on the
   subdomain answers a 301 to the same path there. Unapproved sites keep serving on the
   subdomain with no canonical and no redirect.
7. **LocalBusiness JSON-LD** stays what the renderer already builds from `business_facts`
   (`localBusinessJsonLd`): name, phone, address, service area, hours. A route test checks the
   served markup against the facts. Nothing is invented. On an approved page served on the
   canonical host, every URL the renderer wrote on the stored origin inside the JSON-LD (the
   LocalBusiness `url`, breadcrumb items, a product's offer) is moved to the canonical origin
   (`withCanonical`), so search reads one host.
8. **Prospect sites, behind `PROSPECT_SITES_PUBLIC` (false).** An outreach site that Brendan has
   approved serves, while the flag is off, exactly as today: noindex with the #98 take-down note
   at the bottom. With the flag on and the approval set, it sends `index, follow` and carries
   Brendan's approved notice at the top of every page, outside the business's branding, not
   dismissible (no script runs on a site document): "CustomerReady made this site for {Business
   name} from public info. {Business name} doesn't run it. Own this business? Claim it, or ask us
   to remove it. We take it down within 1 business day." "Claim it" is the site request form at
   `/start?site=<slug>` (a plain slug, which prefills the request's note so ops can match it),
   logged for ops, which grants nothing; ops checks the request is the business's and sends the
   share-token claim link by hand. It is never `/claim/<slug>` with a token: the share
   token is the only gate on the claim page and any address can claim an unclaimed prospect with
   it, so a token on a public page would let any visitor claim the business's site (Product
   blocker 2 on PR #185; a test holds the notice free of `k=`). "ask us to remove it" is the
   removal form whose row is the G1 ledger entry. The notice is on every page, `/privacy`,
   `/terms` and the shop pages included. Phone and directions are the business's own confirmed
   facts, as on every page. The lead form stays off (`LEAD_CAPTURE_LIVE`). Take-down time:
   noindex the moment the request is logged, removed by the operator's Take offline within 1
   business day (`takedownDueAt`, business days skip the weekend). An open request past that
   deadline is marked overdue on /ops/takedowns and listed in the overview's needs-attention
   queue (`takedownsOverdueGroup`), so the promise is visible before `PROSPECT_SITES_PUBLIC`
   can flip. Holidays are not counted and the weekday edges are UTC midnight, so a deadline can
   land a day early; early is the safe side for an internal mark. PR #191 adds the push side: the
   6-hourly cron emails `OPS_ALERT_TO` once per request, on the run whose slot on the UTC grid
   covers the deadline (`takedownAlertWindow`), with nothing stored and no digest.
9. **No `Db` member.** `types.ts` is owned by open PRs, so the postgres adapter for the new
   columns is reached through `pgHelpersOf(db)` on the shared adapter's own helpers. In postgres
   mode with any other `Db` (the fake), reads throw and serving reads not approved. Fold it into
   `Db` once those PRs merge.
10. **The ops read stays off the serving path.** The approval screen's loader
   (`app/_lib/ops/indexing-review.ts`) reads the owner's fact confirmation gate, so it is listed
   in the attestation import rule as a read-only ops view; the serving verdict
   (`app/_lib/indexing/approve.ts`) imports nothing from that store.
11. **Composition with #184.** #184 merged first, so this PR routes the shop through the verdict:
   a shop page indexes only with the site's approval (the cart never), its canonical is the
   canonical origin, a prospect site's shop pages carry the notice, and the shop's paths ride the
   one per-tenant `sitemap.xml` only for an approved site (`shopSitemapPathsFor`).

## Consequences
- Nothing is indexed by this change: both approval columns are null on every tenant and the
  prospect flag is off. The ops page at /ops/indexing is the only way to change that, one site at
  a time.
- A take-down request from anyone, verified or not, makes a site noindex at once. That is the
  safe side, and the operator can approve again after checking the request.
- Removing a sitemap from Search Console is manual; the page lists the steps beside Revoke.
- `OPS_INDEX_APPROVER_ID` must be set in the deployed environment before the first approval;
  `.env.example` documents it once the PR that owns that file merges.
- `clearIndexApprovalOnPublish` lets a publish through an unreadable approval only on the
  missing-column error (0057 not applied); any other read failure alerts ops and refuses.
- Open: the 1 business day removal stays an operator action, with the overdue mark as the alert;
  a slug-keyed claim request form (instead of `/start?site=`) is a follow-up.
