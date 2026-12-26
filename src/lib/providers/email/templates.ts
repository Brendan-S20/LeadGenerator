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
import type { GbpChangeNoticeEmailData } from "./gbp-change-notice";
import type { ReviewReplyDraftsEmailData } from "./review-reply-drafts";
import type { ReviewReplyPostedEmailData } from "./review-reply-posted";
import type { ReviewReplyUnconfirmedEmailData } from "./review-reply-unconfirmed";
import type { ShopOrderPaidEmailData } from "./shop-order";
import type { StartReceivedEmailData } from "./start-received";
import type { ManagerDeclineReason } from "@/app/_lib/gbp/store";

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
 * Issue #56: the preview link an operator sends a /start requester, from the
 * console, only when the operator clicks send. Payload copy like the site
 * notice: `subject` and `text` come from the app's copy module
 * (`src/app/_lib/ops/preview-link-email.ts`, held until compliance approves
 * it) and ride through verbatim, and the text must carry `siteUrl`.
 */
export interface PreviewLinkEmailData {
  readonly businessName: string;
  /** The share link (tenant host plus token). A link, never page content. */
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
  /**
   * The site while the plan is paused: the public site is offline and the
   * private link still works, the only branch the pause notice carries
   * (issue #251, body.4 of version 2 of the pinned block; ADR-0034 decision 9
   * takes a paused plan's site off its public address on both pause paths).
   * Version 1's "stays up" branch is retired and is not representable.
   */
  readonly site: "offline_while_paused";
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
  /**
   * The site's state from the platform's own record, never an operator's
   * choice, one case per approved `site_line` branch of the pinned
   * `subscription_canceled_by_operator` block (INV-28 ruling 2026-09-27 item 3):
   *   up              `site_line.up`, "Your site is still up. If that changes,
   *                   we'll email you first." Never sent: a canceled plan's
   *                   site is taken down (ADR-0034, issue #804).
   *   stays_up_until  `site_line.takedown_scheduled`, with `until` as
   *                   `{site_off_on}`: a live site on a cancel at period end.
   *   offline_now     `site_line.offline`: an immediate cancel, or a site
   *                   that is not live when the notice is composed.
   */
  readonly site: { readonly case: "up" } | { readonly case: "stays_up_until"; readonly until: Date } | { readonly case: "offline_now" };
  readonly subject: string;
  readonly text: string;
  readonly test: boolean;
}

// --------------------------------------------------- stock_photo_removed
//
// INV-29 P3's customer notice (docs/03, INV-8 amendment 2026-09-28 and INV-29
// "Ruling 2026-09-28 (sprint jj), P3's customer notice"): a stock photo came
// off a claimed customer's live site. Transactional: the stored account
// address only, about his own site, Reply-To `NORTHLIGHT_REPLY_TO`, fixed
// pinned words. The words are composed in `./stock-removed.ts` from the
// ruling's block; the send gate re-composes them from the payload and refuses
// anything else (`./validate.ts`).

/**
 * Why a stock photo was withdrawn. CLOSED, the ruling's three codes, each one
 * `reason_line.<code>` branch of the pinned block. Never free text: SR1 forbids
 * a free-text reason anywhere on the path.
 */
export type StockWithdrawReason = "broke_photo_rules" | "rights_request" | "source_removed";

export const STOCK_WITHDRAW_REASONS: readonly StockWithdrawReason[] = Object.freeze(["broke_photo_rules", "rights_request", "source_removed"]);

export function isStockWithdrawReason(value: unknown): value is StockWithdrawReason {
  return typeof value === "string" && (STOCK_WITHDRAW_REASONS as readonly string[]).includes(value);
}

/**
 * The placed positions the notice can name, each mapped to its approved
 * `position_line` branch. The ruling lists exactly these five for
 * `home_after_faq`; a new stock position is a new approved line first.
 */
export type StockRemovedPositionId = "te-home-faq" | "tr-home-faq" | "am-home-faq" | "pb-home-faq" | "md-home-faq";

export const STOCK_REMOVED_POSITION_LINES: Readonly<Record<StockRemovedPositionId, "home_after_faq">> = Object.freeze({
  "te-home-faq": "home_after_faq",
  "tr-home-faq": "home_after_faq",
  "am-home-faq": "home_after_faq",
  "pb-home-faq": "home_after_faq",
  "md-home-faq": "home_after_faq",
});

