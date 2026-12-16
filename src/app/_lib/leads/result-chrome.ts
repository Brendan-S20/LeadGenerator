import { readPublishable } from "@/app/_lib/publish/pages";
import { SHARE_TAGS, withoutShareImage } from "@/lib/render/html";
import { TENANT_LEGAL_CSS } from "@/app/_lib/legal/tenant";

/**
 * The quote form's own pages (sent, not sent, the privacy notice) inside the
 * business's site: the published home page's header, footer, theme and fonts,
 * with its `<main>` replaced by the page. Before this they were bare browser
 * HTML, black on white under a dark themed site.
 *
 * The page itself is unchanged: its title and its `<main>` (marker attributes
 * included) are lifted from the plain document `copy.ts` builds and set into
 * the chrome, so the words, the markers and the links are the same bytes in
 * both. The result stays noindex: any robots meta the home carries is
 * replaced, and the canonical link, structured data and claim block go, as
 * the legal pages drop them (`tenantLegalHtml`). The home's share tags go too
 * (issue #815), so a shared link never describes the home page.
 *
 * Fail open to the plain page, never to an error: the sent page answers a
 * request that is already stored, so a home that cannot be read or does not
 * have the renderer's shape gives the plain document, not a 5xx that would
 * tell the visitor their request failed.
 */

const MAIN_OPEN = '<main id="main">';
const ROBOTS = '<meta name="robots" content="noindex, nofollow">';

/** The form pages' own spacing on top of the legal document's type. */
export const LEAD_RESULT_CSS = ".legal-doc.nl-result h1{margin-bottom:16px}.legal-doc.nl-result{min-height:40vh}";

export function inSiteChrome(plain: string, home: string | null): string {
  if (home === null) return plain;
  const title = /<title>[\s\S]*?<\/title>/.exec(plain)?.[0];
  const main = /<main((?: [^>]*)?)>([\s\S]*)<\/main>/.exec(plain);
  const open = home.indexOf(MAIN_OPEN);
  const close = home.indexOf("</main>", open);
  if (!title || !main || open === -1 || close === -1 || !home.includes("</head>") || !/<title>[\s\S]*?<\/title>/.test(home)) {
    return plain;
  }
  const body = `${MAIN_OPEN}\n<article class="legal-doc nl-result"${main[1]}><div class="wrap">${main[2]}</div></article>\n</main>`;
  let out = `${home.slice(0, open)}${body}${home.slice(close + "</main>".length)}`;
  out = out.replace(/<title>[\s\S]*?<\/title>/, () => title);
  out = out.replace(/\n?<meta name="robots" content="[^"]*">/g, "");
  out = out.replace(/\n?<meta name="description" content="[^"]*">/, "");
  out = out.replace(/\n?<link rel="canonical" href="[^"]*">/, "");
  out = out.replace(SHARE_TAGS, "");
  out = out.replace(/\n?<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
  out = out.replace(/\n?<aside class="ownerblock"[\s\S]*?<\/aside>/, "");
  out = out.replace(' aria-current="page"', "");
  out = out.replace("</head>", `${ROBOTS}\n<style>${TENANT_LEGAL_CSS}${LEAD_RESULT_CSS}</style>\n</head>`);
  return out;
}

/** The published home page, or null when there is none or it cannot be read. */
export async function publishedHome(slug: string): Promise<string | null> {
  try {
    const read = await readPublishable(slug);
    const home = read.ok ? read.site.pages["/"] : undefined;
    // Issue #485: a form's own pages are never shared, so they name no card.
    return home === undefined ? null : withoutShareImage(home);
  } catch {
    return null;
  }
}
