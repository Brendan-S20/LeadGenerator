import { isBillingError } from "@/lib/providers/billing/errors";
import { CART_PAGE_PATH, cartView, decodeCart } from "./cart";
import { cookieValue, notFound, sameOrigin, seeOther } from "./cart-post";
import { exceedsStorableTotal, parseCheckoutForm, planCheckout } from "./checkout";
import { checkoutReadiness } from "./settings";
import { storefrontDeps, type StorefrontDeps } from "./storefront-serve";
import { visibleProducts } from "./storefront";

/**
 * Issue #177: `POST /_checkout` on a tenant host. The cart page's one
 * checkout form, posted with no JavaScript, answered with a 303 to Stripe's
 * hosted Checkout page on the business's own connected account, or back to
 * the cart with a notice.
 *
 *   - The tenant is the middleware's `x-northlight-slug` and nothing else.
 *   - Same origin only, as `/_cart`: another site cannot send a visitor to
 *     pay. The cart cookie is `SameSite=Lax` besides.
 *   - The shop must serve, and checkout must be open for this tenant
 *     (`checkoutReadiness`: the flag, the stores, charges enabled on the
 *     connected account, a recorded tax choice, a delivery option). Otherwise
 *     the plain 404 or the cart's `checkout_closed` notice.
 *   - The cart is read with this tenant's key and priced against the live
 *     catalog; only buyable lines go to Stripe. No price travels in the form
 *     or the cookie, so none can be changed there.
 *   - A total that could be more than an order row holds is answered with
 *     `checkout_closed`, before any session is made. It is logged with the
 *     shop and the reason, so it can be told from a checkout that is closed.
 *   - Nothing is written here. The order exists only once Stripe's signed
 *     webhook says the session was paid.
 */

const MAX_BODY_BYTES = 4 * 1024;

/** The 303 to Stripe's hosted page. Its URL carries a session secret: sent once, never logged or stored. */
function toStripe(url: string): Response {
  return new Response(null, { status: 303, headers: { location: url, "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" } });
}

export async function handleCheckoutPost(req: Request, deps: StorefrontDeps = storefrontDeps()): Promise<Response> {
  const slug = req.headers.get("x-northlight-slug");
  const host = req.headers.get("x-northlight-host") ?? req.headers.get("host") ?? "";
  if (!slug || !host || !sameOrigin(req, host)) return notFound();
  if (!deps.enabled || !deps.store || !deps.checkout) return notFound();

  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return notFound();

  let catalog;
  let business: string | null;
  try {
    catalog = await deps.store.catalog(slug);
    business = await deps.business(slug);
  } catch {
    return seeOther(CART_PAGE_PATH, "unavailable");
  }
  if (visibleProducts(catalog).length === 0 || business === null) return notFound();
  if (!deps.secret) return seeOther(CART_PAGE_PATH, "unavailable");

  let readiness;
  try {
    readiness = await checkoutReadiness(slug, { settings: deps.checkout.settings, connect: deps.checkout.connect, enabled: deps.enabled });
  } catch {
    return seeOther(CART_PAGE_PATH, "unavailable");
  }
  if (!readiness.open) return seeOther(CART_PAGE_PATH, "checkout_closed");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return seeOther(CART_PAGE_PATH, "invalid");
  }
  const choice = parseCheckoutForm(form, readiness.offer);
  if (choice === null) return seeOther(CART_PAGE_PATH, "choose_delivery");

  const cart = decodeCart(slug, cookieValue(req), deps.secret);
  const view = cartView(cart, catalog);
  const origin = deps.checkout.originFor(req, host);
  const plan = planCheckout({ tenantSlug: slug, origin, view, offer: readiness.offer, choice, idempotencyKey: `cr-checkout:${slug}:${deps.checkout.newKey()}` });
  if (plan === null) return seeOther(CART_PAGE_PATH, "nothing_buyable");
  // A sale the order row could not hold is never started.
  if (exceedsStorableTotal(plan.args)) {
    console.warn(`[shop] checkout refused (shop ${slug}, reason total_over_limit)`);
    return seeOther(CART_PAGE_PATH, "checkout_closed");
  }

  try {
    const session = await deps.checkout.provider.createSession(plan.args);
    return toStripe(session.url);
  } catch (error) {
    if (isBillingError(error) && error.kind === "live_disabled") return seeOther(CART_PAGE_PATH, "checkout_closed");
    return seeOther(CART_PAGE_PATH, "checkout_failed");
  }
}
