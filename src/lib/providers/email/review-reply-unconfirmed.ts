import { supportReplyToOf } from "./support-inbox";
import { isSingleAddress, type EmailMessage } from "./templates";

/**
 * Issue #69: the owner's "we couldn't confirm your Google reply posted" email,
 * for an owner who disconnected or turned drafted replies off while a send was
 * unconfirmed. The words are composed by `app/_lib/review-replies/email.ts`
 * (`renderUnconfirmedNotice`); this file holds no sentence of them.
 *
 * THE GATE. `REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED` is false. The words are
 * approved; approval of words is not approval to send. Until then every send
 * refuses with `notice_unapproved` (`./validate.ts`), in the fake and over SMTP
 * alike, after the payload checks.
 */
export const REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED = false as boolean;

export interface ReviewReplyUnconfirmedEmailData {
  readonly subject: string;
  readonly text: string;
}

export type ReviewReplyUnconfirmedMessage = Extract<EmailMessage, { template: "review_reply_unconfirmed" }>;

/** Why this message may not be delivered, ignoring the approval gate, or null. Never quotes a value. */
export function reviewReplyUnconfirmedProblemOf(message: ReviewReplyUnconfirmedMessage): string | null {
  const invalid = (why: string) => `The review_reply_unconfirmed template ${why}.`;
  if (Object.keys(message).sort().join() !== "data,replyTo,template,to") return invalid("carries exactly to, replyTo, template and data");
  if (!isSingleAddress(message.to.trim())) return invalid("goes to one plain account address");
  if (Object.keys(message.data).sort().join() !== "subject,text") return invalid("carries exactly a subject and a text");
  if (typeof message.data.subject !== "string" || message.data.subject.trim().length === 0 || /[\r\n]/.test(message.data.subject)) return invalid("needs a one-line subject");
  if (message.replyTo !== supportReplyToOf()) return invalid("replies to the support inbox");
  return null;
}
