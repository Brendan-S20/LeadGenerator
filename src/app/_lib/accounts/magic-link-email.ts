import type { EmailMessage } from "@/lib/providers/email";
import { supportReplyToOf } from "@/lib/providers/email/support-inbox";
import { mintMagicLinkToken, MAGIC_LINK_TTL_SECONDS } from "./magic-link";
import { composeMagicLinkEmail } from "./notices";

export type MagicLinkMessage = Extract<EmailMessage, { readonly template: "magic_link" }>;

/**
 * The one way a sign-in email is built: mint the token, build the link on the
 * caller's origin, compose the approved `magic_link` wording around it:
 * version 2, "It works once and expires in ..." (INV-28 ruling 2026-09-27,
 * sprint gg, item 4; pinned 6ba41739...). Used by the claim flow and by the
 * console's resend (slice 6d, L8), so both send the same approved words, and
 * the claim page's sent state says the same works-once sentence.
 *
 * The link is a credential: this returns it inside the message for the
 * provider and nowhere else. Never log the result, never write it to
 * `ops_audit`, never show it to an operator.
 *
 * Reply-To is the support inbox (`supportReplyToOf`: `NORTHLIGHT_REPLY_TO`,
 * else support@), issue #83: a reader who answers a sign-in email reaches a
 * person.
 *
 * Throws when the magic link secret is missing (`mintMagicLinkToken`) or a
 * fact is missing (`NoticeCompositionError`); either way nothing is sent.
 */
export async function buildMagicLinkMessage(args: {
  readonly email: string;
  readonly slug: string;
  /** From confirmed business facts, never typed. */
  readonly businessName: string;
  /** The origin the link is built against, e.g. the request's own. */
  readonly origin: string;
  readonly now?: Date;
  /** Where the reply-to inbox is read. Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}): Promise<MagicLinkMessage> {
  const now = args.now ?? new Date();
  const token = await mintMagicLinkToken(args.email, args.slug, { now });
  const linkUrl = `${args.origin}/account/verify?token=${encodeURIComponent(token)}`;
  const copy = composeMagicLinkEmail({ businessName: args.businessName, linkUrl });
  return {
    to: args.email,
    replyTo: supportReplyToOf(args.env ?? process.env),
    template: "magic_link",
    data: {
      businessName: args.businessName,
      linkUrl,
      expiresAt: new Date(now.getTime() + MAGIC_LINK_TTL_SECONDS * 1000),
      subject: copy.subject,
      text: copy.text,
    },
  };
}
