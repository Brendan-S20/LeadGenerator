/**
 * Email chrome: the CustomerReady look for the HTML part of every email.
 * Issue #126, look only.
 *
 * This module owns no words. It wraps text that a template already wrote in
 * a branded shell: a header bar in ink (#122019) carrying the reversed
 * lockup, an accent rule (#12684C) under it, the body, and a footer. The
 * footer ends in the company signature block (`companyFooterHtml`, Brendan
 * via Customer Success, 2026-11-09): the color logo, the brand, the tagline,
 * the support address, the web address, the attribution line (issue #126:
 * "a product of The North Consulting") and the postal address, laid out like the
 * Gmail signatures but company level, with no personal name. The plain-text
 * part of a message is the template's own text; a sender appends
 * `companyFooterText` to it at the wire (`withCompanyFooterText`), so the
 * text/plain alternative carries the same block in words.
 *
 * INV-8: this module is shared by the transactional tree
 * (`providers/email/`) and the outbound tree (`providers/outbound/`), so it
 * imports neither and holds no template name. Its one import is the KK10-C1
 * contact inbox constant from the control host's launch flags, which the
 * company block shows on every message. The block replaced the chrome's
 * separate, flag-gated support line (2026-11-09), so the address appears
 * once. `separation.test.ts` scans both trees; `index.test.ts` here proves this file stays clear of them.
 *
 * Escaping: every character of caller text goes through `escapeHtml` before
 * it reaches markup, including the href of a link found in the text. A
 * caller can never inject a tag, an attribute, or a `javascript:` link: only
 * `http(s)://` runs are linked, and they are escaped like everything else.
 */

import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";

/** Brand tokens, matching the control host's product palette (`--np-ink`, `--np-accent`, `--np-surface`). */
export const EMAIL_INK = "#122019";
export const EMAIL_ACCENT = "#12684C";
export const EMAIL_SURFACE = "#FBFAF5";
/** Body text and muted text on white: 16.5:1 and 7.6:1, both AA at any size. */
export const EMAIL_TEXT = "#122019";
export const EMAIL_MUTED = "#4A5550";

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

/**
 * The company footer block, matching the Gmail signature layout (2026-11-09).
 * Company level: no personal name, no title. The support address is the
 * KK10-C1 constant, shown ungated here because this block is the company's
 * signature on system mail, separate from the gated chrome support line.
 */
export const COMPANY_BRAND_NAME = "CustomerReady";
export const COMPANY_TAGLINE = "Websites for local trade businesses";
export const COMPANY_SUPPORT_ADDRESS = CONTACT_INBOX;
export const COMPANY_WEB_URL = "https://customerready.app";
export const COMPANY_WEB_LABEL = "customerready.app";
/**
 * The attribution line, exactly as Brendan decided it (issue #126, 2026-11-11):
 * "a product of The North Consulting". Lowercase "a" is deliberate. The
 * postal address follows on its own line, so the line itself stays exact.
 */
export const COMPANY_ATTRIBUTION_LINE = "a product of The North Consulting";
export const COMPANY_POSTAL_ADDRESS = "2222 West Grand River Avenue STE A, Okemos, MI 48864";
/** Signature accent (teal) and neutrals, from the Gmail signature source. */
export const COMPANY_FOOTER_ACCENT = "#0f766e";
/**
 * The color logo as a PNG (WebP breaks in Outlook), converted from
 * `customerready-logo.webp` (2000 x 660) to 528 x 174, shown at 176 x 58 for a 3x screen.
 */
export const COMPANY_LOGO_PATH = "/brand/customerready-logo.png";
export const COMPANY_LOGO_WIDTH = 176;
export const COMPANY_LOGO_HEIGHT = 58;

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
   * Extra footer markup placed above the company block, in the order given.
   * MUST already be escaped. The outbound composer passes its legal footer
   * here, so its order is its own and this module never touches it.
   */
  readonly footerHtml?: string;
  /** Origin the lockup image is served from. Defaults to `DEFAULT_EMAIL_ASSET_ORIGIN`. */
  readonly assetOrigin?: string;
}

function assetUrl(origin: string | undefined, path: string): string {
  const base = (origin ?? DEFAULT_EMAIL_ASSET_ORIGIN).replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(base)) throw new Error("email asset origin must be an https origin");
  return `${base}${path}`;
}

const SIG_FONT = "Arial,Helvetica,sans-serif";

/**
 * The company signature block as email-safe HTML: tables and inline styles
 * only, an absolute PNG logo URL, no flex or grid. The logo and the details
 * sit in two inline-block cells that share a row at 520px and stack on a
 * phone, so nothing scrolls sideways at 390px; Outlook (Word engine) gets the
 * same two cells as a fixed table through its conditional comments.
 */
