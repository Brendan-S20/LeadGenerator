/**
 * Outbound (cold) email templates. INV-8, INV-25.
 *
 * Commercial outbound only. No transactional template ever lands here, and
 * no template here is ever moved to `providers/email/`, because the
 * transactional provider's terms forbid cold outreach. `separation.test.ts`
 * enforces both directions.
 *
 * The union is closed on purpose, the same pattern as `email/templates.ts`:
 * extending it means adding a case below with its own data shape, never
 * widening `data` to a record. A template renders its body as structured
 * blocks only. It cannot author HTML, and it never renders the advertisement
 * disclosure, the postal address, or the unsubscribe link: `composeOutbound`
 * appends those itself, so a copy edit here cannot drop a legal element.
 *
 * COPY STATUS: every word below is PLACEHOLDER pending growth review.
 * Outbound copy is growth's, and INV-25's subject-line rules (no "Re:", no
 * implied prior contact, no fabricated deadline or referral, no token
 * standing in for a fact we do not hold) bind the final wording. A live
 * transport refuses any template whose `copyStatus` is not `approved`.
 */

import type { CopyStatus, SenderIdentity } from "./types";

export interface PreviewInviteData {
  /** The share-token preview link (ADR-0008). Absolute, https. */
  readonly previewUrl: string;
  readonly sender: SenderIdentity;
}

/**
 * Issue #65: the review request and its one reminder, sent for a business to
 * a past customer its owner added in /account. Every value here comes from
 * the owner's own record: the business name on the confirmed facts, the
 * customer's name as the owner typed it, and the Google review link built
 * from the Place ID on record. Identical words for every customer of every
 * business (INV-4): no branch on anything about the customer, no incentive,
 * no draft review text.
 */
export interface ReviewRequestData {
  /** The name the owner gave for this customer, one line. */
  readonly customerName: string;
  /** The business name from the confirmed facts, one line. */
  readonly businessName: string;
  /** Google's own review form for this business. https only; the composer checks the host. */
  readonly reviewUrl: string;
  /**
   * The business's own postal address from its confirmed facts. Under 15
   * U.S.C. 7702(16) the business is the sender whose service the message
   * promotes, so its address is in the footer beside The North's (compliance
   * ruling on #65, item 1). The composer checks it like OUTBOUND_POSTAL_ADDRESS.
   */
  readonly businessAddress: string;
  readonly sender: SenderIdentity;
}

/**
 * The closed union. `to` is the raw recipient; the composer normalizes it and
 * builds the unsubscribe link from the normalized form. The greeting does
 * not use the business name: the template never takes one, so no
 * personalization token can stand in for a fact we do not hold.
 */
export type OutboundTemplateInput =
  | {
      readonly template: "preview_invite";
      readonly to: string;
      readonly data: PreviewInviteData;
    }
  | {
      readonly template: "review_request";
      readonly to: string;
      readonly data: ReviewRequestData;
    }
  | {
      readonly template: "review_reminder";
      readonly to: string;
      readonly data: ReviewRequestData;
    };

export type OutboundTemplateName = OutboundTemplateInput["template"];

export const OUTBOUND_TEMPLATE_NAMES: readonly OutboundTemplateName[] = ["preview_invite", "review_request", "review_reminder"];

const TEMPLATE_NAME_SET: ReadonlySet<string> = new Set<string>(OUTBOUND_TEMPLATE_NAMES);

export function isOutboundTemplateName(value: unknown): value is OutboundTemplateName {
  return typeof value === "string" && TEMPLATE_NAME_SET.has(value);
}

/** The only things a template body may contain. Rendered and escaped by the composer. */
export type BodyBlock =
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "link"; readonly label: string; readonly href: string };

export interface TemplateDefinition<D> {
  readonly copyStatus: CopyStatus;
  subject(data: D): string;
  body(data: D): readonly BodyBlock[];
  /** The footer's advertisement line. Rendered by the composer, never in `body`. */
  disclosure(data: D): string;
}

type DataOf<N extends OutboundTemplateName> = Extract<OutboundTemplateInput, { template: N }>["data"];

