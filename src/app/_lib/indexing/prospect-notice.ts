import { controlDomainOf, type OriginEnv } from "@/app/_lib/origin";
import { takedownHref } from "@/app/_lib/publish/outreach-notice";

/**
 * The prospect-site notice (issue #41, part 2). Brendan approved these exact
 * words on 2026-11-10 at 3:10 PM ET (issue #41, comment 6778079097): "Yes,
 * use that prospect-site note". `{Business name}` is filled from the tenant
 * record. A test asserts the string; change it only with a new approval.
 *
 * It sits at the top of every page of an index-approved prospect site while
 * `PROSPECT_SITES_PUBLIC` is on, added as the page is served and never
 * stored. Not dismissible: no script runs on a site document (the tenant
 * CSP), so there is nothing to dismiss it with. Outside the business's
 * branding: its own system font and neutral colors, none of the theme's.
 *
 * "Claim it" is the site request form at /start, which is logged for ops
 * (`trade_intake_requests`, /ops/intake, the intake_received alert) and
 * grants nothing: ops checks the request is the business's and sends the
 * share-token claim link by hand. It is NOT `/claim/<slug>` with a token:
 * the share token is the only gate on the claim page (security review H1),
 * and `requestMagicLink` lets any address claim an unclaimed prospect, so a
 * token on a public, indexed page would let any visitor claim a real
 * business's site (Product blocker 2 on PR #185). A test holds the notice
 * free of `k=`. "ask us to remove it" is the removal request form, whose
 * row is the G1 ledger entry; the moment it is logged the site is noindex
 * (`submitTakedown`), and ops removes it within 1 business day.
 */

export const PROSPECT_NOTICE_LABEL = "About this site";

/** The approved sentence, with the business name in both places. */
export function prospectNoticeText(name: string): string {
  return `CustomerReady made this site for ${name} from public info. ${name} doesn't run it. Own this business? Claim it, or ask us to remove it. We take it down within 1 business day.`;
}

export const PROSPECT_NOTICE_CSS =
  ".cr-prospect-note{font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;" +
  "color:#111;background:#f3f3f1;border-bottom:1px solid #c9c9c4;padding:12px 16px}" +
  ".cr-prospect-note p{margin:0 auto;max-width:72ch}" +
  ".cr-prospect-note a{color:#0b3d91;text-decoration:underline;text-underline-offset:2px;font-weight:600}";

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export interface ProspectNoticeLinks {
  readonly claimHref: string;
  readonly takedownHref: string;
}

/** The request form's path on the control host. The slug rides as a plain query (`?site=`), never a token: it prefills a note so ops can match the request, and admits nobody. */
export const CLAIM_REQUEST_PATH = "/start";
export const CLAIM_REQUEST_SITE_PARAM = "site";

/** The two links for a slug. Neither carries a credential. */
export function prospectNoticeLinks(slug: string, env: OriginEnv = process.env): ProspectNoticeLinks {
  return {
    claimHref: `https://${controlDomainOf(env)}${CLAIM_REQUEST_PATH}?${CLAIM_REQUEST_SITE_PARAM}=${encodeURIComponent(slug)}`,
    takedownHref: takedownHref(slug, env),
  };
}

/** The notice as markup. Stripping its tags gives `prospectNoticeText(name)` exactly. */
export function prospectNoticeHtml(name: string, links: ProspectNoticeLinks): string {
  const n = esc(name);
  return (
    `<aside class="cr-prospect-note" aria-label="${PROSPECT_NOTICE_LABEL}"><p>` +
    `CustomerReady made this site for ${n} from public info. ${n} doesn&#39;t run it. Own this business? ` +
    `<a href="${esc(links.claimHref)}" rel="nofollow">Claim it</a>, or <a href="${esc(links.takedownHref)}" rel="nofollow">ask us to remove it</a>. ` +
    `We take it down within 1 business day.</p></aside>`
  );
}

/** The page with the notice's style in the head and the notice as the body's first child. Unchanged if either tag is missing. */
export function withProspectNotice(html: string, name: string, links: ProspectNoticeLinks): string {
  const headEnd = html.indexOf("</head>");
  const bodyOpen = /<body\b[^>]*>/.exec(html);
  if (headEnd < 0 || bodyOpen === null || bodyOpen.index < headEnd) return html;
  const bodyStart = bodyOpen.index + bodyOpen[0].length;
  return (
    html.slice(0, headEnd) +
    `<style>${PROSPECT_NOTICE_CSS}</style>\n` +
    html.slice(headEnd, bodyStart) +
    `\n${prospectNoticeHtml(name, links)}` +
    html.slice(bodyStart)
  );
}
