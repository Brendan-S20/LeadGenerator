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

/**
 * The customer's own three notices carry their words in the payload, like the
 * photo emails: `subject` and `text` are the approved, pinned wording
 * composed by the app's copy module (`src/app/_lib/accounts/notices.ts`, the
 * INV-28 ruling of 2026-09-27, items 4 to 6) and ride through verbatim. This
 * file holds no sentence of them. The structured fields are the facts the
 * copy module composed from, kept for the outbox record; nothing renders them.
 */
export interface MagicLinkData {
  readonly businessName: string;
  /** The full sign-in URL, already signed. A credential: never logged (see `../email/log.ts`), redacted in the outbox view. */
  readonly linkUrl: string;
  readonly expiresAt: Date;
  readonly subject: string;
  readonly text: string;
}

export interface ReceiptData {
  readonly tenantSlug: string;
  readonly tierName: string;
  /** What was paid, from the paid invoice, never the tier price. */
  readonly amountUsd: number;
  readonly paidAt: Date;
  /** The provider's next scheduled charge, or null when none is scheduled. */
  readonly nextChargeAt: Date | null;
  readonly subject: string;
  readonly text: string;
  /** A Stripe test-mode (or fake) charge: the adapter prefixes the subject with `[TEST] `. */
  readonly test: boolean;
}

/**
 * The customer's own cancel ("You canceled"). Sent only from the account
 * page's cancel, never from a billing webhook (INV-28 ruling item 6), and it
 * names the watched reply-to because it tells the reader to reply.
 */
export interface SubscriptionCanceledData {
  readonly businessName: string;
  readonly tenantSlug: string;
  readonly tierName: string;
  readonly canceledAt: Date;
  /** Mirrors `SubscriptionCancelTiming` in `../billing/lifecycle`. */
  readonly timing: "at_period_end" | "immediately";
  /** When the plan ends: `canceledAt` for `immediately`, the paid period's end for `at_period_end`. */
  readonly endsAt: Date;
  readonly subject: string;
  readonly text: string;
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
 * The G1 notice (ADR-0023 decision 5; docs/03 INV-28, condition G1): a
 * claimed customer's live site was rebuilt by an operator regenerate and the
 * new version is now served. Sent only on `promoted`, to the claimed
 * account's own address, so it is transactional (INV-8): a person with an
 * active relationship with the product, told about a change to his own site.
 *
 * Payload copy, like the photo emails: `subject` and `text` are the approved
 * wording from the app's copy module (growth's `docs/copy/transactional-notices.md`,
 * approved by compliance before the first send, preflight `notice_unapproved`)
 * and ride through verbatim. This file holds no sentence of it.
 */
export interface SiteRebuiltEmailData {
  readonly businessName: string;
  /** Where the owner sees his rebuilt site. A link, never page content. */
  readonly siteUrl: string;
  readonly subject: string;
  readonly text: string;
}

/**
 * The two operator lifecycle notices (ADR-0022 decision 6d; docs/03 INV-28
 * clause 5 amendment, condition 5: "A subscription cancel also sends the
 * customer the notification the change warrants"). Wording: growth's
 * `docs/copy/transactional-notices.md` sections 2 and 3, pending compliance.
 * Each goes to the claimed account's own address after the billing provider
 * confirmed the change, so both are transactional (INV-8).
 *
 * New templates, not a `reason` on `subscription_canceled`: that one is the
 * customer's own cancel ("You canceled"), which an operator's cancel is not.
 * These carry the approved wording in the payload (`subject`, `text`), like
 * the photo emails, and name the watched reply-to, because a customer whose
 * plan an operator changed must have somewhere to answer. The structured
 * fields are the facts the copy module composed from, kept for the outbox
 * record and the operator's audit; nothing here renders them.
 *
 * `test` marks a notice about a Stripe test-mode change: the adapter prefixes
 * the subject with `[TEST]`, the receipt's marker, so a test notice can never
 * read as a real change to money.
 */

/**
 * Why an operator changed a customer's plan. CLOSED lists, never free text:
 * an operator's own words would go straight to a customer. The lists are the
 * compliance office's (docs/03, INV-28 ruling 2026-09-27, "The closed operator
 * reasons"): pause `customer_request`, `billing_question`; cancel
 * `customer_request`, `payment_failed`. Each code is exactly one approved
 * `reason_line.<code>` branch in its notice's pinned block, and
 * `templates.test.ts` reads both blocks and proves the lists and the
 * branches are the same set. A new reason is a new approved line and a new
 * pin there first, then one entry here.
 *
 * `payment_failed` is a cancel reason only, offered only when the provider's
 * record shows the subscription `past_due` at preflight and only with timing
 * `immediately`; that condition is the console's preflight to enforce, not
 * this type's.
 */
export type OperatorPauseReason = "customer_request" | "billing_question";
export type OperatorCancelReason = "customer_request" | "payment_failed";
/** Either list. Kept for callers that record a reason without knowing which act it was. */
export type OperatorPlanChangeReason = OperatorPauseReason | OperatorCancelReason;

