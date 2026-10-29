/**
 * Public surface of the database provider. ADR-0005, ADR-0017.
 *
 * SERVER ONLY. Importing this module evaluates `./client`, which throws in a
 * browser context before anything reads the service-role key. A store that
 * only needs the types imports `@/lib/providers/db/types`, which has no
 * runtime code and is safe anywhere.
 *
 * Nothing exported here is a supabase-js type. `postgresDb` returns `Db`.
 */

export type * from "./types";
export { TENANT_STATUSES, STOCK_PHOTO_STATUSES, STOCK_MEDIA_SLOT, SITE_PHOTOS_CLASS, PHOTO_LINK_METHOD, ACTION_LOG_CLASSES, PREVIEW_PURGE_LIMIT_DEFAULT, PREVIEW_PURGE_LIMIT_MAX, FACT_CONFIRM_FIELDS, FACT_CORRECTION_NOTE_MAX, FACT_CORRECTION_RESOLUTIONS } from "./types";
export { FACT_ATTESTATIONS_TABLE, FACT_CORRECTIONS_TABLE } from "./fact-confirm";
export { CHANGE_REQUESTS_TABLE, CHANGE_REQUEST_STATUSES } from "./change-requests";
export { FACT_EDITS_TABLE, FACT_EDIT_FIELDS, PUBLIC_EDIT_FIELDS, OWNER_ONLY_EDIT_FIELDS, FACT_EDIT_SOURCES, PRE_CLAIM_SOURCES, POST_CLAIM_SOURCES } from "./fact-edits";

export { DbError, isDbError, type DbErrorKind, type DbErrorOptions } from "./errors";
export { defaultDbLogger, silentDbLogger, type DbLogger, type DbLogEvent, type DbLogRecord } from "./log";
export { SERVER_ONLY_MESSAGE, URL_ENV, KEY_ENV } from "./guard";
export { OPS_SIGNIN_FAILURE_WINDOW_MS, OWNER_PHOTOS_PER_SLOT, OWNER_PHOTOS_LIVE_PER_TENANT, PHOTO_REQUEST_MAX_PHOTOS } from "./rules";
export { postgresDb, PURGE_UNCLAIMED_PREVIEWS_RPC, INTEREST_TABLE, MAGIC_LINK_USES_TABLE, OPS_SIGNIN_FAILURES_TABLE, STOCK_PHOTOS_TABLE, TRADE_INTAKE_TABLE, TRADE_INTAKE_COLUMNS, type PostgresDbOptions } from "./postgres";
export { PHOTO_REQUESTS_TABLE } from "./photos-postgres";
export {
  postgresOpsAccounts,
  postgresLifecycleLedger,
  OPS_OPERATORS_TABLE,
  OPS_SESSIONS_TABLE,
  OPS_AUDIT_TABLE,
  type PostgresOpsAccountsOptions,
} from "./ops-accounts-postgres";
export { fakeDb, FAKE_NORTH_ORG_ID, NORTH_ORG_NAME, type FakeDb, type FakeDbOptions, type FakeDbSeed } from "./fake";

import type { Db } from "./types";
import { postgresDb } from "./postgres";

let shared: Db | null = null;

/**
 * One postgres adapter per process, built from the environment on first
 * call, never at import (a files-mode process or a build never needs the
 * key). Holds a client, never a cached read: every method call is a query.
 */
export function sharedPostgresDb(): Db {
  if (!shared) shared = postgresDb();
  return shared;
}
