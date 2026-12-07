import { OPERATOR_EMAIL } from "@/app/control/_components/landing-copy";
import { LEAD_COPY, type NoticeBlock } from "@/app/_lib/leads/copy";

/**
 * Issue #74: the privacy page and the text message terms on every client
 * site, at `/privacy` and `/terms`, in the business's name. Each client
 * business is its own texting sender (#12), and Twilio and CTIA (5.1.1,
 * 5.2.1) expect both pages on the sender's own site, reachable from the
 * opt-in. Twilio's reviewer has to open them, so on a published site they are
 * public like any other page; on a preview they sit behind the same share
 * token as the rest of the site.
 *
 * A fixed template from the record, no model, the same discipline as the
 * quote form's notice (`privacyNotice`). Placeholders: `{business}` is the
 * `displayName` on record, `{phone}` the phone on record (a line carrying it
 * renders only when one exists), `{email}` the support address, `{site}` the
 * host the page was asked on, `{date}` the effective date.
 *
 * The texting sections render only for a tenant whose texting program is on
 * (`textingProgramOn`, empty today): until then `/privacy` covers the site
 * alone and `/terms` is not served, so no client site claims a service it
 * does not run (compliance ruling on the PR, INV-9).
 *
 * The texting lines (`SMS_LINES`) are shared with `docs/legal/privacy.md` and
 * `docs/legal/terms.md`; `tenant.test.ts` finds each one in both files, so
 * the frequency, HELP and STOP wording cannot drift between the product's
 * pages and the client pages.
 */

/** The alert program's daily cap. Must match the opt-in checkbox (#68) and the campaign registration; change all three together. */
export const ALERTS_MAX_PER_DAY = 20;

export const SMS_LINES = {
  RATES: "Msg & data rates may apply.",
  HELP_STOP: "Reply HELP for help. Reply STOP to opt out.",
  CARRIERS: "Carriers are not liable for delayed or undelivered messages.",
  /** CustomerReady alerts to the owner (docs/legal). */
  ALERTS_FREQUENCY: `Up to ${ALERTS_MAX_PER_DAY} texts a day.`,
  /** A client business's missed-call text-back (client pages). */
  TEXT_BACK_FREQUENCY: "How often depends on the conversation.",
} as const;

/** The support contact on every client legal page: the operator address, the one issue #74 names for every surface. */
export const TENANT_LEGAL_EMAIL = OPERATOR_EMAIL;

/** When the client pages took effect. A wording change moves it. */
export const TENANT_LEGAL_EFFECTIVE_DATE = "October 27, 2026";

export const TENANT_PRIVACY_PATH = "/privacy";
export const TENANT_TERMS_PATH = "/terms";

export type TenantLegalKind = "privacy" | "terms";

export function tenantLegalKindOf(path: string): TenantLegalKind | null {
  if (path === TENANT_PRIVACY_PATH) return "privacy";
  if (path === TENANT_TERMS_PATH) return "terms";
  return null;
}

