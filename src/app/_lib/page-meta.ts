import { MARKETING_ORIGIN } from "./crawl";

/**
 * Titles, descriptions and canonical URLs for the control host's public
 * pages (issue #60). Every canonical is absolute on the product domain, so a
 * preview deployment or a second host never claims to be the original.
 */

/** The home page's title, also the default for any control page without its own. */
export const HOME_TITLE = "CustomerReady | Websites for local trade businesses";

export const ACCOUNT_TITLE = "Your account | CustomerReady";

export const PRIVACY_DESCRIPTION =
  "What CustomerReady collects when you use our site, why we keep it, how long we keep it, and what you can ask us to do.";

export const TERMS_DESCRIPTION =
  "The terms for a CustomerReady plan: what you get, price and billing, what is yours, and canceling.";

export const SAMPLES_DESCRIPTION =
  "Sample sites for made-up trade businesses. Each passed the same checks a site must pass before its owner sees it.";

/** The absolute canonical URL of a control host path, for example `canonicalUrl("/terms")`. */
export function canonicalUrl(path: string): string {
  if (!path.startsWith("/")) throw new Error(`canonicalUrl needs a path starting with "/", got ${path}`);
  return `${MARKETING_ORIGIN}${path}`;
}
