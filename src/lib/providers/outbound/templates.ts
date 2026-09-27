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
 * The closed union. `to` is the raw recipient; the composer normalizes it and
 * builds the unsubscribe link from the normalized form. The greeting does
 * not use the business name: the template never takes one, so no
 * personalization token can stand in for a fact we do not hold.
 */
export type OutboundTemplateInput = {
  readonly template: "preview_invite";
  readonly to: string;
  readonly data: PreviewInviteData;
};

export type OutboundTemplateName = OutboundTemplateInput["template"];

export const OUTBOUND_TEMPLATE_NAMES: readonly OutboundTemplateName[] = ["preview_invite"];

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
      kind: "paragraph",
      text: "The preview is private. Search engines cannot see it, and nothing goes live unless you ask.",
    },
    { kind: "link", label: "See the preview", href: data.previewUrl },
    { kind: "paragraph", text: "If this is not for you, the unsubscribe link below stops all mail from us." },
    { kind: "paragraph", text: data.sender.fromName },
  ],
};

export const OUTBOUND_TEMPLATES: { readonly [N in OutboundTemplateName]: TemplateDefinition<DataOf<N>> } = {
  preview_invite: previewInvite,
};

/**
 * The advertisement disclosure. The line's presence is structural and not
 * negotiable (15 U.S.C. 7704(a)(5)(A)(i)); its wording is PLACEHOLDER
 * pending growth review, and any rewording must still say, plainly, that
 * the message is an advertisement.
 */
export const AD_DISCLOSURE = "This email is an advertisement from CustomerReady, a product of The North.";
