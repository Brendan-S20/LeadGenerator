import { EMAIL_FOOTER } from "@/app/_lib/photos/copy";

/**
 * Issue #56: the email an operator sends a /start requester with the preview
 * link, from the support inbox, only when the operator clicks send. Nothing
 * sends it automatically.
 *
 * NOT APPROVED. It is a customer email (hive rule 6), so the compliance
 * officer reviews the wording and rules whether a preview the requester asked
 * for is transactional (docs/03, ruling 2026-09-29 sprint kk, F1), and Brendan
 * approves it, before this turns on. While it is false the send action
 * refuses and the console says why. The words below are the draft for that
 * review; the link is the only thing filled in besides the two names.
 */
export const PREVIEW_LINK_EMAIL_APPROVED = false as boolean;

export interface PreviewLinkEmailInput {
  readonly ownerName: string;
  readonly businessName: string;
  readonly link: string;
}

/** One line, so a typed name can never break the subject or start a header. */
function oneLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

export function previewLinkEmail(input: PreviewLinkEmailInput): { subject: string; text: string } {
  const business = oneLine(input.businessName);
  const owner = oneLine(input.ownerName);
  return {
    subject: `Your CustomerReady preview for ${business}`,
    text: [
      `Hi ${owner},`,
      "",
      `You asked us to build a website for ${business}. Here is a private preview of it:`,
      "",
      input.link,
      "",
      "Only people with this link can see it, and it works for 30 days. Nothing about it is public, and nothing is charged.",
      "",
      "If a fact on it is wrong, reply to this email and tell us.",
      "",
      EMAIL_FOOTER,
    ].join("\n"),
  };
}
