import type { StockLibraryPort } from "@/lib/pipeline/stock";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { placeStockPhoto } from "./stock-store";
import { stockTablesFrom, type StockTables } from "./stock-tables";

/**
 * The stock library as DRESS sees it (`StockLibraryPort`,
 * `src/lib/pipeline/stock.ts`), over the db provider's stock tables. Sprint
 * 2026-09-25-q wave 2c.
 *
 *   listApproved: the library's approved rows for a pack and kind;
 *   place:        `placeStockPhoto`, which mints the tenant's `media` row.
 *
 * A failed list is an empty library, never a failed generation. A site with
 * no stock is always a correct site, and the live database has no
 * `stock_photos` table until 0011 is applied: without this, every live
 * generation would fail on the missing table instead of rendering without a
 * band. The pipeline already turns a failed place into a skip. The warning
 * names the error class and kind only, never a message, since a PostgREST
 * message can carry SQL.
 */

export type StockPortLogger = (record: { readonly event: "stock.port.list_failed"; readonly error: string }) => void;

const defaultLogger: StockPortLogger = (record) => {
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

function errorLabel(error: unknown): string {
  if (!(error instanceof Error)) return "UnknownError";
  const kind = (error as { kind?: unknown }).kind;
  return typeof kind === "string" && /^[a-z_]{1,32}$/.test(kind) ? `${error.name}:${kind}` : error.name;
}

export function stockLibraryPort(
  tables: StockTables,
  opts: { readonly env?: Readonly<Record<string, string | undefined>>; readonly log?: StockPortLogger } = {},
): StockLibraryPort {
  const log = opts.log ?? defaultLogger;
  return {
    async listApproved(pack, kind) {
      try {
        return await tables.stockPhotos.listApproved(pack, kind);
      } catch (error) {
        log({ event: "stock.port.list_failed", error: errorLabel(error) });
        return [];
      }
    },
    place: (slug, stockPhotoId) => placeStockPhoto(slug, stockPhotoId, { tables, ...(opts.env ? { env: opts.env } : {}) }),
  };
}

const BACKEND: DataBackend = selectDataBackend();

/**
 * The port generation uses: none in files mode (the library is database only,
 * so a files-mode site renders exactly as it did before stock existed), the
 * store's `Db` in postgres mode, resolved per call like every store.
 */
export function defaultStockPort(backend: DataBackend = BACKEND): StockLibraryPort | null {
  if (backend === "files") return null;
  return stockLibraryPort(stockTablesFrom(storeDb()));
}