export const TENANT_LEGAL_COPY = {
  FOOTER_PRIVACY: "Privacy",
  FOOTER_TERMS: "Terms",

  PRIVACY_TITLE: "Privacy | {business}",
  PRIVACY_DESCRIPTION: "What {business} and CustomerReady keep when you use this site, and who else handles it.",
  PRIVACY_H1: "Privacy for {business}",
  PRIVACY_INTRO_SITE: "This page says what {business} and CustomerReady keep when you use this site, and who else handles it. CustomerReady runs this site for {business}.",
  PRIVACY_INTRO:
    "This page says what {business} and CustomerReady keep when you use this site or call or text {business}, who else handles it, and how long it is kept. CustomerReady runs this site for {business}.",
  PRIVACY_H_SITE: "This site",
  PRIVACY_SITE:
    "This site loads no ads, no analytics and no tracking scripts. Vercel, which hosts this site, keeps IP addresses in its server logs for a period it sets.",
  PRIVACY_H_FORM: "Requests sent through the form",
  PRIVACY_H_TEXTS: "Texts and calls",
  PRIVACY_TEXTS:
    "If you call {business} and the call is missed, you can press 1 to get one text from {business} at the number you called from. You get no text unless you press 1. After that, {business} texts you only in reply, about your request.",
  PRIVACY_STOP_ALL: "STOP stops all texts from this number. You get one text to confirm you are opted out, and nothing after it.",
  PRIVACY_CONSENT_RECORD: "CustomerReady keeps a record of when you agreed, the exact words you agreed to, and when you opted out.",
  PRIVACY_CALLS:
    "CustomerReady keeps a log of calls to the number it runs for {business}: the time, how long, the caller's number, and whether it was answered. Calls are not recorded unless {business} turns recording on, and then you hear a notice first.",
  PRIVACY_H_WHO: "Who else handles it",
  PRIVACY_NO_SHARE:
    "{business} and CustomerReady never share your mobile number, or your agreement to get texts, with any other company or affiliate for its marketing or promotions.",
  PRIVACY_PROVIDERS: "These companies handle it for CustomerReady, only to run this site and deliver texts and calls:",
  PRIVACY_TWILIO: "Twilio runs the phone number on this site, connects calls, and sends and receives texts.",
  PRIVACY_SUPABASE: "Supabase stores the call log, the texts and the record of your agreement.",
  PRIVACY_VERCEL: "Vercel hosts this site.",
  PRIVACY_PROVIDERS_SITE: "Vercel hosts this site for CustomerReady.",
  PRIVACY_CHOICES_SITE: "To ask what is kept about you, or to have it deleted, ask {business} or write to CustomerReady at {email}.",
  PRIVACY_NO_SELL: "CustomerReady never sells this information. CustomerReady will hand it over if the law requires it.",
  PRIVACY_H_KEPT: "How long it is kept",
  PRIVACY_KEPT_CALLS: "Call logs (time, length, caller number, answered or missed): 2 years, or until {business} asks CustomerReady to delete its account.",
  PRIVACY_KEPT_RECORDINGS: "Call recordings, only if {business} turned recording on: 90 days.",
  PRIVACY_KEPT_TEXTS: "Texts sent and received through this site's number: 2 years, or until {business} asks CustomerReady to delete its account.",
  PRIVACY_KEPT_CONSENT: "Your agreement to get texts, and your opt-out: for good.",
  PRIVACY_KEPT_DNT: "The do-not-text list: for good. Deleting it would let a number that opted out get texts again.",
  PRIVACY_H_CHOICES: "Your choices",
  PRIVACY_CHOICES:
    "To see what is kept about you, or to have it deleted, ask {business} or write to CustomerReady at {email}. The record of your agreement and your opt-out is kept, so a number that opted out is never texted again.",
  PRIVACY_H_CHANGES: "Changes",
  PRIVACY_CHANGES: "If this page changes, the new version is posted here with a new date.",
  EFFECTIVE: "This page took effect on {date}.",
  H_CONTACT: "Contact",
  CONTACT_BUSINESS: "{business}: {phone}",
  CONTACT_US: "CustomerReady: {email}",

  TERMS_TITLE: "Text message terms | {business}",
  TERMS_DESCRIPTION: "How texts from {business} work: how often, how to get help, and how to stop them.",
  TERMS_H1: "Texts from {business}",
  TERMS_P1:
    "If you call {business} and we miss you, you can press 1 to get one text from us at the number you called from. After that, we text you only in reply, about your request.",
  TERMS_QUESTIONS_PHONE: "Questions: {phone}, or CustomerReady, which runs this site for {business}, at {email}.",
  TERMS_QUESTIONS: "Questions: CustomerReady, which runs this site for {business}, at {email}.",
  TERMS_PRIVACY: "Privacy: {site}/privacy.",
} as const;

export interface TenantLegalInput {
  readonly business: string;
  readonly phone: string | null;
  /** The host the page was asked on, which names the site (`{site}`). */
  readonly site: string;
  /** CustomerReady's entity lines, from the chrome (`noticeEntityLines`). */
  readonly entityLines: readonly string[];
  /**
   * The quote form's notice blocks while the form is live
   * (`privacyNoticeBlocks`), or null while it is not, when the page says
   * nothing about a form.
   */
  readonly formNotice: readonly NoticeBlock[] | null;
  /** Whether this tenant's texting program is on (`textingProgramOn`). */
  readonly texting: boolean;
}

export type TenantLegalBlock =
  | { readonly kind: "h1" | "h2" | "h3" | "p"; readonly text: string }
  | { readonly kind: "ul"; readonly items: readonly string[] }
  | { readonly kind: "privacy-link"; readonly text: string };

export interface TenantLegalPage {
  readonly title: string;
  readonly description: string;
  readonly blocks: readonly TenantLegalBlock[];
}

function fill(line: string, input: TenantLegalInput): string {
  const values: Readonly<Record<string, string | null>> = {
    business: input.business,
    phone: input.phone,
    email: TENANT_LEGAL_EMAIL,
    site: input.site,
    date: TENANT_LEGAL_EFFECTIVE_DATE,
  };
  return line.replace(/\{(business|phone|email|site|date)\}/g, (_, k: string) => {
    const v = values[k];
    if (v === null || v === undefined || v === "") throw new Error(`tenant legal: no value for {${k}}`);
    return v;
  });
}