export function isStockRemovedPositionId(value: unknown): value is StockRemovedPositionId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(STOCK_REMOVED_POSITION_LINES, value);
}

/**
 * The approved payload and nothing else (INV-8 amendment 2026-09-28). No
 * outcome field, no image, alt text, photographer, Pexels URL or id, media
 * path or free text. `stockPhotoId` is our library row id, kept for the
 * outbox record and never rendered.
 */
export interface StockPhotoRemovedEmailData {
  readonly tenantSlug: string;
  readonly stockPhotoId: string;
  readonly positionId: StockRemovedPositionId;
  readonly reason: StockWithdrawReason;
  readonly withdrawnAt: Date;
  readonly businessName: string;
  readonly siteUrl: string;
  /** True only when the stored subscription is `active`, `paused` or `past_due` (SR4). */
  readonly plan: boolean;
  readonly subject: string;
  readonly text: string;
}

// --------------------------------------------------------- lead_received
//
// LF3 (docs/03, ruling 2026-10-01, sprint ll1, Part 2): a visitor sent a quote
// request through the owner's live site form, and the owner is told by email.
// Transactional: it goes to the tenant owner's account address and no other,
// about a request made to his own business. Reply-To is the requester's email
// only when given and one plain address; it is a header for the owner's reply
// and is never sent to. Plain text, the fields as entered and escaped, a fixed
// first line, one tokenless account link. Never a copy to the requester, never
// a BCC, never through providers/outbound. The words are composed in
// `./lead-received.ts`, and the send gate re-composes them from the payload.

/**
 * The request as the visitor entered it, and the facts the email is composed
 * from. `extra` is keyed by the pack's extra field (`LEAD_EXTRA_FIELDS`).
 * `tenantSlug` is for the outbox record and is not rendered.
 */
export interface LeadReceivedEmailData {
  readonly tenantSlug: string;
  readonly businessName: string;
  readonly receivedAt: Date;
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  readonly extra: Readonly<Record<string, string>>;
  /** The owner's account page: http or https, path `/account`, no query, no fragment, no credentials (the B2 rule). */
  readonly accountUrl: string;
  readonly subject: string;
  readonly text: string;
}

/** The environment variable naming the watched inbox every reply-to notice names (INV-14 U2). */
export const WATCHED_REPLY_TO_ENV = "NORTHLIGHT_REPLY_TO";

/**
 * Issue #83 (Brendan, 2026-11-11): every transactional send goes From
 * `CustomerReady <hello@customerready.app>`, through either adapter. The
 * display name is this constant; the address is the adapter's configured
 * from-address (`NORTHLIGHT_SMTP_FROM`, which is `hello@` in production), or,
 * for the two Command service templates that name their own sender,
 * `TRANSACTIONAL_FROM_ADDRESS` exactly (`./validate.ts`).
 */
export const TRANSACTIONAL_FROM_DISPLAY_NAME = "CustomerReady";
export const TRANSACTIONAL_FROM_ADDRESS = "hello@customerready.app";

/**
 * The watched inbox, lowercased, or null when unset or not one plain address.
 * The same rule as the app's `watchedReplyTo` (`src/app/_lib/photos/email.ts`),
 * restated here because that module imports this tree; a test holds the two equal.
 */
export function watchedReplyToOf(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const value = env[WATCHED_REPLY_TO_ENV]?.trim().toLowerCase() ?? "";
  return isSingleAddress(value) ? value : null;
}

// ------------------------------------------------------------- ops_alert
//
// INV-8 amendment 2026-09-27c, conditions O1 to O6: the one internal template.
// It goes to The North's own inbox, never a customer. It has two kinds, one
// per scheduled check, and both obey the same O1 to O6 rules:
//
//   action_log_unnotified    `action_log` rows still unnotified past the alert
//                            threshold (INV-14 B3, INV-2), by row id.
//   owner_ledger_unfinished  served site versions whose owner-photo change has
//                            ids no `action_log` row names, past the same
//                            threshold after the version finished (INV-14
//                            GP5). There is no row id to list, so each is
//                            named by tenant slug and site version ref.
//
// Unlike every customer notice it carries no payload copy: the provider
// renders it from identifiers alone (`renderMail`), so no sentence of customer
// content can ride in it. `sendProblemOf` refuses any key beyond the ones
// declared here, per kind. A second kind, not a tenth template: the recipient
// rule, the no-reply-to rule, the O3 caller scan and the INV-8 separation
// scan all key on the one template name, so a new check inherits them.

