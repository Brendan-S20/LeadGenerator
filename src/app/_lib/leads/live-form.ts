import { LIVE_LEAD_FORM_CSP, TENANT_SITE_CSP } from "@/app/site/csp";
import { LEAD_FORM_INERT_OPEN, LEAD_TOKEN_SHAPE, liveLeadFormOpen } from "./contract";
import { leadFormState, type LeadEligibilityDeps } from "./eligibility";
import { defaultTextConsentDeps, textConsentWords, withTextConsentBox, type TextConsentDeps } from "./text-consent";
import { issueLeadToken } from "./token";
import { visitorBusiness } from "@/app/_lib/sites/published-facts";
import { withCallEstimateCta, withoutNoticeLink } from "@/lib/render/lead-form";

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

/** The estimate button the stored page carries (`actionHtml`), found before the eligibility read. */
const ESTIMATE_CTA_MARK = " act-form\" href=\"/contact\"";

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
export async function serveWithLeadForm(html: string, slug: string, deps: LeadEligibilityDeps, now: Date = new Date(), consent: TextConsentDeps = defaultTextConsentDeps()): Promise<ServedLeadPage> {
  const hasForm = html.includes(LEAD_FORM_INERT_OPEN);
  // Issue #282: a page can carry the estimate button without the form (the home page), so the button is checked too.
  if (!hasForm && !html.includes(ESTIMATE_CTA_MARK)) return { html, csp: TENANT_SITE_CSP, cacheControl: "no-store, private" };
  // Issue #268: an inert form links to no notice, because the notice 404s until the form is live.
  // Issue #282: and its estimate button calls, because /contact shows a disabled form until then.
  const inert = { html: withCallEstimateCta(withoutNoticeLink(html)), csp: TENANT_SITE_CSP, cacheControl: "no-store, private" };
  const state = await leadFormState(slug, deps);
  if (!state.live) return inert;
  if (!hasForm) return { html, csp: TENANT_SITE_CSP, cacheControl: "no-store, private" };
  const out = liveLeadPage(html, issueLeadToken(slug, state.secret, now));
  if (!out.live) return inert;
  // Issue #68: the separate text-consent box, off. The business name is read only when it could show.
  const business = consent.formLive && consent.wordingApproved ? await visitorBusiness(slug).catch(() => null) : null;
  const words = business ? await textConsentWords(slug, business.name, consent) : null;
  return { html: words ? withTextConsentBox(out.html, words) : out.html, csp: LIVE_LEAD_FORM_CSP, cacheControl: "private, no-cache" };
}
