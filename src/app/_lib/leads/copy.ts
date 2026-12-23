import { createHash } from "node:crypto";
import { footerEntityLines } from "@/app/control/_components/site-chrome";
import { LEAD_FIELD_SPECS, type LeadFieldKey } from "@/lib/schemas/lead";
import type { PackId } from "@/lib/industry/packs";
import type { LeadProblem } from "./fields";
import { LEAD_THROTTLE_CODE_RETENTION_DAYS } from "./throttle-sweep";

/**
 * Every pinned lead line (docs/03, rulings ll2, ll3 and ll3b), verbatim, one
 * constant each, imported and never retyped. `copy.test.ts` pins each one
 * character for character and finds each in docs/03 as `Approved: "..."`.
 * Placeholders in braces are filled from the record: `{business}` is the
 * `displayName` on record, `{phone}` the phone on record (a line carrying it
 * renders only when one exists), `{PV1 address}` the proven contact inbox
 * (none, and the notice refuses to render), `{days}` the throttle sweep's
 * pinned period, `{date}` the notice's effective date.
 *
 * Nothing here renders while lead capture is off: the result pages answer only
 * a post to a live form, the notice serves only while the form is live, and
 * the count and request list only under the switch (LL2-S1).
 *
 * The customer-terms clause (ll3b T0 to T6) belongs to `docs/legal/terms.md`,
 * and the `lead_received` email's lines to the provider's template; neither is
 * rendered by these modules.
 */
export const LEAD_COPY = {
  // ll2, LF9: the button and the field labels.
  LEAD_BUTTON: "Send Request",
  LABEL_NAME: "Name",
  LABEL_PHONE: "Phone",
  LABEL_EMAIL: "Email (optional)",
  LABEL_MESSAGE: "What do you need? (optional)",
  LABEL_TOWN_OR_ZIP: "Town or ZIP (optional)",
  LABEL_VEHICLE: "Year, make and model (optional)",
  // ll3: LC-C1, C2, LC-I1, S2.
  // Issue #74 item 7: this line bundles calls, texts and email in one consent.
  // It may stay only while the form sends no text. Twilio error 30925 needs a
  // separate, unchecked box for texts, so a form PR that turns texting on
  // replaces this line and adds that box; it never ships this line with texts.
  CONSENT_LINE:
    "By sending this, you let {business} call, text or email you about this request. CustomerReady runs this site for {business} and uses your details for nothing else.",
  NOTICE_LINK: "Privacy notice",
  INERT_LINE: "This form is not taking requests right now.",
  SENT_BODY: "Your request is on its way to {business}.",
  // ll3b: LC-I2, S1, S3, L1, N1 to N4.
  INERT_CALL_LINE: "To reach {business}, call {phone}.",
  SENT_TITLE: "Request sent",
  SENT_URGENT: "If it's urgent, call {business} at {phone}.",
  BACK_LINK: "Back to the site",
  NOT_SENT_TITLE: "Request not sent",
  NOT_SENT_BODY: "Your request did not go through.",
  NOT_SENT_CALL: "Please call {business} at {phone}.",
  NOT_SENT_LATER: "Please go back and try again later.",
  // ll3b: LC-K1 to K6, the owner's count.
  COUNT_HEADING: "Requests from your website",
  COUNT_NOTE: "These are requests sent through the form on your site. Phone calls are not counted. Weeks start on Monday.",
  COUNT_NOT_REQUEST_NOTE: "Requests you mark as not a request are left out.",
  COUNT_WEEK_OF: "Week of {date}",
  COUNT_N: "{n} requests",
  COUNT_ONE: "1 request",
  COUNT_ZERO: "0 requests",
  COUNT_EMPTY: "No requests have come in through your form.",
  // ll3b: the tenant-site privacy notice, P0 to P17 and the contact block.
  NOTICE_TITLE: "Privacy notice for this site's request form",
  NOTICE_P1: "{business} collects the requests sent through the form on this site. CustomerReady runs this site for {business}.",
  NOTICE_H_COLLECTS: "What the form collects",
  NOTICE_P3: "Your name and phone number.",
  NOTICE_P4: "Your email and what you need, if you give them.",
  NOTICE_P5A: "Your town or ZIP code, if you give it.",
  NOTICE_P5B: "The year, make and model you enter, if you give them.",
  NOTICE_P6: "Please don't put health details, account numbers or other private details in your message.",
  NOTICE_P7: "The form does not keep your IP address. Vercel, which hosts this site, keeps IP addresses in its server logs for a period it sets.",
  NOTICE_P7B:
    "To limit spam, the form keeps a code made from your IP address with a secret key. The code is not stored with your request. It is used only to count how many requests come from the same address in an hour, and it is deleted within {days} days.",
  NOTICE_H_WHY: "Why",
  NOTICE_P8:
    "Your request goes to {business} so they can reply to you about it. CustomerReady stores it, sends it to {business} and counts it for them, and uses it for nothing else.",
  NOTICE_H_WHO: "Who gets it",
  NOTICE_P9: "CustomerReady emails your request to {business}, and they can see it in their CustomerReady account.",
  NOTICE_P10: "These companies handle it for CustomerReady: Resend sends the email, Google hosts our support mailbox, Supabase stores it, and Vercel hosts the site.",
  NOTICE_P11: "CustomerReady never sells your request or shares it with another business. CustomerReady will hand it over if the law requires it.",
  NOTICE_H_KEPT: "How long it is kept",
  NOTICE_P12:
    "CustomerReady deletes your request 180 days after you send it, or 30 days after {business}'s plan with CustomerReady ends, whichever comes first. {business} can delete it sooner.",
  NOTICE_P13: "A copy that was already emailed to {business} stays in their inbox. CustomerReady can't delete that copy.",
  NOTICE_H_CHOICES: "Your choices",
  NOTICE_P14: "To see your request or have it deleted, ask {business} or write to CustomerReady at {PV1 address}.",
  NOTICE_H_TRACKING: "Tracking",
  NOTICE_P15: "No company tracks you across other websites from this site, so a browser's Do Not Track setting changes nothing here.",
  NOTICE_H_CHANGES: "Changes",
  NOTICE_P16: "If this notice changes, the new version is posted here with a new date.",
  NOTICE_P17: "This notice took effect on {date}.",
  NOTICE_CONTACT_BUSINESS: "{business}: {phone}",
  NOTICE_CONTACT_US: "CustomerReady: {PV1 address}",
} as const;