/** The environment variable naming the one inbox an ops alert may go to (O1). */
export const OPS_ALERT_TO_ENV = "OPS_ALERT_TO";

/** At most this many rows are listed in one alert; `count` still says how many there are. */
export const OPS_ALERT_MAX_ROWS = 200;

/** One unnotified `action_log` row, by identifiers only (O2): never an address, a payload, consent wording or facts text. */
export interface OpsAlertRow {
  /** The `action_log` row id. */
  readonly actionId: string;
  readonly slug: string;
  /** The row's `action_class` value, e.g. `site_photos`. */
  readonly actionClass: string;
  /** When the action was performed (`action_log.performed_at`). */
  readonly performedAt: Date;
}

/** The B3 kind: unnotified `action_log` rows. */
export interface OpsAlertData {
  /** Which check this is. */
  readonly kind: "action_log_unnotified";
  /** The age past which a row is listed, in whole hours (36 under O4). */
  readonly thresholdHours: number;
  /** When the check ran. */
  readonly checkedAt: Date;
  /** How many rows are over the threshold, which may exceed `rows.length` (capped at `OPS_ALERT_MAX_ROWS`). */
  readonly count: number;
  /** The oldest listed row's age at `checkedAt`, in whole hours. */
  readonly oldestAgeHours: number;
  /** Oldest first. */
  readonly rows: readonly OpsAlertRow[];
}

/**
 * One served site version whose owner-photo change is unfinished (GP5), by
 * identifiers only (O2): the tenant slug, the version ref (a `sites` row uuid
 * in postgres, a 64-hex content digest in files mode), when it finished, and a
 * count. Never a photo id, a photo URL, an address or any site content.
 */
export interface OwnerLedgerAlertVersion {
  readonly slug: string;
  /** The served version's ref. */
  readonly siteRef: string;
  /**
   * The version's `generation.finishedAt`, or null when the stored time could
   * not be read: such a version is listed, never hidden (`unnotified.ts`).
   */
  readonly finishedAt: Date | null;
  /** How many of its owner-photo ids no action_log row names; at least 1. */
  readonly unlogged: number;
}

/** The GP5 kind: served versions whose owner-photo ledger is unfinished. */
export interface OwnerLedgerAlertData {
  readonly kind: "owner_ledger_unfinished";
  /** The age past which a version is listed, in whole hours (36 under O4). */
  readonly thresholdHours: number;
  /** When the check ran. */
  readonly checkedAt: Date;
  /** How many versions are over the threshold, which may exceed `versions.length` (capped at `OPS_ALERT_MAX_ROWS`). */
  readonly count: number;
  /** The oldest readable listed version's age at `checkedAt`, in whole hours; the threshold when none is readable. */
  readonly oldestAgeHours: number;
  /** Oldest first. */
  readonly versions: readonly OwnerLedgerAlertVersion[];
}

/**
 * The lead purge kind (ADR-0028 decision 5; docs/03 ruling ll1 Part 2,
 * retention: "E5's pattern applies to the cron. A failed run, or a row past
 * `purge_after`, reaches the operator through `ops_alert` with counts only").
 * The daily purge of quote requests either failed, or finished with requests
 * still at or past their purge date. COUNTS ONLY: no slug, no id, no requester
 * detail; there is no key for one. The same shape as the purge's own
 * `LeadPurgeCounts` (src/app/_lib/leads/purge.ts), plus the kind, with its
 * `pastPurge` carried as `count`.
 */
export interface LeadPurgeAlertData {
  readonly kind: "lead_purge_unfinished";
  /** When the run checked. */
  readonly checkedAt: Date;
  /** True when a step of the run failed. */
  readonly failed: boolean;
  /**
   * Requests at or past purge_after after the run (the purge's `pastPurge`),
   * named `count` like every kind's "how many need attention"; null when the
   * count could not be read, which only a failed run may say.
   */
  readonly count: number | null;
}

/**
 * The paid duplicate kind (issue #38): a second checkout for one tenant was
 * paid while its plan was active or past due. The webhook refused to apply it
 * (`duplicate_checkout`), so the money was taken and no plan moved; a person
 * refunds it and cancels its subscription in Stripe (docs/12-go-live.md, 5a).
 * Identifiers only (O2): the tenant slug, the two checkout session ids,
 * Stripe's event id and the mode. No address, no amount, no customer name.
 */