/** PLACEHOLDER COPY, pending growth review. */
const previewInvite: TemplateDefinition<PreviewInviteData> = {
  copyStatus: "placeholder_pending_growth_review",
  subject: () => "A website preview we made for your business",
  body: (data) => [
    { kind: "paragraph", text: "Hello," },
    {
      kind: "paragraph",
      text: "CustomerReady builds and runs websites for local businesses. We made a preview of a new site for yours.",
    },
    {
      // Issue #128 follow-up: since PUBLISH_LIVE we may publish an unclaimed
      // site before contact (ADR-0034 decision 11), so "private" and "nothing
      // goes live unless you ask" are no longer true. Same facts as the landing
      // page's STEP_BUILD and STEP_LOOK.
      kind: "paragraph",
      text: "We may also publish it on a customerready.app address. If we do, it says you have not reviewed it, and search engines are told not to list it.",
    },
    { kind: "link", label: "See the preview", href: data.previewUrl },
    { kind: "paragraph", text: "If this is not for you, the unsubscribe link below stops all mail from us." },
    { kind: "paragraph", text: data.sender.fromName },
  ],
  disclosure: () => AD_DISCLOSURE,
};

/**
 * APPROVED COPY (Brendan, 2026-12-19, the exact text on #840; wording only,
 * nothing sends until a provider and a trigger exist). Any edit to these
 * words returns the template to `placeholder_pending_growth_review`. The
 * words ask for an honest review and nothing else: no star count, no "if you
 * were happy", no offer, no suggested text. The link goes straight to
 * Google's public form for every customer.
 */
const reviewRequest: TemplateDefinition<ReviewRequestData> = {
  copyStatus: "approved",
  subject: (data) => `Would you review ${data.businessName} on Google?`,
  body: (data) => [
    { kind: "paragraph", text: `Hello ${data.customerName},` },
    {
      kind: "paragraph",
      text: `Thank you for choosing ${data.businessName}. Would you take a minute to write a review on Google about how it went? Every honest review helps, and other people read them before they call.`,
    },
    { kind: "link", label: "Write a review on Google", href: data.reviewUrl },
    {
      kind: "paragraph",
      text: `${data.businessName} gave us your email address as one of their customers and asked CustomerReady to send this. We will send one reminder in a week. To get no more email from us, use the unsubscribe link below.`,
    },
    { kind: "paragraph", text: data.businessName },
  ],
  disclosure: reviewDisclosure,
};

/** APPROVED COPY, as `reviewRequest`. The last email about it, and it says so. */
const reviewReminder: TemplateDefinition<ReviewRequestData> = {
  copyStatus: "approved",
  subject: (data) => `Reminder: would you review ${data.businessName} on Google?`,
  body: (data) => [
    { kind: "paragraph", text: `Hello ${data.customerName},` },
    {
      kind: "paragraph",
      text: `Last week ${data.businessName} asked if you would write a review on Google. If you have a minute, here is the link.`,
    },
    { kind: "link", label: "Write a review on Google", href: data.reviewUrl },
    { kind: "paragraph", text: "This is the last email we will send you about it." },
    { kind: "paragraph", text: data.businessName },
  ],
  disclosure: reviewDisclosure,
};

function reviewDisclosure(data: ReviewRequestData): string {
  return `This email is an advertisement from ${data.businessName}, sent for them by CustomerReady, a product of The North.`;
}

export const OUTBOUND_TEMPLATES: { readonly [N in OutboundTemplateName]: TemplateDefinition<DataOf<N>> } = {
  preview_invite: previewInvite,
  review_request: reviewRequest,
  review_reminder: reviewReminder,
};

/**
 * The advertisement disclosure. The line's presence is structural and not
 * negotiable (15 U.S.C. 7704(a)(5)(A)(i)); its wording is PLACEHOLDER
 * pending growth review, and any rewording must still say, plainly, that
 * the message is an advertisement.
 */
export const AD_DISCLOSURE = "This email is an advertisement from CustomerReady, a product of The North.";
