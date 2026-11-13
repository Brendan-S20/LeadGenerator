/**
 * The Content-Security-Policy every tenant site document is served with.
 * Security review 2026-09-28, finding M1; INV-30.
 *
 * A generated site runs no JavaScript. Its one `<script>` is
 * `type="application/ld+json"`, which is data and never executes, so
 * `script-src 'none'` breaks nothing and turns any future markup injection
 * (the JSON-LD breakout M1 proved, or anything like it) into inert text. The
 * rest follows from what the renderer emits and INV-30's "no load from another
 * host": styles are one inline `<style>` block, fonts are `/_fonts/...` and
 * images are `/_media/...` on the page's own origin, there is no live form
 * (see `LIVE_LEAD_FORM_CSP` for the one exception), no frame, no plugin and no
 * fetch. Everything not named is refused by
 * `default-src 'none'`.
 *
 * `'self'` is the document's own URL origin. On the operator's sandboxed view
 * (`/ops/prospects/<slug>/site`, which prepends `sandbox` to this) that is
 * still the control host, so its fonts and its re-rooted media still load;
 * the B6 network run proves both routes.
 *
 * Navigation is not governed here: links, `tel:`, `sms:`, `mailto:`, the
 * canonical link and the pending page's meta refresh all keep working.
 */
function tenantSiteCsp(formAction: "'none'" | "'self'" | "'self' https://checkout.stripe.com"): string {
  return [
    "default-src 'none'",
    "script-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    `form-action ${formAction}`,
    "frame-ancestors 'none'",
    "img-src 'self'",
    "font-src 'self'",
    "style-src 'unsafe-inline'",
  ].join("; ");
}

export const TENANT_SITE_CSP = tenantSiteCsp("'none'");

/**
 * The one exception, ADR-0028 decision 2 and LF6: a page whose quote form the
 * serve switch has just turned live (`src/app/_lib/leads/live-form.ts`) may
 * post to its own origin, and nowhere else. Every other tenant response,
 * previews, samples, the pending and 404 pages and the lead result pages
 * included, keeps `form-action 'none'`.
 */
export const LIVE_LEAD_FORM_CSP = tenantSiteCsp("'self'");

/**
 * The operator's view of a stored site on the control host: `sandbox` (an
 * opaque origin, so the tenant document cannot act as the ops console's
 * origin) and then the same policy as the tenant host.
 */
export const OPS_SITE_CSP = `sandbox; ${TENANT_SITE_CSP}`;

/**
 * Issue #176: a shop page that carries a cart form (a buyable product page,
 * a cart with lines in it) posts to `/_cart` on its own origin, and nowhere
 * else. The same policy as `LIVE_LEAD_FORM_CSP`, named apart so the two
 * exceptions are reviewed apart. `script-src 'none'` stays: the cart works
 * with plain form posts and no JavaScript. Every other shop page, and every
 * page of a tenant with the shop off, keeps `form-action 'none'`. The checkout
 * redirect to Stripe is #177; nothing here may post off the tenant's origin.
 */
export const SHOP_FORM_CSP = tenantSiteCsp("'self'");

/**
 * Issue #177: the cart page while checkout is open. Its checkout form posts
 * to `/_checkout` on the tenant's own origin, which answers with a 303 to
 * Stripe's hosted page; browsers check `form-action` on that redirect too, so
 * `https://checkout.stripe.com` is named beside `'self'`. This is the only
 * tenant answer that may send a form anywhere off the tenant's origin, and
 * only to that one origin. `script-src 'none'` stays: the redirect is the
 * server's, not a script's. Every other shop page keeps `SHOP_FORM_CSP` or
 * `TENANT_SITE_CSP`.
 */
export const SHOP_CHECKOUT_CSP = tenantSiteCsp("'self' https://checkout.stripe.com");
