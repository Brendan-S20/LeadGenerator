/**
 * Structured logging for the storage provider (the stock bytes store and the
 * owner photo store), closed-scalar like `db/log.ts` and `stock/log.ts`: an
 * event, the store, an operation, a rendition name from a closed set, and
 * numbers. There is no field for a path, a URL, a library id, a tenant id, a
 * media id, a photographer's name, a file name or a key, and none may be
 * added: a Storage URL carries the object key, the credit is a person's name,
 * and an owner's original file name can be their home address (ADR-0019
 * decision 3).
 */

import type { StorageErrorKind, StorageScope } from "./errors";
import type { StockRenditionName } from "./types";

export type StorageLogEvent = "storage.ok" | "storage.retry" | "storage.error" | "storage.refused";

export interface StorageLogRecord {
  readonly event: StorageLogEvent;
  /** Absent on records from before the owner store existed; the stock store's. */
  readonly store?: StorageScope;
  readonly op: "put" | "upload" | "verify" | "read" | "variants" | "thumbnail" | "remove" | "list" | "sweep";
  readonly ms: number;
  readonly rendition?: StockRenditionName;
  readonly attempt?: number;
  readonly status?: number;
  /** Bytes written, or renditions stored for a `put`. */
  readonly bytes?: number;
  readonly renditions?: number;
  /** Objects deleted, or directories looked at, for a `remove` or a `sweep`. */
  readonly removed?: number;
  readonly scanned?: number;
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