/**
 * The form notice's own sections, "What the form collects" through "Your
 * choices", as subsections: its title, P1 and entity lines would repeat this
 * page's, and its tracking, changes and contact lines are this page's own.
 */
function formSections(blocks: readonly NoticeBlock[]): TenantLegalBlock[] {
  const start = blocks.findIndex((b) => b.kind === "h2");
  const end = blocks.findIndex((b) => b.kind === "h2" && b.text === LEAD_COPY.NOTICE_H_TRACKING);
  if (start === -1 || end === -1 || end <= start) return [];
  return blocks.slice(start, end).map((b) => ({ kind: b.kind === "h2" ? "h3" : "p", text: b.text }));
}

export function tenantPrivacyPage(input: TenantLegalInput): TenantLegalPage {
  const c = TENANT_LEGAL_COPY;
  const p = (line: string): TenantLegalBlock => ({ kind: "p", text: fill(line, input) });
  const h = (line: string): TenantLegalBlock => ({ kind: "h2", text: fill(line, input) });
  const form = input.formNotice ? formSections(input.formNotice) : [];
  const texting: TenantLegalBlock[] = input.texting
    ? [
        h(c.PRIVACY_H_TEXTS),
        p(c.PRIVACY_TEXTS),
        p(SMS_LINES.TEXT_BACK_FREQUENCY),
        p(SMS_LINES.RATES),
        p(`${SMS_LINES.HELP_STOP} ${c.PRIVACY_STOP_ALL}`),
        p(c.PRIVACY_CONSENT_RECORD),
        p(c.PRIVACY_CALLS),
        h(c.PRIVACY_H_WHO),
        p(c.PRIVACY_NO_SHARE),
        p(c.PRIVACY_PROVIDERS),
        { kind: "ul", items: [c.PRIVACY_TWILIO, c.PRIVACY_SUPABASE, c.PRIVACY_VERCEL].map((l) => fill(l, input)) },
        p(c.PRIVACY_NO_SELL),
        h(c.PRIVACY_H_KEPT),
        {
          kind: "ul",
          items: [c.PRIVACY_KEPT_CALLS, c.PRIVACY_KEPT_RECORDINGS, c.PRIVACY_KEPT_TEXTS, c.PRIVACY_KEPT_CONSENT, c.PRIVACY_KEPT_DNT].map((l) => fill(l, input)),
        },
        h(c.PRIVACY_H_CHOICES),
        p(c.PRIVACY_CHOICES),
      ]
    : [h(c.PRIVACY_H_WHO), p(c.PRIVACY_PROVIDERS_SITE), p(c.PRIVACY_NO_SELL), h(c.PRIVACY_H_CHOICES), p(c.PRIVACY_CHOICES_SITE)];
  const blocks: TenantLegalBlock[] = [
    { kind: "h1", text: fill(c.PRIVACY_H1, input) },
    p(input.texting ? c.PRIVACY_INTRO : c.PRIVACY_INTRO_SITE),
    ...input.entityLines.map((line) => ({ kind: "p" as const, text: line })),
    h(c.PRIVACY_H_SITE),
    p(c.PRIVACY_SITE),
    ...(form.length > 0 ? [h(c.PRIVACY_H_FORM), ...form] : []),
    ...texting,
    h(c.PRIVACY_H_CHANGES),
    p(c.PRIVACY_CHANGES),
    p(c.EFFECTIVE),
    h(c.H_CONTACT),
    ...(input.phone ? [p(c.CONTACT_BUSINESS)] : []),
    p(c.CONTACT_US),
  ];
  return { title: fill(c.PRIVACY_TITLE, input), description: fill(c.PRIVACY_DESCRIPTION, input), blocks };
}

export function tenantTermsPage(input: TenantLegalInput): TenantLegalPage {
  const c = TENANT_LEGAL_COPY;
  const p = (line: string): TenantLegalBlock => ({ kind: "p", text: fill(line, input) });
  const blocks: TenantLegalBlock[] = [
    { kind: "h1", text: fill(c.TERMS_H1, input) },
    p(c.TERMS_P1),
    p(`${SMS_LINES.TEXT_BACK_FREQUENCY} ${SMS_LINES.RATES} ${SMS_LINES.HELP_STOP} ${SMS_LINES.CARRIERS}`),
    p(input.phone ? c.TERMS_QUESTIONS_PHONE : c.TERMS_QUESTIONS),
    { kind: "privacy-link", text: fill(c.TERMS_PRIVACY, input) },
    ...input.entityLines.map((line) => ({ kind: "p" as const, text: line })),
    p(c.EFFECTIVE),
  ];
  return { title: fill(c.TERMS_TITLE, input), description: fill(c.TERMS_DESCRIPTION, input), blocks };
}

