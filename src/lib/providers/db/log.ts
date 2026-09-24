/**
 * Structured logging for the database adapter, closed-scalar like
 * `places/log.ts` and `billing/log.ts`: every field is an identifier of the
 * adapter's own (an operation name, a table name, an HTTP method) or a
 * number. There is no field for a slug, an email, a URL, a filter or a row,
 * because a PostgREST URL carries its filter values in the query string
 * (`?normalized_email=eq.<address>`), so logging a URL would log a suppressed
 * address. Never add a free-text field here.
 */

import type { DbErrorKind } from "./errors";

export type DbLogEvent = "db.ok" | "db.retry" | "db.error";

export interface DbLogRecord {
  readonly event: DbLogEvent;
  /** `tenants.getBySlug` for an operation record; the table for a retry record. */
  readonly op: string;
  readonly ms: number;
  /** Retry records only: which attempt just failed, and the verb. */
  readonly attempt?: number;
  readonly method?: string;
  readonly status?: number;
  readonly code?: string;
  readonly errorKind?: DbErrorKind;
}

export type DbLogger = (record: DbLogRecord) => void;

/** Retries and failures only; one line per successful query would bury them. */
export const defaultDbLogger: DbLogger = (record) => {
  if (record.event === "db.ok") return;
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

export const silentDbLogger: DbLogger = () => {};