export interface DuplicateCheckoutAlertData {
  readonly kind: "duplicate_checkout";
  readonly slug: string;
  /** The plan's own checkout session, the one that stands. Null only for a record that names none. */
  readonly planSessionId: string | null;
  /** The second, paid checkout session: the one to refund and cancel. */
  readonly duplicateSessionId: string;
  /** Stripe's `evt_...` for the delivery that found it, or null. */
  readonly eventId: string | null;
  /** The duplicate's own mode at Stripe: true live, false test. */
  readonly live: boolean;
  /** When the webhook found it. */
  readonly detectedAt: Date;
}

/**
 * The new request kind (issue #39): someone sent the /start form and it was
 * stored. Approved by Brendan 2026-10-17 as the one ops_alert kind that names
 * a business: its name, trade, city and state as the sender typed them, and
 * the link to the operator's intake list. Never the phone number, the email,
 * the owner's name or the license number; there is no key for one.
 */
export interface IntakeReceivedAlertData {
  readonly kind: "intake_received";
  readonly businessName: string;
  /** The trade's label, e.g. `Roofing`. */
  readonly trade: string;
  readonly city: string;
  /** Two letter code, or null. */
  readonly state: string | null;
  /** `https://<control host>/ops/intake`, exactly. */
  readonly link: string;
  readonly receivedAt: Date;
}

/**
 * The Other business request kind (issue #240): someone picked "Other
 * business" on /start and it was stored. Sent INSTEAD of `intake_received`,
 * in the words Brendan approved 2026-11-24. The business name, city and state
 * as the sender typed them, the time, and the link to the requests inbox. No
 * key for the phone, email, owner name, license or the owner's description.
 */
export interface OtherRequestReceivedAlertData {
  readonly kind: "other_request_received";
  readonly businessName: string;
  readonly city: string;
  /** Two letter code, or null. */
  readonly state: string | null;
  /** `https://<control host>/ops/requests`, exactly. */
  readonly link: string;
  readonly receivedAt: Date;
}

/**
 * The request purge kind (issue #39): the daily purge of home page waitlist
 * requests and start form requests did not run. COUNTS ONLY, and here not
 * even a count: why, and when. `no_delete_grant` means migration 0034 is not
 * applied (or was reversed), so the purge refused to start.
 */
export interface IntakePurgeAlertData {
  readonly kind: "intake_purge_unfinished";
  readonly checkedAt: Date;
  readonly reason: "no_delete_grant" | "failed";
}

/**
 * Issue #57: a production failure ops would otherwise only see in the Vercel
 * logs. IDENTIFIERS ONLY: which failure from a closed list, the route or job,
 * the tenant slug when there is one, the error's class (never its message,
 * which could carry anything), and the time. At most one per failure kind per
 * hour, decided by the caller before this is built.
 */
export const PRODUCTION_ERROR_FAILURES = [
  "stripe_webhook",
  "generation",
  "publish",
  "unpublish",
  "magic_link_email",
  "receipt_email",
  "cron",
  "shop_refund_unmatched",
  "shop_owner_email",
  "shop_refund_summary",
  "shop_order_refused",
] as const;
export type ProductionErrorFailure = (typeof PRODUCTION_ERROR_FAILURES)[number];

export interface ProductionErrorAlertData {
  readonly kind: "production_error";
  readonly failure: ProductionErrorFailure;
  /** The route or job, a fixed path such as `/api/billing/stripe`. Never a URL with a query. */
  readonly route: string;
  /** The tenant's slug, or null. No other customer data. */
  readonly slug: string | null;
  /** The thrown value's class (and a billing error's kind), or a status like `http_500`. */
  readonly errorClass: string;
  readonly at: Date;
  /** The Stripe event to resend (the unmatched refund, the refused order). */
  readonly eventId?: string;
  /** Orders and shops the alert stands for (the unsent owner emails, the refused orders). */
  readonly orders?: number;
  readonly shops?: number;
  /** Refunds and connected accounts the alert stands for (the 6-hourly summaries). */
  readonly refunds?: number;
  readonly accounts?: number;
}

