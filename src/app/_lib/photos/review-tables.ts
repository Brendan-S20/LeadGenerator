import type { Db, OwnerMediaReviewTable, SitePhotoActionsTable } from "@/lib/providers/db/types";

/**
 * The slice B review tables: owner photo approve, reject and listByStatus on
 * `Db.ownerMedia`, and `Db.sitePhotoActions`, the `action_log` rows of class
 * `site_photos` (INV-1's amendment 2026-09-25: "each promote that places or
 * removes owner photos writes one action_log row on the site_photos grant in
 * force"). ADR-0019 decision 6, sprint 2026-09-25-s.
 *
 * JOIN POINT, landed (sprint 2026-09-25-s). The declarations that stood here
 * moved verbatim into `src/lib/providers/db/types.ts`, where `postgresDb`
 * and `fakeDb` implement them; this file re-exports them under the same
 * names, so nothing that imported from here moves. The class is fixed by the
 * namespace, never passed; `consent_grant_id` is NOT NULL by 0001; the
 * provider refuses a grant that is not a site_photos grant of the tenant.
 * Files mode and the memory world implement the same shapes over the photo
 * state (`./state.ts`).
 */

export {
  SITE_PHOTOS_ACTION_CLASS,
  SITE_PHOTOS_PROMOTE_ACTION,
  type OwnerReviewAct,
  type OwnerMediaReviewTable,
  type SitePhotoActionRow,
  type SitePhotoActionInsert,
  type SitePhotoActionsTable,
} from "@/lib/providers/db/types";

export interface ReviewTables {
  readonly ownerReview: OwnerMediaReviewTable;
  readonly siteActions: SitePhotoActionsTable;
}

export class OwnerReviewNotWiredError extends Error {
  override name = "OwnerReviewNotWiredError";
  constructor() {
    super(
      "The db provider carries no owner photo review (ownerMedia.approve, reject, listByStatus) or site_photos action log " +
        "(sitePhotoActions; both declared in src/app/_lib/photos/review-tables.ts). Nothing was changed.",
    );
  }
}

/**
 * The review tables of a `Db`. A plain projection: `Db` carries both since
 * sprint 2026-09-25-s, so the compiler is the check, as `photoTablesFrom`
 * and `stockTablesFrom` became. `OwnerReviewNotWiredError` stays exported for
 * the callers that name it, and nothing here throws it any more.
 */
export function reviewTablesFrom(db: Db): ReviewTables {
  return { ownerReview: db.ownerMedia, siteActions: db.sitePhotoActions };
}
