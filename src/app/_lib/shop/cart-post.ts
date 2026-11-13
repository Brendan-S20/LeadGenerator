import { NextResponse } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { CART_COOKIE, CART_COOKIE_MAX_AGE_SECONDS, CART_PAGE_PATH, applyCartOp, decodeCart, encodeCart, parseCartForm, type CartNotice } from "./cart";
import { storefrontDeps, type StorefrontDeps } from "./storefront-serve";
import { visibleProducts } from "./storefront";

/**
 * Issue #176: one cart change, posted by a plain HTML form with no
 * JavaScript, answered with a 303 to a page on the same host.
 *
 *   - The tenant is the middleware's `x-northlight-slug` and nothing else.
 *   - Same origin only. A post whose Origin names another host, or that the
 *     browser marks `Sec-Fetch-Site: cross-site`, is the plain 404, so another
 *     site cannot fill a visitor's cart. The cookie is also `SameSite=Lax`,
 *     which a browser does not send on a cross-site post.
 *   - The shop must serve for this tenant (SHOP_ENABLED, a catalog store, a
 *     visible product). Otherwise the plain 404, the same as an unknown path.
 *   - The cart is read with this tenant's key, so a cookie minted on another
 *     tenant's host reads as empty here, and the answer replaces it.
 *   - Prices never travel in the form or the cookie; the catalog decides.
 */

const MAX_BODY_BYTES = 8 * 1024;

export function notFound(): Response {
  return new Response(refusalBody(), {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" },
  });
}

export function sameOrigin(req: Request, host: string): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export function secureRequest(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto === "https" || proto === "http") return proto === "https";
  return new URL(req.url).protocol === "https:";
}

/** The 303 to `path`. With `cart`, the cookie is stored (a value) or cleared (null). Host-only: no domain option. */
export function seeOther(path: string, notice: CartNotice, cart?: { readonly value: string | null; readonly secure: boolean }): Response {
  const res = new NextResponse(null, { status: 303, headers: { location: `${path}?cart=${notice}`, "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" } });
  if (cart) {
    res.cookies.set({
      name: CART_COOKIE,
      value: cart.value ?? "",
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: cart.secure,
      maxAge: cart.value === null ? 0 : CART_COOKIE_MAX_AGE_SECONDS,
    });
  }
  return res;
}

export function cookieValue(req: Request): string | null {
  const raw = req.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === CART_COOKIE) return part.slice(at + 1).trim();
  }
  return null;
}

export async function handleCartPost(req: Request, deps: StorefrontDeps = storefrontDeps()): Promise<Response> {
  const slug = req.headers.get("x-northlight-slug");
  const host = req.headers.get("x-northlight-host") ?? req.headers.get("host") ?? "";
  if (!slug || !host || !sameOrigin(req, host)) return notFound();
  if (!deps.enabled || !deps.store) return notFound();

  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return notFound();

  let catalog;
  try {
    catalog = await deps.store.catalog(slug);
  } catch {
    return seeOther(CART_PAGE_PATH, "unavailable");
  }
  if (visibleProducts(catalog).length === 0) return notFound();
  if (!deps.secret) return seeOther(CART_PAGE_PATH, "unavailable");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return seeOther(CART_PAGE_PATH, "invalid");
  }
  const op = parseCartForm(form);
  if (op === null) return seeOther(CART_PAGE_PATH, "invalid");

  const cart = decodeCart(slug, cookieValue(req), deps.secret);
  const outcome = applyCartOp(cart, op, catalog);
  if (outcome.cart === cart) return seeOther(outcome.back, outcome.notice);
  const value = outcome.cart.lines.length === 0 ? null : encodeCart(slug, outcome.cart, deps.secret);
  return seeOther(outcome.back, outcome.notice, { value, secure: secureRequest(req) });
}
