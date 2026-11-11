/**
 * Issue #41: a prospect site's "Claim it" link arrives at /start as
 * `?site=<slug>` (a plain slug, never a token) and prefills the request's
 * note so ops can match the request to the site. Its own module, not the
 * page file: Next allows a page to export only its page fields, and a
 * stray export fails the build.
 */
const SITE_SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export function claimRequestNote(site: string | undefined): string | null {
  return typeof site === "string" && SITE_SLUG.test(site) ? `About the site CustomerReady made at https://${site}.customerready.app` : null;
}
