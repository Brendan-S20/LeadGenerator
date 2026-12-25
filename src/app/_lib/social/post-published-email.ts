import { plainName } from "../review-replies/email";
import { noticeDate } from "../sites/rebuilt-notice";

/**
 * The "we published a post" email, as words only. The wording is approved;
 * sending it is not. Nothing calls this: there is no notice kind, outbox row
 * or provider template for it, and `socialPostNoticeReady` stays false.
 */

const APPROVAL_SENTENCES = {
  owner: "You approved this post.",
  auto_post: "Your auto-post setting approved this post.",
} as const;

export interface PostPublishedEmailInput {
  readonly businessName: string;
  readonly publishedAt: Date;
  readonly approvedBy: keyof typeof APPROVAL_SENTENCES;
  /** `https://` and the control domain, as the other owner emails link. */
  readonly siteOrigin: string;
  /** When the email is written. The year shows only when the post's differs. */
  readonly now?: Date;
  readonly timeZone?: string;
}

function historyLink(siteOrigin: string): string {
  const url = new URL("/account/social/posts", siteOrigin);
  if (url.protocol !== "https:") throw new Error("siteOrigin must be an https address");
  return url.toString();
}

export function renderPostPublishedEmail(input: PostPublishedEmailInput): { readonly subject: string; readonly text: string } {
  const name = plainName(input.businessName);
  if (!Object.prototype.hasOwnProperty.call(APPROVAL_SENTENCES, input.approvedBy)) throw new Error("approvedBy must be owner or auto_post");
  const when = noticeDate(input.publishedAt, input.now ?? input.publishedAt, input.timeZone);
  const text = [
    "Hi,",
    "",
    `On ${when}, we published a post on the Google Business Profile for ${name}. ${APPROVAL_SENTENCES[input.approvedBy]}`,
    "",
    `You can read it under "Post history", and turn posting off at any time, here: ${historyLink(input.siteOrigin)}`,
    "",
    "Turning posting off stops new posts to every account you connected. Posts already up stay up until you delete them.",
    "",
  ].join("\n");
  return { subject: `We published a post on Google for ${name}`, text };
}
