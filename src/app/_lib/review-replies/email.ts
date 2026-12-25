import type { TransactionalEmail } from "@/lib/providers/types";
import { watchedReplyToOf, type EmailMessage } from "@/lib/providers/email/templates";
import { REVIEW_REPLY_DIGEST_MAX } from "@/lib/providers/email/review-reply-drafts";
import { EMAIL_FOOTER } from "../photos/copy";
import { escapeHtml } from "../photos/html";
import { noticeDate } from "../sites/rebuilt-notice";
import { DEFAULT_TIME_ZONE } from "@/lib/geo/us-states";
import { refuseSampleTenant } from "../samples/refuse";
import { REVIEW_REPLIES_LIVE } from "./flag";

/**
 * Issue #69: the owner emails of the reply feature. Brendan approved the
 * digest's subject and first line, and the posted notice's turn-off line, on
 * 2026-12-23 (docs/03, same date). Approval of words is not approval to send.
 *
 * 1. The digest of new drafts. Sent through the transactional provider as
 *    `review_reply_drafts`, whose send refuses with `notice_unapproved` while
 *    `REVIEW_REPLY_DIGEST_APPROVED` is false. `sendReplyDigest` also refuses
 *    with the feature flag off, before it builds a message.
 * 2. The posted notice, INV-2 and Terms section 3: within 48 hours of every
 *    reply we post. The owner notice outbox hands it to `review_reply_posted`,
 *    whose send refuses with `notice_unapproved` while
 *    `REVIEW_REPLY_POSTED_NOTICE_APPROVED` is false.
 *
 * 3. The unconfirmed notice, for an owner who disconnected or turned drafted
 *    replies off while a send was unconfirmed. Words approved 2026-12-25, used
 *    exactly. Held by `REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED`, false.
 *
 * No email carries a review's text, a reviewer's name or the reply: the
 * owner reads those in /account. Mailing them would copy Business Profile
 * Content outside the purge (INV-6).
 */

export interface DigestInput {
  readonly businessName: string;
  readonly count: number;
  /** An absolute https URL to the replies section of /account. */
  readonly accountUrl: string;
}

export function plainName(name: string): string {
  const n = name.trim();
  if (n.length < 1 || n.length > 80 || /[\r\n<>]/.test(n)) throw new Error("businessName must be one plain line");
  return n;
}

function accountLink(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== "https:" || !url.pathname.startsWith("/account")) throw new Error("accountUrl must be an https /account link");
  return url.toString();
}

export function renderDigest(input: DigestInput): { subject: string; text: string } {
  const name = plainName(input.businessName);
  if (!Number.isInteger(input.count) || input.count < 1) throw new Error("a digest needs at least one draft");
  const n = Math.min(input.count, REVIEW_REPLY_DIGEST_MAX);
  const link = accountLink(input.accountUrl);
  const subject = n === 1 ? `A reply is ready for a Google review` : `Replies are ready for ${n} Google reviews`;
  const text = [
    "Hi,",
    "",
    n === 1
      ? `${name} has a Google review with no reply yet. We drafted a reply to it.`
      : `${name} has ${n} Google reviews with no reply yet. We drafted a reply to each one.`,
    "",
    "Nothing goes on Google until you approve it. Read, change, approve or skip each reply in your account:",
    link,
    "",
    EMAIL_FOOTER,
    "",
  ].join("\n");
  return { subject, text };
}

export function digestMessage(args: DigestInput & { readonly to: string; readonly replyTo: string; readonly tenantSlug: string }): EmailMessage {
  const { subject, text } = renderDigest(args);
  return {
    to: args.to,
    replyTo: args.replyTo,
    template: "review_reply_drafts",
    data: {
      businessName: plainName(args.businessName),
      tenantSlug: args.tenantSlug,
      count: Math.min(args.count, REVIEW_REPLY_DIGEST_MAX),
      accountUrl: accountLink(args.accountUrl),
      subject,
      text,
    },
  };
}

export type DigestResult = { readonly sent: true } | { readonly sent: false; readonly reason: "flag_off" | "no_recipient" | "no_reply_to" | "nothing_new" | "failed" };

