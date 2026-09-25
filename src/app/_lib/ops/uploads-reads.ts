import type { PhotoState } from "@/app/_lib/photos/state";
import type { OwnerReviewStatus } from "@/app/_lib/photos/tables";

/**
 * The one cross-tenant read over owner photos, for `/ops/uploads`. ADR-0019
 * decision 6 (the operator sees photos read only), INV-28 clause 5, the
 * ADR-0017 fence.
 *
 * Declared here, behind the ops fence (`fence.test.ts` reserves `listForOps`
 * for cross-tenant reads and confines it to this directory, the db provider,
 * scripts and tests), exactly as `stock-reads.ts` was. JOIN POINT: the db
 * provider's `ownerMedia` table carries this method once it lands, and this
 * declaration moves into `src/lib/providers/db/types.ts`.
 *
 * A row carries what review needs as text and nothing that reaches the
 * bytes: no storage path, no content digest, no grant evidence.
 */

export interface OwnerUploadOpsRow {
  readonly slug: string;
  readonly mediaId: string;
  readonly slot: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly reviewStatus: OwnerReviewStatus;
  readonly photoRequestId: string;
  readonly createdAt: string;
}

export interface OwnerMediaOpsReads {
  /** Every tenant's owner photos in one review status, ordered by slug, then oldest first. */
  listForOps(filter: { readonly reviewStatus: OwnerReviewStatus }): Promise<OwnerUploadOpsRow[]>;
}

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
