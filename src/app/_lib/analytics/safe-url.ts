/**
 * Issue #504. The page address Vercel Web Analytics records, with anything
 * secret taken out before it leaves the browser.
 *
 * The query is dropped except for the campaign tags the dashboard reads
 * (an allowlist, so a token parameter added later is dropped too: the claim
 * link's `?k=` was the one that leaked), and the kept tags are cleaned the
 * way funnel attribution cleans them, so a pasted email or phone number is not
 * recorded either. The fragment is dropped.
 *
 * The path is kept as it is: the Next.js `<Analytics />` component sends the
 * path itself on every page view, so masking it here would not stop it. No
 * page on the product's own host carries a secret in its path (the claim
 * slug is the business's public slug; the token is the `?k=` query).
 *
 * Pure module: no browser globals, so it is tested on its own.
 */

import { cleanTag } from "./funnel";

/** Query parameters kept on a recorded address. Everything else is removed. */
export const ANALYTICS_KEPT_PARAMS: readonly string[] = Object.freeze([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
]);

/**
 * The address to record for `href`. An address that cannot be read is
 * reduced to nothing rather than passed through, since it may carry a token.
 */
export function analyticsSafeUrl(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return "";
  }
  const kept = new URLSearchParams();
  for (const name of ANALYTICS_KEPT_PARAMS) {
    for (const value of url.searchParams.getAll(name)) kept.append(name, cleanTag(value, "(none)"));
  }
  const query = kept.toString();
  return `${url.origin}${url.pathname}${query ? `?${query}` : ""}`;
}

/**
 * The claim/preview share token's shape (`src/app/_lib/preview-token.ts`):
 * `1.<expiry, base36>.<16-byte MAC, base64url = 22 characters>`. Matched
 * case-insensitively because campaign tags are lowercased on the way out.
 * The MAC part needs only 16 characters, not all 22 (issue #507): a link cut
 * short by a character or a few still holds a token that can be rebuilt (the
 * last character carries 2 bits, so 4 guesses), and must be caught too.
 */
const CLAIM_TOKEN_SHAPE = /1\.[0-9a-z]+\.[a-z0-9_-]{16,}/i;

/**
 * Whether `text` still holds something shaped like a claim token, as written
 * or once decoded (up to three times, so `%3Fk%3D` and double-encoded links
 * are read too). A damaged link (`/claim/<slug>&k=<token>`,
 * `/claim/<slug>%3Fk%3D<token>`) keeps the token in the path, where cleaning
 * the query cannot reach it, and a token pasted into a campaign tag survives
 * `cleanTag`.
 */
export function carriesClaimToken(text: string): boolean {
  let current = text;
  for (let i = 0; i < 4; i += 1) {
    if (CLAIM_TOKEN_SHAPE.test(current)) return true;
    let next: string;
    try {
      next = decodeURIComponent(current.replace(/\+/g, " "));
    } catch {
      return false;
    }
    if (next === current) return false;
    current = next;
  }
  return CLAIM_TOKEN_SHAPE.test(current);
}

/**
 * Whether the parts of `href` that `analyticsSafeUrl` keeps (the path and the
 * campaign tags, read raw, before cleaning trims or lowercases them) hold a
 * claim token. An unreadable address counts as holding one. The query values
 * that are dropped anyway (`?k=`) are not looked at, so a normal claim link
 * is still recorded, without its token.
 */
export function keptPartsCarryClaimToken(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return true;
  }
  const kept = [url.pathname];
  for (const name of ANALYTICS_KEPT_PARAMS) kept.push(...url.searchParams.getAll(name));
  return kept.some((part) => carriesClaimToken(part)) || carriesClaimToken(analyticsSafeUrl(href));
}
