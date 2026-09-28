/**
 * Typed errors for the transactional email adapter. ADR-0005.
 *
 * A message here never carries the recipient address or the rendered body:
 * both can carry a customer's personal data, and a thrown error is exactly
 * the kind of value that ends up in an error reporter or a log line by
 * accident.
 */

export type EmailErrorKind =
  /** No API key in the environment, or the outbox directory is unwritable at startup. */
  | "not_configured"
  /** The caller passed something unusable: no `to`, no `@`, or an unrecognized template. */
  | "invalid_request"
  /** A `template` value outside the closed union, caught at the runtime boundary. */
  | "unknown_template"
  /** A notice whose wording compliance has not yet approved to send (`STOCK_REMOVED_NOTICE_APPROVED`). Never retried. */
  | "notice_unapproved"
  /** Writing the dev outbox file failed. */
  | "outbox_write_failed"
  /** 401 or 403. Key missing, restricted, or revoked. */
  | "unauthorized"
  /** 429. Retried with jitter, then surfaced. */
  | "rate_limited"
  /** 5xx. Retried with jitter, then surfaced. */
  | "upstream"
  /** Our own deadline elapsed. */
  | "timeout"
  /** The request never completed: DNS, TLS, socket. */
  | "transport";

export interface EmailErrorOptions {
  status?: number;
  attempts?: number;
  cause?: unknown;
}

export class EmailError extends Error {
  readonly name = "EmailError";
  readonly kind: EmailErrorKind;
  readonly status: number | null;
  readonly attempts: number;

  constructor(kind: EmailErrorKind, message: string, options: EmailErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.status = options.status ?? null;
    this.attempts = options.attempts ?? 1;
  }
}

export function isEmailError(value: unknown): value is EmailError {
  return value instanceof EmailError;
}

const RETRYABLE: ReadonlySet<EmailErrorKind> = new Set<EmailErrorKind>([
  "rate_limited",
  "upstream",
  "timeout",
  "transport",
]);

export function isRetryable(error: EmailError): boolean {
  return RETRYABLE.has(error.kind);
}
