/**
 * Structured logging for the stock bytes store, closed-scalar like
 * `db/log.ts` and `stock/log.ts`: an event, an operation, a rendition name
 * from a closed set, and numbers. There is no field for a path, a URL, a
 * library id, a photographer's name or a key, and none may be added: a
 * Storage URL carries the object key, and the credit is a person's name.
 */

import type { StorageErrorKind } from "./errors";
import type { StockRenditionName } from "./types";

export type StorageLogEvent = "storage.ok" | "storage.retry" | "storage.error" | "storage.refused";

export interface StorageLogRecord {
  readonly event: StorageLogEvent;
  readonly op: "put" | "upload" | "verify" | "read";
  readonly ms: number;
  readonly rendition?: StockRenditionName;
  readonly attempt?: number;
  readonly status?: number;
  /** Bytes written, or renditions stored for a `put`. */
  readonly bytes?: number;
  readonly renditions?: number;
  readonly errorKind?: StorageErrorKind;
}

export type StorageLogger = (record: StorageLogRecord) => void;

/** Retries, failures and refusals only. */
export const defaultStorageLogger: StorageLogger = (record) => {
  if (record.event === "storage.ok") return;
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

export const silentStorageLogger: StorageLogger = () => {};
