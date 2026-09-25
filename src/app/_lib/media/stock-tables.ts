import type { Db } from "@/lib/providers/db/types";
import type { StockMediaOpsReads } from "@/app/_lib/ops/stock-reads";

/**
 * The database surface the stock store needs, declared here until it lands in
 * the db provider. ADR-0020 decisions 3 and 4, migration 0011, INV-29.
 *
 * JOIN POINT. These two tables are the `Db` interface additions this sprint
 * asks the integrations-engineer for (src/lib/providers/db is theirs): add
 * `stockPhotos: StockPhotosTable` and `stockMedia: StockMediaTable` (plus the
 * cross-tenant read in `src/app/_lib/ops/stock-reads.ts`) to `Db`,
 * implement both in `postgresDb` against 0011 and in `fakeDb`, and move these
 * declarations into `providers/db/types.ts` verbatim. Until then
 * `stockTablesFrom(db)` finds neither and throws `StockTablesNotWiredError`,
 * so every caller fails closed with a named reason instead of a type cast. When
 * they land, this file shrinks to a re-export and nothing else moves.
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
 * path: the read is declared in `src/app/_lib/ops/stock-reads.ts`, behind the
 * ops fence (`ops/fence.test.ts` reserves its name, `listForOps`, for
 * cross-tenant reads), and `markWithdrawn` returns a count, never rows.
 */

// ------------------------------------------------------------ stock_photos

/** `stock_photos.status` (0011). */
export type StockPhotoStatus = "pending" | "approved" | "rejected" | "withdrawn";

export const STOCK_PHOTO_STATUSES: readonly StockPhotoStatus[] = ["pending", "approved", "rejected", "withdrawn"];

/**
 * The provider a library row names. Postgres holds `pexels` only (0011's
 * CHECK, scratch included). `fake` exists for the in-memory table under test
 * and nowhere else (ADR-0020 decision 4, "Fake").
 */
export type StockLibraryProvider = "pexels" | "fake";

/** ADR-0020 decision 1: one live kind. */
export type StockLibraryKind = "atmosphere";

/** One `stock_photos` row. */
export interface StockPhotoRow {
  readonly id: string;
  readonly provider: StockLibraryProvider;
  readonly providerPhotoId: string;
  /** A `PackId`. */
  readonly pack: string;
  /** `StockSubject.id` in src/lib/industry/stock-subjects.ts. */
  readonly subjectId: string;
  readonly kind: StockLibraryKind;
  /** The subject's alt template, copied at fetch. */
  readonly altText: string;
  readonly contentType: "image/jpeg" | "image/png" | "image/webp";
  readonly width: number;
  readonly height: number;
  readonly providerPageUrl: string;
  readonly photographerName: string;
  readonly photographerUrl: string;
  readonly licenseName: string;
  readonly termsUrl: string;
  readonly termsVersion: string;
  /** YYYY-MM-DD. */
  readonly termsReadOn: string;
  readonly retrievedAt: string;
  readonly sourceUrl: string;
  readonly sourceSha256: string;
  /** `stock-photos/<id>/...`, the private bucket, under this row's id. */
  readonly storagePath: string;
  readonly status: StockPhotoStatus;
  readonly reviewedAt: string | null;
  readonly reviewedBy: string | null;
  readonly reviewAttestation: string | null;
  readonly withdrawnAt: string | null;
  readonly withdrawnBy: string | null;
  readonly createdAt: string;
}

/**
 * A new library row. There is no `status` and no review field: every row is
 * born `pending` (0011's trigger refuses anything else), so an insert cannot
 * approve (INV-29 S4). The caller mints `id` because the bytes are stored
 * under it before the row is written.
 */
export type StockPhotoInsert = Omit<
  StockPhotoRow,
  "status" | "reviewedAt" | "reviewedBy" | "reviewAttestation" | "withdrawnAt" | "withdrawnBy" | "createdAt"
>;

/** The named operator act, recorded on the row. */
export interface StockApproval {
  readonly reviewedBy: string;
  readonly reviewedAt: string;
  /** The INV-29 bound 3 attestation, verbatim as affirmed. */
  readonly attestation: string;
}

export interface StockRejection {
  readonly reviewedBy: string;
  readonly reviewedAt: string;
}

export interface StockWithdrawal {
  readonly withdrawnBy: string;
  readonly withdrawnAt: string;
}

