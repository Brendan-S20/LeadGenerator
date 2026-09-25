/**
 * Structured logging for the stock adapter.
 *
 * A closed set of scalars. There is no field for the search subject (the
 * pipeline builds it and it could carry a business name), none for a URL (a
 * signed image URL can carry a key or a token), and none for the API key. A
 * provider photo id is public and safe.
 */

import type { StockErrorKind } from "./errors";
import type { StockProviderName } from "./types";

export type StockLogEvent = "stock.ok" | "stock.retry" | "stock.error" | "stock.refused";

export interface StockLogRecord {
  readonly event: StockLogEvent;
  readonly op: "configure" | "search" | "fetchForStorage";
  readonly provider: StockProviderName | "unset";
  readonly attempt: number;
  readonly ms: number;
  readonly status?: number;
  readonly count?: number;
  readonly providerPhotoId?: string;
  readonly errorKind?: StockErrorKind;
  /** Photos a search response carried that the candidate gate refused. */
  readonly dropped?: number;
  /** The provider's X-Ratelimit-Remaining after a search, when it sent one. */
  readonly rateLimitRemaining?: number;
}

export type StockLogger = (record: StockLogRecord) => void;

/** Failures, retries and refusals only; a successful search is unremarkable. */
export const defaultStockLogger: StockLogger = (record) => {
  if (record.event === "stock.ok") return;
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

export const silentStockLogger: StockLogger = () => {};
