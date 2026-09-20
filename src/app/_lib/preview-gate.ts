import type { PreviewEnv } from "./preview-token";
import {
  PREVIEW_COOKIE,
  PREVIEW_QUERY_PARAM,
  cookieMaxAgeFor,
  verifyPreviewToken,
} from "./preview-token";

/**
 * The decision half of the preview gate, with no framework types in it, so the
 * rules can be tested directly instead of through a mocked request.
 *
 * Order of evaluation, and why:
 *
 *   1. A token in the query string decides on its own. If someone clicked a
 *      link, the link is the claim being checked. A previously issued cookie
 *      does not rescue a bad link, because then a customer with a dead link
 *      would see the site working on their own machine and broken on their
 *      builder's.
 *   2. Otherwise the cookie decides, and it is verified against the slug of the
 *      host being requested on every single request. The cookie is host scoped
 *      already, but nothing here relies on that. A token for another tenant
 *      fails the signature check no matter how it arrived.
 *   3. Otherwise refuse.
 *
 * A valid query token produces a redirect rather than a page. That strips the
 * token from the address bar and from the Referer header on every outbound
 * link, and it leaves the visitor on a clean URL to bookmark or forward. It
 * costs one extra round trip on the first visit only.
 */

export type PreviewGateInput = {
  slug: string;
  pathname: string;
  query: URLSearchParams;
  cookieToken: string | null;
  now?: Date;
  env?: PreviewEnv;
};

export type PreviewGateDecision =
  | { kind: "admit"; via: "cookie" }
  | { kind: "redirect"; location: string; cookieValue: string; cookieMaxAge: number }
  | { kind: "refuse"; clearCookie: boolean };

export async function decidePreviewAccess(input: PreviewGateInput): Promise<PreviewGateDecision> {
  const now = input.now ?? new Date();
  const presented = input.query.get(PREVIEW_QUERY_PARAM);

  if (presented !== null) {
    const verdict = await verifyPreviewToken(input.slug, presented, { now, env: input.env });
    if (!verdict.ok) return { kind: "refuse", clearCookie: true };
    return {
      kind: "redirect",
      location: locationWithoutToken(input.pathname, input.query),
      cookieValue: presented,
      cookieMaxAge: cookieMaxAgeFor(verdict.expiresAt, now),
    };
  }

  const fromCookie = input.cookieToken;
  if (fromCookie) {
    const verdict = await verifyPreviewToken(input.slug, fromCookie, { now, env: input.env });
    if (verdict.ok) return { kind: "admit", via: "cookie" };
    return { kind: "refuse", clearCookie: true };
  }

  return { kind: "refuse", clearCookie: false };
}

/** Rebuilds the path with the token removed and every other parameter kept. */
export function locationWithoutToken(pathname: string, query: URLSearchParams): string {
  const rest = new URLSearchParams(query);
  rest.delete(PREVIEW_QUERY_PARAM);
  const tail = rest.toString();
  return tail ? `${pathname}?${tail}` : pathname;
}

/**
 * The body served on refusal.
 *
 * The status is 404, not 403. A 403 confirms that a preview exists for that
 * slug, which turns the wildcard into an oracle: anyone could walk a list of
 * local business names and learn which ones we have built a site for and
 * pitched. Those are unsold prospects, and that list is not ours to publish.
 * A 404 tells an attacker nothing the DNS wildcard did not already tell them.
 *
 * The visible text still explains the situation, because the common reader of
 * this page is a customer with an expired link, not an attacker.
 */
export function refusalBody(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Preview not available</title>
<style>body{font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
margin:0;padding:64px 24px;max-width:34rem;color:#14201b}h1{font-size:26px;margin:0 0 12px;letter-spacing:-.02em}
p{margin:0 0 12px;color:#576460}@media(prefers-color-scheme:dark){body{background:#14201b;color:#f2f4f3}p{color:#a9b5b0}}</style>
</head><body>
<h1>This preview is not available</h1>
<p>Preview links are private and they expire. If you were sent one, open the most recent link, or ask for a new one.</p>
</body></html>`;
}

export const PREVIEW_COOKIE_NAME = PREVIEW_COOKIE;
