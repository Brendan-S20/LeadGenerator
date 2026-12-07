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