/** The page, or null for `/terms` while the tenant's texting program is off: it has no texts to set terms for. */
export function tenantLegalPage(kind: TenantLegalKind, input: TenantLegalInput): TenantLegalPage | null {
  if (kind === "privacy") return tenantPrivacyPage(input);
  return input.texting ? tenantTermsPage(input) : null;
}

// ------------------------------------------------------------------ the HTML

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);
}

function blockHtml(b: TenantLegalBlock): string {
  if (b.kind === "ul") return `<ul>${b.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
  if (b.kind === "privacy-link") {
    // "Privacy: <host>/privacy." with the address as the link.
    const m = /^(.*?: )(.+)(\.)$/.exec(b.text);
    if (!m) return `<p>${esc(b.text)}</p>`;
    return `<p>${esc(m[1] as string)}<a href="${TENANT_PRIVACY_PATH}">${esc(m[2] as string)}</a>${esc(m[3] as string)}</p>`;
  }
  return `<${b.kind}>${esc(b.text)}</${b.kind}>`;
}

/**
 * Theme tokens only, so the page reads as the business's own site in every
 * theme and presentation: the ink the theme is contrast tested on, its line
 * colour, and its own heading face. The h1 steps down from the display size,
 * which is sized for a hero, not a document.
 */
export const TENANT_LEGAL_CSS =
  ".legal-doc{padding:48px 0 72px}.legal-doc .wrap{max-width:760px}" +
  ".legal-doc h1{font-size:var(--f-h2);line-height:1.15;margin:0 0 20px}" +
  ".legal-doc h2{font-size:1.3em;line-height:1.25;margin:36px 0 10px;padding-top:20px;border-top:1px solid var(--line)}" +
  ".legal-doc h3{font-size:1.08em;line-height:1.3;margin:22px 0 6px}" +
  ".legal-doc p,.legal-doc li{color:var(--ink);max-width:68ch;overflow-wrap:anywhere}" +
  ".legal-doc p{margin:0 0 12px}.legal-doc ul{margin:0 0 12px;padding-left:1.2em}.legal-doc li{margin:0 0 8px}" +
  ".legal-doc a{color:inherit;text-decoration:underline}";

const MAIN_OPEN = '<main id="main">';

/**
 * The legal page inside the site's own chrome: the site's home page as it
 * serves (header, footer, theme, preview banner on a preview), with its
 * `<main>` replaced by the document, its title, description and canonical
 * set to this page, and its structured data and claim block dropped. The
 * home page is the one page every site has. Null when the document does not
 * have the renderer's shape, which the caller answers as a 404.
 */
export function tenantLegalHtml(home: string, page: TenantLegalPage, path: string): string | null {
  const open = home.indexOf(MAIN_OPEN);
  const close = home.indexOf("</main>", open);
  if (open === -1 || close === -1 || !home.includes("</head>") || !/<title>[\s\S]*?<\/title>/.test(home)) return null;
  const body = `${MAIN_OPEN}\n<article class="legal-doc"><div class="wrap">${page.blocks.map(blockHtml).join("")}</div></article>\n</main>`;
  let out = `${home.slice(0, open)}${body}${home.slice(close + "</main>".length)}`;
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(page.title)}</title>`);
  out = out.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(page.description)}">`);
  out = out.replace(/<link rel="canonical" href="([^"]*)">/, (_w, href: string) => `<link rel="canonical" href="${href.replace(/\/$/, "")}${path}">`);
  // Issue #478: the share tags follow the page they are on, not the home page.
  out = out.replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(page.title)}">`);
  out = out.replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(page.description)}">`);
  out = out.replace(/<meta property="og:url" content="([^"]*)">/, (_w, href: string) => `<meta property="og:url" content="${href.replace(/\/$/, "")}${path}">`);
  out = out.replace(/\n?<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
  out = out.replace(/\n?<aside class="ownerblock"[\s\S]*?<\/aside>/, "");
  out = out.replace(' aria-current="page"', "");
  out = out.replace("</head>", `<style>${TENANT_LEGAL_CSS}</style>\n</head>`);
  return out;
}
