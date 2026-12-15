import { supportReplyToOf } from "./support-inbox";
import { isSingleAddress, type EmailMessage } from "./templates";

/**
 * Issue #64: the owner's "we changed your Google profile" email (INV-2, Terms
 * section 3). The words are composed by `app/_lib/gbp/change-notice.ts`.
 *
 * THE GATE. The INV-8 amendment (2026-12-15) and the wording approval (Brendan via SIC,
 * 2026-12-15 10:11 AM ET) are recorded in docs/03. Still false: the send is one
 * attempt with no durable retry. Until then every send refuses with `notice_unapproved`.
 */
export const GBP_CHANGE_NOTICE_APPROVED = false as boolean;

export interface GbpChangeNoticeEmailData {
  readonly subject: string;
  readonly text: string;
}

export type GbpChangeNoticeMessage = Extract<EmailMessage, { template: "gbp_profile_changed" }>;

/** Why this message may not be delivered, ignoring the approval gate, or null. Never quotes a value. */
export function gbpChangeNoticeProblemOf(message: GbpChangeNoticeMessage): string | null {
  const invalid = (why: string) => `The gbp_profile_changed template ${why}.`;
  if (Object.keys(message).sort().join() !== "data,replyTo,template,to") return invalid("carries exactly to, replyTo, template and data");
  if (!isSingleAddress(message.to.trim())) return invalid("goes to one plain account address");
  if (Object.keys(message.data).sort().join() !== "subject,text") return invalid("carries exactly a subject and a text");
  if (message.replyTo !== supportReplyToOf()) return invalid("replies to the support inbox");
  return null;
}
