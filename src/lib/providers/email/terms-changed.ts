/**
 * The existing owner's `terms_changed` email (issue #194). Terms §12 promises
 * that when the terms change, the date at the top changes and the owner is
 * emailed before the change applies to them, with time to cancel. This is
 * that email's template only. Transactional (INV-8): it goes to the owner's
 * account address about their own CustomerReady account.
 *
 * THE GATE. `TERMS_CHANGED_NOTICE_APPROVED` is false and lives here, not in
 * the launch flags. Until it is approved every send refuses with
 * `notice_unapproved` (`./validate.ts`), in the fake and over SMTP alike,
 * after the payload checks. Nothing here sends: there is no send function,
 * no caller, no operator button and no schedule. The one-time operator send
 * is separate work on issue #194.
 *
 * THE WORDS are composed here from three facts (`termsChangedCopy`): the date
 * printed at the top of the terms, the day the new terms apply, and the terms
 * link. The send gate re-composes them from the payload and refuses anything
 * else, so no sentence can ride in that this file did not write.
 *
 * THE LINK. Exactly one: `https://<host>/terms`, with no user, password,
 * query or fragment.
 *
 * Reply-To is the support inbox (`supportReplyToOf`), issue #83's rule. No
 * custom From, no Message-ID, no test-mode subject marker.
 */

import { supportReplyToOf } from "./support-inbox";
import { isSingleAddress, type EmailMessage } from "./templates";

export const TERMS_CHANGED_NOTICE_APPROVED = false as boolean;

/** The pinned lines. Unapproved; this wording and no other customer sentence. */
export const TERMS_CHANGED_LINES = Object.freeze({
  subject: "The CustomerReady terms are changing",
  first: "We are changing the CustomerReady terms.",
  dated: "The new terms are dated {termsDate}.",
  applies: "They apply to you on {effectiveDate}.",
  read: "Read them here:",
  cancel: "If you do not agree, you can cancel before then.",
  reply: "Reply to this email if you need help.",
});

/** The calendar the effective date is printed in. */
export const TERMS_CHANGED_TIME_ZONE = "America/Detroit";

export interface TermsChangedEmailData {
  /** The date printed at the top of the new terms, one line, e.g. "January 5, 2027". */
  readonly termsDate: string;
  /** The day the new terms apply to this owner. */
  readonly effectiveOn: Date;
  /** The terms page: https, path exactly `/terms`, nothing else. */
  readonly termsUrl: string;
  readonly subject: string;
  readonly text: string;
}

export type TermsChangedFacts = Omit<TermsChangedEmailData, "subject" | "text">;

export type TermsChangedMessage = Extract<EmailMessage, { template: "terms_changed" }>;

/** A printed date: letters, digits, spaces, commas, periods and hyphens, one line. */
const TERMS_DATE = /^[A-Za-z0-9][A-Za-z0-9 ,.-]{0,39}$/;

/** The terms link rule: https, path exactly `/terms`, no user, password, query or fragment. */
export function isTermsLinkOnly(link: unknown): link is string {
  if (typeof link !== "string") return false;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password || url.search || url.hash) return false;
  return url.pathname === "/terms" && link === `${url.origin}/terms`;
}

const EFFECTIVE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: TERMS_CHANGED_TIME_ZONE,
  month: "long",
  day: "numeric",
  year: "numeric",
});

/** The effective day as a calendar date in America/Detroit: month name, day, year, no clock time. */
export function formatEffectiveOn(effectiveOn: Date): string {
  return EFFECTIVE_FORMAT.format(effectiveOn);
}

/** Why these facts cannot compose the email, or null. Never quotes a value. */
export function termsChangedFactsProblem(f: TermsChangedFacts): string | null {
  if (typeof f.termsDate !== "string" || f.termsDate !== f.termsDate.trim() || !TERMS_DATE.test(f.termsDate)) {
    return "needs the terms date as one short line";
  }
  if (!(f.effectiveOn instanceof Date) || Number.isNaN(f.effectiveOn.getTime())) return "needs the day the terms apply";
  if (!isTermsLinkOnly(f.termsUrl)) return "carries only the https /terms link";
  return null;
}

