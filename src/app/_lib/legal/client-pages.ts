import type { LeadFieldKey } from "@/lib/schemas/lead";
import { LEAD_COPY, noticeFormBlocks, type NoticeBlock } from "@/app/_lib/leads/copy";
import { SMS_CARRIER_LINE, SMS_HELP_STOP_LINE, SMS_RATES_LINE, SMS_SUPPORT_EMAIL } from "./sms-copy";

/**
 * Issue #74 item 6: the `/privacy` and `/terms` every client site serves.
 * Each client business is its own sender (#12), and Twilio and CTIA (5.1.1,
 * 5.2.1) look for the privacy policy and the texting terms on the sender's
 * own website, in its name. A fixed template from the record, no model:
 * `{business}` is the `displayName` on record and `{phone}` the phone on
 * record (its line renders only when one exists).
 *
 * The retention lines are the periods Brendan approved on 2026-10-24 for the
 * product's own /privacy (call logs and texts 2 years, recordings 90 days,
 * agreement, opt-out and do-not-text records kept for good).
 */
export const CLIENT_LEGAL_COPY = {
  PRIVACY_TITLE: "Privacy for the {business} website",
  PRIVACY_P1: "CustomerReady runs this website for {business}. This page says what the site, its phone number and its texts keep, who handles it, and how long it is kept.",
  H_SITE: "This website",
  SITE_P1: "This site loads no ads, no analytics and no tracking scripts.",
  SITE_P2: "Vercel, which hosts this site, keeps IP addresses in its server logs for a period it sets.",
  SITE_FORM_OFF: "The request form on this site is not taking requests right now, so it keeps nothing.",
  H_TEXTS: "Texts and calls",
  TEXTS_P1:
    "If you call {business} and we miss you, you can press 1 to get one text from us at the number you called from. After that, we text you only in reply, about your request. How often depends on the conversation.",
  TEXTS_P2: "STOP ends all texts from {business} to your number. We send one text to confirm you are opted out, and nothing after it.",
  TEXTS_P3: "We keep a record of when you agreed to get texts and when you opted out.",
  TEXTS_P4:
    "Calls to this site's number are logged: the time, how long, the caller's number, and whether it was answered. Calls are not recorded unless {business} turns recording on, and then you hear a notice first.",
  NO_SHARE:
    "{business} and CustomerReady never share your mobile number, or your agreement to get texts, with any other company or affiliate for its marketing or promotions.",
  H_WHO: "Who handles it",
  WHO_P1: "These companies handle it for CustomerReady, and only to run this site and its phone number: Twilio runs the phone number, connects calls, and sends and receives texts. Supabase stores the records. Vercel hosts this site.",
  WHO_P1_NO_TEXTS: "These companies handle it for CustomerReady, and only to run this site: Supabase stores the records. Vercel hosts this site.",
  WHO_P2: "Neither {business} nor CustomerReady sells your information. It will be handed over if the law requires it.",
  H_KEPT: "How long it is kept",
  KEPT_CALLS: "Call logs (time, length, caller number, answered or missed)",
  KEPT_RECORDINGS: "Call recordings, only if {business} turned recording on",
  KEPT_TEXTS: "Texts sent and received through this site's number",
  KEPT_CONSENT: "Your agreement to get texts, and your opt-out",
  KEPT_DNT: "The do-not-text list",
  KEPT_2Y: "2 years, or sooner if {business} closes its CustomerReady account",
  KEPT_90D: "90 days",
  KEPT_FOREVER: "For good",
  KEPT_WHY: "The agreement, opt-out and do-not-text records are kept for good because deleting them would let your number be texted again.",
  H_CHOICES: "Your choices",
  CHOICES_P1: "To see what is kept about you, or have it deleted, ask {business} or write to CustomerReady at {support}.",
  H_CHANGES: "Changes",
  CHANGES_P1: "If this page changes, the new version is posted here with a new date.",
  EFFECTIVE: "This page took effect on {date}.",
  CONTACT_BUSINESS: "{business}: {phone}",
  CONTACT_US: "CustomerReady: {support}",
  TERMS_LINK: "Terms",
  PRIVACY_LINK: "Privacy",
  BACK_LINK: LEAD_COPY.BACK_LINK,

  // The client /terms, issue #74's suggested text, one sentence per line.
  TERMS_TITLE: "Texts from {business}",
  TERMS_P1: "If you call {business} and we miss you, you can press 1 to get one text from us at the number you called from.",
  TERMS_P2: "After that, we text you only in reply, about your request. How often depends on the conversation.",
  TERMS_QUESTIONS_PHONE: "Questions: {phone}, or CustomerReady, which runs this site for {business}, at {support}.",
  TERMS_QUESTIONS_NO_PHONE: "Questions: CustomerReady, which runs this site for {business}, at {support}.",
  TERMS_PRIVACY: "Privacy: {site}/privacy.",
} as const;

