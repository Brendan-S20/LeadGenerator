/**
 * Transactional email templates. INV-8 is absolute: this module sends
 * transactional mail only. There is no cold-outreach template here, and
 * there will not be one added later without a compliance-officer review,
 * because Resend's acceptable use policy forbids cold outreach outright and
 * a shared template union is exactly how "just this once" leaks a prospect
 * into a transactional send path. Outbound prospecting is a different type
 * (`OutboundEmailProvider` in `../outbound/`), sent through a different provider, on a
 * different sending domain, and a lint rule (ADR-0005) forbids importing the
 * outbound client from any transactional path. This file is that boundary
 * from the transactional side: the union below is everything `send` will
 * ever accept, and it is closed on purpose.
 *
 * Extending it means adding a template case here, not widening `data` to
 * `Record<string, unknown>`. A closed union is what makes "the template
 * union rejects an unknown template" a property the compiler enforces
 * rather than a convention someone has to remember.
 */

export interface MagicLinkData {
  /** The full sign-in URL, already signed. Never logged; see `../email/log.ts`. */
  readonly linkUrl: string;
  readonly expiresAt: Date;
}

export interface ReceiptData {
  readonly tenantSlug: string;
  readonly tierName: string;
  readonly amountUsd: number;
  readonly periodStart: Date;
  /**
   * The mandated disclosure (docs/03-compliance.md, business case item 7):
   * a Google Business Profile is free to create and manage, and this charge
   * is for management of it. Composed and worded by the caller, who owns the
   * exact copy; carried as data rather than hardcoded here so a copy change
   * is not a provider change and this file is not where legal text lives.
   */
  readonly gbpDisclosure: string;
  readonly test: boolean;
}

export interface SubscriptionCanceledData {
  readonly tenantSlug: string;
  readonly tierName: string;
  readonly effectiveAt: Date;
  readonly test: boolean;
}

export type EmailMessage =
  | { readonly to: string; readonly template: "magic_link"; readonly data: MagicLinkData }
  | { readonly to: string; readonly template: "receipt"; readonly data: ReceiptData }
  | { readonly to: string; readonly template: "subscription_canceled"; readonly data: SubscriptionCanceledData };

export type EmailTemplateName = EmailMessage["template"];

const TEMPLATE_NAMES: ReadonlySet<string> = new Set<EmailTemplateName>([
  "magic_link",
  "receipt",
  "subscription_canceled",
]);

/**
 * The runtime half of the closed union. TypeScript closes `EmailMessage` at
 * compile time; this is the same closure for a value that crossed an
 * untyped boundary (a webhook, a queue message, a JSON body) and was cast or
 * parsed rather than constructed as an `EmailMessage` directly.
 */
export function isEmailTemplateName(value: string): value is EmailTemplateName {
  return TEMPLATE_NAMES.has(value);
}
