import {
  PRIVACY_PAGE_APPROVED,
  SAMPLES_GALLERY_APPROVED,
  TERMS_PAGE_APPROVED,
} from "../control/_components/launch-flags";
import { START_FORM_LIVE } from "./intake/flag";
import { DEFAULT_CONTROL_DOMAIN } from "./origin";

/**
 * What the control host's `robots.txt` and `sitemap.xml` say (issue #26),
 * kept out of `src/app/robots.ts` and `src/app/sitemap.ts` so those files
 * export only what Next reads from a metadata route.
 */

/** The product's one public origin (docs/12: the bare domain is the control host). */
export const MARKETING_ORIGIN = `https://${DEFAULT_CONTROL_DOMAIN}`;

/**
 * Signed-in, operator, payment and API paths, and the confirm flow's receipt
 * (issue #296). None is a marketing page. `/confirm` and `/confirm/details`
 * redirect to `/start` when deployed (issue #515, `next.config.ts`), and are
 * not disallowed so a crawler can read that redirect.
 *
 * The sample gallery and the sample pages are NOT here (docs/03 SG5, issue
 * #43): a crawler has to be able to fetch a sample page to read its noindex.
 * A disallow would hide the noindex and leave the bare URL indexable.
 */
export const DISALLOWED_PATHS: readonly string[] = ["/account", "/ops", "/checkout", "/claim", "/api", "/confirm/receipt"];

/**
 * The directory (issue #125) is never here: its pages are canonical on its own
 * domain, so `/pros` on this host is a redirect while it is live.
 */
export type SitemapFlags = { samples: boolean; privacy: boolean; terms: boolean; start?: boolean };

const LIVE_FLAGS: SitemapFlags = {
  samples: SAMPLES_GALLERY_APPROVED,
  privacy: PRIVACY_PAGE_APPROVED,
  terms: TERMS_PAGE_APPROVED,
  start: START_FORM_LIVE,
};

/** The three trade pages. Unconditional: they answer 200 and are indexable, with no launch flag. */
const TRADE_PATHS = ["/websites-for-plumbers", "/websites-for-roofers", "/websites-for-hvac"] as const;

/**
 * The sitemap's paths, in order. Only marketing pages that answer 200 under
 * the given flags: no tenant, preview, account or operator URL, and no single
 * sample page (SG5). The gallery joins only while its flag is on, and privacy
 * and terms only while theirs are, so the file never names a 404.
 */
export function sitemapPaths(flags: SitemapFlags = LIVE_FLAGS): string[] {
  return [
    "/",
    ...(flags.start === true ? ["/start"] : []),
    ...(flags.privacy ? ["/privacy"] : []),
    ...(flags.terms ? ["/terms"] : []),
    ...(flags.samples ? ["/samples"] : []),
    ...TRADE_PATHS,
  ];
}
