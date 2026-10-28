# ADR-0030: Custom domains serve through one SQL rule and fail closed

- Status: **Proposed**, for Brendan's review in the PR that adds it. Migration 0027 is not applied.
- Date: 2026-10-13
- Related: ADR-0001 (host to tenant mapping), ADR-0008 (preview gate), ADR-0013 (the customer is
  registrant of record), ADR-0017 (store swap), ADR-0022 (ops write controls), ADR-0028 (lead capture).

## Context
The Foundation card promises "Your own domain, hosting and SSL". Until now `src/middleware.ts`
refused every host that was not the control host or a `*.customerready.app` preview label, and
`tenants.custom_domain` was an unused column. Mapping a host to a tenant is the highest-severity
code in the product: a wrong answer serves one business's site, or an unpublished draft, on a name
the visitor trusts.

## Decision
1. **One rule decides servability: `resolve_custom_domain(p_domain)` (0027).** It returns a slug
   only when the `tenant_domains` row is `verified`, the tenant is `live` with `published_at` set,
   and the subscription is `active` with `live = true`. Every other case returns null. The app holds
   no second copy of this rule. The function is `security definer`, executable by `service_role` only.
2. **Fail closed.** The middleware normalizes the host (lowercase, port and one trailing dot removed,
   IP literals and non-DNS names refused), refuses our own domains and anything under them before any
   lookup, and treats null, a non-2xx, a malformed body, a timeout (1.5 s) or a thrown fetch as the
   same 404 with `noindex` and `no-store` the preview gate uses.
3. **Apex is canonical.** `www.<domain>` answers 308 to `https://<domain>` with the same path and
   query. The target is the apex that just resolved from the stored row, never the Host header as
   sent. Vercel also holds www as a 308 redirect to the apex; ours is the fallback.
4. **Only a resolved custom domain is indexable.** The middleware sets `x-northlight-indexable: 1`
   on the rewritten request for that branch alone and deletes any visitor value elsewhere. The
   preview subdomain, error pages and pending pages stay `noindex`.
5. **The lead surface stays `preview`.** Turning the quote form on is ADR-0028's decision, with its
   own compliance terms. This ADR does not change it, so the form on a custom domain stays inert
   until LEAD_CAPTURE_LIVE and its conditions are met and the surface rule is reviewed.
6. **`/_media` re-resolves.** On a non-preview host the media route resolves the host again through
   the same function and requires it to equal the middleware's slug header. A published site's
   images need no preview cookie; an unresolved host gets the media refusal.
7. **Caching.** Per-isolate, 60 s for a hit and 30 s for a miss, errors never cached, 2,000 entries.
   Removing a domain, pausing or canceling stops serving within 60 s on every isolate. There is no
   cross-isolate purge; if 60 s proves too long, shorten the TTL before adding a purge channel.
8. **Owner flow.** `/account` shows a Domain section only when the subscription is active in live mode and the
   site is published. Input is normalized to the apex (`ownerDomainInput`). Our own domains and
   domains held by another tenant both answer "unavailable", so the form cannot be used to learn
   which names are claimed. The row is inserted first (the unique index is the lock), then Vercel is
   asked to attach; if Vercel refuses, the row is removed. Attach is limited to 5 an hour and Check
   to 30 an hour per tenant. Every attach, check and remove appends to `tenant_domain_events`.
   Removal detaches at Vercel first and deletes the row only after Vercel lets go.
9. **Token handling.** `HOSTING_VERCEL_TOKEN`, `HOSTING_VERCEL_PROJECT_ID` and optional
   `HOSTING_VERCEL_TEAM_ID` are read at call time from the environment, each falling back to
   `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID` and `VERCEL_TEAM_ID` when unset (#95: Vercel's dashboard
   refuses user variables with the `VERCEL_` prefix). The adapter refuses to run without them, sends the token only
   in the Authorization header, never puts it in a URL, and never rethrows a fetch error (which can
   carry the request); it throws its own `DomainProviderError` with a fixed message. Files mode and
   tests use the fake provider.
10. **`tenants.custom_domain` is superseded** by `tenant_domains` for serving. 0027 refuses to apply
    if any tenant has the old column set. The purge guard and `tenantDomainOf` still read the old
    column and should move to `tenant_domains` in a follow-up.

## Consequences
- Until live billing is on, no subscription has `live = true`, so no custom domain serves. That is
  intended: the domain line on the pricing card is not live until checkout is.
- The middleware gains one network call per uncached custom-domain request, bounded by the deadline.
- `/ops/domains` was read only until the amendment below. Before it, an operator removed a domain with the owner, or by hand.

## Amendment 2026-10-28, issue #100: operator Check again and Remove

`/ops/domains` and the domain block on `/ops/prospects/<slug>` now show, per tenant, the status,
`ssl_status`, `verified_at`, last checked time and the DNS records Vercel returned. A write-capable
named operator also gets two controls, both posted to `/ops/domains/act`:

1. **Check again** runs `recheckTenantDomain`, the same Vercel verify, config and cert read the
   owner's button runs. It logs `check` in `tenant_domain_events` with actor `operator:<id>`, so the
   operator and the owner share one hourly bucket of 30 per tenant. It skips the owner's live-site
   gate: a row exists only because the gate was once open, a check changes no mapping that
   `resolve_custom_domain` does not already decide, and the operator needs to see a paused tenant's
   domain state. Serving is unchanged.
2. **Remove** runs `removeTenantDomain` with `operator_remove`: Vercel detaches the apex and www
   first, and the row is deleted only after it lets go, exactly as for the owner. The operator must
   type the stored domain on `/ops/domains/confirm`; anything else bounces back there with nothing
   changed. The owner is not emailed.

Both run behind `requireWriteOperator` first, then the same-origin check and the session CSRF token
(ADR-0022 decision 4). A read-only session gets the 404 and Vercel is never called. Each write that
reaches Vercel, success or provider error, writes one `tenant_domain_events` row and one `ops_audit`
row (`domain.check` or `domain.remove`, target the slug, detail the domain and the result). A refusal
before Vercel (rate limit, no row, files backend) writes neither. No migration: 0027 already allows
`operator_remove`. The INV-28 clause 5 allowlist entry is in docs/03, pending that office's review.
