import { supportReplyToOf } from "./support-inbox";
import { isSingleAddress, type EmailMessage } from "./templates";

/**
 * Issue #69: the owner's "we posted your reply on Google" email (INV-2, Terms
 * section 3: within 48 hours of every change we make on the owner's behalf).
 * The words are composed by `app/_lib/review-replies/email.ts`
 * (`renderPostedNotice`); this file holds no sentence of them.
 *
 * THE GATE. `REVIEW_REPLY_POSTED_NOTICE_APPROVED` is false until compliance
 * approves the wording and amends INV-8 to admit this template (the same
 * amendment #64's change notice needed, docs/03). Until then every send
 * refuses with `notice_unapproved` (`./validate.ts`), in the fake and over SMTP
 * alike, after the payload checks.
 */
export const REVIEW_REPLY_POSTED_NOTICE_APPROVED = false as boolean;

export interface ReviewReplyPostedEmailData {
  readonly subject: string;
  readonly text: string;
}

export type ReviewReplyPostedMessage = Extract<EmailMessage, { template: "review_reply_posted" }>;

/** Why this message may not be delivered, ignoring the approval gate, or null. Never quotes a value. */
export function reviewReplyPostedProblemOf(message: ReviewReplyPostedMessage): string | null {
  const invalid = (why: string) => `The review_reply_posted template ${why}.`;
  if (Object.keys(message).sort().join() !== "data,replyTo,template,to") return invalid("carries exactly to, replyTo, template and data");
  if (!isSingleAddress(message.to.trim())) return invalid("goes to one plain account address");
  if (Object.keys(message.data).sort().join() !== "subject,text") return invalid("carries exactly a subject and a text");
  if (typeof message.data.subject !== "string" || message.data.subject.trim().length === 0 || /[\r\n]/.test(message.data.subject)) return invalid("needs a one-line subject");
  if (message.replyTo !== supportReplyToOf()) return invalid("replies to the support inbox");
  return null;
}
