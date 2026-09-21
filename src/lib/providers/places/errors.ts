/**
 * Typed errors for the Places adapter. ADR-0005.
 *
 * A message here never carries a response body, a query string, an API key, or
 * anything a customer typed. INV-21 counts an error report holding a response
 * body as storage, and the rule is easier to keep if the error type cannot
 * carry one in the first place.
 */

export type PlacesErrorKind =
  /** No API key in the environment. A configuration fault, not a runtime one. */
  | "not_configured"
  /** Our request was malformed, or the caller passed something unusable. */
  | "invalid_request"
  /** 401 or 403. Key missing, restricted, or the API is not enabled. */
  | "unauthorized"
  /** A place id that Places does not know, or that has been retired. */
  | "not_found"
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

export interface PlacesErrorOptions {
  status?: number;
  /** Safe to carry and safe to log: a place id is the one durable value. */
  placeId?: string;
  attempts?: number;
  cause?: unknown;
}

export class PlacesError extends Error {
  readonly name = "PlacesError";
  readonly kind: PlacesErrorKind;
  readonly status: number | null;
  readonly placeId: string | null;
  readonly attempts: number;

  constructor(kind: PlacesErrorKind, message: string, options: PlacesErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.status = options.status ?? null;
    this.placeId = options.placeId ?? null;
    this.attempts = options.attempts ?? 1;
  }
}

export function isPlacesError(value: unknown): value is PlacesError {
  return value instanceof PlacesError;
}

const RETRYABLE: ReadonlySet<PlacesErrorKind> = new Set<PlacesErrorKind>([
  "rate_limited",
  "upstream",
  "timeout",
  "transport",
]);

export function isRetryable(error: PlacesError): boolean {
  return RETRYABLE.has(error.kind);
}
