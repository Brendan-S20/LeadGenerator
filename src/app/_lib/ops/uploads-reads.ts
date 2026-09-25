import type { PhotoState } from "@/app/_lib/photos/state";
import type { OwnerMediaOpsReads } from "@/lib/providers/db/types";

/**
 * The one cross-tenant read over owner photos, for `/ops/uploads`. ADR-0019
 * decision 6 (the operator sees photos read only), INV-28 clause 5, the
 * ADR-0017 fence.
 *
 * Declared first here, behind the ops fence (`fence.test.ts` reserves
 * `listForOps` for cross-tenant reads and confines it to this directory, the
 * db provider, scripts and tests), exactly as `stock-reads.ts` was. JOIN
 * POINT, landed (sprint 2026-09-25-s): the db provider's `ownerMedia` table
 * carries it, so the declarations moved verbatim into
 * `src/lib/providers/db/types.ts` and this file re-exports them. The files
 * and memory implementation below stays here, over the photo state.
 *
 * A row carries what review needs as text and nothing that reaches the
 * bytes: no storage path, no content digest, no grant evidence.
 */

export type { OwnerUploadOpsRow, OwnerMediaOpsReads } from "@/lib/providers/db/types";

/** The files-mode and memory implementation, over the photo state document. */
export function stateOwnerMediaOpsReads(load: () => PhotoState): OwnerMediaOpsReads {
  return {
    async listForOps({ reviewStatus }) {
      return load()
        .media.filter((m) => m.reviewStatus === reviewStatus)
        .sort((a, b) => a.slug.localeCompare(b.slug) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .map((m) => ({
          slug: m.slug,
          mediaId: m.id,
          slot: m.slot,
          width: m.width,
          height: m.height,
          bytes: m.bytes,
          reviewStatus: m.reviewStatus,
          photoRequestId: m.photoRequestId,
          createdAt: m.createdAt,
        }));
    },
  };
}
