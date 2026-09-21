/**
 * Structured logging for the Places adapter.
 *
 * The event shape is a closed set of scalars on purpose. There is no field for
 * a response body, no field for the query, and no field for a business name,
 * address or phone number, because INV-21 treats a log line carrying a Places
 * response as storage and because the query is something a customer typed.
 *
 * What is safe: the place id, which is the one value the terms allow us to keep
 * (Service Specific Terms A.3), the HTTP status, and our own timing.
 */

import type { PlacesErrorKind } from "./errors";

export type PlacesLogEvent = "places.ok" | "places.retry" | "places.error";

export interface PlacesLogRecord {
  readonly event: PlacesLogEvent;
  readonly op: "searchByName" | "getById";
  readonly attempt: number;
  readonly ms: number;
  readonly status?: number;
  readonly placeId?: string;
  readonly errorKind?: PlacesErrorKind;
}

export type PlacesLogger = (record: PlacesLogRecord) => void;

/**
 * Failures and retries only. A successful identity lookup is unremarkable and
 * logging one per confirmation session buys nothing, so the default stays quiet
 * and the caller can inject a logger that records everything.
 */
export const defaultPlacesLogger: PlacesLogger = (record) => {
  if (record.event === "places.ok") return;
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

export const silentPlacesLogger: PlacesLogger = () => {};
