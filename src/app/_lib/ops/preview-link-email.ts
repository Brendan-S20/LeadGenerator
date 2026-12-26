import { EMAIL_FOOTER } from "@/app/_lib/photos/copy";
import { BUILT_SITE_LISTING } from "@/app/_lib/publish/copy";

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
 *
 * Issue #128 follow-up: the draft said the preview was private and that
 * nothing about it was public. Since PUBLISH_LIVE, an unclaimed tenant may be
 * published on customerready.app (ADR-0034 decision 11), so the email now says
 * only what is true of every such site: each page sends noindex
 * (no unpaid site is ever listed, `siteListed`, and the share-token preview is noindex too).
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
      `You asked us to build a website for ${business}. Here is a preview of it:`,
      "",
      input.link,
      "",
      `This link works for 30 days, and nothing is charged. ${BUILT_SITE_LISTING}`,
      "",
      "If a fact on it is wrong, reply to this email and tell us.",
      "",
      EMAIL_FOOTER,
    ].join("\n"),
  };
}
