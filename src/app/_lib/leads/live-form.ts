import { LIVE_LEAD_FORM_CSP, TENANT_SITE_CSP } from "@/app/site/csp";
import { LEAD_FORM_INERT_OPEN, LEAD_TOKEN_SHAPE, liveLeadFormOpen } from "./contract";
import { leadFormState, type LeadEligibilityDeps } from "./eligibility";
import { issueLeadToken } from "./token";
import { withoutNoticeLink } from "@/lib/render/lead-form";

/**
 * The serve switch (ADR-0028 decision 2, LF6). The stored page always
 * carries the form inert; on a live response only, every occurrence of the
 * sentinel opening becomes the live one, carrying this response's time-trap
 * token, and only then does the response get `form-action 'self'`. Every
 * other tenant response keeps `form-action 'none'`.
 */

export function liveLeadPage(html: string, token: string): { html: string; live: boolean } {
  if (!LEAD_TOKEN_SHAPE.test(token) || !html.includes(LEAD_FORM_INERT_OPEN)) return { html, live: false };
  return { html: html.split(LEAD_FORM_INERT_OPEN).join(liveLeadFormOpen(token)), live: true };
}

export interface ServedLeadPage {
  readonly html: string;
  readonly csp: string;
  readonly cacheControl: string;
}

/**
 * The page and its policy for one response. Inert (the stored bytes,
 * `form-action 'none'`, `no-store`) unless the tenant's form is live and the
 * page has a form; then live, `form-action 'self'`, and `private, no-cache`
 * (decision 3: form pages are never cached past the token's life).
 */
export async function serveWithLeadForm(html: string, slug: string, deps: LeadEligibilityDeps, now: Date = new Date()): Promise<ServedLeadPage> {
  if (!html.includes(LEAD_FORM_INERT_OPEN)) return { html, csp: TENANT_SITE_CSP, cacheControl: "no-store, private" };
  // Issue #268: an inert form links to no notice, because the notice 404s until the form is live.
  const inert = { html: withoutNoticeLink(html), csp: TENANT_SITE_CSP, cacheControl: "no-store, private" };
  const state = await leadFormState(slug, deps);
  if (!state.live) return inert;
  const out = liveLeadPage(html, issueLeadToken(slug, state.secret, now));
  if (!out.live) return inert;
  return { html: out.html, csp: LIVE_LEAD_FORM_CSP, cacheControl: "private, no-cache" };
}
