/**
 * The database and storage surface owner photo links need. ADR-0019
 * decisions 1, 3, 4 and 5; migration 0012.
 *
 * JOIN POINT, landed (sprint 2026-09-25-r, slice A). The table declarations
 * that stood here were declared first by the platform-engineer and moved
 * verbatim into `src/lib/providers/db/types.ts` by the integrations-engineer,
 * where `Db` carries `photoRequests`, `sitePhotoGrants` and `ownerMedia` and
 * both `postgresDb` and `fakeDb` implement them. This file re-exports them
 * under the same names, so nothing that imported from here moves. The files
 * backend (`./files.ts`) and the memory tables (`./testing.ts`) implement the
 * same shapes over `./state.ts`.
 *
 * TENANT KEYS: every method that reads or writes one tenant's rows takes the
 * slug. The one lookup without a slug is `getByTokenSha256`, keyed by the
 * credential's digest alone (the `sessions.getLive(id)` shape). The
 * cross-tenant read for the operator console is not here; it lives behind
 * the ops fence in `src/app/_lib/ops/uploads-reads.ts`.
 */

import type { Db, OwnerMediaTable, PhotoRequestsTable, SitePhotoGrantsTable } from "@/lib/providers/db/types";

export {
  SITE_PHOTOS_CLASS,
  PHOTO_LINK_METHOD,
  type PhotoRequestRow,
  type PhotoRequestMint,
  type PhotoRequestsTable,
  type SitePhotoGrantRow,
  type SitePhotoGrantInsert,
  type SitePhotoGrantsTable,
  type OwnerReviewStatus,
  type OwnerMediaRow,
  type OwnerMediaInsert,
  type OwnerMediaTable,
} from "@/lib/providers/db/types";

// -------------------------------------------------------------- the join

export interface PhotoTables {
  readonly photoRequests: PhotoRequestsTable;
  readonly sitePhotoGrants: SitePhotoGrantsTable;
  readonly ownerMedia: OwnerMediaTable;
}

/** The photo tables of a `Db`: a plain projection, the compiler is the check. */
export function photoTablesFrom(db: Db): PhotoTables {
  return { photoRequests: db.photoRequests, sitePhotoGrants: db.sitePhotoGrants, ownerMedia: db.ownerMedia };
}

// ------------------------------------------------------------------- bytes

/**
 * The owner-photos writer is the storage provider's (`OwnerBytesStore` in
 * `src/lib/providers/storage/types.ts`, integrations-engineer, this sprint):
 * `put` is ADR-0019 decision 3's re-encode boundary and returns the master's
 * path, size and pixel dimensions; `remove` deletes everything under one
 * media id. Slice A calls those two and nothing else (variants and `read`
 * are slice B), so the handler asks for exactly that much.
 */
export type { OwnerPhotoRef, OwnerPhotoPut, OwnerPhotoStored } from "@/lib/providers/storage/types";
import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
export type OwnerBytesStore = Pick<ProviderOwnerBytesStore, "put" | "remove">;

/** The private bucket (ADR-0019 decision 3); the provider's `paths.ts` holds the same constant. */
export const OWNER_PHOTOS_BUCKET = "owner-photos";

/** The one path shape 0012 accepts for an owner photo's master, matching the provider's `ownerMasterPath`. */
export function ownerMasterPath(tenantId: string, mediaId: string): string {
  return `${OWNER_PHOTOS_BUCKET}/${tenantId}/${mediaId}/master.jpg`;
}

export class OwnerStorageNotWiredError extends Error {
  override name = "OwnerStorageNotWiredError";
  constructor() {
    super(
      "No owner-photos storage is wired (ADR-0019 decision 3; the owner writer is integrations-engineer work). " +
        "Uploads refuse before any byte is read.",
    );
  }
}