/**
 * Issue #908: what the not-sent page adds when the field check refused a send.
 * Approved by Brendan on Dec 23, 2026 and recorded in docs/03 (LC-N5 to LC-N12).
 * Not part of what the visitor consents to, so not part of form_version.
 */
export const NOT_SENT_FIELD_COPY: Readonly<Record<LeadProblem, string>> = {
  name_missing: "Please go back and enter your name.",
  name_long: "Please go back and shorten your name to 100 characters or fewer.",
  phone: "Please go back and check your phone number.",
  email: "Please go back and check your email address, or leave it blank.",
  message_long: "Please go back and shorten your message to 1,000 characters or fewer.",
  town_long: "Please go back and shorten your town or ZIP to 60 characters or fewer.",
  vehicle_long: "Please go back and shorten your year, make and model to 100 characters or fewer.",
};

/** In place of `NOT_SENT_CALL` under a field line, with a phone on record. Approved with the lines above. */
export const NOT_SENT_OR_CALL = "Or call {business} at {phone}.";

/** Markers the tests find the two result pages by. */
export const SENT_MARKER = 'data-nl-lead-result="sent"';
export const NOT_SENT_MARKER = 'data-nl-lead-result="not_sent"';

/**
 * When the notice took effect (P17). Null until it publishes: the notice
 * refuses to render with no date, as with no PV1 inbox, so no placeholder is
 * ever served. Set in the switching commit.
 */
export const LEAD_NOTICE_EFFECTIVE_DATE: string | null = "November 19, 2026";

const FIELD_LABEL: Readonly<Record<LeadFieldKey, string>> = {
  name: LEAD_COPY.LABEL_NAME,
  phone: LEAD_COPY.LABEL_PHONE,
  email: LEAD_COPY.LABEL_EMAIL,
  message: LEAD_COPY.LABEL_MESSAGE,
  town_or_zip: LEAD_COPY.LABEL_TOWN_OR_ZIP,
  vehicle: LEAD_COPY.LABEL_VEHICLE,
};

/** The pinned label for a field. Each begins with the pipeline's stem (`LEAD_FIELD_SPECS`), which `copy.test.ts` relies on. */
export function fieldLabel(key: LeadFieldKey): string {
  return FIELD_LABEL[key];
}

