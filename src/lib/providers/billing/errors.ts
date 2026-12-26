/**
 * Typed errors for the billing adapter. ADR-0005.
 *
 * A message here never carries a card number, a customer's name or address,
 * or a raw webhook body: the same discipline `places/errors.ts` applies to a
 * Places response body applies here to whatever Stripe (or its fake) would
 * otherwise hand back.
 */

export type BillingErrorKind =
  /** No secret key in the environment. A configuration fault, not a runtime one. */
  | "not_configured"
  /**
   * A live-mode key or object while BILLING_LIVE_ENABLED is not `true`
   * (`./lifecycle`). Deliberate, not a fault: nothing moves real money until
   * Brendan turns it on.
   */
  | "live_disabled"
  /** Our request was malformed, or the caller passed something unusable. */
  | "invalid_request"
  /** A tier id outside `TIERS`. */
  | "unknown_tier"
  /** A session id the provider has no record of. */
  | "unknown_session"
  /** A checkout session that was already settled. */
  | "already_completed"
  /** 401 or 403. Key missing, restricted, or revoked. */
  | "unauthorized"
  /** 429. Retried with jitter, then surfaced. */
  | "rate_limited"
  /** 5xx. Retried with jitter, then surfaced. */
  | "upstream"
  /** Our own deadline elapsed. */
  | "timeout"
  /** The request never completed: DNS, TLS, socket. */
  | "transport"
  /** A 200 whose body does not match the shape we asked for. */
  | "malformed_response";

/**
 * Which lifecycle refusal this is, for a caller that must tell them apart
 * (the console names each one). Identifiers only.
 *   no_subscription        the session started no subscription;
 *   subscription_canceled  the subscription already ended, so it cannot be
 *                          paused, resumed or set to cancel at period end;
 *   open_invoice           a pause was refused because an unpaid invoice from
 *                          before the pause would keep being retried (Stripe
 *                          retries invoices created before a pause), so
 *                          "you won't be charged while it's paused" would be
 *                          false;
 *   invoices_not_voided    an immediate cancel LANDED, but at least one open
 *                          invoice could not be voided. Repeat the same call:
 *                          it answers `changed: false` and voids the rest;
 *   cancel_pending         a pause was refused because the subscription is
 *                          already set to cancel (at period end, or at a
 *                          `cancel_at` date): INV-28 L4;
 *   draft_invoice          a pause was refused because a draft invoice exists.
 *                          A draft made before the pause is on the "before"
 *                          side of Stripe's pause, so `void` does not reach it
 *                          and it can finalize and charge for the paused
 *                          period: INV-28 L4a. Nothing deletes or voids the
 *                          draft to get past this;
 *   pending_charges        a cancel at period end was refused because the
 *                          customer has pending invoice items, which Stripe
 *                          collects at the period end, so "You won't be
 *                          charged after that" would be false: INV-28 L6;
 *   no_customer            a portal session was refused because the checkout
 *                          session names no customer to open a portal for;
 *   portal_misconfigured   a portal session was refused (kind
 *                          `not_configured`) because the portal configuration
 *                          would let the customer do more than update a card,
 *                          or not even that (`./portal`), or is inactive or
 *                          missing. Nothing was created;
 *   addon_out_of_date      a store add-on form was answered with an earlier
 *                          request's saved answer, or the subscription read
 *                          after it is not as it asked;
 *   addon_credit_pending   the store add-on was removed and the credit for its
 *                          unused part is not confirmed yet.
 */
export type BillingRefusalCode =
  | "no_subscription"
  | "subscription_canceled"
  | "open_invoice"
  | "invoices_not_voided"
  | "cancel_pending"
  | "draft_invoice"
  | "pending_charges"
  | "no_customer"
  | "portal_misconfigured"
  | "not_paid"
  | "no_invoice"
  | "plan_not_changeable"
  | "same_tier"
  | "tier_not_for_sale"
  | "addon_not_for_sale"
  | "addon_out_of_date"
  | "addon_credit_pending"
  | "payment_failed"
  | "preview_expired";

export interface BillingErrorOptions {
  status?: number;
  code?: BillingRefusalCode;
  /** Safe to carry and safe to log: an opaque session id, never a card or a customer name. */
  sessionId?: string;
  attempts?: number;
  cause?: unknown;
}

export class BillingError extends Error {
  readonly name = "BillingError";
  readonly kind: BillingErrorKind;
  readonly status: number | null;
  readonly sessionId: string | null;
  readonly attempts: number;
  readonly code: BillingRefusalCode | null;

  constructor(kind: BillingErrorKind, message: string, options: BillingErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.code = options.code ?? null;
    this.status = options.status ?? null;
    this.sessionId = options.sessionId ?? null;
    this.attempts = options.attempts ?? 1;
  }
}

/**
 * Issue #897: a failed cancel at period end of which it is known that nothing
 * was changed. A provider marks it; an unmarked failure is an unknown outcome.
 */
const NOTHING_CHANGED = new WeakSet<BillingError>();

export function markNothingChanged(error: BillingError): BillingError {
  NOTHING_CHANGED.add(error);
  return error;
}

export function leftNothingChanged(error: BillingError): boolean {
  return NOTHING_CHANGED.has(error);
}

export function isBillingError(value: unknown): value is BillingError {
  return value instanceof BillingError;
}

const RETRYABLE: ReadonlySet<BillingErrorKind> = new Set<BillingErrorKind>([
  "rate_limited",
  "upstream",
  "timeout",
  "transport",
]);

export function isRetryable(error: BillingError): boolean {
  return RETRYABLE.has(error.kind);
}
