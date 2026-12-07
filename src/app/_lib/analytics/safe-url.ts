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
 * The leading `1` may be missing (issue #511): then the dot must not follow a
 * letter, digit or dot, so a host name such as `www.example-site.app` is not
 * mistaken for a token.
 */
// No lookbehind: it is a syntax error on Safari and iOS before 16.4, and this
// module loads with the root layout (Sentry, #512).
const CLAIM_TOKEN_SHAPE = /(?:1|(?:^|[^0-9a-z.]))\.[0-9a-z]+\.[a-z0-9_-]{16,}/i;

/** Whether `text`, as given or with its whitespace removed, has the token shape. */
function hasTokenShape(text: string): boolean {
  // Issue #511: a space (`%20`, `+`) inside the MAC splits it below 16 characters.
  return CLAIM_TOKEN_SHAPE.test(text) || CLAIM_TOKEN_SHAPE.test(text.replace(/\s+/g, ""));
}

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
    if (hasTokenShape(current)) return true;
    // Each run of valid escapes is decoded on its own, so one bad escape
    // elsewhere (`%zz`) does not stop the rest from being read.
    const next = current.replace(/\+/g, " ").replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
    if (next === current) return false;
    current = next;
  }
  return hasTokenShape(current);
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

/**
 * Issue #510. Whether the referrer the analytics script attaches as `r` is
 * safe to send. The script reads `document.referrer` itself and adds it after
 * `beforeSend` has run, so it cannot be cleaned there; a send that would
 * carry an unsafe one is dropped instead. Mirrors the script (v0.1.3): `r` is
 * left out when the referrer is empty or contains the page's own host, so
 * those are safe (an internal link from a claim page carries `?k=`, but is
 * never sent). Any other referrer is safe only when it can be read, has no
 * query and no fragment (where a secret would sit), and holds no claim token.
 */
export function referrerIsSafe(referrer: string, ownHost: string): boolean {
  if (!referrer || (ownHost && referrer.includes(ownHost))) return true;
  let url: URL;
  try {
    url = new URL(referrer);
  } catch {
    return false;
  }
  return !url.search && !url.hash && !referrer.includes("?") && !referrer.includes("#") && !carriesClaimToken(referrer);
}
