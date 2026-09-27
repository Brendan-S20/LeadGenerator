/**
 * The storage provider's one error type, shared by the stock bytes store and
 * the owner photo store. ADR-0005.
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
  /** A path outside the store's bucket, a malformed id, a content type we do not store, or a credit field missing or malformed. */
  | "invalid_request"
  /** Magic bytes that are not JPEG, PNG or WebP, a mismatch with the declared type, or an animated image. */
  | "unsupported_image"
  /** The decoder refused the bytes: truncated, corrupt, or a warning under `failOn`. */
  | "undecodable"
  /** More bytes or more pixels than the boundary decodes. */
  | "too_large"
  /** Stock: narrower than the widest variant. Owner: a short edge under 720 px. */
  | "below_floor"
  /** The 1280 WebP stays over its byte budget at the lowest quality tried. */
  | "over_budget"
  /** An object is already at the path with different bytes. Nothing is overwritten. */
  | "conflict"
  /** The store will not delete: the library row it re-read is not in a state whose bytes may go (only `rejected` is). */
  | "refused"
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

/** Which store raised it. A closed set, so the message prefix never carries caller text. */
export type StorageScope = "stock" | "owner";

/**
 * What the magic bytes named when an owner photo is refused as
 * `unsupported_image`, so the upload page can say it in plain words ("that
 * is an iPhone HEIC file"). A closed set read from the first bytes only,
 * never a file name or a Content-Type.
 */
export type RefusedImageFormat = "heic" | "avif" | "gif" | "tiff" | "svg" | "pdf" | "bmp" | "unknown";

export class StorageError extends Error {
  override readonly name = "StorageError";
  readonly kind: StorageErrorKind;
  /** The HTTP status, when the request got that far. */
  readonly status: number | null;
  readonly scope: StorageScope;
  /** Set only on an owner photo's `unsupported_image` refusal. */
  readonly refusedFormat: RefusedImageFormat | null;

  constructor(
    kind: StorageErrorKind,
    detail: string,
    options: { status?: number | null; scope?: StorageScope; refusedFormat?: RefusedImageFormat } = {},
  ) {
    const scope = options.scope ?? "stock";
    super(`${scope === "owner" ? "owner photo" : "stock"} storage failed: ${kind}. ${detail}`);
    this.kind = kind;
    this.status = options.status ?? null;
    this.scope = scope;
    this.refusedFormat = options.refusedFormat ?? null;
  }
}

export function isStorageError(value: unknown): value is StorageError {
  return value instanceof StorageError;
}
