import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
import type { ReviewTables } from "./review-tables";
import type { PhotoTables } from "./tables";

/**
 * The operator's review of owner photos. ADR-0019 decisions 3, 6 and 7; the
 * INV-14 ruling 2026-09-25.
 *
 * Both verbs are named operator acts: the operator's own name goes on the
 * row (`reviewedBy`) with the time, exactly as the withdraw records it. Only
 * the CLI calls them (`npm run photo-link -- <slug> --approve|--reject`); the
 * ops console stays read only (INV-28 clause 5).
 *
 * APPROVE, per photo: the variants first (640, 1280 and 1920 wide, AVIF and
 * WebP, never wider than the master, decision 7), then the approval. A photo
 * whose variants cannot be made is not approved. An approved photo approved
 * again has its variants made again (idempotent: identical bytes pass) and
 * nothing else changes, so a re-run of approve is safe and is how a failed
 * promote is retried. A photo whose grant is revoked is refused: the owner
 * took the permission back.
 *
 * REJECT, per photo: the stored master (and any variant) is deleted first,
 * then the row is marked rejected (decision 3: a rejected photo's bytes do not
 * stay). Bytes first, as the withdraw does, so a rerun after a failure
 * finishes both. Only a pending photo is rejected: an approved one may be on
 * a site, and taking it down is the withdraw.
 *
 * Neither verb promotes. The CLI runs the promote after approve, once per
 * run, however many photos it approved.
 */

export interface ReviewDeps {
  readonly tables: Pick<PhotoTables, "ownerMedia" | "sitePhotoGrants">;
  readonly review: ReviewTables;
  readonly bytes: Pick<ProviderOwnerBytesStore, "writeVariants" | "remove">;
  readonly now?: () => Date;
}

export type ReviewRefusal = "rejected" | "withdrawn" | "approved" | "grant_revoked";

export interface ReviewReport {
  /** Moved by this run. */
  readonly moved: readonly string[];
  /** Already in the target state; approve still remade their variants. */
  readonly already: readonly string[];
  /** No owner photo of this tenant has the id. */
  readonly missing: readonly string[];
  readonly refused: readonly { readonly id: string; readonly why: ReviewRefusal }[];
}

export async function approvePhotos(slug: string, ids: readonly string[], operator: string, deps: ReviewDeps): Promise<ReviewReport> {
  const at = () => (deps.now ?? (() => new Date()))().toISOString();
  const moved: string[] = [];
  const already: string[] = [];
  const missing: string[] = [];
  const refused: { id: string; why: ReviewRefusal }[] = [];
  for (const id of ids) {
    const row = await deps.tables.ownerMedia.getById(slug, id);
    if (!row) {
      missing.push(id);
      continue;
    }
    if (row.reviewStatus === "rejected" || row.reviewStatus === "withdrawn") {
      refused.push({ id, why: row.reviewStatus });
      continue;
    }
    const grant = await deps.tables.sitePhotoGrants.getById(slug, row.consentGrantId);
    if (!grant || grant.revokedAt !== null) {
      refused.push({ id, why: "grant_revoked" });
      continue;
    }
    await deps.bytes.writeVariants({ tenantId: row.tenantId, mediaId: row.id });
    if (row.reviewStatus === "approved") {
      already.push(id);
      continue;
    }
    await deps.review.ownerReview.approve(slug, id, { reviewedBy: operator, at: at() });
    moved.push(id);
  }
  return { moved, already, missing, refused };
}

export async function rejectPhotos(slug: string, ids: readonly string[], operator: string, deps: ReviewDeps): Promise<ReviewReport> {
  const at = () => (deps.now ?? (() => new Date()))().toISOString();
  const moved: string[] = [];
  const already: string[] = [];
  const missing: string[] = [];
  const refused: { id: string; why: ReviewRefusal }[] = [];
  for (const id of ids) {
    const row = await deps.tables.ownerMedia.getById(slug, id);
    if (!row) {
      missing.push(id);
      continue;
    }
    if (row.reviewStatus === "approved" || row.reviewStatus === "withdrawn") {
      refused.push({ id, why: row.reviewStatus });
      continue;
    }
    await deps.bytes.remove({ tenantId: row.tenantId, mediaId: row.id });
    if (row.reviewStatus === "rejected") {
      already.push(id);
      continue;
    }
    await deps.review.ownerReview.reject(slug, id, { reviewedBy: operator, at: at() });
    moved.push(id);
  }
  return { moved, already, missing, refused };
}
