/**
 * Errors from the Meta adapter (issue #179). One class, one kind per outcome
 * the app acts on. A message never carries a token, a code, a secret or a
 * response body: the Graph API's own error text is read for its code and
 * then dropped.
 */

export type MetaErrorKind =
  | "invalid_request"
  /** The token is expired, revoked, or no longer carries the permission. The owner reconnects. */
  | "unauthorized"
  | "not_found"
  | "rate_limited"
  | "unavailable"
  | "bad_response"
  | "crypto";

export class MetaError extends Error {
  readonly kind: MetaErrorKind;
  readonly status: number | undefined;
  constructor(kind: MetaErrorKind, message: string, status?: number) {
    super(message);
    this.name = "MetaError";
    this.kind = kind;
    this.status = status;
  }
}

export function isMetaError(err: unknown): err is MetaError {
  return err instanceof MetaError;
}

/**
 * The Graph API answers most failures as HTTP 400 with `error.code`. Codes
 * that mean the token no longer works (190 and its subcodes, 102, 10, and the
 * 200 to 299 permission range) are `unauthorized`, so the app marks the
 * connection "reconnect needed". Codes 4, 17, 32 and 613 are throttles. 1 and
 * 2 are Meta's own transient failures.
 */
export function kindForGraphError(status: number, code: number | undefined): MetaErrorKind {
  if (code === 190 || code === 102 || code === 10 || (code !== undefined && code >= 200 && code <= 299)) return "unauthorized";
  if (code === 4 || code === 17 || code === 32 || code === 613) return "rate_limited";
  if (code === 1 || code === 2) return "unavailable";
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "unavailable";
  return "invalid_request";
}
