import type { StockMediaRow } from "@/app/_lib/media/stock-tables";
import type { StockMediaOpsReads } from "./stock-reads";

/**
 * The in-memory implementation of the cross-tenant stock read, for
 * `memoryStockTables` in `src/app/_lib/media/testing.ts`. Not a test file.
 * It lives here, not beside the other memory tables, because the ops fence
 * confines `listForOps` to this directory (see `stock-reads.ts`).
 */
export function memoryStockMediaOpsReads(media: ReadonlyMap<string, StockMediaRow>): StockMediaOpsReads {
  return {
    async listForOps({ stockPhotoId }) {
      return [...media.values()]
        .filter((m) => m.stockPhotoId === stockPhotoId)
        .sort((a, b) => a.slug.localeCompare(b.slug))
        .map((m) => ({ slug: m.slug, mediaId: m.id, reviewStatus: m.reviewStatus }));
    },
  };
}