export function termsChangedCopy(f: TermsChangedFacts): { subject: string; text: string } {
  const problem = termsChangedFactsProblem(f);
  if (problem) throw new Error(`terms_changed ${problem}.`);
  const L = TERMS_CHANGED_LINES;
  const lines = [
    L.first,
    "",
    L.dated.replace("{termsDate}", f.termsDate),
    L.applies.replace("{effectiveDate}", formatEffectiveOn(f.effectiveOn)),
    "",
    L.read,
    f.termsUrl,
    "",
    L.cancel,
    "",
    L.reply,
  ];
  return { subject: L.subject, text: lines.join("\n") };
}

export interface TermsChangedInput extends TermsChangedFacts {
  /** The owner's account address. The only recipient. */
  readonly ownerAccountEmail: string;
}

/** Builds the message. Sends nothing. */
export function buildTermsChangedEmail(input: TermsChangedInput): TermsChangedMessage {
  const { ownerAccountEmail, ...facts } = input;
  const { subject, text } = termsChangedCopy(facts);
  return { to: ownerAccountEmail, replyTo: supportReplyToOf(), template: "terms_changed", data: { ...facts, subject, text } };
}

const MESSAGE_KEYS = ["data", "replyTo", "template", "to"];
const DATA_KEYS = ["effectiveOn", "subject", "termsDate", "termsUrl", "text"];

const sameKeys = (o: object, keys: readonly string[]) => JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());

/**
 * Why this message may not be delivered, ignoring the approval gate, or
 * null. Exactly the declared fields, past a cast too; `to` one plain
 * address; Reply-To the support inbox exactly; the subject and text exactly
 * the composition of the facts. Never quotes a value.
 */
export function termsChangedProblemOf(message: TermsChangedMessage): string | null {
  const invalid = (why: string) => `The terms_changed template ${why}.`;
  if (!sameKeys(message, MESSAGE_KEYS)) return invalid("carries exactly to, replyTo, template and data");
  if (!isSingleAddress(message.to.trim())) return invalid("goes to one plain account address");
  const data = message.data as unknown;
  if (data === null || typeof data !== "object" || !sameKeys(data, DATA_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = message.data;
  const problem = termsChangedFactsProblem(d);
  if (problem) return invalid(problem);
  if (message.replyTo !== supportReplyToOf()) return invalid("replies to the support inbox and nothing else");
  const composed = termsChangedCopy(d);
  if (composed.subject !== d.subject || composed.text !== d.text) return invalid("carries exactly the composed words for its facts");
  return null;
}

export interface TermsChangedPlan {
  /** One message per distinct owner account address, in input order. Never sent by this module. */
  readonly messages: readonly TermsChangedMessage[];
  /** Addresses left out, with a reason that never quotes the address. */
  readonly skipped: readonly { readonly index: number; readonly reason: "not_one_plain_address" | "duplicate" }[];
}

/**
 * The dry-run path: the messages a Terms change would queue, one per distinct
 * owner account address. Pure: it reads nothing, writes nothing, and has no
 * send or outbox call, so running it can never contact an owner. Throws when
 * the facts cannot compose the email (before any message is built).
 */
export function planTermsChangedNotices(ownerAccountEmails: readonly string[], facts: TermsChangedFacts): TermsChangedPlan {
  const problem = termsChangedFactsProblem(facts);
  if (problem) throw new Error(`terms_changed ${problem}.`);
  const messages: TermsChangedMessage[] = [];
  const skipped: { index: number; reason: "not_one_plain_address" | "duplicate" }[] = [];
  const seen = new Set<string>();
  ownerAccountEmails.forEach((raw, index) => {
    const address = typeof raw === "string" ? raw.trim() : "";
    if (!address || !isSingleAddress(address)) return void skipped.push({ index, reason: "not_one_plain_address" });
    const key = address.toLowerCase();
    if (seen.has(key)) return void skipped.push({ index, reason: "duplicate" });
    seen.add(key);
    messages.push(buildTermsChangedEmail({ ...facts, ownerAccountEmail: address }));
  });
  return { messages, skipped };
}
