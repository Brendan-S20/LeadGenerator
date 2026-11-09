/**
 * Email chrome: the CustomerReady look for the HTML part of every email.
 * Issue #126, look only.
 *
 * This module owns no words. It wraps text that a template already wrote in
 * a branded shell: a header bar in ink (#122019) carrying the reversed
 * lockup, an accent rule (#12684C) under it, the body, and a footer with the
 * support address. The plain-text part is never produced or changed here;
 * every sender keeps sending its existing text as the text/plain
 * alternative, and the HTML is derived from that same text.
 *
 * INV-8: this module is shared by the transactional tree
 * (`providers/email/`) and the outbound tree (`providers/outbound/`), so it
 * imports neither and holds no template name. Its one import is the KK10-C1
 * contact inbox constant from the control host's launch flags. `separation.test.ts` scans both
 * trees; `index.test.ts` here proves this file stays clear of them.
 *
 * Escaping: every character of caller text goes through `escapeHtml` before
 * it reaches markup, including the href of a link found in the text. A
 * caller can never inject a tag, an attribute, or a `javascript:` link: only
 * `http(s)://` runs are linked, and they are escaped like everything else.
 */

import { contactInbox } from "@/app/control/_components/launch-flags";

/** Brand tokens, matching the control host's product palette (`--np-ink`, `--np-accent`, `--np-surface`). */
export const EMAIL_INK = "#122019";
export const EMAIL_ACCENT = "#12684C";
export const EMAIL_SURFACE = "#FBFAF5";
/** Body text and muted text on white: 16.5:1 and 7.6:1, both AA at any size. */
export const EMAIL_TEXT = "#122019";
export const EMAIL_MUTED = "#4A5550";

/**
 * The support address, KK10-C1's one constant (`contactInbox()`), never spelled
 * here: it renders only while CONTACT_INBOX_LIVE is on, with no fallback. The
 * same import `providers/email/validate.ts` uses.
 */
export function emailSupportAddress(): string | null {
  return contactInbox();
}

/**
 * The reversed lockup (light word mark on ink), a PNG because many mail
 * clients do not render WebP. Generated from `customerready-lockup.webp` by
 * recoloring its ink pixels to the surface color; the green pill and its
 * white type are unchanged. 640 x 74, shown at 200 x 23 for a 3x screen.
 */
export const EMAIL_LOCKUP_PATH = "/brand/customerready-lockup-reverse.png";
export const EMAIL_LOCKUP_WIDTH = 200;
export const EMAIL_LOCKUP_HEIGHT = 23;
export const EMAIL_LOCKUP_ALT = "CustomerReady";
/** Mail is read off-site, so the image needs an absolute URL. The control host serves `/brand/*` as is. */
export const DEFAULT_EMAIL_ASSET_ORIGIN = "https://customerready.app";

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A run that starts `http://` or `https://` and stops at whitespace or a character that cannot sit in a bare URL. */
const URL_RUN = /https?:\/\/[^\s<>"'`]+/g;
/** Sentence punctuation that ends a URL in prose rather than belonging to it. */
const TRAILING = /[.,;:!?)\]]+$/;

