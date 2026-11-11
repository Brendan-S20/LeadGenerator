# ADR-0054: Storefront and a no-JavaScript cart on tenant sites (Shop 3 of 8)

Status: proposed, on the PR for issue #176. No migration.

## Context

Issue #176 (parent #173) asks for shop, category, product and cart pages on a tenant site, a pack for
apparel and custom print shops, and a cart that works with JavaScript off, behind SHOP_ENABLED.
A tenant site is served with `script-src 'none'` (`src/app/site/csp.ts`, INV-30), and that stays.
Checkout, Stripe Tax, shipping and orders are #177; custom order intake is #178.

## Decision

1. **Shop pages are built per request, never stored.** `/shop`, `/shop/c/<slug>`, `/shop/p/<id>`
   and `/cart` are drawn from the live catalog (ADR-0053) inside the home page's own chrome, the way
   the legal pages are. A hidden or sold-out flag takes effect on the next view, and the generation
   pipeline, its QA gate and the stored versions are untouched.
2. **The cart is one signed cookie.** `cr_cart` holds product id, variant id, quantity and the
   personalization text, never a price. HMAC-SHA256 with `SHOP_CART_SECRET` over the tenant slug and
   the body; host-only, HttpOnly, SameSite=Lax. A cookie from another tenant fails the MAC and reads
   as empty. Twelve lines, twenty per line, under 4 KB. No secret: the cart refuses and reads empty.
3. **Every change is a form post to `/_cart` on the tenant host.** add, update (size, color,
   quantity, 0 removes) and remove, answered with a 303 to a page. Same origin only (Origin and
   Sec-Fetch-Site). The middleware refuses `/_cart` on the control host; on a tenant host it passes
   the same share-token gate as the pages.
4. **CSP.** `script-src 'none'` on every shop answer. A page that carries a cart form (a buyable
   product, a cart with lines) is served with `form-action 'self'` (`SHOP_FORM_CSP`), the same
   policy as the live quote form; every other answer keeps `form-action 'none'`. Stripe's checkout
   origin is not added here; that belongs with the checkout redirect in #177.
5. **Buyable** means not hidden, not marked sold out, and the chosen combination is not sold out and
   not at a tracked stock of zero. Hidden is absent everywhere, its URL included. Sold out shows, with
   no form. The cart re-checks every line on every view; nothing sold out, short or gone is counted.
6. **SEO.** Product pages carry `Product` JSON-LD with one `Offer` per combination (price in USD,
   availability from stock), through `jsonForScript`. A published tenant with the shop on serves
   `/sitemap.xml` listing its pages and the shop's, only while the site is indexable (the same answer
   its pages get; today `PUBLIC_SITES_INDEXABLE`, which is off). A noindex site lists nothing and
   keeps the 404 (#41). When #185 lands, its per-site `siteIndexable` and single per-tenant sitemap
   take over that answer; `shopSitemap` takes it as an argument and never decides it. The Shop link is added to the main menu on every
   page while the shop serves (docs/08: a page reached only from a sitemap reads as a doorway). The
   cart page is never indexable.
7. **The apparel_print pack** leads its home page with the `catalog` band, which the serve step fills
   with the shop's products per request. Primary action "Shop Now". No quote form (`leadForm: null`)
   until #178, so no `site_leads` row and no change to 0025's pack CHECK.

## Consequences

- The shop serves only when SHOP_ENABLED is true, a catalog store is wired (postgres waits on 0056),
  and the tenant has a visible product. Otherwise every shop path is the ordinary 404.
- The shop serves for a tenant of any pack (the store is an add-on on any plan). Billing for the
  add-on is #181; until then nothing checks that the tenant pays for it.
- Prices are shown in US dollars. A tenant outside the US needs a currency field first.
- Reversing decision 2's slug key, or adding a Domain attribute to the cookie, would let one tenant's
  cart travel to another's host: do not.
