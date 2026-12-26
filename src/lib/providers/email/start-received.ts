import { supportReplyToOf } from "./support-inbox";
import { isSingleAddress, type EmailMessage } from "./templates";

/**
 * The automatic answer to a stored /start request, to the address typed into
 * the form. Transactional (INV-8). The words are fixed and approved by Brendan
 * (2026-12-26), and the send gate refuses any others, so nothing a sender
 * typed can ride in it. That matters because the address may belong to
 * someone who never used the form. Who gets one, and how often, is
 * `src/app/_lib/intake/confirmation.ts`.
 */
export const START_RECEIVED_SUBJECT = "We have your request";
export const START_RECEIVED_TEXT = [
  "We got your request for a CustomerReady site. A person will read it and reply by email within 2 business days (Monday to Friday, not counting US federal holidays).",
  "Sending it was free. If you did not send it, you can ignore this email.",
  "CustomerReady, a product of The North Consulting, 2222 West Grand River Avenue STE A, Okemos, MI 48864",
].join("\n\n");

export interface StartReceivedEmailData {
  readonly subject: string;
  readonly text: string;
}

export type StartReceivedMessage = Extract<EmailMessage, { template: "start_received" }>;

export function buildStartReceivedEmail(to: string): StartReceivedMessage {
  return { to, replyTo: supportReplyToOf(), template: "start_received", data: { subject: START_RECEIVED_SUBJECT, text: START_RECEIVED_TEXT } };
}

/** Why this message may not be delivered, or null. Never quotes a value. */
export function startReceivedProblemOf(message: StartReceivedMessage): string | null {
  const invalid = (why: string) => `The start_received template ${why}.`;
  if (Object.keys(message).sort().join() !== "data,replyTo,template,to") return invalid("carries exactly to, replyTo, template and data");
  if (!isSingleAddress(message.to.trim())) return invalid("goes to one plain address");
  if (Object.keys(message.data).sort().join() !== "subject,text") return invalid("carries exactly a subject and a text");
  if (message.data.subject !== START_RECEIVED_SUBJECT || message.data.text !== START_RECEIVED_TEXT) return invalid("carries exactly the approved words");
  if (message.replyTo !== supportReplyToOf()) return invalid("replies to the support inbox");
  return null;
}
