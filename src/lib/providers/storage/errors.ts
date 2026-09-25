/**
 * The stock bytes store's one error type. ADR-0005.
 *
 * A message is always fixed text written in this directory. It may name a
 * field (`credit.pageUrl`) or a rendition (`1280.webp`), both closed sets of
 * ours. It never carries a response body, a URL, a path, a photographer's
 * name or a key: Storage error bodies can echo the object key, and a
 * Supabase URL is one config value away from the service-role key.
 */

export type StorageErrorKind =
  /** SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing or unusable, or a browser-like runtime. */
  | "not_configured"
  /** A path outside the stock bucket, a content type we do not store, or a credit field missing or malformed. */
  | "invalid_request"
  /** Magic bytes that are not JPEG, PNG or WebP, a mismatch with the declared type, or an animated image. */
  | "unsupported_image"
  /** The decoder refused the bytes: truncated, corrupt, or a warning under `failOn`. */
  | "undecodable"
  /** More bytes or more pixels than the boundary decodes. */
  | "too_large"
  /** Narrower than the widest variant, so a variant would be an upscale. */
  | "below_floor"
  /** The 1280 WebP stays over its byte budget at the lowest quality tried. */
  | "over_budget"
  /** An object is already at the path with different bytes. Nothing is overwritten. */
  | "conflict"
  /** The bucket does not exist (or the object, on a verify read). */
  | "not_found"
  /** 401 or 403. */
  | "unauthorized"
  /** 429 after retries. */
  | "rate_limited"
  /** 5xx after retries. */
  | "upstream"
  /** Our own per-request deadline elapsed. */
  | "timeout"
  /** The request never completed: DNS, TLS, socket. */
  | "transport"
  /** A 2xx whose body is not the shape Storage documents. */
  | "malformed_response";

export class StorageError extends Error {
  override readonly name = "StorageError";
  readonly kind: StorageErrorKind;
  /** The HTTP status, when the request got that far. */
  readonly status: number | null;

  constructor(kind: StorageErrorKind, detail: string, options: { status?: number | null } = {}) {
    super(`stock storage failed: ${kind}. ${detail}`);
    this.kind = kind;
    this.status = options.status ?? null;
  }
}

export function isStorageError(value: unknown): value is StorageError {
  return value instanceof StorageError;
}
