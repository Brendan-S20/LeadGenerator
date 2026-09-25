import type { Db, StockMediaOpsReads, StockMediaTable, StockPhotosTable } from "@/lib/providers/db/types";

/**
 * The database surface the stock store needs. ADR-0020 decisions 3 and 4,
 * migration 0011, INV-29.
 *
 * JOIN POINT, landed (sprint 2026-09-25-q wave 2b). The table declarations
 * that stood here moved verbatim into `src/lib/providers/db/types.ts`, where
 * `Db` now carries `stockPhotos` and `stockMedia` and both `postgresDb` and
 * `fakeDb` implement them; the bytes store moved into
 * `src/lib/providers/storage/types.ts`. This file re-exports them under the
 * same names, so nothing that imported from here moves.
 *
 * Shapes follow the provider's conventions (types.ts): camelCase, timestamps
 * as ISO 8601 `toISOString()` strings, dates as `YYYY-MM-DD`, every method
 * async, `DbError` on failure with the same kinds (`not_found`, `conflict`,
 * `invalid_request`).
 *
 * TENANT KEYS. `stock_photos` is not tenant data (no tenant column, service
 * role only, 0011), so its methods take no slug. Every `stockMedia` method
 * that reads or writes one tenant's rows takes the slug as a required
 * argument. The two cross-tenant `stockMedia` methods are the P3 takedown
 * path: the read is `listForOps`, behind the ops fence (`ops/fence.test.ts`
 * reserves the name for cross-tenant reads), and `markWithdrawn` returns a
 * count, never rows.
 */

export {
  STOCK_PHOTO_STATUSES,
  STOCK_MEDIA_SLOT,
  type StockPhotoStatus,
  type StockLibraryProvider,
  type StockLibraryKind,
  type StockPhotoRow,
  type StockPhotoInsert,
  type StockApproval,
  type StockRejection,
  type StockWithdrawal,
  type StockPhotosTable,
  type StockMediaReviewStatus,
  type StockMediaRow,
  type StockMediaInsert,
  type StockMediaTable,
} from "@/lib/providers/db/types";

// ------------------------------------------------------------- the join

export interface StockTables {
  readonly stockPhotos: StockPhotosTable;
  /** The tenant-scoped methods plus the one cross-tenant read declared behind the ops fence. */
  readonly stockMedia: StockMediaTable & StockMediaOpsReads;
}

/** What `Db` becomes once the additions land. */
export type DbWithStock = Db & StockTables;

export class StockTablesNotWiredError extends Error {
  override name = "StockTablesNotWiredError";
  constructor() {
    super(
      "The db provider has no stockPhotos or stockMedia table yet (ADR-0020). The stock library needs the Db " +
        "additions declared in src/app/_lib/media/stock-tables.ts; until they land, stock commands and /ops/stock refuse.",
    );
  }
}

function isTable(value: unknown, methods: readonly string[]): boolean {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return methods.every((name) => typeof record[name] === "function");
}

const PHOTO_METHODS = ["insertPending", "getById", "findByProviderPhoto", "approve", "reject", "withdraw", "listApproved", "listAll"] as const;
const MEDIA_METHODS = ["insertFromLibrary", "listBySlug", "listForOps", "markWithdrawn"] as const;

/**
 * The stock tables of a `Db`, or `StockTablesNotWiredError`. A runtime check
 * because the interface addition is not in `Db` yet; once it is, this is a
 * plain property read.
 */
export function stockTablesFrom(db: Db | DbWithStock): StockTables {
  const candidate = db as Partial<StockTables>;
  if (!isTable(candidate.stockPhotos, PHOTO_METHODS) || !isTable(candidate.stockMedia, MEDIA_METHODS)) {
    throw new StockTablesNotWiredError();
  }
  return { stockPhotos: candidate.stockPhotos as StockPhotosTable, stockMedia: candidate.stockMedia as StockTables["stockMedia"] };
}

// ---------------------------------------------------------------- bytes

/**
 * The private `stock-photos` bucket behind the ADR-0019 decision 3 re-encode
 * and INV-29 S8 (ADR-0020 decision 3). Declared in
 * `src/lib/providers/storage/types.ts`; `supabaseStockBytesStore` and
 * `fakeStockBytesStore` in `src/lib/providers/storage` implement it.
 */
export type { StockBytesStore } from "@/lib/providers/storage/types";

export class StockStorageNotWiredError extends Error {
  override name = "StockStorageNotWiredError";
  constructor() {
    super(
      "No stock-photos storage is wired (ADR-0020 decision 3; the storage interface and the ADR-0019 re-encode are " +
        "integrations-engineer work). Fetch refuses rather than recording a library row with no bytes behind it.",
    );
  }
}
