# ADR-0035: The owner is told "live with SSL" only from Vercel's cert and the resolver

- Status: **Accepted** 2026-10-18 (Brendan approved the merge at 1:19 AM ET after the screenshot
  review). Migration 0033 is APPLIED to elbcbgvlkhavoebnepes (version 20261018060728, name
  0033_tenant_domain_ssl).
- Date: 2026-10-17
- Related: ADR-0001 (host to tenant mapping and its cache), ADR-0030 (custom domain serving),
  ADR-0034 (publishing), issues #42, #41 and #1.

## Context
ADR-0030 built the owner's Domain card. Its "Connected" state said "Your site is live on this domain,
with SSL." from Vercel's verification alone: the adapter read no certificate, and the card could not
know whether the domain served anything. It was also gated on `subscriptions.publishedAt`, a
historical first-activation date, not on the publish state ADR-0034 added. And a removed domain kept
serving for up to 60 s on any isolate that had cached the resolver's yes.

## Decision
1. **SSL comes from Vercel's certificate list.** The adapter reads `GET /v8/certs` (paged by
   `until`, at most 10 pages of 100) once the domain is verified and configured; before that Vercel
   cannot issue one and the state is pending. `issued`: a current cert names the apex and one names
   www (exactly or as `*.{domain}`). `failed`: the only certs that name the apex have expired. Anything
   else, including a cert with no stated expiry, is `pending`. A malformed list is `unavailable`,
   never a pass.
2. **The www CNAME is the one Vercel recommends for www.** The adapter reads
   `/v6/domains/www.{domain}/config` beside the apex's, takes the A from the apex and the CNAME from
   www, and a misconfigured www is a fix too.
3. **The last SSL state is stored** in `tenant_domains.ssl_status` (0033), written at each attach and
   check, so /account does not call Vercel on every view. Serving does not read it:
   `resolve_custom_domain` is unchanged.
4. **"Connected" and the live line need three things:** the domain verified and configured, the cert
   issued, and `resolveCustomDomain` answering this tenant on this read. Otherwise the owner sees
   "SSL certificate pending" (Checking), the failed line (Needs a fix), or, when the cert is issued
   but the resolver does not answer, a plain "not showing on this domain yet" (Checking). The status
   panel and the public address follow the same rule (`liveDomainOf`).
5. **The form opens from the publish state.** `domainsAvailable(sub, publish)`: the tenant is live
   with `published_at` (ADR-0034's store) on an active plan, and the plan is in live mode. A live site
   on a test-mode plan reads "Connecting your own domain is coming soon.", never "once your site is
   live".
6. **Invalidation (ADR-0001).** Removing a domain drops this isolate's cached answer, and a check
   that changes the state drops it too. Other isolates are covered by the site route: on every
   published request for a host that is not ours, it reads the tenant's domain row and refuses unless
   the row is still this host's apex and still verified. A removal, a drop out of verified, or an
   unpublish is refused on the next request on every isolate.

## Consequences
- 0027 and 0033 go in together: the adapter selects `ssl_status`. No custom domain serves before
  0027 anyway.
- One extra Db read per published custom-domain request, and one resolver call per /account view
  once a cert is issued (cached by the resolver).
- A cert that never issues (for example a CAA record that blocks it) shows "SSL certificate pending"
  until it does. The adapter has no Vercel signal for a failed first issue; if one is found, it
  becomes `failed`.
- The `/v8/certs` response shape (`cns`, `expiresAt`) is read from Vercel's documented API, not from
  a live answer. It should be checked against one real response before `PUBLISH_LIVE` turns on.
- `PURCHASE_INCLUDES_DOMAIN_FLOW` stays false and the pricing ladder's domain row stays Coming soon
  until billing leaves test mode (#1) and publishing is live (#41).