export interface StockPhotosTable {
  /**
   * Idempotent by (provider, providerPhotoId, pack): an existing row is left
   * untouched and returned with `inserted: false` (its id, not the input's).
   * Postgres refuses provider `fake` (`invalid_request`, 0011's CHECK).
   */
  insertPending(input: StockPhotoInsert): Promise<{ inserted: boolean; photo: StockPhotoRow }>;
  getById(id: string): Promise<StockPhotoRow | null>;
  /** The row for this provider photo in this pack, any status, or null. Fetch asks before downloading. */
  findByProviderPhoto(provider: StockLibraryProvider, providerPhotoId: string, pack: string): Promise<StockPhotoRow | null>;
  /** pending to approved. `not_found` for an unknown id, `conflict` for any other current status. */
  approve(id: string, approval: StockApproval): Promise<StockPhotoRow>;
  /** pending to rejected. Same errors. */
  reject(id: string, rejection: StockRejection): Promise<StockPhotoRow>;
  /** approved to withdrawn, keeping the approval record. Same errors. */
  withdraw(id: string, withdrawal: StockWithdrawal): Promise<StockPhotoRow>;
  /** Approved rows for a pack and kind, ordered by id. DRESS picks from these (ADR-0020 decision 3). */
  listApproved(pack: string, kind: StockLibraryKind): Promise<StockPhotoRow[]>;
  /**
   * Every library row, ordered by pack, subject id, created. Not named
   * `listForOps` because the library is not tenant data: no row here belongs
   * to a customer, so listing it whole crosses no tenant boundary.
   */
  listAll(): Promise<StockPhotoRow[]>;
}

// --------------------------------------------------- media, license 'pexels'

/** `media.review_status` for a stock row: 0011's CHECK allows only these two. */
export type StockMediaReviewStatus = "approved" | "withdrawn";

/** The slot every stock row carries (`media_stock_slot`, ADR-0020 decision 1). */
export const STOCK_MEDIA_SLOT = "stock:atmosphere";

/**
 * One tenant `media` row with license `pexels`: the library record copied
 * whole, review fields included, consent null (INV-29, ADR-0020 decision 3).
 */
export interface StockMediaRow {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  readonly license: "pexels" | "fake";
  readonly slot: typeof STOCK_MEDIA_SLOT;
  readonly stockPhotoId: string;
  readonly storagePath: string;
  readonly altText: string;
  /** `media.attribution`, the credit line. */
  readonly attribution: string | null;
  readonly providerPhotoId: string;
  readonly providerPageUrl: string;
  readonly photographerName: string;
  readonly photographerUrl: string;
  readonly licenseName: string;
  readonly termsUrl: string;
  readonly termsVersion: string;
  readonly termsReadOn: string;
  readonly retrievedAt: string;
  readonly sourceUrl: string;
  readonly sourceSha256: string;
  readonly reviewStatus: StockMediaReviewStatus;
  readonly reviewedAt: string;
  readonly reviewedBy: string;
  readonly createdAt: string;
}

/** What `insertFromLibrary` writes. `license`, `slot` and a null `consent_grant_id` are the method's, not the caller's. */
export type StockMediaInsert = Omit<StockMediaRow, "id" | "tenantId" | "slug" | "slot" | "createdAt" | "reviewStatus"> & {
  readonly reviewStatus: "approved";
};

export interface StockMediaTable {
  /**
   * One tenant's stock row. Idempotent by (tenant, providerPhotoId), 0011's
   * unique index: a repeat returns the existing row with `inserted: false`.
   * `not_found` for an unknown slug. Writes license from the input
   * (`pexels`; `fake` only in the in-memory table), slot `stock:atmosphere`,
   * consent_grant_id null.
   */
  insertFromLibrary(slug: string, input: StockMediaInsert): Promise<{ inserted: boolean; media: StockMediaRow }>;
  /** This tenant's stock rows, ordered by created. */
  listBySlug(slug: string): Promise<StockMediaRow[]>;
  /**
   * The takedown flip (P3): every tenant row from this library photo moves
   * approved to withdrawn. Across tenants by design; returns a count only.
   */
  markWithdrawn(stockPhotoId: string): Promise<{ updated: number }>;
}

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
 * JOIN POINT, integrations-engineer (ADR-0020 decision 3, "a storage interface
 * that takes no tenant key and cannot reach owner-photos"). The private
 * `stock-photos` bucket. `put` is the whole ADR-0019 decision 3 re-encode
 * boundary (sanitize, master at most 2560 px, variants 640, 1280 and 1920 in
 * AVIF and WebP, photographer and Pexels URL written in per S8); the store
 * hands it the bytes as received and the path under the library row id.
 */
export interface StockBytesStore {
  put(args: {
    readonly storagePath: string;
    readonly bytes: Uint8Array;
    readonly contentType: StockPhotoRow["contentType"];
    readonly credit: { readonly photographerName: string; readonly pageUrl: string };
  }): Promise<void>;
}

export class StockStorageNotWiredError extends Error {
  override name = "StockStorageNotWiredError";
  constructor() {
    super(
      "No stock-photos storage is wired (ADR-0020 decision 3; the storage interface and the ADR-0019 re-encode are " +
        "integrations-engineer work). Fetch refuses rather than recording a library row with no bytes behind it.",
    );
  }
}
