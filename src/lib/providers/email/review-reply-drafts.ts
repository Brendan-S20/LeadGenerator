import { isSingleAddress, watchedReplyToOf, WATCHED_REPLY_TO_ENV, type EmailMessage } from "./templates";

/**
 * Issue #69: the owner's digest of new review reply drafts,
 * `review_reply_drafts`. Payload copy like the other customer notices: the
 * subject and text come from the app's copy module
 * (`src/app/_lib/review-replies/email.ts`) and ride through verbatim; this
 * file holds no sentence of them.
 *
 * What the message may carry: the business name (from `business_facts`), the
 * tenant slug, the count of new drafts and the /account link. Never a review's
 * text, never a reviewer's name and never a draft: those are Business Profile
 * Content or derived from it, and a mailed copy is outside the 30-day purge
 * (INV-6).
 *
 * THE GATE. `REVIEW_REPLY_DIGEST_APPROVED` is false until compliance approves
 * the wording and amends INV-8 to admit this template. Until then every send
 * refuses with `notice_unapproved` (`./validate.ts`), in the fake and over SMTP
 * alike, after the payload checks.
 */
export const REVIEW_REPLY_DIGEST_APPROVED = false as boolean;

export const REVIEW_REPLY_DIGEST_MAX = 100;

export interface ReviewReplyDraftsEmailData {
  readonly businessName: string;
  readonly tenantSlug: string;
  /** How many new drafts wait, 1 to `REVIEW_REPLY_DIGEST_MAX`. */
  readonly count: number;
  /** The owner's /account link, https, and it must appear in `text`. */
  readonly accountUrl: string;
  readonly subject: string;
  readonly text: string;
}

const MESSAGE_KEYS = ["data", "replyTo", "template", "to"];
const DATA_KEYS = ["accountUrl", "businessName", "count", "subject", "tenantSlug", "text"];

const sameKeys = (o: object, keys: readonly string[]) => JSON.stringify(Object.keys(o).sort()) === JSON.stringify(keys);

/**
 * Why this digest may not be delivered, ignoring the approval gate, or null.
 * Never quotes a value. Reply-To is the watched `NORTHLIGHT_REPLY_TO`, read
 * now, with no fallback (compliance C7 on #69: an owner who answers "don't
 * post that" reaches a person).
 */
export function reviewReplyDraftsProblemOf(
  message: Extract<EmailMessage, { template: "review_reply_drafts" }>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  if (!sameKeys(message, MESSAGE_KEYS)) return "The review_reply_drafts template carries exactly to, replyTo, template and data.";
  const expected = watchedReplyToOf(env);
  if (expected === null) return `${WATCHED_REPLY_TO_ENV} is not set to one plain address, so no review_reply_drafts email can be sent.`;
  if (message.replyTo !== expected) return `The review_reply_drafts template replies only to ${WATCHED_REPLY_TO_ENV}.`;
  if (!isSingleAddress(message.to.trim())) return "The review_reply_drafts template goes to one plain account address.";
  const d = message.data;
  if (!d || typeof d !== "object" || !sameKeys(d, DATA_KEYS)) return "The review_reply_drafts template carries only its approved fields.";
  if (typeof d.businessName !== "string" || d.businessName.trim().length === 0 || /[\r\n<>]/.test(d.businessName)) {
    return "The review_reply_drafts template needs a plain business name.";
  }
  if (!Number.isInteger(d.count) || d.count < 1 || d.count > REVIEW_REPLY_DIGEST_MAX) return "The review_reply_drafts template needs a count of new drafts.";
  let url: URL;
  try {
    url = new URL(d.accountUrl);
  } catch {
    return "The review_reply_drafts template needs an https account link.";
  }
  if (url.protocol !== "https:" || !url.pathname.startsWith("/account")) return "The review_reply_drafts template needs an https account link.";
  if (typeof d.subject !== "string" || d.subject.trim().length === 0 || /[\r\n]/.test(d.subject)) return "The review_reply_drafts template needs a one-line subject.";
  if (typeof d.text !== "string" || !d.text.includes(d.accountUrl)) return "The review_reply_drafts template needs its account link, in the text.";
  return null;
}
