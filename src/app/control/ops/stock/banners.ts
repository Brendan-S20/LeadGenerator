/**
 * The /ops/stock line for what became of a rejected photo's stored bytes,
 * keyed by the redirect `applyStockWrite` sends (`src/app/_lib/ops/stock-write.ts`):
 * `?bytes=kept&id=<library id>` when the reject landed and the delete did not,
 * `?bytes=removed` when a reject of an already rejected row retried the delete
 * and it went. Shown beside the audit banner, the way `audit=failed` is: the
 * reject stands either way, and the operator audit row carries the error's
 * class and kind.
 *
 * A `.ts` module so a test renders the same strings the page does. Operator
 * facing only.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const BYTES_KEPT_BANNER =
  "The photo is rejected and can never be placed on a site, but its stored copies were NOT deleted from the stock bucket. The operator audit row records the failure. Nothing is served from them; they cost storage until deleted.";

export const BYTES_RETRY_LINE = "Reject it again to retry only the delete; nothing else changes.";

export const BYTES_REMOVED_BANNER = "The photo was already rejected. Its stored copies are now deleted from the stock bucket.";

export interface BytesBanner {
  readonly text: string;
  /** The confirm page that retries the delete, or null. Only for a well-formed library id. */
  readonly retryHref: string | null;
}

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);

/** The bytes line for a `?bytes=` value, or null for none or an unknown one. */
export function bytesBanner(q: { readonly bytes?: unknown; readonly id?: unknown }): BytesBanner | null {
  const bytes = first(q.bytes);
  if (bytes === "removed") return { text: BYTES_REMOVED_BANNER, retryHref: null };
  if (bytes !== "kept") return null;
  const id = first(q.id);
  const retryHref = typeof id === "string" && UUID.test(id) ? `/ops/stock/confirm?action=reject&id=${id}` : null;
  return { text: BYTES_KEPT_BANNER, retryHref };
}
