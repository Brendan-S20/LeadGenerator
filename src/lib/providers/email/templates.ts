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

/**
 * The two owner photo emails (ADR-0019 decisions 1 and 4; INV-1, INV-2,
 * INV-8; the INV-14 ruling 2026-09-25, conditions U2 and U7). Declared first
 * by the platform-engineer in `src/app/_lib/photos/email.ts` (sprint
 * 2026-09-25-s) and moved here verbatim; that file re-exports them.
 *
 * Transactional, INV-8: both go to a customer who claimed his site, at the
 * claimed account's own address. Neither is ever a prospect send.
 *
 * The words are the caller's. `subject` and `text` come from the app's copy
 * module (`src/app/_lib/photos/copy.ts`, spec 9.7's recommended link email
 * verbatim, U7) and ride in the payload, so a copy change is never a provider
 * change and this file holds no customer-facing sentence. No field carries an
 * image, a media id, a storage path or an attachment: the photos-up email
 * links to the site and never embeds a photo (spec 9, rule 2).
 */
export interface PhotoLinkEmailData {
  readonly businessName: string;
  /** The `/u/<token>` URL. A credential: never logged, never stored. */
  readonly linkUrl: string;
  readonly subject: string;
  /** The body, the copy module's paragraphs joined by blank lines. */
  readonly text: string;
}

export interface PhotosUpEmailData {
  readonly businessName: string;
  /** Where the owner sees his site. A link, never a photo. */
  readonly siteUrl: string;
  readonly added: number;
  readonly removed: number;
  readonly subject: string;
  readonly text: string;
}

/**
 * `replyTo` is REQUIRED on the two photo emails and absent from the rest. U2:
 * until the account page has a withdraw control, a reply to these emails is
 * the takedown channel, so every one of them names the watched inbox
 * (`NORTHLIGHT_REPLY_TO`, INV-14 ruling U2). The fake records it in the
 * outbox file; a live adapter sends it as the Reply-To header.
 */
export type EmailMessage =
  | { readonly to: string; readonly template: "magic_link"; readonly data: MagicLinkData }
  | { readonly to: string; readonly template: "receipt"; readonly data: ReceiptData }
  | { readonly to: string; readonly template: "subscription_canceled"; readonly data: SubscriptionCanceledData }
  | { readonly to: string; readonly replyTo: string; readonly template: "photo_link"; readonly data: PhotoLinkEmailData }
  | { readonly to: string; readonly replyTo: string; readonly template: "photos_up"; readonly data: PhotosUpEmailData };

export type EmailTemplateName = EmailMessage["template"];

/** The members that must carry a reply-to. */
export type ReplyToEmailMessage = Extract<EmailMessage, { readonly replyTo: string }>;

const TEMPLATE_NAMES: ReadonlySet<string> = new Set<EmailTemplateName>([
  "magic_link",
  "receipt",
  "subscription_canceled",
  "photo_link",
  "photos_up",
]);

const REPLY_TO_TEMPLATES: ReadonlySet<string> = new Set<ReplyToEmailMessage["template"]>(["photo_link", "photos_up"]);

/** True for the templates whose `replyTo` is required (the runtime half, like `isEmailTemplateName`). */
export function requiresReplyTo(template: string): template is ReplyToEmailMessage["template"] {
  return REPLY_TO_TEMPLATES.has(template);
}

/**
 * One plain address: no display name, no list, no angle brackets, no
 * whitespace. The same shape `watchedReplyTo` in the app accepts, so a
 * header-injection string or a comma list can never reach Reply-To.
 */
const SINGLE_ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export function isSingleAddress(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && SINGLE_ADDRESS.test(value);
}

/**
 * The runtime half of the closed union. TypeScript closes `EmailMessage` at
 * compile time; this is the same closure for a value that crossed an
 * untyped boundary (a webhook, a queue message, a JSON body) and was cast or
 * parsed rather than constructed as an `EmailMessage` directly.
 */
export function isEmailTemplateName(value: string): value is EmailTemplateName {
  return TEMPLATE_NAMES.has(value);
}
