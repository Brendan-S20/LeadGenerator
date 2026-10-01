/**
 * The owner's `lead_received` email, version 1 (LF3, docs/03 ruling
 * 2026-10-01, sprint ll1, Part 2). A visitor sent a quote request through the
 * owner's live site form; this tells the owner, at his account address only.
 *
 * THE WORDS ARE A DRAFT. LF3 fixes the shape (plain text, a fixed first line,
 * the fields as entered and escaped, one tokenless account link) and growth
 * writes the lines, which compliance pins. Until a pin exists,
 * `LEAD_RECEIVED_APPROVED` is false and every send refuses with
 * `notice_unapproved` (`./validate.ts`), in the fake and over SMTP alike.
 * Building is allowed, so the platform can compose and test it. The form is
 * switched off today, so nothing calls this yet.
 *
 * ESCAPING. The visitor's words are data, never layout. A one-line field loses
 * every control, line or paragraph separator and bidirectional override, and
 * its whitespace runs collapse to one space. The message keeps its line breaks
 * and every line is quoted with "> ", so no line a visitor types can pass for
 * one of ours (the first line, a label, the account link). The subject is
 * fixed and carries nothing the visitor typed.
 *
 * THE LINK. One: the owner's account page, `LEAD_RECEIVED_ACCOUNT_PATH`, with
 * no query, fragment or credentials, so no `/u/`, `?k=` or tokened link can be
 * built (the B2 rule).
 *
 * REPLY-TO. The requester's email, trimmed, only when it is one plain address.
 * Otherwise none. The message never goes to it: `to` is the owner's account
 * address, and the gate refuses a `to` equal to the requester's address.
 */

import { LEAD_EXTRA_FIELDS, LEAD_FIELD_SPECS } from "@/lib/schemas/lead";
import type { TransactionalEmail } from "../types";
import { isSingleAddress, type EmailMessage, type LeadReceivedEmailData } from "./templates";

export const LEAD_RECEIVED_VERSION = 1 as const;

/** Compliance's approval to send. False until growth's lines are pinned under LF3 and the form may go live (LF1 to LF10). */
export const LEAD_RECEIVED_APPROVED = false;

/** The one link the email carries: the owner's account page. */
export const LEAD_RECEIVED_ACCOUNT_PATH = "/account";

/** LF3's fixed first line. */
export const LEAD_RECEIVED_FIRST_LINE = "This came from the quote form on your website.";

export const LEAD_RECEIVED_SUBJECT = "New quote request from your website";

const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;

/** Controls, line and paragraph separators, and bidirectional overrides and isolates. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** One line of visitor text: no control or direction character, whitespace runs collapsed, trimmed. */
export function oneLine(value: string): string {
  return value.replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
}

/** A visitor's block of text: line breaks kept, every other unsafe character a space, each line quoted. */
export function quotedBlock(value: string): string[] {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => `> ${line.replace(UNSAFE, " ").replace(/[ \t]+$/, "")}`.trimEnd());
}

/** The account link rule: http or https, the account path, nothing else. */
export function isAccountLinkOnly(link: unknown): link is string {
  if (typeof link !== "string") return false;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password || url.search || url.hash) return false;
  return url.pathname === LEAD_RECEIVED_ACCOUNT_PATH && link === `${url.origin}${LEAD_RECEIVED_ACCOUNT_PATH}`;
}

/** The facts the email is composed from: everything in the payload but the words. */
export type LeadReceivedFacts = Omit<LeadReceivedEmailData, "subject" | "text">;

