import { LEAD_COPY } from "@/app/_lib/leads/copy";

/**
 * The three small HTML states generate-on-request serves that are not a
 * generated site: pending, failed, and a path that is not part of one. Styled
 * to match `refusalBody()` in `../preview-gate.ts` so a visitor sees one
 * family of "this is not the site yet" pages rather than three unrelated
 * ones. North voice throughout: plain, no spinner theater, no internals.
 */

const STYLE = `body{font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
margin:0;padding:64px 24px;max-width:34rem;color:#14201b}h1{font-size:26px;margin:0 0 12px;letter-spacing:-.02em}
p{margin:0 0 12px;color:#576460}a{display:inline-block;padding:10px 0;color:inherit}@media(prefers-color-scheme:dark){body{background:#14201b;color:#f2f4f3}p{color:#a9b5b0}}`;

function shell(title: string, body: string, extraHead = ""): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title}</title>
${extraHead}<style>${STYLE}</style>
</head><body>
${body}
</body></html>`;
}

/**
 * Served while the first request for a slug is generating it. Meta refresh,
 * not JavaScript: this document works if the visitor's browser runs no
 * script at all, the same discipline the generated site itself holds to.
 * Generation from fixture replay finishes in milliseconds, so this page is
 * mostly theoretical today; it exists for the live channel's minutes.
 */
export function pendingPageHtml(refreshSeconds = 3): string {
  return shell(
    "Building your preview",
    `<h1>Your preview is being built</h1>
<p>This page will refresh on its own and show the site as soon as it is ready.</p>`,
    `<meta http-equiv="refresh" content="${refreshSeconds}">\n`,
  );
}

/**
 * Served when a slug has a recorded failure. Neutral on purpose: the visitor
 * gets no error internals, and a failure is not retried automatically from
 * this page or from a later request while `failure.json` still exists. The
 * operator reads the real error from the stored file.
 */
export function retryLaterPageHtml(): string {
  return shell(
    "Preview not ready",
    `<h1>This preview is not ready</h1>
<p>Try the link again shortly. If it still does not load, ask whoever sent it for a new one.</p>`,
  );
}

/** The header's call link, as `renderSite` writes it. */
const HEADER_CALL = /<a class="hcall" href="(tel:\+1\d{10})">([^<]+)<\/a>/;

/**
 * Served when a slug's site exists but the requested path is not one of its
 * pages. Issue #811: with a home page to go to (`home`, the site's own "/"),
 * the page links there in the approved words; without one it has no link.
 * Issue #903: it also carries the call link for the number in that home page's
 * header, so it can only ever be this site's number. No header number, no link.
 */
export function pageNotFoundHtml(home?: string): string {
  // `shown` is the renderer's own escaped text, copied as it stands.
  const [, href, shown] = (home === undefined ? null : HEADER_CALL.exec(home)) ?? [];
  const call = href === undefined ? "" : `\n<p><a href="${href}">Call ${shown}</a></p>`;
  const back = home === undefined ? "" : `\n<p><a href="/">${LEAD_COPY.BACK_LINK}</a></p>`;
  return shell(
    "Page not found",
    `<h1>Page not found</h1>
<p>That page is not part of this site.</p>${call}${back}`,
  );
}