export const OPERATOR_PAUSE_REASONS: readonly OperatorPauseReason[] = Object.freeze(["customer_request", "billing_question"]);
export const OPERATOR_CANCEL_REASONS: readonly OperatorCancelReason[] = Object.freeze(["customer_request", "payment_failed"]);
export const OPERATOR_PLAN_CHANGE_REASONS: readonly OperatorPlanChangeReason[] = Object.freeze([
  "customer_request",
  "billing_question",
  "payment_failed",
]);

export function isOperatorPauseReason(value: unknown): value is OperatorPauseReason {
  return typeof value === "string" && (OPERATOR_PAUSE_REASONS as readonly string[]).includes(value);
}

export function isOperatorCancelReason(value: unknown): value is OperatorCancelReason {
  return typeof value === "string" && (OPERATOR_CANCEL_REASONS as readonly string[]).includes(value);
}

/** In either list. A pause or cancel payload is checked against its own list (`isOperatorPauseReason`, `isOperatorCancelReason`). */
export function isOperatorPlanChangeReason(value: unknown): value is OperatorPlanChangeReason {
  return typeof value === "string" && (OPERATOR_PLAN_CHANGE_REASONS as readonly string[]).includes(value);
}

export interface SubscriptionPausedByOperatorEmailData {
  readonly businessName: string;
  readonly tierName: string;
  readonly reason: OperatorPauseReason;
  /** The provider's pause confirmation time. */
  readonly pausedAt: Date;
  /** When collection resumes by itself, or null when paused until an operator resumes it. */
  readonly resumesAt: Date | null;
  /** What the platform does to the site while the plan is paused (growth's open item 1). */
  readonly site: "stays_up" | "offline";
  readonly subject: string;
  readonly text: string;
  readonly test: boolean;
}

export interface SubscriptionCanceledByOperatorEmailData {
  readonly businessName: string;
  readonly tierName: string;
  readonly reason: OperatorCancelReason;
  /** The provider's cancel confirmation time. */
  readonly canceledAt: Date;
  /** Mirrors `SubscriptionCancelTiming` in `../billing/lifecycle`. */
  readonly timing: "at_period_end" | "immediately";
  /** When the plan ends: `canceledAt` for `immediately`, the paid period's end for `at_period_end`. */
  readonly endsAt: Date;
  /** What happens to the site: served until a date, or offline now. */
  readonly site: { readonly case: "stays_up_until"; readonly until: Date } | { readonly case: "offline_now" };
  readonly subject: string;
  readonly text: string;
  readonly test: boolean;
}

/**
 * `replyTo` is REQUIRED on the photo emails, the G1 site notice, the two
 * operator lifecycle notices and the customer's own cancel notice (INV-28
 * ruling 2026-09-27 item 6: it tells the reader to reply), and absent from
 * `magic_link` and `receipt`. Every template carries payload copy. U2: until the account
 * page has a withdraw control, a reply to a photo email is the takedown
 * channel, so every one of them names the watched inbox
 * (`NORTHLIGHT_REPLY_TO`, INV-14 ruling U2). ADR-0023 decision 5 makes a
 * watched reply-to part of the G1 preflight (`no_reply_to`) for the same
 * reason, and an operator's change to a customer's plan owes the customer the
 * same way to answer. The fake records it in the outbox file; a live adapter
 * sends it as the Reply-To header.
 */
export type EmailMessage =
  | { readonly to: string; readonly template: "magic_link"; readonly data: MagicLinkData }
  | { readonly to: string; readonly template: "receipt"; readonly data: ReceiptData }
  | { readonly to: string; readonly replyTo: string; readonly template: "subscription_canceled"; readonly data: SubscriptionCanceledData }
  | { readonly to: string; readonly replyTo: string; readonly template: "photo_link"; readonly data: PhotoLinkEmailData }
  | { readonly to: string; readonly replyTo: string; readonly template: "photos_up"; readonly data: PhotosUpEmailData }
  | { readonly to: string; readonly replyTo: string; readonly template: "site_rebuilt"; readonly data: SiteRebuiltEmailData }
  | {
      readonly to: string;
      readonly replyTo: string;
      readonly template: "subscription_paused_by_operator";
      readonly data: SubscriptionPausedByOperatorEmailData;
    }
  | {
      readonly to: string;
      readonly replyTo: string;
      readonly template: "subscription_canceled_by_operator";
      readonly data: SubscriptionCanceledByOperatorEmailData;
    };

export type EmailTemplateName = EmailMessage["template"];

/** The members that must carry a reply-to. */
export type ReplyToEmailMessage = Extract<EmailMessage, { readonly replyTo: string }>;

const TEMPLATE_NAMES: ReadonlySet<string> = new Set<EmailTemplateName>([
  "magic_link",
  "receipt",
  "subscription_canceled",
  "photo_link",
  "photos_up",
  "site_rebuilt",
  "subscription_paused_by_operator",
  "subscription_canceled_by_operator",
]);

const REPLY_TO_TEMPLATES: ReadonlySet<string> = new Set<ReplyToEmailMessage["template"]>([
  "subscription_canceled",
  "photo_link",
  "photos_up",
  "site_rebuilt",
  "subscription_paused_by_operator",
  "subscription_canceled_by_operator",
]);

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