/**
 * Sends the digest through the transactional provider. Refuses with the flag
 * off before building anything. A provider refusal (today, always
 * `notice_unapproved`) comes back as `failed` and is never retried here.
 */
export async function sendReplyDigest(
  args: DigestInput & { readonly to: string | null; readonly tenantSlug: string },
  deps: { readonly email: TransactionalEmail; readonly enabled?: boolean; readonly env?: Readonly<Record<string, string | undefined>> },
): Promise<DigestResult> {
  if (!(deps.enabled ?? REVIEW_REPLIES_LIVE)) return { sent: false, reason: "flag_off" };
  if (args.count < 1) return { sent: false, reason: "nothing_new" };
  if (!args.to || !args.to.includes("@")) return { sent: false, reason: "no_recipient" };
  const replyTo = watchedReplyToOf(deps.env ?? process.env);
  if (replyTo === null) return { sent: false, reason: "no_reply_to" };
  try {
    // A sample tenant is never emailed (the refuse guard on every transactional send).
    refuseSampleTenant(args.tenantSlug, "transactional_email");
    await deps.email.send(digestMessage({ ...args, to: args.to, replyTo }));
    return { sent: true };
  } catch {
    return { sent: false, reason: "failed" };
  }
}

export interface PostedNoticeInput {
  readonly businessName: string;
  readonly postedAt: Date;
  readonly accountUrl: string;
  readonly now?: Date;
  readonly timeZone?: string;
}

/** INV-2: the notice for a reply we posted. Sent only through the gated template; see the file comment. */
export function renderPostedNotice(input: PostedNoticeInput): { subject: string; text: string; html: string } {
  const name = plainName(input.businessName);
  const link = accountLink(input.accountUrl);
  const when = noticeDate(input.postedAt, input.now ?? input.postedAt, input.timeZone);
  const subject = `We posted your reply on Google for ${name}`;
  const body = `On ${when}, we posted the reply you approved to a review on the Google Business Profile for ${name}. We posted the words you approved and nothing else.`;
  const off = "The reply is on your Google Business Profile. You turned on drafted replies in your account, and you can turn them off there at any time:";
  const text = ["Hi,", "", body, "", `${off} ${link}`, "", EMAIL_FOOTER, ""].join("\n");
  const html = [
    `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a">`,
    `<p>Hi,</p>`,
    `<p>${escapeHtml(body)}</p>`,
    `<p>${escapeHtml(off)} <a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
    `<p style="color:#555;font-size:14px">${escapeHtml(EMAIL_FOOTER)}</p>`,
    `</body></html>`,
    "",
  ].join("\n");
  return { subject, text, html };
}

export interface UnconfirmedNoticeInput {
  readonly businessName: string;
  readonly sentAt: Date;
  readonly now?: Date;
  readonly timeZone?: string;
}

/** Approved words: change none of them without a new approval. Sent only through the gated template. */
export function renderUnconfirmedNotice(input: UnconfirmedNoticeInput): { subject: string; text: string; html: string } {
  const name = plainName(input.businessName);
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const day = noticeDate(input.sentAt, input.now ?? input.sentAt, timeZone);
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(input.sentAt);
  const subject = `We couldn't confirm your Google reply posted for ${name}`;
  const paragraphs = [
    "Hi,",
    `You approved a reply to a review on the Google Business Profile for ${name}. We sent it to Google on ${day} at ${time} and did not get a clear answer, so your reply may or may not be there.`,
    "Please look at your reviews on Google. If the reply is there, you don't need to do anything. If it isn't, you can post it yourself on Google.",
    "Because you disconnected your profile or turned drafted replies off, we will not check again while they are off. We will not send it again unless you approve it again.",
  ];
  const text = [...paragraphs, EMAIL_FOOTER].join("\n\n") + "\n";
  const html = [
    `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1a1a1a">`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p style="color:#555;font-size:14px">${escapeHtml(EMAIL_FOOTER)}</p>`,
    `</body></html>`,
    "",
  ].join("\n");
  return { subject, text, html };
}
