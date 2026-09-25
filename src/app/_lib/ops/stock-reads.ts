/**
 * The one cross-tenant read over stock `media` rows. INV-29 condition P3,
 * ADR-0020 decision 3, the ADR-0017 fence.
 *
 * Declared first here, behind the ops fence (`fence.test.ts` reserves
 * `listForOps` for cross-tenant reads and confines it to
 * `src/app/_lib/ops/`, the db provider, scripts and tests). The db provider's
 * `stockMedia` table now carries it (sprint 2026-09-25-q wave 2b), so the
 * declaration moved verbatim into `src/lib/providers/db/types.ts` and this
 * file is a re-export.
 */

export type { StockMediaOpsRow, StockMediaOpsReads } from "@/lib/providers/db/types";
