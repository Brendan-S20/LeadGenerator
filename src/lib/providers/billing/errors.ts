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

export interface BillingErrorOptions {
  status?: number;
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

  constructor(kind: BillingErrorKind, message: string, options: BillingErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.status = options.status ?? null;
    this.sessionId = options.sessionId ?? null;
    this.attempts = options.attempts ?? 1;
  }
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
