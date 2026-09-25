/**
 * The one cross-tenant read over stock `media` rows. INV-29 condition P3,
 * ADR-0020 decision 3, the ADR-0017 fence.
 *
 * Declared here, behind the ops fence (`fence.test.ts` reserves `listForOps`
 * for cross-tenant reads and confines it to `src/app/_lib/ops/`, the db
 * provider, scripts and tests), rather than beside the tenant-scoped stock
 * table methods in `src/app/_lib/media/stock-tables.ts`. When the db provider
 * gains its `stockMedia` table, this method moves into
 * `providers/db/types.ts` with the rest, verbatim, and this file shrinks to a
 * re-export.
 */

/** One tenant using a library photo: the takedown path's seed (P3). */
export interface StockMediaOpsRow {
  readonly slug: string;
  readonly mediaId: string;
  readonly reviewStatus: "approved" | "withdrawn";
}

export interface StockMediaOpsReads {
  /** OPS ONLY. Every tenant row made from this library photo, across tenants, ordered by slug. */
  listForOps(filter: { readonly stockPhotoId: string }): Promise<StockMediaOpsRow[]>;
}
