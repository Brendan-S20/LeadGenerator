/**
 * Typed errors for the stock adapter. ADR-0005.
 *
 * A message here never carries a response body, the search subject, or an API
 * key. It may name a field path (so a refused candidate says which licence
 * field is missing) and a provider photo id, which is a public identifier.
 */

export type StockErrorKind =
  /** No provider selected, the selected provider is not ruled usable yet, or no key. */
  | "not_configured"
  /** The caller passed search arguments we cannot use. */
  | "invalid_request"
  /** A candidate failed the zod gate or belongs to another provider. No record is minted. */
  | "invalid_candidate"
  /** The provider requires hotlinking, so its bytes may not be stored and served by us. */
  | "storage_forbidden"
  /** 401 or 403. */
  | "unauthorized"
  /** A photo id the provider does not know, or has removed. */
  | "not_found"
  /** 429. Retried with jitter, then surfaced. */
  | "rate_limited"
  /** 5xx. Retried with jitter, then surfaced. */
  | "upstream"
  /** Our own deadline elapsed. */
  | "timeout"
  /** The request never completed: DNS, TLS, socket. */
  | "transport"
  /** A 200 whose body is not the shape we asked for, or bytes that are not an allowed image. */
  | "malformed_response";

export interface StockErrorOptions {
  status?: number;
  /** Safe to carry and to log: a provider photo id is public. */
  providerPhotoId?: string;
  attempts?: number;
  cause?: unknown;
}

export class StockError extends Error {
  override name: string = "StockError";
  readonly kind: StockErrorKind;
  readonly status: number | null;
  readonly providerPhotoId: string | null;
  readonly attempts: number;

  constructor(kind: StockErrorKind, message: string, options: StockErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.status = options.status ?? null;
    this.providerPhotoId = options.providerPhotoId ?? null;
    this.attempts = options.attempts ?? 1;
  }
}

/**
 * The live adapter's refusal while it waits on the docs/03 stock ruling and on
 * the key. Kind `not_configured`, so a caller that handles `StockError` by kind
 * needs nothing new; the class exists so the refusal is unmistakable in a
 * stack trace and greppable in a test.
 */
export class NotConfiguredError extends StockError {
  override name = "NotConfiguredError";

  constructor(message: string) {
    super("not_configured", message);
  }
}

export function isStockError(value: unknown): value is StockError {
  return value instanceof StockError;
}

const RETRYABLE: ReadonlySet<StockErrorKind> = new Set<StockErrorKind>([
  "rate_limited",
  "upstream",
  "timeout",
  "transport",
]);

export function isRetryable(error: StockError): boolean {
  return RETRYABLE.has(error.kind);
}