/** When both client pages took effect. A change to either moves it. */
export const CLIENT_LEGAL_EFFECTIVE_DATE = "October 27, 2026";

export interface ClientLegalInput {
  readonly business: string;
  readonly phone: string | null;
  /** `https://<host>`, the site the visitor is on, for the terms' privacy line. */
  readonly siteOrigin: string;
  /** The form's fields while it is live for this request, else null. */
  readonly formFields: readonly LeadFieldKey[] | null;
  /**
   * Whether this tenant is a registered sender (`isSmsSender`). False, and the
   * page says nothing about texts, calls or Twilio: none of it is true yet.
   */
  readonly smsSender: boolean;
  /** KK10-E1, or E2 once filed, from the chrome (`noticeEntityLines`). */
  readonly entityLines: readonly string[];
}

export interface ClientLegalPage {
  /** One line per paragraph, heading or table row. */
  readonly text: string;
  readonly html: string;
}

type Block = NoticeBlock | { readonly kind: "table"; readonly rows: readonly (readonly [string, string])[] };

function fill(line: string, values: Readonly<Record<string, string>>): string {
  return line.replace(/\{(business|phone|support|site|date)\}/g, (_, k: string) => {
    const v = values[k];
    if (v === undefined) throw new Error(`client legal copy: no value for {${k}}`);
    return v;
  });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

const C = CLIENT_LEGAL_COPY;

export function clientPrivacyPage(input: ClientLegalInput): ClientLegalPage {
  const v = { business: input.business, support: SMS_SUPPORT_EMAIL, date: CLIENT_LEGAL_EFFECTIVE_DATE };
  const p = (line: string): Block => ({ kind: "p", text: fill(line, v) });
  const h = (line: string): Block => ({ kind: "h2", text: line });
  const blocks: Block[] = [
    { kind: "h1", text: fill(C.PRIVACY_TITLE, v) },
    p(C.PRIVACY_P1),
    ...input.entityLines.map((line): Block => ({ kind: "p", text: line })),
    h(C.H_SITE),
    p(C.SITE_P1),
    p(C.SITE_P2),
    p(LEAD_COPY.NOTICE_P15),
    ...(input.formFields === null ? [p(C.SITE_FORM_OFF)] : noticeFormBlocks(input.business, input.formFields)),
    ...(input.smsSender
      ? [
          h(C.H_TEXTS),
          p(C.TEXTS_P1),
          p(SMS_RATES_LINE),
          p(SMS_HELP_STOP_LINE),
          p(C.TEXTS_P2),
          p(C.TEXTS_P3),
          p(C.TEXTS_P4),
        ]
      : []),
    h(C.H_WHO),
    p(input.smsSender ? C.WHO_P1 : C.WHO_P1_NO_TEXTS),
    p(C.WHO_P2),
    p(C.NO_SHARE),
    ...(input.smsSender
      ? [
          h(C.H_KEPT),
          {
            kind: "table" as const,
            rows: [
              [fill(C.KEPT_CALLS, v), fill(C.KEPT_2Y, v)],
              [fill(C.KEPT_RECORDINGS, v), C.KEPT_90D],
              [fill(C.KEPT_TEXTS, v), fill(C.KEPT_2Y, v)],
              [fill(C.KEPT_CONSENT, v), C.KEPT_FOREVER],
              [fill(C.KEPT_DNT, v), C.KEPT_FOREVER],
            ] as const,
          },
          p(C.KEPT_WHY),
        ]
      : []),
    h(C.H_CHOICES),
    p(C.CHOICES_P1),
    h(C.H_CHANGES),
    p(C.CHANGES_P1),
    p(C.EFFECTIVE),
    ...(input.phone ? [p(fill(C.CONTACT_BUSINESS, { business: input.business, phone: input.phone }))] : []),
    p(C.CONTACT_US),
  ];
  return assemble(fill(C.PRIVACY_TITLE, v), blocks, "privacy", input.smsSender);
}

/** The text terms. Null for a tenant that is not a registered sender: its /terms is the plain 404. */
export function clientTermsPage(input: ClientLegalInput): ClientLegalPage | null {
  if (!input.smsSender) return null;
  const v = { business: input.business, support: SMS_SUPPORT_EMAIL, site: input.siteOrigin, date: CLIENT_LEGAL_EFFECTIVE_DATE };
  const p = (line: string): Block => ({ kind: "p", text: fill(line, v) });
  const blocks: Block[] = [
    { kind: "h1", text: fill(C.TERMS_TITLE, v) },
    p(C.TERMS_P1),
    p(C.TERMS_P2),
    p(SMS_RATES_LINE),
    p(SMS_HELP_STOP_LINE),
    p(SMS_CARRIER_LINE),
    input.phone ? p(fill(C.TERMS_QUESTIONS_PHONE, { ...v, phone: input.phone })) : p(C.TERMS_QUESTIONS_NO_PHONE),
    p(C.TERMS_PRIVACY),
    ...input.entityLines.map((line): Block => ({ kind: "p", text: line })),
    p(C.EFFECTIVE),
  ];
  return assemble(fill(C.TERMS_TITLE, v), blocks, "terms", true);
}

/**
 * Plain system type on a narrow measure: the page is read, not designed, and
 * carries no theme so it renders the same for every tenant. No script, no
 * external load, so the tenant CSP holds as it is.
 */
const PAGE_CSS = `body{margin:0;background:#fff;color:#1f2328;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:680px;margin:0 auto;padding:32px 16px 48px}
h1{font-size:28px;line-height:1.25;margin:0 0 20px}
h2{font-size:20px;line-height:1.3;margin:32px 0 8px}
p{margin:0 0 12px}
a{color:#0b5cad}
table{width:100%;border-collapse:collapse;margin:8px 0 16px;font-size:15px}
th,td{text-align:left;vertical-align:top;padding:10px 8px;border-bottom:1px solid #d0d7de}
th{font-weight:600}
nav{margin-top:32px;padding-top:16px;border-top:1px solid #d0d7de;display:flex;flex-wrap:wrap;gap:8px 20px}`;

function assemble(title: string, blocks: readonly Block[], which: "privacy" | "terms", withTerms: boolean): ClientLegalPage {
  const text = blocks
    .map((b) => (b.kind === "table" ? b.rows.map(([what, how]) => `${what}: ${how}`).join("\n") : b.text))
    .join("\n");
  const body = blocks
    .map((b) =>
      b.kind === "table"
        ? `<table><thead><tr><th scope="col">What</th><th scope="col">How long</th></tr></thead><tbody>${b.rows
            .map(([what, how]) => `<tr><td>${escapeHtml(what)}</td><td>${escapeHtml(how)}</td></tr>`)
            .join("")}</tbody></table>`
        : `<${b.kind}>${escapeHtml(b.text)}</${b.kind}>`,
    )
    .join("");
  const other =
    which === "terms" ? `<a href="/privacy">${escapeHtml(C.PRIVACY_LINK)}</a>` : withTerms ? `<a href="/terms">${escapeHtml(C.TERMS_LINK)}</a>` : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title><style>${PAGE_CSS}</style></head><body><main data-nl-client-legal="${which}">${body}<nav aria-label="Legal"><a href="/">${escapeHtml(C.BACK_LINK)}</a>${other}</nav></main></body></html>`;
  return { text, html };
}
