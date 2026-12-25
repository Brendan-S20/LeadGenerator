/**
 * Typed errors for the Business Profile adapter (issue #64).
 *
 * A message never quotes a token, a response body or a request URL with a
 * query string: a refresh token in a log is a credential at rest.
 */
export type GbpErrorKind =
  /** No consent grant id was passed to a write (INV-1). Thrown before any request. */
  | "no_consent"
  /** The input failed our own checks before a request was made. */
  | "invalid_request"
  /** Google answered 401 or 403: the token is revoked, expired or lacks business.manage. */
  | "unauthorized"
  /** Google answered 404 for the location or review. */
  | "not_found"
  /** Google answered 429. */
  | "rate_limited"
  /** Google answered 5xx, or the network failed. */
  | "unavailable"
  /** Google answered 2xx with a body our schema refused. */
  | "bad_response"
  /** Token encryption key missing or malformed, or a ciphertext that does not open. */
  | "crypto";

export class GbpError extends Error {
  readonly kind: GbpErrorKind;
  readonly status?: number;
  constructor(kind: GbpErrorKind, message: string, status?: number) {
    super(message);
    this.name = "GbpError";
    this.kind = kind;
    this.status = status;
  }
}

export function isGbpError(value: unknown): value is GbpError {
  return value instanceof GbpError;
}

/** The kind for an HTTP status, so every caller maps them the same way. */
export function kindForStatus(status: number): GbpErrorKind {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "unavailable";
  return "invalid_request";
}

const REFUSALS: readonly GbpErrorKind[] = ["no_consent", "invalid_request", "unauthorized", "not_found", "rate_limited", "crypto"];

/** Google (or our own check before the request) said no. A timeout, a 5xx or an unreadable answer may still have written. */
export function definitelyNotWritten(error: unknown): boolean {
  return isGbpError(error) && error.status !== 408 && REFUSALS.includes(error.kind);
}
