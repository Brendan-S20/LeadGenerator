import { controlDomainOf, type OriginEnv } from "@/app/_lib/origin";

/**
 * The take-down notice on an outreach site (issue #98, item 5). Every page of
 * a site we published before the business bought it carries this at the
 * bottom, added as the page is served and never stored, so it comes off the
 * moment the owner buys (the site route stops adding it) and never reaches
 * the bytes the owner reviews.
 *
 * DRAFT WORDS, PENDING LEGAL (issue #98 `approval: legal`). Brendan Ready
 * (Leadership, Oct 29 2026 ~12:02 AM ET) waived that gate for the Red's
 * Roofing sample only: draft notice may ship live until legal clears;
 * PUBLIC_SITES_INDEXABLE stays false; any other tenant publish needs a
 * new Brendan go. The lines are plain on purpose: who made the site, that
 * the business has not reviewed it, and one link to ask for removal. No
 * claim about the business, so INV-9 is not engaged.
 */

export const OUTREACH_NOTICE_COPY = {
  label: "About this site",
  made: (name: string) => `CustomerReady made this site from public information about ${name}. ${name} has not reviewed it.`,
  ask: "Is this your business? Ask us to take this site down.",
} as const;

export const OUTREACH_NOTICE_CSS =
  ".outreach-note{border-top:1px solid color-mix(in srgb, var(--ink) 20%, transparent);padding:16px 0 24px;font-size:14px;line-height:1.5}" +
  ".outreach-note p{margin:0 0 6px}" +
  ".outreach-note a{color:inherit;text-decoration:underline;text-underline-offset:2px}";

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** The removal request form on the control host for this slug. */
export function takedownHref(slug: string, env: OriginEnv = process.env): string {
  return `https://${controlDomainOf(env)}/takedown/${encodeURIComponent(slug)}`;
}

export function outreachNoticeHtml(name: string, slug: string, env: OriginEnv = process.env): string {
  return (
    `<aside class="outreach-note" aria-label="${OUTREACH_NOTICE_COPY.label}"><div class="wrap">` +
    `<p>${esc(OUTREACH_NOTICE_COPY.made(name))}</p>` +
    `<p><a href="${esc(takedownHref(slug, env))}" rel="nofollow">${OUTREACH_NOTICE_COPY.ask}</a></p>` +
    `</div></aside>`
  );
}

/** The page with the notice's style in the head and the notice just before `</body>`. Unchanged if either tag is missing. */
export function withOutreachNotice(html: string, name: string, slug: string, env: OriginEnv = process.env): string {
  const headEnd = html.indexOf("</head>");
  const bodyEnd = html.lastIndexOf("</body>");
  if (headEnd < 0 || bodyEnd < 0 || bodyEnd < headEnd) return html;
  return (
    html.slice(0, headEnd) +
    `<style>${OUTREACH_NOTICE_CSS}</style>\n` +
    html.slice(headEnd, bodyEnd) +
    `${outreachNoticeHtml(name, slug, env)}\n` +
    html.slice(bodyEnd)
  );
}