function fill(line: string, values: Readonly<Record<string, string>>): string {
  return line.replace(/\{(business|phone|days|date|n|PV1 address)\}/g, (_, k: string) => {
    const v = values[k];
    if (v === undefined) throw new Error(`lead copy: no value for {${k}}`);
    return v;
  });
}

export function consentLine(business: string): string {
  return fill(LEAD_COPY.CONSENT_LINE, { business });
}

export function countLine(n: number): string {
  if (n === 0) return LEAD_COPY.COUNT_ZERO;
  if (n === 1) return LEAD_COPY.COUNT_ONE;
  return fill(LEAD_COPY.COUNT_N, { n: String(n) });
}

export function weekOfLine(date: string): string {
  return fill(LEAD_COPY.COUNT_WEEK_OF, { date });
}

/** P2: KK10-E1, or the footer's swap when E2 renders, imported from the chrome, never retyped. */
export function noticeEntityLines(dbaFiled?: boolean): readonly string[] {
  return dbaFiled === undefined ? footerEntityLines() : footerEntityLines(dbaFiled);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

function page(marker: string, title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title></head><body><main ${marker}><h1>${escapeHtml(title)}</h1>${body}<p><a href="/">${escapeHtml(LEAD_COPY.BACK_LINK)}</a></p></main></body></html>`;
}

export interface BusinessOnRecord {
  readonly name: string;
  readonly phone: string | null;
}

/** LF9 and ll3b: S1, S2, then S3 with a phone on record, then L1. No reply time, ever. */
export function sentPageHtml(business: BusinessOnRecord): string {
  const urgent = business.phone
    ? `<p>${escapeHtml(fill(LEAD_COPY.SENT_URGENT, { business: business.name, phone: "\u0000" })).replace("\u0000", `<a href="${telHref(business.phone)}">${escapeHtml(business.phone)}</a>`)}</p>`
    : "";
  return page(SENT_MARKER, LEAD_COPY.SENT_TITLE, `<p>${escapeHtml(fill(LEAD_COPY.SENT_BODY, { business: business.name }))}</p>${urgent}`);
}

/**
 * ll3b: N1, N2, then N3 with a phone on record or N4 without, then L1. Every path that stores nothing (LL2-H1).
 * With `problem` (the field check only, issue #908): N1, N2, the field's line, then "Or call" with a phone on record.
 */
export function notSentPageHtml(business: BusinessOnRecord, problem?: LeadProblem): string {
  const call = (line: string, phone: string) =>
    `<p>${escapeHtml(fill(line, { business: business.name, phone: "\u0000" })).replace("\u0000", `<a href="${telHref(phone)}">${escapeHtml(phone)}</a>`)}</p>`;
  let next: string;
  if (problem !== undefined) {
    next = `<p>${escapeHtml(NOT_SENT_FIELD_COPY[problem])}</p>${business.phone ? call(NOT_SENT_OR_CALL, business.phone) : ""}`;
  } else {
    next = business.phone ? call(LEAD_COPY.NOT_SENT_CALL, business.phone) : `<p>${escapeHtml(LEAD_COPY.NOT_SENT_LATER)}</p>`;
  }
  return page(NOT_SENT_MARKER, LEAD_COPY.NOT_SENT_TITLE, `<p>${escapeHtml(LEAD_COPY.NOT_SENT_BODY)}</p>${next}`);
}

// --------------------------------------------------------------- the notice

export interface NoticeInput {
  readonly business: string;
  readonly phone: string | null;
  /** The form's fields, which decide P5a and P5b. */
  readonly fields: readonly LeadFieldKey[];
  /** The PV1 address (`contactInbox()`), or null while it is not proven live. */
  readonly inbox: string | null;
  /** P17's date, or null while the notice has not taken effect. */
  readonly effectiveDate: string | null;
  /** P2, from the chrome (`noticeEntityLines`). */
  readonly entityLines: readonly string[];
}

export interface PrivacyNotice {
  /** The rendered text, one line per paragraph or heading; its hash is the version. */
  readonly text: string;
  readonly html: string;
  /** sha256 hex of `text` (ll3b: "Its version, the hash of the rendered text, joins form_version"). */
  readonly version: string;
}

export type NoticeBlock = { readonly kind: "h1" | "h2" | "p"; readonly text: string };
type Block = NoticeBlock;

/**
 * LF1, ll3b P0 to P17: a fixed template from the record, no model. Null when
 * the PV1 inbox or the effective date is missing (a placeholder is a refusal).
 */
export function privacyNotice(input: NoticeInput): PrivacyNotice | null {
  const blocks = privacyNoticeBlocks(input);
  if (blocks === null) return null;
  const text = blocks.map((b) => b.text).join("\n");
  const body = blocks.map((b) => `<${b.kind}>${escapeHtml(b.text)}</${b.kind}>`).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(LEAD_COPY.NOTICE_TITLE)}</title></head><body><main data-nl-lead-notice>${body}<p><a href="/">${escapeHtml(LEAD_COPY.BACK_LINK)}</a></p></main></body></html>`;
  return { text, html, version: createHash("sha256").update(text).digest("hex") };
}

/**
 * The notice's blocks, in order, or null on the same refusals as
 * `privacyNotice`. Issue #74: the site's own /privacy page carries them while
 * the form is live, so the two can never say different things.
 */
export function privacyNoticeBlocks(input: NoticeInput): readonly NoticeBlock[] | null {
  if (input.inbox === null || input.effectiveDate === null) return null;
  const v = { business: input.business, "PV1 address": input.inbox, days: String(LEAD_THROTTLE_CODE_RETENTION_DAYS), date: input.effectiveDate };
  const p = (line: string): Block => ({ kind: "p", text: fill(line, v) });
  const h = (line: string): Block => ({ kind: "h2", text: line });
  const blocks: Block[] = [
    { kind: "h1", text: LEAD_COPY.NOTICE_TITLE },
    p(LEAD_COPY.NOTICE_P1),
    ...input.entityLines.map((line) => ({ kind: "p" as const, text: line })),
    h(LEAD_COPY.NOTICE_H_COLLECTS),
    p(LEAD_COPY.NOTICE_P3),
    p(LEAD_COPY.NOTICE_P4),
    ...(input.fields.includes("town_or_zip") ? [p(LEAD_COPY.NOTICE_P5A)] : []),
    ...(input.fields.includes("vehicle") ? [p(LEAD_COPY.NOTICE_P5B)] : []),
    p(LEAD_COPY.NOTICE_P6),
    p(LEAD_COPY.NOTICE_P7),
    p(LEAD_COPY.NOTICE_P7B),
    h(LEAD_COPY.NOTICE_H_WHY),
    p(LEAD_COPY.NOTICE_P8),
    h(LEAD_COPY.NOTICE_H_WHO),
    p(LEAD_COPY.NOTICE_P9),
    p(LEAD_COPY.NOTICE_P10),
    p(LEAD_COPY.NOTICE_P11),
    h(LEAD_COPY.NOTICE_H_KEPT),
    p(LEAD_COPY.NOTICE_P12),
    p(LEAD_COPY.NOTICE_P13),
    h(LEAD_COPY.NOTICE_H_CHOICES),
    p(LEAD_COPY.NOTICE_P14),
    h(LEAD_COPY.NOTICE_H_TRACKING),
    p(LEAD_COPY.NOTICE_P15),
    h(LEAD_COPY.NOTICE_H_CHANGES),
    p(LEAD_COPY.NOTICE_P16),
    p(LEAD_COPY.NOTICE_P17),
    ...(input.phone ? [{ kind: "p" as const, text: fill(LEAD_COPY.NOTICE_CONTACT_BUSINESS, { business: input.business, phone: input.phone }) }] : []),
    p(LEAD_COPY.NOTICE_CONTACT_US),
  ];
  return blocks;
}

// ------------------------------------------------------------- form_version

/**
 * `form_version` (ll3, growth's point agreed): the sha256 of what the visitor
 * saw, the consent line as rendered with the business name, the labels, the
 * button, and the notice's version. Any change to any of them is a new
 * version, so a stored request records which words it was given under.
 */
export function formVersionFor(input: {
  readonly pack: PackId;
  readonly fields: readonly LeadFieldKey[];
  readonly business: string;
  readonly noticeVersion: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: 2,
        consent: consentLine(input.business),
        labels: input.fields.map((f) => fieldLabel(f)),
        button: LEAD_COPY.LEAD_BUTTON,
        notice: input.noticeVersion,
      }),
    )
    .digest("hex");
}

/** Every pinned label starts with the pipeline's stem; asserted in `copy.test.ts` through this. */
export const LABEL_STEMS_HOLD = (Object.keys(FIELD_LABEL) as LeadFieldKey[]).every((k) => FIELD_LABEL[k].startsWith(LEAD_FIELD_SPECS[k].labelStem));
