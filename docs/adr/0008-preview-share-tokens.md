# ADR-0008: Preview access is a derived share token, and refusal is a 404

- Status: accepted
- Date: 2026-09-20

## Context
Acquisition is preview-first, so a finished site exists on `{slug}.northlight.site` for a business
that has not bought anything and has not asked us for it (ADR-0002). That preview has to be
shareable by link, invisible to search, and closed to anyone without the link. Phase 1 has no
database on purpose, so there is no table to hold a token, and the gate has to live in the
middleware because that is the only place every tenant request passes through.

## Decision
A preview token is derived, not stored: `1.<expiry in base36 seconds>.<first 16 bytes of
HMAC-SHA256 over "northlight-preview.v1:<slug>:<expiry>", base64url>`, keyed by
`PREVIEW_SHARE_SECRET` from the environment. Verification is constant time and fails closed, so a
deployment with no secret serves no previews.

Four decisions inside that, each of which a future agent could reverse without noticing:

1. **Refusal is 404, not 403.** A 403 confirms that a preview exists for that slug, which turns the
   wildcard into an oracle for walking business names and learning who we have built for and
   pitched. Those are unsold prospects. The body still explains the situation in plain words,
   because the usual reader is a customer with an expired link.
2. **The slug is inside the signed message.** A token for one tenant never admits another, whatever
   path it arrives by. This is the same failure class as a stale host mapping and it has tests.
3. **A valid token in the query redirects, and the cookie carries later navigations.** The redirect
   strips the token from the address bar and from the Referer header of every outbound link. The
   cookie is HttpOnly, host scoped, and re-verified against the requested host's slug on every
   single request, so nothing relies on the browser's scoping. A query token decides on its own: an
   existing cookie never rescues a bad link, or a customer with a dead link would see the site work
   on their machine and fail on their builder's.
4. **`Cache-Control: no-store, private` is part of the gate, not decoration.** A shared cache
   holding an admitted preview and replaying it to a visitor with no token defeats the token
   without anyone editing the check.

Every response on a preview host carries `X-Robots-Tag: noindex, nofollow`, admitted or refused,
and the rendered document repeats it in a meta tag. INV-10.

## Consequences
- No database is required for preview sharing, and the same code runs in the edge middleware and in
  a unit test with no mocking.
- Individual links cannot be revoked. Rotating `PREVIEW_SHARE_SECRET` revokes all of them at once.
  That is acceptable while previews are unsold prospects and it stops being acceptable the moment a
  paying customer shares a link with staff.
- Tokens expire, thirty days by default, because an outbound preview link should not still open a
  year later.
- Cost: one extra round trip on the first visit, and `zod` in the edge bundle.
- One way? No. When the tenants table lands, the token becomes a row with a revocation column and
  the HMAC becomes the fallback. Whatever replaces it keeps the four decisions above: slug bound,
  expiring, 404 on refusal, uncacheable.