/**
 * One open take-down request past its deadline (issue #41, the prospect
 * notice's "within 1 business day"): the tenant slug, when it came in and
 * when it was due. Identifiers and times only (O2): no requester name, no
 * address, no message.
 */
export interface TakedownOverdueRow {
  readonly slug: string;
  readonly receivedAt: Date;
  readonly dueAt: Date;
}

/**
 * The overdue take-down kind (issue #41, follow-up to PR #185): open
 * requests from businesses to take their site down that went past the 1
 * business day the notice promises since the last run. Sent by the 6-hourly
 * cron beside the B3 check, once per request (the runner's window); the ops
 * overview lists every request still past its deadline.
 */
export interface TakedownOverdueAlertData {
  readonly kind: "takedown_overdue";
  /** When the check ran. */
  readonly checkedAt: Date;
  /** How many open requests went past their deadline in this run's window, which may exceed `rows.length` (capped at `OPS_ALERT_MAX_ROWS`). */
  readonly count: number;
  /** Oldest first. */
  readonly rows: readonly TakedownOverdueRow[];
}

/**
 * One Business Profile manager removal Google has not confirmed (issue #64,
 * compliance finding 3 on PR #199): the tenant slug, when the removal was
 * requested (`removeRequestedAt`), INV-5's seven-business-day date
 * (`removalDueBy`) and what the record shows as the cause. The record cannot
 * prove that the owner asked: `removeRequestedAt` is also set when our own
 * access check refused the profile and by `disconnectManager` (an owner
 * disconnect or a canceled subscription). Identifiers and times only (O2): no
 * location id, no business name, no Google id.
 */
/**
 * `access_check:<reason>` when the record is declined with a decline reason
 * (our access check refused the profile and the removal failed), otherwise
 * `removal_requested`.
 */
export type GbpRemovalCause = "removal_requested" | `access_check:${ManagerDeclineReason}`;

export interface GbpRemovalPendingRow {
  readonly slug: string;
  readonly cause: GbpRemovalCause;
  readonly requestedAt: Date;
  /** `removalDueBy(requestedAt)`, a calendar date at UTC midnight. */
  readonly dueBy: Date;
}

/**
 * The pending removal kind (issue #64, compliance finding 3 on PR #199):
 * removals of CustomerReady's manager account from an owner's profile that
 * Google has still not confirmed 5 business days after the request, two
 * business days before INV-5's seven. Sent by the daily `/api/cron/gbp-manager`
 * run after its retry, every day until each removal is confirmed. Ruled (SIC,
 * Dec 2, 2026; docs/03): an internal ops alert, `OPS_ALERT_TO` only,
 * identifiers and times only, no tenant mail, not gated by `GBP_ENABLED`.
 */
export interface GbpRemovalPendingAlertData {
  readonly kind: "gbp_removal_pending";
  /** When the check ran. */
  readonly checkedAt: Date;
  /** The business days after the request past which a removal is listed (5). */
  readonly thresholdBusinessDays: number;
  /** How many removals are past the threshold, which may exceed `rows.length` (capped at `OPS_ALERT_MAX_ROWS`). */
  readonly count: number;
  /** Oldest first. */
  readonly rows: readonly GbpRemovalPendingRow[];
}

/**
 * The usage spike kind (issue #12): one tenant's texts or call minutes on one
 * day far above its own average. Identifiers and numbers only. Ruled on by
 * SIC, Dec 15, 2026: docs/03-compliance.md, INV-8.
 */
export interface SmsUsageSpikeAlertData {
  readonly kind: "sms_usage_spike";
  readonly slug: string;
  readonly resource: "texts" | "call_minutes";
  /** YYYY-MM-DD. */
  readonly day: string;
  readonly count: number;
  readonly average: number;
}

/** Everything an `ops_alert` may carry: one of its kinds. */
export type OpsAlertPayload =
  | OpsAlertData
  | OwnerLedgerAlertData
  | LeadPurgeAlertData
  | DuplicateCheckoutAlertData
  | IntakeReceivedAlertData
  | OtherRequestReceivedAlertData
  | IntakePurgeAlertData
  | ProductionErrorAlertData
  | TakedownOverdueAlertData
  | GbpRemovalPendingAlertData
  | SmsUsageSpikeAlertData;

/**
 * The ops alert inbox, or null. Read from the environment at the moment of
 * the call (O1), trimmed, and only when it is one plain address: no list, no
 * display name, nothing a header could be built from. There is no fallback
 * address; unset is null and nothing sends.
 */