/** One line of text as escaped HTML, with each http(s) URL made a link. */
export function lineToHtml(line: string): string {
  let out = "";
  let last = 0;
  for (const match of line.matchAll(URL_RUN)) {
    const start = match.index ?? 0;
    let url = match[0];
    const trail = TRAILING.exec(url)?.[0] ?? "";
    if (trail) url = url.slice(0, url.length - trail.length);
    if (!/^https?:\/\/[^/?#]+/.test(url)) continue;
    out += escapeHtml(line.slice(last, start));
    out += `<a href="${escapeHtml(url)}" style="color:${EMAIL_ACCENT};text-decoration:underline;word-break:break-all">${escapeHtml(url)}</a>`;
    last = start + url.length;
  }
  return out + escapeHtml(line.slice(last));
}

/**
 * The text as HTML paragraphs: a blank line starts a paragraph, a single line
 * break stays a `<br>`. Nothing is added, dropped or reordered, so the HTML
 * reads exactly as the text part does.
 */
export function textToHtml(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return normalized
    .split(/\n[ \t]*\n/)
    .map((para) => para.replace(/^\n+/, ""))
    .filter((para) => para.trim() !== "")
    .map((para) => `<p style="margin:0 0 16px 0">${para.split("\n").map(lineToHtml).join("<br>\n")}</p>`)
    .join("\n");
}

export interface EmailShellInput {
  /** The subject, used as the document title only. Escaped here. */
  readonly title: string;
  /** Body markup. MUST already be escaped by the caller (`textToHtml` does this). */
  readonly bodyHtml: string;
  /**
   * Extra footer markup placed above the support line, in the order given.
   * MUST already be escaped. The outbound composer passes its legal footer
   * here, so its order is its own and this module never touches it.
   */
  readonly footerHtml?: string;
  /** Test seam: the footer's support address, or null for none. Defaults to `emailSupportAddress()`. */
  readonly supportAddress?: string | null;
  /** Origin the lockup image is served from. Defaults to `DEFAULT_EMAIL_ASSET_ORIGIN`. */
  readonly assetOrigin?: string;
}

function lockupUrl(origin: string | undefined): string {
  const base = (origin ?? DEFAULT_EMAIL_ASSET_ORIGIN).replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(base)) throw new Error("email asset origin must be an https origin");
  return `${base}${EMAIL_LOCKUP_PATH}`;
}

/**
 * The full HTML document. Table layout and inline styles only, because that
 * is what Gmail, Outlook and Apple Mail all honor. Fluid to 600px, so it
 * reads at a 390px phone width with no horizontal scroll.
 */
export function emailShell(input: EmailShellInput): string {
  const src = escapeHtml(lockupUrl(input.assetOrigin));
  const address = input.supportAddress === undefined ? emailSupportAddress() : input.supportAddress;
  const support = address === null ? null : escapeHtml(address);
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    '<meta name="supported-color-schemes" content="light">',
    `<title>${escapeHtml(input.title)}</title>`,
    "</head>",
    `<body style="margin:0;padding:0;background:${EMAIL_SURFACE};-webkit-text-size-adjust:100%">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${EMAIL_SURFACE}">`,
    '<tr><td align="center" style="padding:24px 12px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:8px;overflow:hidden">',
    `<tr><td style="background:${EMAIL_INK};padding:20px 24px;border-bottom:4px solid ${EMAIL_ACCENT}">`,
    `<img src="${src}" width="${EMAIL_LOCKUP_WIDTH}" height="${EMAIL_LOCKUP_HEIGHT}" alt="${escapeHtml(EMAIL_LOCKUP_ALT)}" style="display:block;border:0;outline:none;height:${EMAIL_LOCKUP_HEIGHT}px;width:${EMAIL_LOCKUP_WIDTH}px;max-width:100%;color:#FFFFFF;font-family:${FONT};font-size:18px;font-weight:700">`,
    "</td></tr>",
    `<tr><td style="padding:28px 24px 12px 24px;font-family:${FONT};font-size:16px;line-height:1.55;color:${EMAIL_TEXT};word-wrap:break-word;overflow-wrap:anywhere">`,
    input.bodyHtml,
    "</td></tr>",
    `<tr><td style="padding:16px 24px 24px 24px;border-top:1px solid #E3E1D8;font-family:${FONT};font-size:13px;line-height:1.5;color:${EMAIL_MUTED};word-wrap:break-word;overflow-wrap:anywhere">`,
    ...(input.footerHtml ? [input.footerHtml] : []),
    ...(support === null ? [] : [`<p style="margin:0"><a href="mailto:${support}" style="color:${EMAIL_ACCENT};text-decoration:underline">${support}</a></p>`]),
    "</td></tr>",
    "</table>",
    "</td></tr>",
    "</table>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** The branded HTML part for a message whose words are its plain text. */
export function brandedHtmlFromText(input: { readonly subject: string; readonly text: string; readonly assetOrigin?: string }): string {
  return emailShell({
    title: input.subject,
    bodyHtml: textToHtml(input.text),
    ...(input.assetOrigin ? { assetOrigin: input.assetOrigin } : {}),
  });
}