export function companyFooterHtml(input: { readonly assetOrigin?: string } = {}): string {
  const logo = escapeHtml(assetUrl(input.assetOrigin, COMPANY_LOGO_PATH));
  const web = escapeHtml(COMPANY_WEB_URL);
  const mail = escapeHtml(COMPANY_SUPPORT_ADDRESS);
  const label = `font-family:${SIG_FONT};font-size:12px;line-height:18px;color:${COMPANY_FOOTER_ACCENT};font-weight:bold;padding:0 8px 0 0;width:44px`;
  const value = `font-family:${SIG_FONT};font-size:12px;line-height:18px;padding:0`;
  const link = `font-family:${SIG_FONT};color:#1f2937;text-decoration:none`;
  return [
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="font-family:${SIG_FONT};width:100%;max-width:520px;border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt">`,
    '<tr><td style="padding:0;font-size:0;line-height:0">',
    '<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="520"><tr><td valign="middle" width="194"><![endif]-->',
    '<div style="display:inline-block;vertical-align:middle;padding:0 18px 8px 0">',
    `<a href="${web}" style="text-decoration:none"><img src="${logo}" width="${COMPANY_LOGO_WIDTH}" height="${COMPANY_LOGO_HEIGHT}" alt="${escapeHtml(COMPANY_BRAND_NAME)}" style="display:block;width:${COMPANY_LOGO_WIDTH}px;height:${COMPANY_LOGO_HEIGHT}px;border:0;outline:none;text-decoration:none"></a>`,
    "</div>",
    '<!--[if mso]></td><td valign="top"><![endif]-->',
    '<div style="display:inline-block;vertical-align:top">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">',
    '<tr><td style="padding:2px 0 2px 18px;border-left:1px solid #d1d5db;vertical-align:top">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">',
    `<tr><td style="font-family:${SIG_FONT};font-size:16px;line-height:20px;font-weight:bold;color:#111827;padding:0">${escapeHtml(COMPANY_BRAND_NAME)}</td></tr>`,
    `<tr><td style="font-family:${SIG_FONT};font-size:12px;line-height:17px;color:#6b7280;padding:2px 0 8px 0">${escapeHtml(COMPANY_TAGLINE)}</td></tr>`,
    '<tr><td style="padding:0">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">',
    `<tr><td style="${label}" width="44">Email</td><td style="${value}"><a href="mailto:${mail}" style="${link}">${mail}</a></td></tr>`,
    `<tr><td style="${label}" width="44">Web</td><td style="${value}"><a href="${web}" style="${link}">${escapeHtml(COMPANY_WEB_LABEL)}</a></td></tr>`,
    "</table>",
    "</td></tr>",
    "</table>",
    "</td></tr>",
    "</table>",
    "</div>",
    "<!--[if mso]></td></tr></table><![endif]-->",
    "</td></tr>",
    '<tr><td style="padding:14px 0 0 0">',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse">',
    `<tr><td style="font-family:${SIG_FONT};font-size:10px;line-height:15px;color:#9ca3af;padding:10px 0 0 0;border-top:1px solid #e5e7eb">${escapeHtml(COMPANY_ATTRIBUTION_LINE)}<br>${escapeHtml(COMPANY_POSTAL_ADDRESS)}</td></tr>`,
    "</table>",
    "</td></tr>",
    "</table>",
  ].join("\n");
}

/** The same company block in words, for the text/plain part. */
export function companyFooterText(): string {
  return [
    "-- ",
    COMPANY_BRAND_NAME,
    COMPANY_TAGLINE,
    `Email: ${COMPANY_SUPPORT_ADDRESS}`,
    `Web: ${COMPANY_WEB_URL}`,
    "",
    COMPANY_ATTRIBUTION_LINE,
    COMPANY_POSTAL_ADDRESS,
  ].join("\n");
}

/** A text part with the company block appended, once. Idempotent, so a resend never doubles it. */
export function withCompanyFooterText(text: string): string {
  const block = companyFooterText();
  const body = text.replace(/\s+$/, "");
  if (body.endsWith(block)) return body + "\n";
  return `${body}\n\n${block}\n`;
}

/**
 * The full HTML document. Table layout and inline styles only, because that
 * is what Gmail, Outlook and Apple Mail all honor. Fluid to 600px, so it
 * reads at a 390px phone width with no horizontal scroll.
 */
export function emailShell(input: EmailShellInput): string {
  const src = escapeHtml(assetUrl(input.assetOrigin, EMAIL_LOCKUP_PATH));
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
    companyFooterHtml(input.assetOrigin ? { assetOrigin: input.assetOrigin } : {}),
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