export function opsAlertRecipient(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const value = env[OPS_ALERT_TO_ENV]?.trim() ?? "";
  return isSingleAddress(value) ? value : null;
}

/**
 * The only way the app should build an ops alert: the recipient comes from
 * `OPS_ALERT_TO` and nowhere else, so no caller ever types or chooses an
 * address. Null when the variable is unset or malformed (the caller logs and
 * surfaces it, O5, and sends nothing).
 */
export function buildOpsAlert(data: OpsAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The GP5 alert (INV-14 GP5), under the same rules as `buildOpsAlert`: the
 * recipient is `OPS_ALERT_TO` and nowhere else, the body is identifiers only,
 * no reply-to. Null when the variable is unset or malformed.
 */
export function buildOwnerLedgerAlert(data: OwnerLedgerAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The lead purge alert, under the same O1 to O3 rules: the recipient is
 * `OPS_ALERT_TO` and nowhere else, counts only, no reply-to. Takes the purge's
 * own counts (`{ failed, pastPurge, checkedAt }`); null when the variable is
 * unset or malformed. Callers live where the O3 scan allows them: the cron
 * route, not `src/app/_lib/leads`.
 */
export function buildLeadPurgeAlert(
  counts: { readonly failed: boolean; readonly pastPurge: number | null; readonly checkedAt: Date },
  env: Readonly<Record<string, string | undefined>> = process.env,
): EmailMessage | null {
  return opsAlertTo({ kind: "lead_purge_unfinished", checkedAt: counts.checkedAt, failed: counts.failed, count: counts.pastPurge }, env);
}

/**
 * The paid duplicate alert (issue #38), under the same O1 to O3 rules: the
 * recipient is `OPS_ALERT_TO` and nowhere else, identifiers only, no
 * reply-to. Null when the variable is unset or malformed. The caller lives
 * in `src/app/_lib/ops`, where the O3 scan allows it.
 */
export function buildDuplicateCheckoutAlert(data: DuplicateCheckoutAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The new request alert (issue #39), under the same O1 and O3 rules: the
 * recipient is `OPS_ALERT_TO` and nowhere else, no reply-to. Null when the
 * variable is unset or malformed. The caller lives in `src/app/_lib/ops`.
 */
export function buildIntakeReceivedAlert(data: IntakeReceivedAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The Other business request alert (issue #240), under the same O1 and O3
 * rules as `buildIntakeReceivedAlert`: `OPS_ALERT_TO` and nowhere else, no
 * reply-to. Null when the variable is unset or malformed.
 */
export function buildOtherRequestReceivedAlert(data: OtherRequestReceivedAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The request purge alert (issue #39), under the same O1 to O3 rules. Null
 * when `OPS_ALERT_TO` is unset or malformed. The caller is the cron route.
 */
export function buildIntakePurgeAlert(data: IntakePurgeAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The production failure alert (issue #57), under the same O1 to O3 rules:
 * the recipient is `OPS_ALERT_TO` and nowhere else, identifiers only, no
 * reply-to. Null when the variable is unset or malformed. The caller lives in
 * `src/app/_lib/ops`.
 */
export function buildProductionErrorAlert(data: ProductionErrorAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The overdue take-down alert (issue #41), under the same O1 to O3 rules:
 * the recipient is `OPS_ALERT_TO` and nowhere else, identifiers and times
 * only, no reply-to. Null when the variable is unset or malformed. The
 * caller is the cron route's runner in `src/app/_lib/ops`.
 */
export function buildTakedownOverdueAlert(data: TakedownOverdueAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/**
 * The pending Business Profile removal alert (issue #64), under the same O1
 * to O3 rules: the recipient is `OPS_ALERT_TO` and nowhere else, identifiers
 * and times only, no reply-to. Null when the variable is unset or malformed.
 * The caller is the cron route's runner in `src/app/api/cron/gbp-manager`.
 */
export function buildGbpRemovalPendingAlert(data: GbpRemovalPendingAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

/** The usage spike alert (issue #12), to `OPS_ALERT_TO` only. Null when the variable is unset or malformed. */
export function buildSmsUsageSpikeAlert(data: SmsUsageSpikeAlertData, env: Readonly<Record<string, string | undefined>> = process.env): EmailMessage | null {
  return opsAlertTo(data, env);
}

function opsAlertTo(data: OpsAlertPayload, env: Readonly<Record<string, string | undefined>>): EmailMessage | null {
  const to = opsAlertRecipient(env);
  return to === null ? null : { to, template: "ops_alert", data };
}

/**
 * `replyTo` is REQUIRED on the photo emails, the G1 site notice, the two
 * operator lifecycle notices and the customer's own cancel notice (INV-28
 * ruling 2026-09-27 item 6: it tells the reader to reply), and, since issue
 * #83 (Brendan, 2026-11-11), on `magic_link`, `receipt` and `lead_received`
 * too: every human-facing email names somewhere to reply. Only the internal
 * `ops_alert` carries none. Every template carries payload copy. U2: until the account
 * page has a withdraw control, a reply to a photo email is the takedown
 * channel, so every one of them names the watched inbox
 * (`NORTHLIGHT_REPLY_TO`, INV-14 ruling U2). ADR-0023 decision 5 makes a
 * watched reply-to part of the G1 preflight (`no_reply_to`) for the same
 * reason, and an operator's change to a customer's plan owes the customer the
 * same way to answer. The fake records it in the outbox file; a live adapter
 * sends it as the Reply-To header.
 */
/** A calendar file, as text/calendar. REQUEST books or moves the call; CANCEL takes it off the calendar. */
export interface CalendarAttachment {
  readonly filename: string;
  readonly method: "REQUEST" | "CANCEL";
  /** The whole VCALENDAR, CRLF line ends. Built by the app's `ics.ts`. */
  readonly content: string;
}

/**
 * Issue #70: a quarterly call booked, moved or canceled. One copy to the
 * owner's account address and one to the tenant's named contact, each with
 * the same calendar file. Payload copy: `subject` and `text` are the app's
 * (`src/app/_lib/command-service/copy.ts`) and ride through verbatim.
 */
export interface QuarterlyCallEmailData {
  readonly businessName: string;
  readonly tenantSlug: string;
  readonly startsAt: Date;
  readonly minutes: number;
  readonly subject: string;
  readonly text: string;
  readonly ics: CalendarAttachment;
}

/** Issue #70: what changed in the quarterly refresh, to the owner's account address, after it published. */
export interface QuarterlyRefreshEmailData {
  readonly businessName: string;
  readonly tenantSlug: string;
  readonly siteUrl: string;
  readonly subject: string;
  readonly text: string;
}

export type EmailMessage =
  /** Issue #83: Reply-To is required, `supportReplyToOf` (support@ in production). */
  | { readonly to: string; readonly replyTo: string; readonly template: "magic_link"; readonly data: MagicLinkData }
  /** Issue #83: Reply-To is required, `supportReplyToOf` (support@ in production). */
  | { readonly to: string; readonly replyTo: string; readonly template: "receipt"; readonly data: ReceiptData }
  | { readonly to: string; readonly replyTo: string; readonly template: "subscription_canceled"; readonly data: SubscriptionCanceledData }
  /**
   * Issue #219: `messageId`, optional, is the RFC 5322 Message-ID the caller
   * pins (`<id@domain>`), so the ops Send photo link receipt can show the
   * header the SMTP adapter really sent. The SMTP adapter sends it as the
   * Message-ID; the Resend body carries no custom headers and ignores it.
   */
  | { readonly to: string; readonly replyTo: string; readonly template: "photo_link"; readonly data: PhotoLinkEmailData; readonly messageId?: string }
  | { readonly to: string; readonly replyTo: string; readonly template: "photos_up"; readonly data: PhotosUpEmailData }
  | { readonly to: string; readonly replyTo: string; readonly template: "site_rebuilt"; readonly data: SiteRebuiltEmailData }
  | { readonly to: string; readonly replyTo: string; readonly template: "preview_link"; readonly data: PreviewLinkEmailData }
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
    }
  /** INV-29 P3: Reply-To is `NORTHLIGHT_REPLY_TO` exactly, checked at send time; sends only once `STOCK_REMOVED_NOTICE_APPROVED`. */
  | { readonly to: string; readonly replyTo: string; readonly template: "stock_photo_removed"; readonly data: StockPhotoRemovedEmailData }
  /**
   * LF3: to the owner's account address only. Reply-To is the requester's email
   * when given and valid; otherwise, since issue #83, `supportReplyToOf`.
   */
  | { readonly to: string; readonly replyTo: string; readonly template: "lead_received"; readonly data: LeadReceivedEmailData }
  /** Issue #70, amended by issue #83: from `TRANSACTIONAL_FROM_ADDRESS` and reply-to `CONTACT_INBOX` exactly (`./validate.ts`), with its calendar file. */
  | { readonly to: string; readonly from: string; readonly replyTo: string; readonly template: "quarterly_call"; readonly data: QuarterlyCallEmailData }
  /** Issue #70, amended by issue #83: from `TRANSACTIONAL_FROM_ADDRESS` and reply-to `CONTACT_INBOX` exactly (`./validate.ts`). */
  | { readonly to: string; readonly from: string; readonly replyTo: string; readonly template: "quarterly_refresh"; readonly data: QuarterlyRefreshEmailData }
  /** Issue #69: to the owner's account address; Reply-To is `NORTHLIGHT_REPLY_TO` exactly. Sends only once `REVIEW_REPLY_DIGEST_APPROVED` (`./review-reply-drafts.ts`). */
  | { readonly to: string; readonly replyTo: string; readonly template: "review_reply_drafts"; readonly data: ReviewReplyDraftsEmailData }
  // Issue #177: the owner's paid-order email. Reply-To is the buyer's email
  // when it is one plain address, else the support inbox, the #83 rule
  // lead_received follows (`./shop-order.ts`). Gated: every send refuses with
  // notice_unapproved while SHOP_ORDER_EMAIL_APPROVED is false.
  | { readonly to: string; readonly replyTo: string; readonly template: "shop_order_paid"; readonly data: ShopOrderPaidEmailData }
  // Issue #64: the owner's profile change notice. Reply-To is the support
  // inbox. Gated: every send refuses while GBP_CHANGE_NOTICE_APPROVED is false
  // (`./gbp-change-notice.ts`).
  | { readonly to: string; readonly replyTo: string; readonly template: "gbp_profile_changed"; readonly data: GbpChangeNoticeEmailData }
  // Issue #69: the owner's "we posted your reply" notice (INV-2). Reply-To is the
  // support inbox. Gated: every send refuses while
  // REVIEW_REPLY_POSTED_NOTICE_APPROVED is false (`./review-reply-posted.ts`).
  | { readonly to: string; readonly replyTo: string; readonly template: "review_reply_posted"; readonly data: ReviewReplyPostedEmailData }
  // Issue #69: the "we couldn't confirm your Google reply posted" email. Reply-To
  // is the support inbox. Gated: every send refuses while
  // REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED is false (`./review-reply-unconfirmed.ts`).
  | { readonly to: string; readonly replyTo: string; readonly template: "review_reply_unconfirmed"; readonly data: ReviewReplyUnconfirmedEmailData }
  /** The automatic answer to a stored /start request. Fixed words; Reply-To is the support inbox (`./start-received.ts`). */
  | { readonly to: string; readonly replyTo: string; readonly template: "start_received"; readonly data: StartReceivedEmailData }
  /** Internal, to `OPS_ALERT_TO` only, never a customer; no reply-to (INV-8 amendment 2026-09-27c). */
  | { readonly to: string; readonly template: "ops_alert"; readonly data: OpsAlertPayload };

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
  "preview_link",
  "subscription_paused_by_operator",
  "subscription_canceled_by_operator",
  "stock_photo_removed",
  "lead_received",
  "quarterly_call",
  "quarterly_refresh",
  "review_reply_drafts",
  "shop_order_paid",
  "gbp_profile_changed",
  "review_reply_posted",
  "review_reply_unconfirmed",
  "start_received",
  "ops_alert",
]);

const REPLY_TO_TEMPLATES: ReadonlySet<string> = new Set<ReplyToEmailMessage["template"]>([
  "magic_link",
  "receipt",
  "subscription_canceled",
  "photo_link",
  "photos_up",
  "site_rebuilt",
  "preview_link",
  "subscription_paused_by_operator",
  "subscription_canceled_by_operator",
  "stock_photo_removed",
  "quarterly_call",
  "quarterly_refresh",
  "review_reply_drafts",
  "lead_received",
  "shop_order_paid",
  "gbp_profile_changed",
  "review_reply_posted",
  "review_reply_unconfirmed",
  "start_received",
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