/** Why these facts cannot compose the email, or null. Never quotes a value. */
export function leadReceivedFactsProblem(f: LeadReceivedFacts): string | null {
  const text = (v: unknown, max: number, min = 1) => typeof v === "string" && oneLine(v).length >= min && [...v].length <= max;
  if (typeof f.tenantSlug !== "string" || !SLUG.test(f.tenantSlug)) return "needs a tenant slug";
  if (!text(f.businessName, 200)) return "needs the business name";
  if (!(f.receivedAt instanceof Date) || Number.isNaN(f.receivedAt.getTime())) return "needs the time it was received";
  if (!text(f.name, LEAD_FIELD_SPECS.name.maxLength)) return "needs the requester's name";
  if (!text(f.phone, LEAD_FIELD_SPECS.phone.maxLength)) return "needs the requester's phone";
  if (f.email !== null && !text(f.email, LEAD_FIELD_SPECS.email.maxLength)) return "carries an email only as text within its limit";
  if (f.message !== null && (typeof f.message !== "string" || [...f.message].length > LEAD_FIELD_SPECS.message.maxLength)) {
    return "carries a message only as text within its limit";
  }
  if (f.extra === null || typeof f.extra !== "object" || Array.isArray(f.extra)) return "carries extra fields as an object";
  for (const [key, value] of Object.entries(f.extra)) {
    if (!(LEAD_EXTRA_FIELDS as readonly string[]).includes(key)) return "carries only the pack's extra fields";
    if (!text(value, LEAD_FIELD_SPECS[key as (typeof LEAD_EXTRA_FIELDS)[number]].maxLength, 0)) return "carries extra fields as text within their limits";
  }
  if (!isAccountLinkOnly(f.accountUrl)) return "carries only the account link";
  return null;
}

/** The requester's address for Reply-To, or null: trimmed, and only when it is one plain address. */
export function requesterReplyTo(email: string | null): string | null {
  if (email === null) return null;
  const trimmed = email.trim();
  return isSingleAddress(trimmed) ? trimmed : null;
}

/** The subject and plain text for these facts. Throws, and nothing is built, on facts that cannot compose. */
export function leadReceivedCopy(f: LeadReceivedFacts): { subject: string; text: string } {
  const problem = leadReceivedFactsProblem(f);
  if (problem) throw new Error(`lead_received ${problem}.`);
  const replyTo = requesterReplyTo(f.email);
  const lines = [
    LEAD_RECEIVED_FIRST_LINE,
    "",
    `${oneLine(f.businessName)} got this request.`,
    "",
    `${LEAD_FIELD_SPECS.name.labelStem}: ${oneLine(f.name)}`,
    `${LEAD_FIELD_SPECS.phone.labelStem}: ${oneLine(f.phone)}`,
  ];
  if (f.email !== null && oneLine(f.email) !== "") lines.push(`${LEAD_FIELD_SPECS.email.labelStem}: ${oneLine(f.email)}`);
  for (const key of LEAD_EXTRA_FIELDS) {
    const value = f.extra[key];
    if (value !== undefined && oneLine(value) !== "") lines.push(`${LEAD_FIELD_SPECS[key].labelStem}: ${oneLine(value)}`);
  }
  if (f.message !== null && f.message.trim() !== "") lines.push(LEAD_FIELD_SPECS.message.labelStem, ...quotedBlock(f.message));
  lines.push(
    "",
    replyTo
      ? "If you reply to this email, your reply goes to the email address they gave."
      : "They did not give an email address that works. Call or text the number above to reply.",
    "",
    "See your requests in your account:",
    f.accountUrl,
  );
  return { subject: LEAD_RECEIVED_SUBJECT, text: lines.join("\n") };
}

export interface LeadReceivedInput extends LeadReceivedFacts {
  /** The tenant owner's account address. The only recipient. */
  readonly ownerAccountEmail: string;
}

/** The message for one request. Throws on facts that cannot compose or an owner address that is not one plain address. */
export function buildLeadReceivedEmail(input: LeadReceivedInput): EmailMessage {
  const { ownerAccountEmail, ...facts } = input;
  const to = ownerAccountEmail.trim();
  if (!isSingleAddress(to)) throw new Error("lead_received goes to one plain account address.");
  const { subject, text } = leadReceivedCopy(facts);
  const replyTo = requesterReplyTo(facts.email);
  const data: LeadReceivedEmailData = { ...facts, extra: { ...facts.extra }, subject, text };
  return replyTo ? { to, replyTo, template: "lead_received", data } : { to, template: "lead_received", data };
}

/**
 * Builds and sends through the transactional sender, and nothing else: the
 * parameter is a `TransactionalEmail`, so an outbound provider cannot be
 * passed (INV-8, LF3). Refused with `notice_unapproved` while
 * `LEAD_RECEIVED_APPROVED` is false.
 */
export async function sendLeadReceivedEmail(sender: TransactionalEmail, input: LeadReceivedInput): Promise<void> {
  await sender.send(buildLeadReceivedEmail(input));
}
